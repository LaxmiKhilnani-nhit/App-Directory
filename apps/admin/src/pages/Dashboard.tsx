import { Link } from "react-router-dom";
import { Badge, EmptyState, Spinner } from "@app-directory/ui";
import { adminApi } from "../api/admin";
import { useAuth } from "../auth";
import { PageHeader, Notice } from "../components/PageHeader";
import { useAsync } from "../hooks/useAsync";
import { formatRelative } from "../utils/format";

/** `auth.login` rows are filtered out below, so read deeper than the card's eight rows. */
const ACTIVITY_LIMIT = 30;
const ACTIVITY_ROWS = 8;

export function Dashboard() {
  const { user } = useAuth();
  const isSuper = user?.role === "super_admin";

  const stats = useAsync(() => adminApi.stats(), []);
  const audit = useAsync(
    () =>
      adminApi.audit(
        isSuper ? { limit: ACTIVITY_LIMIT } : { limit: ACTIVITY_LIMIT, entityType: "app" },
      ),
    [isSuper],
  );

  const metrics = stats.data
    ? isSuper
      ? [
          ["Users", `${stats.data.activeUsers}`, `${stats.data.users} total`],
          ["Apps", `${stats.data.enabledApps}`, `${stats.data.apps} total`],
          ["Accounts active today", `${stats.data.loginsToday}`, "signed in within 24h"],
          ["Sync revision", `${stats.data.revision}`, "bumped on every change"],
        ]
      : [
          ["Apps in your scope", `${stats.data.enabledApps}`, `${stats.data.apps} total`],
          ["Sync revision", `${stats.data.revision}`, "bumped on every change"],
        ]
    : [];

  // `auth.login` entries are recorded for every successful sign-in, so they would swamp the
  // eight most recent rows on the dashboard. Read a wider window first, then keep eight.
  const activity = (audit.data?.entries ?? [])
    .filter((entry) => entry.action !== "auth.login")
    .slice(0, ACTIVITY_ROWS);

  return (
    <>
      <PageHeader
        title={`Welcome back, ${user?.name ?? "admin"}`}
        description="What is happening in App Directory right now."
        actions={
          <Link to="/apps" className="ad-btn ad-btn--primary">
            Manage apps
          </Link>
        }
      />

      {stats.error ? <Notice tone="danger">{stats.error}</Notice> : null}

      {stats.loading && !stats.data ? (
        <div className="admin-card">
          <Spinner label="Loading dashboard…" />
        </div>
      ) : null}

      {stats.data ? (
        <div className="admin-grid">
          {metrics.map(([label, value, hint]) => (
            <div className="admin-metric" key={label}>
              <div className="admin-metric__label">{label}</div>
              <div className="admin-metric__value">{value}</div>
              <div className="admin-inline-hint">{hint}</div>
            </div>
          ))}
        </div>
      ) : null}

      <section className="admin-card">
        <h2 className="admin-card__title">Quick actions</h2>
        <div className="apps-quick__grid">
          <Link to="/apps" className="apps-quick__item">
            <span className="apps-quick__label">Manage apps</span>
            <span className="apps-quick__hint">Add, edit and enable tiles</span>
          </Link>
          <Link to="/users" className="apps-quick__item">
            <span className="apps-quick__label">Manage users</span>
            <span className="apps-quick__hint">Accounts, roles and app grants</span>
          </Link>
          <Link to="/settings" className="apps-quick__item">
            <span className="apps-quick__label">Settings</span>
            <span className="apps-quick__hint">Announcements and sync options</span>
          </Link>
        </div>
      </section>

      <section className="admin-card">
        <div className="admin-pagehead">
          <h2 className="admin-card__title">Recent activity</h2>
          {isSuper ? (
            <Link to="/audit" className="admin-inline-hint">
              View the full audit log
            </Link>
          ) : (
            <span className="admin-inline-hint">App changes only</span>
          )}
        </div>

        {audit.error ? <Notice tone="danger">{audit.error}</Notice> : null}

        {audit.loading && !audit.data ? <Spinner label="Loading activity…" /> : null}

        {audit.data && activity.length === 0 ? (
          <EmptyState
            title="No activity yet"
            description="Admin actions will appear here as they are recorded in the audit log."
          />
        ) : null}

        {audit.data && activity.length > 0 ? (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Entity</th>
                  <th>Actor</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <Badge tone="accent">{entry.action}</Badge>
                    </td>
                    <td className="admin-muted-cell">{entry.entityType}</td>
                    <td>{entry.actorEmail ?? "system"}</td>
                    <td className="admin-muted-cell admin-nowrap" title={entry.createdAt}>
                      {formatRelative(entry.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    </>
  );
}
