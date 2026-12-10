import { useState, useEffect } from "react";

interface NavbarProps {
  currentView: string
  setCurrentView: (view: string) => void
}

export function Navbar({ currentView, setCurrentView }: NavbarProps) {
  const navBtnStyle = (isActive: boolean) => ({
    background: "none",
    border: "none",
    cursor: "pointer",
    fontSize: "1rem",
    fontWeight: isActive ? "bold" : "normal",
    color: isActive ? "#007BFF" : "#555",
    padding: "5px 10px",
  });

  const [loggedIn, setLoggedIn] = useState<boolean>(false);
  const [admin, setAdmin] = useState<boolean>(false);

  const refresh = () => {
    setLoggedIn(localStorage.getItem("username") !== null);
    setAdmin(localStorage.getItem("admin") !== null);
  };

  useEffect(() => {
    refresh();

    const handleAuthChange = () => refresh();
    window.addEventListener("auth-change", handleAuthChange);

    return () => {
      window.removeEventListener("auth-change", handleAuthChange);
    };
  }, []);

  const logout = async () => {
    try {
      await fetch("/api/logout", { method: "POST", credentials: "include" });
    }
    finally {
      localStorage.removeItem("username");
      localStorage.removeItem("admin");

      window.dispatchEvent(new Event("auth-change"));
      setCurrentView("home");
    }
  };

  return (
    <nav
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        width: "100%",
        boxSizing: "border-box",
        padding: "1rem 0",
        borderBottom: "1px solid #ccc",
        marginBottom: "2rem",
      }}
    >
      {/* Left Navigation Items */}
      <div style={{ display: "flex", gap: "15px" }}>
        <button onClick={() => setCurrentView("home")} style={navBtnStyle(currentView === "home")}>
          Home
        </button>
        {loggedIn && admin && (
          <button onClick={() => setCurrentView("dashboard")} style={navBtnStyle(currentView === "dashboard")}>
            Users Dashboard
          </button>
        )}
        {loggedIn && !admin && (
          <button onClick={() => setCurrentView("entries")} style={navBtnStyle(currentView === "entries")}>
            Entries
          </button>
        )}
      </div>

      {/* Right Navigation / Auth Items */}
      <div style={{ display: "flex", gap: "15px" }}>
        {!loggedIn && (
          <button onClick={() => setCurrentView("login")} style={navBtnStyle(currentView === "login")}>
            Login
          </button>
        )}
        {!loggedIn && (
          <button onClick={() => setCurrentView("register")} style={navBtnStyle(currentView === "register")}>
            Register
          </button>
        )}
        {loggedIn && (
          <button onClick={() => setCurrentView("account")} style={navBtnStyle(currentView === "account")}>
            Account
          </button>
        )}
        {loggedIn && (
          <button onClick={() => { void logout(); }} style={navBtnStyle(false)}>
            Logout
          </button>
        )}
      </div>
    </nav>
  );
}
