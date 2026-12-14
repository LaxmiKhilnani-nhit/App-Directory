import { Fragment, useState, type FormEvent } from "react";
import { Badge, Button, EmptyState, Spinner } from "@app-directory/ui";
import { adminApi, type AuditQuery } from "../api/admin";
import { PageHeader, Notice } from "../components/PageHeader";
import { showToast } from "../components/Toast";
import { useAsync } from "../hooks/useAsync";
import { formatDateTime } from "../utils/format";

const PAGE_SIZE = 50;

/** The users endpoint clamps `limit` to 500; that is enough to suggest an actor. */
const ACTOR_SUGGESTION_LIMIT = 500;

interface EntityOption {
  value: string;
  label: string;
}

/**
 * Mirrors the entity types the API writes. Sign-ins are stored as "admin" (the old "auth"
 * option never matched). `update.publish` is stored with the entity type "settings", so the
 * "update" option filters on that action instead of a column value that does not exist.
 */
const ENTITY_OPTIONS: EntityOption[] = [
  { value: "app", label: "app" },
  { value: "group", label: "group" },
  { value: "user", label: "user" },
  { value: "department", label: "department" },
  { value: "settings", label: "settings" },
  { value: "admin", label: "admin (sign-ins)" },
  { value: "update", label: "update (publish)" },
];

