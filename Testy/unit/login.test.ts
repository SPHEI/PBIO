import { describe, it, expect, beforeEach, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

// Resolve bcrypt from App/node_modules
const appRequire = createRequire(
  fileURLToPath(new URL("../../App/package.json", import.meta.url))
);

const bcrypt = appRequire("bcrypt");
const cookieParser = appRequire("cookie-parser");

const mocks = vi.hoisted(() => ({
  users: [] as any[],
  findUnique: vi.fn(),
  createRefreshToken: vi.fn(),
  findRefreshToken: vi.fn(),
  deleteRefreshToken: vi.fn(),
  deleteRefreshTokens: vi.fn(),
}));

const username = "testuser@example.com";
const password = "StrongPassword123!";

// Mock Prisma with an in-memory database
vi.mock("../../App/backend/config/db", () => ({
  default: {
    refreshToken: {
      create: mocks.createRefreshToken,
      findUnique: mocks.findRefreshToken,
      delete: mocks.deleteRefreshToken,
      deleteMany: mocks.deleteRefreshTokens,
    },
    $transaction: vi.fn(async (operations: Promise<any>[]) => Promise.all(operations)),
    user: {
      findUnique: mocks.findUnique,
    },
  },
}));

// Import router directly, without starting the server
import accountRoutes from "../../App/backend/routes/accountRoutes";

const app = express();

app.use(express.json());
app.use(cookieParser());
app.use("/api", accountRoutes);

describe("POST /api/login", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.createRefreshToken.mockResolvedValue({});
    mocks.deleteRefreshToken.mockResolvedValue({});
    mocks.deleteRefreshTokens.mockResolvedValue({ count: 1 });

    process.env.JWT_SECRET = "test_jwt_secret";

    // Clear mock database
    mocks.users.length = 0;

    // Hash password before inserting the user
    const hashedPassword = await bcrypt.hash(password, 10);

    // Insert existing user into mock database
    mocks.users.push({
      id: 123,
      username,
      password: hashedPassword,
      admin: false,
    });

    // Search mock database
    mocks.findUnique.mockImplementation(async ({ where }) => {
      return mocks.users.find(
        user => user.username === where.username
      ) ?? null;
    });
  });

  // TEST 1: Successful login
  it("should successfully log in an existing user", async () => {
    const response = await request(app)
      .post("/api/login")
      .send({
        username,
        password,
      });

    // Check HTTP response
    expect(response.status, JSON.stringify(response.body)).toBe(200);

    expect(response.body).toEqual({
      message: "Login successful",
      userId: 123,
      username,
      admin: false,
    });

    // Verify Prisma searched for the correct user
    expect(mocks.findUnique).toHaveBeenCalledOnce();

    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { username },
    });

    // Verify stored password is actually hashed
    expect(mocks.users[0].password).not.toBe(password);

    expect(
      await bcrypt.compare(password, mocks.users[0].password)
    ).toBe(true);

    // Verify authentication cookie
    expect(response.headers["set-cookie"]).toBeDefined();
    expect(response.headers["set-cookie"][0]).toContain("token=");
    expect(response.headers["set-cookie"][0]).toContain("HttpOnly");
    expect(response.headers["set-cookie"]).toEqual(expect.arrayContaining([
      expect.stringContaining("refreshToken="),
      expect.stringContaining("Max-Age=604800"),
    ]));
    expect(mocks.createRefreshToken).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: 123, expiresAt: expect.any(Date) }),
    }));
  });


  // TEST 2: Missing username
  it("should reject login when username is missing", async () => {
    const response = await request(app)
      .post("/api/login")
      .send({
        password,
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "Username and password are required",
    });

    // Database should not be queried
    expect(mocks.findUnique).not.toHaveBeenCalled();

    // No authentication cookie should be issued
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  // TEST 3: Missing password
  it("should reject login when password is missing", async () => {
    const response = await request(app)
      .post("/api/login")
      .send({
        username,
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "Username and password are required",
    });

    // Database should not be queried
    expect(mocks.findUnique).not.toHaveBeenCalled();

    // No authentication cookie should be issued
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  // TEST 4: Nonexistent username
  it("should reject login when username does not exist", async () => {
    const response = await request(app)
      .post("/api/login")
      .send({
        username: "nonexistent_user@example.com",
        password,
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "Invalid username or password",
    });

    // Verify Prisma searched for the requested username
    expect(mocks.findUnique).toHaveBeenCalledOnce();

    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: {
        username: "nonexistent_user@example.com",
      },
    });

    // No authentication cookie should be issued
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  // TEST 5: Incorrect password
  it("should reject login when password is incorrect", async () => {
    const response = await request(app)
      .post("/api/login")
      .send({
        username,
        password: "WrongPassword123!",
      });

    expect(response.status).toBe(400);

    expect(response.body).toEqual({
      error: "Invalid username or password",
    });

    // Verify Prisma found the existing user
    expect(mocks.findUnique).toHaveBeenCalledOnce();

    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: { username },
    });

    // No authentication cookie should be issued
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  // TEST 5: Incorrect password multiple times
  it("should reject login after 5 failed attempts", async () => {
    
    for(let i = 0; i < 4; i++)
    {
      const response = await request(app)
        .post("/api/login")
        .send({
          username,
          password: "WrongPassword123!",
        });

      expect(response.status).toBe(400);

      expect(response.body).toEqual({
        error: "Invalid username or password",
      });

      // No authentication cookie should be issued
      expect(response.headers["set-cookie"]).toBeUndefined();
    }

    //Rejected outright
    const response = await request(app)
        .post("/api/login")
        .send({
          username,
          password: "Whatever",
        });

      expect(response.status).toBe(429);

      expect(response.body).toEqual({
        error: "Too many failed login attempts. Try again later.",
      });
  });
});
