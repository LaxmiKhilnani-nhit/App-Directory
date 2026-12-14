import { useEffect, useMemo, useState } from "react";
import type { AdminApp, Department } from "@app-directory/types";
import { Button, SearchInput, Spinner } from "@app-directory/ui";
import { adminApi } from "../api/admin";
import { errorMessage } from "../api/errors";
import { PageHeader, Notice } from "../components/PageHeader";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Drawer } from "../components/Drawer";
import { CheckboxField, TextField } from "../components/Form";
import { showToast } from "../components/Toast";
import { useAsync } from "../hooks/useAsync";
import { formatRelative } from "../utils/format";

interface AppChecklistProps {
  apps: AdminApp[] | null;
  loading: boolean;
  error: string | null;
  query: string;
  onQueryChange: (value: string) => void;
  selected: Set<string>;
  onToggle: (appId: string, checked: boolean) => void;
  disabled?: boolean;
}

/** Searchable app checklist, shared by the create form and the edit drawer. */
function AppChecklist({
  apps,
  loading,
  error,
  query,
  onQueryChange,
  selected,
  onToggle,
  disabled = false,
}: AppChecklistProps) {
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (apps ?? []).filter(
      (app) =>
        !needle ||
        app.name.toLowerCase().includes(needle) ||
        (app.category ?? "").toLowerCase().includes(needle),
    );
  }, [apps, query]);

  return (
    <div className="admin-stack-sm">
      <h3 className="admin-section-title">Apps for this department</h3>
      <SearchInput value={query} onValueChange={onQueryChange} placeholder="Search apps…" />
      {loading && !apps ? (
        <Spinner label="Loading apps…" />
      ) : error ? (
        <Notice tone="danger">Apps could not be loaded: {error}</Notice>
      ) : !apps || apps.length === 0 ? (
        <p className="admin-inline-hint">No apps exist yet. Add an app first.</p>
      ) : filtered.length === 0 ? (
        <p className="admin-inline-hint">No apps match that search.</p>
      ) : (
        <div className="admin-checklist">
          {filtered.map((app) => (
            <CheckboxField
              key={app.id}
              label={app.name}
              hint={app.category ?? ""}
              checked={selected.has(app.id)}
              disabled={disabled}
              onChange={(checked) => onToggle(app.id, checked)}
            />
          ))}
        </div>
      )}
      <p className="dept-count">
        {selected.size} {selected.size === 1 ? "app" : "apps"} selected
      </p>
    </div>
  );
}

function toggleId(set: Set<string>, id: string, checked: boolean): Set<string> {
  const next = new Set(set);
  if (checked) next.add(id);
  else next.delete(id);
  return next;
}

