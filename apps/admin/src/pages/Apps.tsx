import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, EmptyState, SearchInput, Spinner } from "@app-directory/ui";
import type { AdminApp } from "@app-directory/types";
import { adminApi } from "../api/admin";
import { errorMessage } from "../api/errors";
import { AppEditor } from "../components/AppEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { PageHeader, Notice } from "../components/PageHeader";
import { showToast } from "../components/Toast";
import { useAsync } from "../hooks/useAsync";
import { useIconUrl } from "../hooks/useIconUrl";
import { fallbackColor, initials } from "../utils/format";

const PAGE_SIZE = 20;

type StatusFilter = "all" | "enabled" | "disabled";
type SortKey = "name" | "category" | "status" | "sortOrder";
type SortDirection = "asc" | "desc";

function AppThumb({ app }: { app: AdminApp }) {
  const url = useIconUrl(app.id, app.iconEtag);

  if (url) {
    return <img className="admin-thumb" src={url} alt="" />;
  }

  return (
    <span
      className="admin-thumb admin-thumb--letter"
      style={{ background: app.color ?? fallbackColor(app.name) }}
      aria-hidden="true"
    >
      {initials(app.name)}
    </span>
  );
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
      className="apps-check"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      aria-label="Select every app on this page"
    />
  );
}

