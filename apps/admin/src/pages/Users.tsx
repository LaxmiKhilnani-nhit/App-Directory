import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, EmptyState, SearchInput, Spinner } from "@app-directory/ui";
import type { AdminUser, Role, UserPage } from "@app-directory/types";
import { adminApi } from "../api/admin";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader, Notice } from "../components/PageHeader";
import { showToast } from "../components/Toast";
import { UserEditor } from "../components/UserEditor";
import { useAsync } from "../hooks/useAsync";
import { formatRelative } from "../utils/format";

/** The users endpoint clamps `limit` to 500, so "every account" is a loop of GETs. */
const USERS_PAGE_SIZE = 500;

function RoleBadge({ role }: { role: Role }) {
  if (role === "super_admin") return <Badge tone="accent">Super admin</Badge>;
  return <Badge tone="neutral">User</Badge>;
}

type ActiveFilter = "all" | "active" | "inactive";

interface UserFilters {
  query?: string;
  role?: string;
  active?: boolean;
}

/**
 * Read every account that matches the filters, one page at a time, so client-side filters
 * (the department dropdown) are not limited to the first 500 people.
 */
async function loadAllUsers(filters: UserFilters): Promise<UserPage> {
  const users: AdminUser[] = [];
  let total = 0;
  let offset = 0;

  for (;;) {
    const page = await adminApi.users({ ...filters, limit: USERS_PAGE_SIZE, offset });
    total = page.total;
    users.push(...page.users);
    offset += page.users.length;
    // An empty page means there is nothing left to read; `offset >= total` is the normal
    // exit once every match has been fetched.
    if (page.users.length === 0 || offset >= total) break;
  }

  return { users, total };
}

/** CSV cell: quote when needed, and keep spreadsheet formulas as plain text. */
function csvCell(value: string): string {
  const text = /^[=+\-@]/.test(value) ? `'${value}` : value;
  const needsQuotes = /[",\r\n]/.test(text) || text.trim() !== text;
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

interface HeaderCheckboxProps {
  checked: boolean;
  indeterminate: boolean;
  onChange: (checked: boolean) => void;
}

/** Select-all box: the native `indeterminate` flag is only settable from a ref. */
function HeaderCheckbox({ checked, indeterminate, onChange }: HeaderCheckboxProps) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      className="users-check"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      aria-label="Select every listed account"
    />
  );
}

