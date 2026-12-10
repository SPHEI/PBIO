import { Router, Request, Response } from "express";
import prisma from "../config/db";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { createHash, randomBytes } from "node:crypto";
import { verifyToken, AuthRequest } from "../middleware/authMiddleware";
import * as fs from "fs";

const common_passwords = "backend/common-passwords.txt";

const router = Router();
const ACCESS_TTL_MS = 15 * 60 * 1000;
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_FAILURE_LIMIT = 5;
const LOGIN_FAILURE_WINDOW_MS = 30 * 1000;
const loginFailures = new Map<string, { count: number, resetAt: number }>();
const refreshHash = (token: string) => createHash("sha256").update(token).digest("hex");
const issueAccessToken = (user: { id: string, username: string, admin: boolean }) =>
  jwt.sign({ userId: user.id, username: user.username, admin: user.admin }, process.env.JWT_SECRET || "fallback_secret_key", { expiresIn: "15m" });
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const setAuthCookies = (res: Response, accessToken: string, refreshToken: string) => {
  const secure = process.env.NODE_ENV === "production";
  res.cookie("token", accessToken, { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: ACCESS_TTL_MS });
  res.cookie("refreshToken", refreshToken, { httpOnly: true, secure, sameSite: "lax", path: "/api", maxAge: REFRESH_TTL_MS });
};
const clearAuthCookies = (res: Response) => {
  const secure = process.env.NODE_ENV === "production";
  res.clearCookie("token", { httpOnly: true, secure, sameSite: "lax", path: "/" });
  res.clearCookie("refreshToken", { httpOnly: true, secure, sameSite: "lax", path: "/api" });
};

// Helper function to validate password strength
const validatePassword = (password: string): string | null => {
  if (password.length < 8) {
    return "Password must be at least 8 characters long";
  }
  const content = fs.readFileSync(common_passwords, "utf-8");

  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    if (password.includes(line.trim())) {
      return "Password is too common or contains a common phrase.";
    }
  }
  return null;
};

