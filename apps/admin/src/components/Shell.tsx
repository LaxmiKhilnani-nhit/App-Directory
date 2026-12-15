import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { Button } from "@app-directory/ui";
import { useAuth } from "../auth";

interface NavItem {
  to: string;
  label: string;
  superOnly?: boolean;
}

const NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard" },
  { to: "/apps", label: "Apps" },
  { to: "/departments", label: "Departments", superOnly: true },
  { to: "/users", label: "Users", superOnly: true },
  { to: "/import", label: "CSV import", superOnly: true },
  { to: "/settings", label: "Settings", superOnly: true },
  { to: "/audit", label: "Audit log", superOnly: true },
];

export function Shell() {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();
  const isSuper = user?.role === "super_admin";

  const items = NAV.filter((item) => !item.superOnly || isSuper);
  const initial = user?.name?.trim().charAt(0).toUpperCase() || "?";

  async function onSignOut() {
    await signOut();
    navigate("/login", { replace: true });
  }

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <div>
            <div className="admin-brand__name">App Directory</div>
            <div className="admin-brand__sub">Admin</div>
          </div>
        </div>
        <nav className="admin-nav" aria-label="Admin sections">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to}>
              {item.label}
            </NavLink>
          ))}
          <a href="/download/app-directory.exe" className="admin-nav__download">
            Download client
          </a>
          <a href="/download/install-app-directory.bat" className="admin-nav__download">
            Download installer
          </a>
        </nav>
      </aside>
      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-user">
            <span className="admin-user__chip" title={user?.email}>
              <span className="admin-user__avatar" aria-hidden="true">
                {initial}
              </span>
              <span className="admin-user__name">{user?.name}</span>
            </span>
            <Button variant="ghost" size="sm" onClick={onSignOut}>
              Sign out
            </Button>
          </div>
        </header>
        <main className="admin-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