export function Users() {
  const { user: me } = useAuth();

  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  const [role, setRole] = useState<"" | Role>("");
  const [active, setActive] = useState<ActiveFilter>("all");
  const [department, setDepartment] = useState("");
  const [editor, setEditor] = useState<{ userId: string | null } | null>(null);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);
  /** Accounts the open confirmation is about; `null` keeps the dialog closed. */
  const [confirmDeactivate, setConfirmDeactivate] = useState<number | null>(null);

  useEffect(() => {
    const handle = window.setTimeout(() => setApplied(query.trim()), 300);
    return () => window.clearTimeout(handle);
  }, [query]);

  const users = useAsync(
    () =>
      loadAllUsers({
        query: applied || undefined,
        role: role || undefined,
        active: active === "all" ? undefined : active === "active",
      }),
    [applied, role, active],
  );

  // Filters redefine the list: a selection that is no longer on screen must not act.
  useEffect(() => {
    setSelected(new Set());
  }, [applied, role, active, department]);

  const departments = useMemo(() => {
    const found = new Set<string>();
    for (const person of users.data?.users ?? []) {
      if (person.department) found.add(person.department);
    }
    return [...found].sort((a, b) => a.localeCompare(b));
  }, [users.data]);

  const rows = useMemo(() => {
    return (users.data?.users ?? []).filter((person) => {
      if (department && (person.department ?? "") !== department) return false;
      return true;
    });
  }, [users.data, department]);

  const selectable = useMemo(() => rows.filter((person) => person.id !== me?.id), [rows, me?.id]);
  const selectedRows = useMemo(
    () => rows.filter((person) => selected.has(person.id) && person.id !== me?.id),
    [rows, selected, me?.id],
  );
  const activeTargets = selectedRows.filter((person) => person.isActive);
  const allSelected =
    selectable.length > 0 && selectable.every((person) => selected.has(person.id));
  const someSelected = selectable.some((person) => selected.has(person.id));

  function toggleRow(id: string, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleAll(checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const person of selectable) {
        if (checked) next.add(person.id);
        else next.delete(person.id);
      }
      return next;
    });
  }

  function onChanged(updated: AdminUser) {
    users.setData((previous) => {
      if (!previous) return previous;
      const exists = previous.users.some((person) => person.id === updated.id);
      return {
        ...previous,
        // A newly created account is not in the server's count yet.
        total: exists ? previous.total : previous.total + 1,
        users: exists
          ? previous.users.map((person) => (person.id === updated.id ? updated : person))
          : [updated, ...previous.users],
      };
    });
  }

  function exportCsv() {
    const header = ["Name", "Email", "Department", "Role", "Status", "Last sign in"];
    const body = rows.map((person) => [
      person.name,
      person.email,
      person.department ?? "",
      person.role === "super_admin" ? "Super admin" : "User",
      person.isActive ? "Active" : "Deactivated",
      person.lastLoginAt ?? "",
    ]);

    const csv = [header, ...body].map((cells) => cells.map(csvCell).join(",")).join("\r\n");
    // The BOM keeps Excel from mangling non-ASCII names.
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    // Let the browser start the download before the object URL is released.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);

    showToast(`Exported ${rows.length} ${rows.length === 1 ? "account" : "accounts"}`);
  }

  async function deactivateSelection() {
    const targets = selectedRows.filter((person) => person.isActive);
    if (targets.length === 0) {
      showToast("Selected accounts are already deactivated");
      setConfirmDeactivate(null);
      return;
    }

    setBulkBusy(true);
    setBulkError(null);
    const deactivated: string[] = [];

    try {
      for (const person of targets) {
        await adminApi.deactivateUser(person.id);
        deactivated.push(person.id);
      }
      showToast(
        `Deactivated ${deactivated.length} ${deactivated.length === 1 ? "account" : "accounts"}`,
      );
      setSelected(new Set());
    } catch (cause) {
      // The reload in `finally` drops the rows that did change, so state the progress explicitly.
      setBulkError(
        `Deactivated ${deactivated.length} of ${targets.length} ${
          targets.length === 1 ? "account" : "accounts"
        }; the rest were not changed. ${errorMessage(cause)}`,
      );
      // Show the rows that did change straight away, and drop them from the retry set.
      if (deactivated.length > 0) {
        users.setData((previous) =>
          previous
            ? {
                ...previous,
                users: previous.users.map((person) =>
                  deactivated.includes(person.id) ? { ...person, isActive: false } : person,
                ),
              }
            : previous,
        );
        setSelected((previous) => {
          const next = new Set(previous);
          for (const id of deactivated) next.delete(id);
          return next;
        });
      }
    } finally {
      // The status filter may no longer match the accounts that were changed.
      if (deactivated.length > 0) users.reload();
      setBulkBusy(false);
      setConfirmDeactivate(null);
    }
  }

  const visibleTotal = users.data?.total ?? 0;

  return (
    <>
      <PageHeader
        title="Users & access"
        description="Accounts, roles, departments and direct app grants."
        actions={
          <>
            <Button
              onClick={exportCsv}
              disabled={rows.length === 0}
              title={rows.length === 0 ? "There is nothing to export" : undefined}
            >
              Export CSV
            </Button>
            <Button variant="primary" onClick={() => setEditor({ userId: null })}>
              New user
            </Button>
          </>
        }
      />

      {users.error ? <Notice tone="danger">{users.error}</Notice> : null}

      <section className="admin-card">
        <div className="admin-toolbar">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search by name or email…"
          />

          <select
            value={role}
            onChange={(event) => setRole(event.target.value as "" | Role)}
            aria-label="Filter by role"
          >
            <option value="">All roles</option>
            <option value="user">User</option>
            <option value="super_admin">Super admin</option>
          </select>

          <select
            value={active}
            onChange={(event) => setActive(event.target.value as ActiveFilter)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Deactivated</option>
          </select>

          <select
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            aria-label="Filter by department"
          >
            <option value="">All departments</option>
            {/* Keep the applied value listed even if no current account carries it. */}
            {department && !departments.includes(department) ? (
              <option value={department}>{department}</option>
            ) : null}
            {departments.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </div>

        {bulkError ? <Notice tone="danger">{bulkError}</Notice> : null}

        {selected.size > 0 ? (
          <div className="users-bulkbar" role="group" aria-label="Bulk actions">
            <span className="users-bulkbar__count">
              {selected.size} selected
              {selectedRows.length !== selected.size
                ? ` (${selected.size - selectedRows.length} no longer listed)`
                : ""}
            </span>
            <div className="users-bulkbar__actions">
              <Button
                size="sm"
                variant="danger"
                onClick={() => setConfirmDeactivate(activeTargets.length)}
                disabled={bulkBusy || activeTargets.length === 0}
                title={
                  activeTargets.length === 0
                    ? "Selected accounts are already deactivated"
                    : undefined
                }
              >
                Deactivate selected
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setSelected(new Set())}
                disabled={bulkBusy}
              >
                Clear
              </Button>
            </div>
          </div>
        ) : null}

        {users.loading && !users.data ? (
          <Spinner label="Loading people…" />
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              users.data && users.data.users.length > 0
                ? "No people match those filters"
                : "No accounts yet"
            }
            description={
              users.data && users.data.users.length > 0
                ? "Try a broader search or clear a filter."
                : "Create an account one at a time, or bulk import a CSV."
            }
          />
        ) : (
          <div className="admin-table-wrap" style={{ marginTop: "var(--space-3)" }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="users-check-cell">
                    <HeaderCheckbox
                      checked={allSelected}
                      indeterminate={someSelected && !allSelected}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Person</th>
                  <th>Department</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((person) => (
                  <tr
                    key={person.id}
                    className={selected.has(person.id) ? "users-row--selected" : undefined}
                  >
                    <td className="users-check-cell">
                      <input
                        type="checkbox"
                        className="users-check"
                        checked={selected.has(person.id)}
                        disabled={person.id === me?.id}
                        aria-label={`Select ${person.name}`}
                        title={
                          person.id === me?.id
                            ? "You cannot deactivate your own account"
                            : undefined
                        }
                        onChange={(event) => toggleRow(person.id, event.target.checked)}
                      />
                    </td>
                    <td>
                      <div className="admin-table__name">{person.name}</div>
                      <div className="admin-table__sub admin-mono">{person.email}</div>
                    </td>
                    <td className="admin-muted-cell">{person.department ?? "—"}</td>
                    <td>
                      <RoleBadge role={person.role} />
                    </td>
                    <td>
                      {person.isActive ? (
                        <Badge tone="success">Active</Badge>
                      ) : (
                        <Badge tone="danger">Deactivated</Badge>
                      )}
                    </td>
                    <td
                      className="admin-muted-cell admin-nowrap"
                      title={person.lastLoginAt ?? undefined}
                    >
                      {person.lastLoginAt ? formatRelative(person.lastLoginAt) : "Never"}
                    </td>
                    <td>
                      <div className="admin-table__actions">
                        <Button size="sm" onClick={() => setEditor({ userId: person.id })}>
                          Edit
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <p className="admin-inline-hint" style={{ marginTop: "var(--space-3)" }}>
          Showing {rows.length} of {visibleTotal} {visibleTotal === 1 ? "account" : "accounts"}
          {department ? ` (filtered to ${department})` : ""}.
        </p>
      </section>

      {editor ? (
        <UserEditor
          userId={editor.userId}
          onClose={() => setEditor(null)}
          onChanged={onChanged}
          onDeleted={users.reload}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDeactivate !== null}
        title={`Deactivate ${confirmDeactivate ?? 0} ${
          confirmDeactivate === 1 ? "account" : "accounts"
        }?`}
        description="They are signed out of the desktop client and lose access to every app on the next sync. The accounts and their audit history are kept."
        confirmLabel="Deactivate selected"
        busy={bulkBusy}
        onCancel={() => setConfirmDeactivate(null)}
        onConfirm={() => void deactivateSelection()}
      />
    </>
  );
}