function entityLabel(value: string): string {
  return ENTITY_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

/** `update.publish` is stored under entity type "settings", so the preset filters its action. */
const UPDATE_ACTION = "update.publish";

function isoStart(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function isoEnd(value: string): string | undefined {
  if (!value) return undefined;
  const date = new Date(`${value}T23:59:59.999`);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

interface AppliedFilters {
  actor: string;
  entityType: string;
  action: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: AppliedFilters = { actor: "", entityType: "", action: "", from: "", to: "" };

function auditParams(filters: AppliedFilters, limit: number, offset: number): AuditQuery {
  const action = filters.action.trim();
  const updateOnly = filters.entityType === "update";
  return {
    actor: filters.actor.trim() || undefined,
    entityType: updateOnly ? undefined : filters.entityType || undefined,
    // The update preset owns the action: a typed action must never widen the query back to
    // entries the "Entity: update" chip does not describe.
    action: updateOnly ? UPDATE_ACTION : action || undefined,
    from: isoStart(filters.from),
    to: isoEnd(filters.to),
    limit,
    offset,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface DiffRow {
  key: string;
  before: unknown;
  after: unknown;
  changed: boolean;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * A key-level comparison of two payloads. Create and delete rows only have one side, which is
 * compared against an empty object so every key still shows up. `null` means the payloads are
 * not objects and should be printed raw.
 */
function diffRows(before: unknown, after: unknown): DiffRow[] | null {
  const left = before === null || before === undefined ? {} : before;
  const right = after === null || after === undefined ? {} : after;
  if (!isRecord(left) || !isRecord(right)) return null;

  const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  return keys.map((key) => {
    const beforeValue = left[key];
    const afterValue = right[key];
    return {
      key,
      before: beforeValue,
      after: afterValue,
      changed: !sameValue(beforeValue, afterValue),
    };
  });
}

function displayValue(value: unknown): string {
  if (value === undefined) return "—";
  if (value === null) return "null";
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

function Json({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="admin-muted-cell">—</span>;
  return <pre className="admin-json">{JSON.stringify(value, null, 2)}</pre>;
}

/** Before/after rendering: a diff table for object payloads, raw JSON for anything else. */
function PayloadDiff({ before, after }: { before: unknown; after: unknown }) {
  const rows = diffRows(before, after);

  if (!rows) {
    return (
      <div className="admin-form-grid">
        <div className="admin-stack-sm">
          <h4 className="admin-section-title">Before</h4>
          <Json value={before} />
        </div>
        <div className="admin-stack-sm">
          <h4 className="admin-section-title">After</h4>
          <Json value={after} />
        </div>
      </div>
    );
  }

  if (rows.length === 0) {
    return <p className="admin-inline-hint">This entry recorded no values.</p>;
  }

  return (
    <div className="audit-diff">
      <h4 className="admin-section-title">Changes</h4>
      <div className="admin-table-wrap">
        <table className="admin-table audit-diff__table">
          <thead>
            <tr>
              <th scope="col">Key</th>
              <th scope="col">Before</th>
              <th scope="col">After</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr
                key={row.key}
                className={
                  row.changed ? "audit-diff__row audit-diff__row--changed" : "audit-diff__row"
                }
              >
                <td className="admin-mono audit-diff__key">{row.key}</td>
                <td className="audit-diff__value">{displayValue(row.before)}</td>
                <td className="audit-diff__value">{displayValue(row.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function csvCell(value: string): string {
  // Quote when needed, and keep spreadsheet formulas as plain text.
  const text = /^[=+\-@]/.test(value) ? `'${value}` : value;
  const needsQuotes = /[",\r\n]/.test(text) || text.trim() !== text;
  return needsQuotes ? `"${text.replace(/"/g, '""')}"` : text;
}

export function Audit() {
  const [draft, setDraft] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [offset, setOffset] = useState(0);
  const [expanded, setExpanded] = useState<string | null>(null);

  const audit = useAsync(
    () => adminApi.audit(auditParams(applied, PAGE_SIZE, offset)),
    [applied, offset],
  );

  // Actor suggestions are a convenience: a failed load simply leaves the datalist empty.
  const people = useAsync(() => adminApi.users({ limit: ACTOR_SUGGESTION_LIMIT }), []);
  const suggestions = people.data?.users ?? [];

  function apply(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
    setExpanded(null);
    setApplied(draft);
  }

  function reset() {
    setDraft(EMPTY_FILTERS);
    setApplied(EMPTY_FILTERS);
    setOffset(0);
    setExpanded(null);
  }

  /** Clearing one chip drops that filter and re-runs the query with the rest in place. */
  function clearFilter(key: keyof AppliedFilters) {
    setDraft((previous) => ({ ...previous, [key]: "" }));
    setApplied((previous) => ({ ...previous, [key]: "" }));
    setOffset(0);
    setExpanded(null);
  }

  /** The update preset replaces the action field while it is selected. */
  const updatePreset = draft.entityType === "update";

  const chips: Array<{ key: keyof AppliedFilters; label: string }> = [];
  if (applied.actor.trim()) chips.push({ key: "actor", label: `Actor: ${applied.actor.trim()}` });
  if (applied.entityType) {
    chips.push({ key: "entityType", label: `Entity: ${entityLabel(applied.entityType)}` });
  }
  // The update preset fixes the action, so a stale typed value must not claim its own chip.
  if (applied.action.trim() && applied.entityType !== "update") {
    chips.push({ key: "action", label: `Action: ${applied.action.trim()}` });
  }
  if (applied.from) chips.push({ key: "from", label: `From: ${applied.from}` });
  if (applied.to) chips.push({ key: "to", label: `To: ${applied.to}` });

  const total = audit.data?.total ?? 0;
  const entries = audit.data?.entries ?? [];
  const start = entries.length > 0 ? offset + 1 : 0;
  const end = offset + entries.length;

  function exportCsv() {
    const header = ["When", "Actor", "Action", "Entity", "Entity ID", "Before", "After"];
    const body = entries.map((entry) => [
      entry.createdAt,
      entry.actorEmail ?? "system",
      entry.action,
      entry.entityType,
      entry.entityId ?? "",
      entry.before === null || entry.before === undefined ? "" : JSON.stringify(entry.before),
      entry.after === null || entry.after === undefined ? "" : JSON.stringify(entry.after),
    ]);

    const csv = [header, ...body].map((cells) => cells.map(csvCell).join(",")).join("\r\n");
    // The BOM keeps Excel from mangling non-ASCII values.
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `audit-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.append(link);
    link.click();
    link.remove();
    // Let the browser start the download before the object URL is released.
    window.setTimeout(() => URL.revokeObjectURL(url), 0);

    showToast(`Exported ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`);
  }

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every admin change, with the acting account, the entity and before/after values."
        actions={
          <Button
            onClick={exportCsv}
            disabled={entries.length === 0}
            title={entries.length === 0 ? "There is nothing to export" : undefined}
          >
            Export CSV
          </Button>
        }
      />

      {audit.error ? <Notice tone="danger">{audit.error}</Notice> : null}

      <section className="admin-card">
        <form className="admin-filters" onSubmit={apply}>
          <div className="admin-field">
            <label htmlFor="audit-actor">Actor</label>
            <input
              id="audit-actor"
              list="audit-actor-options"
              value={draft.actor}
              onChange={(event) => setDraft({ ...draft, actor: event.target.value })}
              placeholder="email or user id"
            />
            <datalist id="audit-actor-options">
              {suggestions.map((person) => (
                <option key={person.id} value={person.email}>
                  {person.name}
                </option>
              ))}
            </datalist>
          </div>

          <div className="admin-field">
            <label htmlFor="audit-entity">Entity type</label>
            <select
              id="audit-entity"
              value={draft.entityType}
              onChange={(event) => setDraft({ ...draft, entityType: event.target.value })}
            >
              <option value="">All entities</option>
              {ENTITY_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="admin-field audit-action">
            <label htmlFor="audit-action">Action</label>
            <input
              id="audit-action"
              value={updatePreset ? UPDATE_ACTION : draft.action}
              onChange={(event) => setDraft({ ...draft, action: event.target.value })}
              placeholder="app.update"
              disabled={updatePreset}
              title={
                updatePreset
                  ? "The update preset filters on update.publish; clear the entity preset to type an action."
                  : undefined
              }
            />
            {updatePreset ? (
              <span className="admin-field__hint">
                Fixed by the update preset. Clear “Entity type” to type another action.
              </span>
            ) : null}
          </div>

          <div className="admin-field">
            <label htmlFor="audit-from">From</label>
            <input
              id="audit-from"
              type="date"
              value={draft.from}
              onChange={(event) => setDraft({ ...draft, from: event.target.value })}
            />
          </div>

          <div className="admin-field">
            <label htmlFor="audit-to">To</label>
            <input
              id="audit-to"
              type="date"
              value={draft.to}
              onChange={(event) => setDraft({ ...draft, to: event.target.value })}
            />
          </div>

          <div className="admin-actions">
            <Button type="submit" variant="primary">
              Apply
            </Button>
            <Button type="button" variant="ghost" onClick={reset}>
              Reset
            </Button>
          </div>
        </form>

        {chips.length > 0 ? (
          <div className="audit-chips">
            <span className="audit-chips__label">Active filters</span>
            <div className="admin-chiprow">
              {chips.map((chip) => (
                <span key={chip.key} className="admin-chip">
                  {chip.label}
                  <button
                    type="button"
                    onClick={() => clearFilter(chip.key)}
                    aria-label={`Clear ${chip.label}`}
                    title={`Clear ${chip.label}`}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {audit.loading && !audit.data ? (
          <Spinner label="Loading audit entries…" />
        ) : entries.length === 0 ? (
          <EmptyState
            title="No audit entries match"
            description="Admin mutations are recorded automatically. Try a wider date range."
          />
        ) : (
          <>
            <div className="admin-table-wrap" style={{ marginTop: "var(--space-3)" }}>
              <table className="admin-table">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Entity</th>
                    <th aria-label="Details" />
                  </tr>
                </thead>
                <tbody>
                  {entries.map((entry) => {
                    const key = String(entry.id);
                    const open = expanded === key;
                    return (
                      <Fragment key={key}>
                        <tr>
                          <td className="admin-muted-cell admin-nowrap" title={entry.createdAt}>
                            {formatDateTime(entry.createdAt)}
                          </td>
                          <td>{entry.actorEmail ?? "system"}</td>
                          <td>
                            <Badge tone="accent">{entry.action}</Badge>
                          </td>
                          <td className="admin-muted-cell">
                            {entry.entityType}
                            {entry.entityId ? (
                              <span className="admin-mono"> · {entry.entityId.slice(0, 8)}</span>
                            ) : null}
                          </td>
                          <td>
                            <div className="admin-table__actions">
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setExpanded(open ? null : key)}
                                aria-expanded={open}
                              >
                                {open ? "Hide" : "Details"}
                              </Button>
                            </div>
                          </td>
                        </tr>
                        {open ? (
                          <tr>
                            <td colSpan={5}>
                              <PayloadDiff before={entry.before} after={entry.after} />
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="admin-pagination" style={{ marginTop: "var(--space-3)" }}>
              <span>
                {start}–{end} of {total}
              </span>
              <div className="admin-actions">
                <Button
                  size="sm"
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  disabled={offset === 0}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                  disabled={end >= total}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </section>
    </>
  );
}