const isValidEmail = (email: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

// Track failures per client and account so one user's mistakes don't lock out others.
const loginAttemptKey = (req: Request, username: string): string =>
  `${req.ip ?? req.socket.remoteAddress ?? "unknown"}:${username.trim().toLowerCase()}`;

const rejectLoginAttempt = (key: string, res: Response): boolean => {
  const now = Date.now();
  const attempt = loginFailures.get(key);
  if (!attempt || attempt.resetAt <= now) return false;
  if (attempt.count < LOGIN_FAILURE_LIMIT) return false;
  res.set("Retry-After", String(Math.ceil((attempt.resetAt - now) / 1000)));
  res.status(429).json({ error: "Too many failed login attempts. Try again later." });
  return true;
};

const recordLoginFailure = (key: string): void => {
  const now = Date.now();
  const attempt = loginFailures.get(key);
  if (!attempt || attempt.resetAt <= now) {
    loginFailures.set(key, { count: 1, resetAt: now + LOGIN_FAILURE_WINDOW_MS });
  }
  else {
    attempt.count += 1;
  }
};

// 1. POST: Create a new user (Sign Up) with password hashing
router.post("/register", async (req: Request, res: Response) => {
  try {
    const body: unknown = req.body;
    const { username, password } = isRecord(body) ? body : {};

    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }

    if (!isValidEmail(username)) {
      return res.status(400).json({ error: "Username must be a valid email address" });
    }

    // Validate password rules
    const passwordError = validatePassword(password);
    if (passwordError) {
      return res.status(400).json({ error: passwordError });
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { username },
    });

    if (existingUser) {
      return res.status(400).json({ error: "Username is already taken" });
    }

    // Hash the password securely
    const saltRounds = 10;
    const hashedPassword = await bcrypt.hash(password, saltRounds);

    // Save the user to the database
    const newUser = await prisma.user.create({
      data: {
        username,
        password: hashedPassword,
      },
    });

    res.status(201).json({
      message: "User created successfully",
      userId: newUser.id,
      username: newUser.username,
    });
  }
  catch (error) {
    console.error("Error creating user:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 2. POST: Log in an existing user and return a JWT token
router.post("/login", async (req: Request, res: Response) => {
  try {
    const body: unknown = req.body;
    const { username, password } = isRecord(body) ? body : {};

    if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }

    const attemptKey = loginAttemptKey(req, username);
    if (rejectLoginAttempt(attemptKey, res)) return;

    // Find user by username
    const user = await prisma.user.findUnique({
      where: { username },
    });

    if (!user) {
      recordLoginFailure(attemptKey);
      return res.status(400).json({ error: "Invalid username or password" });
    }

    // Compare passwords
    const isPasswordValid = await bcrypt.compare(password, user.password);

    if (!isPasswordValid) {
      recordLoginFailure(attemptKey);
      return res.status(400).json({ error: "Invalid username or password" });
    }

    loginFailures.delete(attemptKey);

    const token = issueAccessToken(user);
    const refreshToken = randomBytes(48).toString("hex");
    await prisma.refreshToken.create({ data: { tokenHash: refreshHash(refreshToken), userId: user.id, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) } });
    setAuthCookies(res, token, refreshToken);

    res.json({
      message: "Login successful",
      userId: user.id,
      username: user.username,
      admin: user.admin,
    });
  }
  catch (error) {
    console.error("Error logging in:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/refresh", async (req: Request, res: Response) => {
  const oldToken: unknown = req.cookies?.refreshToken;
  if (typeof oldToken !== "string" || !oldToken) return res.status(401).json({ error: "Refresh token missing" });
  try {
    const record = await prisma.refreshToken.findUnique({ where: { tokenHash: refreshHash(oldToken) }, include: { user: true } });
    if (!record || record.expiresAt <= new Date()) {
      if (record) await prisma.refreshToken.delete({ where: { id: record.id } });
      clearAuthCookies(res);
      return res.status(401).json({ error: "Refresh token invalid or expired" });
    }
    const nextToken = randomBytes(48).toString("hex");
    await prisma.$transaction([
      prisma.refreshToken.delete({ where: { id: record.id } }),
      prisma.refreshToken.create({ data: { tokenHash: refreshHash(nextToken), userId: record.userId, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) } }),
    ]);
    setAuthCookies(res, issueAccessToken(record.user), nextToken);
    return res.json({ message: "Token refreshed" });
  }
  catch (error) {
    console.error("Error refreshing token:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/logout", async (req: Request, res: Response) => {
  const refreshToken: unknown = req.cookies?.refreshToken;
  try {
    if (typeof refreshToken === "string" && refreshToken) {
      await prisma.refreshToken.deleteMany({ where: { tokenHash: refreshHash(refreshToken) } });
    }
    clearAuthCookies(res);
    return res.json({ message: "Logout successful" });
  }
  catch (error) {
    console.error("Error logging out:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// 3. PUT: Change password for the logged-in user
router.put("/password", verifyToken, async (req: AuthRequest, res: Response) => {
  try {
    const body: unknown = req.body;
    const { oldPassword, newPassword } = isRecord(body) ? body : {};
    const userId = req.user!.userId as string;

    if (typeof oldPassword !== "string" || typeof newPassword !== "string" || !oldPassword || !newPassword) {
      return res.status(400).json({ error: "Old password and new password are required" });
    }

    // Validate new password rules
    const passwordError = validatePassword(newPassword);
    if (passwordError) {
      return res.status(400).json({ error: passwordError });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }
    // Verify old password
    const isPasswordValid = await bcrypt.compare(oldPassword, user.password);
    if (!isPasswordValid) {
      return res.status(400).json({ error: "Incorrect old password" });
    }

    // Hash the new password
    const saltRounds = 10;
    const hashedNewPassword = await bcrypt.hash(newPassword, saltRounds);

    // Update password in database
    await prisma.user.update({
      where: { id: userId },
      data: { password: hashedNewPassword },
    });
    await prisma.refreshToken.deleteMany({ where: { userId } });

    res.json({ message: "Password updated successfully" });
  }
  catch (error) {
    console.error("Error changing password:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 4. DELETE: Delete user account and associated entries, requiring current password
router.delete("/account", verifyToken, async (req: AuthRequest, res: Response) => {
  try {
    const body: unknown = req.body;
    const { password } = isRecord(body) ? body : {};
    const userId = req.user!.userId as string;

    if (typeof password !== "string" || !password) {
      return res.status(400).json({ error: "Current password is required to delete your account" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      return res.status(404).json({ error: "User not found" });
    }

    // Verify current password
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return res.status(400).json({ error: "Incorrect password" });
    }

    // Delete associated entries and user account in a transaction
    await prisma.$transaction([
      prisma.entry.deleteMany({ where: { user_id: userId } }),
      prisma.user.delete({ where: { id: userId } }),
    ]);

    res.json({ message: "Account and associated data deleted successfully" });
  }
  catch (error) {
    console.error("Error deleting account:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