export function Apps() {
  const apps = useAsync(() => adminApi.apps(), []);
  const departments = useAsync(() => adminApi.departments(), []);

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [category, setCategory] = useState("");
  const [department, setDepartment] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; direction: SortDirection }>({
    key: "sortOrder",
    direction: "asc",
  });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  /** Which bulk enable/disable run is in flight, so its button can say "Working…". */
  const [bulkWorking, setBulkWorking] = useState<"enable" | "disable" | null>(null);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editor, setEditor] = useState<{ app: AdminApp | null } | null>(null);

  // Filters redefine the list: restart paging and drop selections that are no longer in view.
  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [query, status, category, department]);

  // Re-sorting keeps the selection, but the first page is where a new order starts.
  useEffect(() => {
    setPage(1);
  }, [sort.key, sort.direction]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (apps.data ?? []).filter((app) => {
      if (status === "enabled" && !app.isEnabled) return false;
      if (status === "disabled" && app.isEnabled) return false;
      if (category && (app.category ?? "") !== category) return false;
      if (department && !app.departmentIds.includes(department)) return false;
      if (!needle) return true;
      return [app.name, app.url, app.category ?? "", app.description ?? ""].some((value) =>
        value.toLowerCase().includes(needle),
      );
    });
  }, [apps.data, query, status, category, department]);

  const sorted = useMemo(() => {
    const factor = sort.direction === "asc" ? 1 : -1;

    function compare(a: AdminApp, b: AdminApp): number {
      switch (sort.key) {
        case "name":
          return a.name.localeCompare(b.name);
        case "category":
          return (a.category ?? "").localeCompare(b.category ?? "");
        case "status":
          // Ascending lists enabled apps first.
          if (a.isEnabled === b.isEnabled) return 0;
          return a.isEnabled ? -1 : 1;
        case "sortOrder":
          return a.sortOrder - b.sortOrder;
      }
    }

    return [...filtered].sort((a, b) => compare(a, b) * factor || a.name.localeCompare(b.name));
  }, [filtered, sort]);

  const categories = useMemo(() => {
    const found = new Set<string>();
    for (const app of apps.data ?? []) if (app.category) found.add(app.category);
    return [...found].sort((a, b) => a.localeCompare(b));
  }, [apps.data]);

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * PAGE_SIZE;
  const pageRows = sorted.slice(pageStart, pageStart + PAGE_SIZE);

  const pageIds = pageRows.map((app) => app.id);
  const selectedOnPage = pageIds.filter((id) => selected.has(id)).length;
  const allOnPageSelected = pageIds.length > 0 && selectedOnPage === pageIds.length;

  const selectedApps = useMemo(
    () => (apps.data ?? []).filter((app) => selected.has(app.id)),
    [apps.data, selected],
  );

  function toggleSort(key: SortKey) {
    setSort((previous) =>
      previous.key === key
        ? { key, direction: previous.direction === "asc" ? "desc" : "asc" }
        : { key, direction: "asc" },
    );
  }

  function toggleRow(id: string, checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function togglePage(checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of pageIds) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  /** Patch the flat list in place — AppEditor's `onChanged` relies on the same shape. */
  function patchApps(updated: AdminApp[]) {
    if (updated.length === 0) return;
    const byId = new Map(updated.map((app) => [app.id, app]));
    apps.setData((previous) => (previous ?? []).map((app) => byId.get(app.id) ?? app));
  }

  function onChanged(updated: AdminApp | null) {
    if (!updated) {
      const deletedId = editor?.app?.id;
      if (deletedId) {
        apps.setData((apps.data ?? []).filter((app) => app.id !== deletedId));
        setSelected((previous) => {
          if (!previous.has(deletedId)) return previous;
          const next = new Set(previous);
          next.delete(deletedId);
          return next;
        });
      }
      return;
    }

    apps.setData(
      (apps.data ?? []).some((app) => app.id === updated.id)
        ? (apps.data ?? []).map((app) => (app.id === updated.id ? updated : app))
        : [...(apps.data ?? []), updated],
    );
  }

  async function setEnabledForSelection(isEnabled: boolean) {
    const targets = selectedApps.filter((app) => app.isEnabled !== isEnabled);

    if (targets.length === 0) {
      showToast(`Selected apps are already ${isEnabled ? "enabled" : "disabled"}`);
      return;
    }

    setBulkBusy(true);
    setBulkWorking(isEnabled ? "enable" : "disable");
    setBulkError(null);
    const updated: AdminApp[] = [];
    try {
      for (const app of targets) {
        updated.push(await adminApi.updateApp(app.id, { isEnabled }));
      }
      showToast(
        `${isEnabled ? "Enabled" : "Disabled"} ${updated.length} ${
          updated.length === 1 ? "app" : "apps"
        }`,
      );
    } catch (cause) {
      // Say what did change, because the rows that succeeded are already patched in.
      setBulkError(
        updated.length > 0
          ? `Changed ${updated.length} of ${targets.length} apps; the rest were not changed. ${errorMessage(
              cause,
            )}`
          : errorMessage(cause),
      );
    } finally {
      // Keep the rows that did change in sync even when a later call in the batch fails.
      patchApps(updated);
      setBulkBusy(false);
      setBulkWorking(null);
    }
  }

  async function deleteSelection() {
    if (selectedApps.length === 0) return;

    setBulkBusy(true);
    setBulkError(null);
    const deletedIds: string[] = [];

    try {
      for (const app of selectedApps) {
        await adminApi.deleteApp(app.id);
        deletedIds.push(app.id);
      }
      showToast(`Deleted ${deletedIds.length} app${deletedIds.length === 1 ? "" : "s"}`);
      setSelected(new Set());
    } catch (cause) {
      setBulkError(errorMessage(cause));
      // Keep only the apps that were not deleted, so a retry is safe.
      setSelected((previous) => {
        const next = new Set(previous);
        for (const id of deletedIds) next.delete(id);
        return next;
      });
    } finally {
      if (deletedIds.length > 0) {
        apps.setData((previous) => (previous ?? []).filter((app) => !deletedIds.includes(app.id)));
      }
      setBulkBusy(false);
      setConfirmDelete(false);
    }
  }

  const sortIndicator = (key: SortKey) =>
    sort.key === key ? (sort.direction === "asc" ? "▲" : "▼") : "↕";

  function headerProps(key: SortKey) {
    const active = sort.key === key;
    return {
      "aria-sort": (active ? (sort.direction === "asc" ? "ascending" : "descending") : "none") as
        "ascending" | "descending" | "none",
    };
  }

  return (
    <>
      <PageHeader
        title="Applications"
        description="Tiles that appear in the desktop client. The server decides who can see each one."
        actions={
          <Button variant="primary" onClick={() => setEditor({ app: null })}>
            New app
          </Button>
        }
      />

      {apps.error ? <Notice tone="danger">{apps.error}</Notice> : null}
      {departments.error ? <Notice tone="danger">{departments.error}</Notice> : null}

      <section className="admin-card">
        <div className="admin-toolbar">
          <SearchInput
            value={query}
            onValueChange={setQuery}
            placeholder="Search by name, URL or category…"
          />

          <select
            value={status}
            onChange={(event) => setStatus(event.target.value as StatusFilter)}
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="enabled">Enabled</option>
            <option value="disabled">Disabled</option>
          </select>

          <select
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            aria-label="Filter by category"
          >
            <option value="">All categories</option>
            {categories.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>

          <select
            value={department}
            onChange={(event) => setDepartment(event.target.value)}
            aria-label="Filter by department"
          >
            <option value="">All departments</option>
            {(departments.data ?? []).map((value) => (
              <option key={value.id} value={value.id}>
                {value.name}
              </option>
            ))}
          </select>
        </div>

        {bulkError ? <Notice tone="danger">{bulkError}</Notice> : null}

        {selected.size > 0 ? (
          <div className="apps-bulkbar" role="group" aria-label="Bulk actions" aria-busy={bulkBusy}>
            <span className="apps-bulkbar__count">
              {selected.size} selected
              {selectedApps.length !== selected.size
                ? ` (${selected.size - selectedApps.length} no longer listed)`
                : ""}
            </span>
            <div className="apps-bulkbar__actions">
              <Button
                size="sm"
                onClick={() => void setEnabledForSelection(true)}
                disabled={bulkBusy}
              >
                {bulkWorking === "enable" ? "Working…" : "Enable"}
              </Button>
              <Button
                size="sm"
                onClick={() => void setEnabledForSelection(false)}
                disabled={bulkBusy}
              >
                {bulkWorking === "disable" ? "Working…" : "Disable"}
              </Button>
              <Button
                size="sm"
                variant="danger"
                onClick={() => setConfirmDelete(true)}
                disabled={bulkBusy}
              >
                Delete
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

        {apps.loading && !apps.data ? (
          <Spinner label="Loading apps…" />
        ) : sorted.length === 0 ? (
          <EmptyState
            title={
              apps.data && apps.data.length > 0 ? "No apps match those filters" : "No apps yet"
            }
            description={
              apps.data && apps.data.length > 0
                ? "Clear the search or pick a different category or department."
                : "Add the first tile, then grant it to departments or individual people."
            }
          />
        ) : (
          <div className="admin-table-wrap" style={{ marginTop: "var(--space-3)" }}>
            <table className="admin-table">
              <thead>
                <tr>
                  <th className="apps-check-cell">
                    <HeaderCheckbox
                      checked={allOnPageSelected}
                      indeterminate={selectedOnPage > 0 && !allOnPageSelected}
                      onChange={togglePage}
                    />
                  </th>
                  <th {...headerProps("name")}>
                    <button
                      type="button"
                      className={`apps-sort${sort.key === "name" ? " apps-sort--active" : ""}`}
                      onClick={() => toggleSort("name")}
                    >
                      Application
                      <span className="apps-sort__arrow" aria-hidden="true">
                        {sortIndicator("name")}
                      </span>
                    </button>
                  </th>
                  <th>URL</th>
                  <th {...headerProps("category")}>
                    <button
                      type="button"
                      className={`apps-sort${sort.key === "category" ? " apps-sort--active" : ""}`}
                      onClick={() => toggleSort("category")}
                    >
                      Category
                      <span className="apps-sort__arrow" aria-hidden="true">
                        {sortIndicator("category")}
                      </span>
                    </button>
                  </th>
                  <th {...headerProps("status")}>
                    <button
                      type="button"
                      className={`apps-sort${sort.key === "status" ? " apps-sort--active" : ""}`}
                      onClick={() => toggleSort("status")}
                    >
                      Status
                      <span className="apps-sort__arrow" aria-hidden="true">
                        {sortIndicator("status")}
                      </span>
                    </button>
                  </th>
                  <th {...headerProps("sortOrder")}>
                    <button
                      type="button"
                      className={`apps-sort${sort.key === "sortOrder" ? " apps-sort--active" : ""}`}
                      onClick={() => toggleSort("sortOrder")}
                    >
                      Sort
                      <span className="apps-sort__arrow" aria-hidden="true">
                        {sortIndicator("sortOrder")}
                      </span>
                    </button>
                  </th>
                  <th>People</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {pageRows.map((app) => (
                  <tr
                    key={app.id}
                    className={selected.has(app.id) ? "apps-row--selected" : undefined}
                  >
                    <td className="apps-check-cell">
                      <input
                        type="checkbox"
                        className="apps-check"
                        checked={selected.has(app.id)}
                        onChange={(event) => toggleRow(app.id, event.target.checked)}
                        aria-label={`Select ${app.name}`}
                      />
                    </td>
                    <td>
                      <div className="admin-table__primary">
                        <AppThumb app={app} />
                        <div className="admin-table__name">{app.name}</div>
                      </div>
                    </td>
                    <td>
                      <div className="apps-url admin-muted-cell" title={app.url}>
                        {app.url}
                      </div>
                    </td>
                    <td className="admin-muted-cell">{app.category ?? "—"}</td>
                    <td>
                      {app.isEnabled ? (
                        <Badge tone="success">Enabled</Badge>
                      ) : (
                        <Badge tone="neutral">Disabled</Badge>
                      )}
                    </td>
                    <td className="admin-mono admin-muted-cell">{app.sortOrder}</td>
                    <td className="admin-nowrap">{app.userIds.length}</td>
                    <td>
                      <div className="admin-table__actions">
                        <Button size="sm" onClick={() => setEditor({ app })}>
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

        {apps.data && sorted.length > 0 ? (
          <div className="apps-pagination">
            <span className="apps-pagination__range">
              {pageStart + 1}–{Math.min(pageStart + PAGE_SIZE, sorted.length)} of {sorted.length}
            </span>
            <div className="apps-pagination__actions">
              <Button
                size="sm"
                onClick={() => setPage(currentPage - 1)}
                disabled={currentPage <= 1}
              >
                Previous
              </Button>
              <span className="apps-pagination__page">
                Page {currentPage} of {pageCount}
              </span>
              <Button
                size="sm"
                onClick={() => setPage(currentPage + 1)}
                disabled={currentPage >= pageCount}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {editor ? (
        <AppEditor app={editor.app} onClose={() => setEditor(null)} onChanged={onChanged} />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${selectedApps.length} app${selectedApps.length === 1 ? "" : "s"}?`}
        description="The selected tiles disappear from every client on the next sync. Grants and audit history are kept, but the apps themselves are removed one by one."
        confirmLabel="Delete selected"
        busy={bulkBusy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => void deleteSelection()}
      />
    </>
  );
}