export function Departments() {
  const departments = useAsync(() => adminApi.departments(), []);
  const apps = useAsync(() => adminApi.apps(), []);

  const [name, setName] = useState("");
  const [newApps, setNewApps] = useState<Set<string>>(() => new Set());
  const [newAppQuery, setNewAppQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Department | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [editing, setEditing] = useState<Department | null>(null);
  const [editName, setEditName] = useState("");
  const [editApps, setEditApps] = useState<Set<string>>(() => new Set());
  const [editAppQuery, setEditAppQuery] = useState("");
  const [editGrantsReady, setEditGrantsReady] = useState(false);
  const [editGrantsLoading, setEditGrantsLoading] = useState(false);
  const [editGrantsAttempt, setEditGrantsAttempt] = useState(0);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // The drawer edits a department's real grants: load them before the checklist is usable,
  // so saving can never wipe grants the form has not seen yet.
  useEffect(() => {
    if (!editing) return;
    const department = editing;
    let active = true;
    setEditGrantsLoading(true);
    setEditGrantsReady(false);
    setEditError(null);
    adminApi
      .departmentApps(department.id)
      .then((ids) => {
        if (!active) return;
        setEditApps(new Set(ids));
        setEditGrantsReady(true);
      })
      .catch((cause) => {
        if (active) setEditError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setEditGrantsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [editing, editGrantsAttempt]);

  function resetCreateForm() {
    setName("");
    setNewApps(new Set());
    setNewAppQuery("");
  }

  function openEditor(department: Department) {
    setEditing(department);
    setEditName(department.name);
    setEditApps(new Set());
    setEditAppQuery("");
    setEditError(null);
    setEditGrantsReady(false);
    // Show the loading state on the first paint, before the effect starts the request.
    setEditGrantsLoading(true);
  }

  async function createDepartment() {
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError("A department name is required.");
      return;
    }

    setBusy(true);
    try {
      const created = await adminApi.createDepartment(trimmed);
      if (newApps.size > 0) {
        try {
          // The grants need the new department's id, so this write can only follow the create.
          await adminApi.setDepartmentApps(created.id, [...newApps]);
        } catch (cause) {
          setError(
            `${created.name} was created, but its apps could not be saved. ${errorMessage(cause)} ` +
              "Open it from the list below and add them.",
          );
          resetCreateForm();
          departments.reload();
          return;
        }
      }
      showToast(newApps.size > 0 ? "Department added with apps" : "Department added");
      resetCreateForm();
      departments.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!editing) return;
    const trimmed = editName.trim();
    if (!trimmed) {
      setEditError("A department name is required.");
      return;
    }

    const department = editing;
    let grantsSaved = false;
    setEditBusy(true);
    setEditError(null);

    try {
      // Grants first: the rename is the visible change, so it must not report success when
      // the app write failed.
      await adminApi.setDepartmentApps(department.id, [...editApps]);
      grantsSaved = true;
      if (trimmed !== department.name) {
        await adminApi.updateDepartment(department.id, trimmed);
      }
      showToast("Saved");
      setEditing(null);
    } catch (cause) {
      setEditError(
        grantsSaved
          ? `Apps were saved, but the name change failed. ${errorMessage(cause)}`
          : errorMessage(cause),
      );
    } finally {
      // The table shows app counts and names, so refresh it whenever the grants were written.
      if (grantsSaved) departments.reload();
      setEditBusy(false);
    }
  }

  async function remove() {
    if (!confirm) return;
    setDeleteBusy(true);
    setError(null);
    try {
      await adminApi.deleteDepartment(confirm.id);
      showToast("Department removed");
      departments.reload();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setConfirm(null);
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Departments"
        description="Add a department and choose its apps in one place. People in the department see those apps automatically."
      />

      {error ? <Notice tone="danger">{error}</Notice> : null}
      {departments.error ? <Notice tone="danger">{departments.error}</Notice> : null}

      <section className="admin-card">
        <h2 className="admin-card__title">New department</h2>
        <div className="admin-form-stack" style={{ marginTop: "var(--space-3)" }}>
          <TextField
            label="Name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Finance"
            maxLength={120}
          />

          <AppChecklist
            apps={apps.data}
            loading={apps.loading}
            error={apps.error}
            query={newAppQuery}
            onQueryChange={setNewAppQuery}
            selected={newApps}
            onToggle={(appId, checked) =>
              setNewApps((previous) => toggleId(previous, appId, checked))
            }
            disabled={busy}
          />

          <div className="admin-actions">
            <Button variant="primary" onClick={() => void createDepartment()} disabled={busy}>
              {busy ? "Saving…" : "Add department with apps"}
            </Button>
          </div>
        </div>
      </section>

      <section className="admin-card">
        {departments.loading && !departments.data ? (
          <Spinner label="Loading departments…" />
        ) : !departments.data || departments.data.length === 0 ? (
          <p className="admin-inline-hint">No departments yet. Add one above.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Department</th>
                  <th>People</th>
                  <th>Apps</th>
                  <th>Updated</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {departments.data.map((department) => (
                  <tr key={department.id}>
                    <td className="admin-table__name">{department.name}</td>
                    <td className="admin-nowrap">{department.userCount}</td>
                    <td className="admin-nowrap">{department.appCount}</td>
                    <td className="admin-muted-cell admin-nowrap">
                      {formatRelative(department.updatedAt)}
                    </td>
                    <td>
                      <div className="admin-table__actions">
                        <Button size="sm" onClick={() => openEditor(department)}>
                          Edit
                        </Button>
                        <Button variant="danger" size="sm" onClick={() => setConfirm(department)}>
                          Delete
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editing ? (
        <Drawer
          title={`Edit ${editing.name}`}
          subtitle="Rename the department and choose the apps everyone in it receives."
          onClose={() => setEditing(null)}
          footer={
            <>
              <span className="admin-inline-hint">
                {editApps.size} {editApps.size === 1 ? "app" : "apps"} granted
              </span>
              <div className="admin-actions">
                <Button variant="ghost" onClick={() => setEditing(null)} disabled={editBusy}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void saveEdit()}
                  disabled={editBusy || !editGrantsReady}
                  title={
                    !editGrantsReady && !editGrantsLoading
                      ? "The current app grants could not be loaded"
                      : undefined
                  }
                >
                  {editBusy ? "Saving…" : "Save department"}
                </Button>
              </div>
            </>
          }
        >
          {editError ? <Notice tone="danger">{editError}</Notice> : null}

          <div className="admin-form-stack">
            <TextField
              label="Name"
              value={editName}
              onChange={(event) => setEditName(event.target.value)}
              maxLength={120}
            />

            {editGrantsLoading ? (
              <Spinner label="Loading the department's apps…" />
            ) : !editGrantsReady ? (
              <div className="admin-actions">
                <Button
                  size="sm"
                  onClick={() => setEditGrantsAttempt((attempt) => attempt + 1)}
                  disabled={editGrantsLoading}
                >
                  Retry
                </Button>
              </div>
            ) : (
              <AppChecklist
                apps={apps.data}
                loading={apps.loading}
                error={apps.error}
                query={editAppQuery}
                onQueryChange={setEditAppQuery}
                selected={editApps}
                onToggle={(appId, checked) =>
                  setEditApps((previous) => toggleId(previous, appId, checked))
                }
                disabled={editBusy}
              />
            )}
          </div>
        </Drawer>
      ) : null}

      <ConfirmDialog
        open={Boolean(confirm)}
        title="Delete department?"
        description={`${confirm?.name ?? ""} will be removed. Its people will no longer receive apps granted to that department.`}
        confirmLabel="Delete"
        busy={deleteBusy}
        onCancel={() => setConfirm(null)}
        onConfirm={() => void remove()}
      />
    </>
  );
}
