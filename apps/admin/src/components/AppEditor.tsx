import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import { Button, SearchInput, Spinner, Tile } from "@app-directory/ui";
import type { AdminApp, AdminUser, AppTile, Department } from "@app-directory/types";
import { adminApi, type AppInput } from "../api/admin";
import { errorMessage } from "../api/errors";
import { useAuth } from "../auth";
import { ConfirmDialog } from "./ConfirmDialog";
import { Drawer } from "./Drawer";
import { CheckboxField, TextAreaField, TextField } from "./Form";
import { Notice } from "./PageHeader";
import { showToast } from "./Toast";
import { useAsync } from "../hooks/useAsync";
import { forgetIcon, useIconUrl } from "../hooks/useIconUrl";
import { loadAllUsers } from "../utils/loadUsers";

interface AppEditorProps {
  app: AdminApp | null;
  onClose: () => void;
  onChanged: (app: AdminApp | null) => void;
}

type Tab = "details" | "access";

/** The icon endpoints accept images only; the picker and drag & drop share this list. */
const ICON_ACCEPT =
  "image/png,image/jpeg,image/x-icon,image/vnd.microsoft.icon,image/gif,image/webp,image/svg+xml";
const ICON_TYPES = new Set(ICON_ACCEPT.split(","));
const ICON_EXTENSIONS = /\.(png|jpe?g|gif|webp|svg|ico)$/i;
const ICON_MAX_BYTES = 512 * 1024;
const CATEGORY_LIST_ID = "editor-category-options";

/** Neutral placeholder for an app that has no name or icon yet. */
function GridGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="11" y="3" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="3" y="11" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
      <rect x="11" y="11" width="6" height="6" rx="1.2" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

/** Stand-in for an icon thumbnail that has nothing to show. */
function ImageGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <rect x="2.75" y="4" width="14.5" height="12" rx="2" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="7.25" cy="8.25" r="1.35" stroke="currentColor" strokeWidth="1.2" />
      <path
        d="M4 14.25l3.6-3.6 2.4 2.4L12.5 10l3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AppEditor({ app, onClose, onChanged }: AppEditorProps) {
  const { user } = useAuth();
  const isSuper = user?.role === "super_admin";

  const [current, setCurrent] = useState<AdminApp | null>(app);
  const [tab, setTab] = useState<Tab>("details");

  const [name, setName] = useState(app?.name ?? "");
  const [url, setUrl] = useState(app?.url ?? "");
  const [description, setDescription] = useState(app?.description ?? "");
  const [category, setCategory] = useState(app?.category ?? "");
  const [color, setColor] = useState(app?.color ?? "#2F6FED");
  const [sortOrder, setSortOrder] = useState(String(app?.sortOrder ?? 100));
  const [isEnabled, setIsEnabled] = useState(app?.isEnabled ?? true);
  const [offlineVisible, setOfflineVisible] = useState(app?.offlineVisible ?? true);

  const [selectedDepartments, setSelectedDepartments] = useState<Set<string>>(
    () => new Set(app?.departmentIds ?? []),
  );
  const [selectedUsers, setSelectedUsers] = useState<Set<string>>(
    () => new Set(app?.userIds ?? []),
  );
  const [userQuery, setUserQuery] = useState("");

  const [busy, setBusy] = useState(false);
  const [accessBusy, setAccessBusy] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);
  const [iconPreview, setIconPreview] = useState<string | null>(null);
  const [draggingIcon, setDraggingIcon] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const iconPreviewRef = useRef<string | null>(null);
  const currentRef = useRef<AdminApp | null>(app);
  /** Set once a create succeeds: the page was never told this app's id. */
  const createdHereRef = useRef(false);
  /** Set synchronously when the drawer closes, before the passive unmount cleanup runs. */
  const closedRef = useRef(false);
  /** Set when a delete starts: an icon or grant response must not put the app back. */
  const removedRef = useRef(false);
  const mountedRef = useRef(true);

  const departments = useAsync(() => adminApi.departments(), []);
  const users = useAsync(
    () => (isSuper ? loadAllUsers() : Promise.resolve(null)),
    [isSuper],
  );
  // Read-only: the editor needs the existing categories for its suggestions.
  const existingApps = useAsync(() => adminApi.apps(), []);
  // Read-only: effective access also needs the group list; only plain groups need members.
  const groups = useAsync(() => adminApi.groups(), []);
  const grantedGroups = useMemo(
    () => (groups.data ?? []).filter((item) => current?.groupIds.includes(item.id)),
    [current?.groupIds, groups.data],
  );
  // The server retires All Users grants and derives auto-department membership from the
  // directory, so an explicit member list is only meaningful for plain groups.
  const plainGroupKey = grantedGroups
    .filter((item) => !item.isAllUsers && !item.autoDepartment)
    .map((item) => item.id)
    .sort()
    .join(",");
  const groupDetails = useAsync(
    () =>
      plainGroupKey
        ? Promise.all(plainGroupKey.split(",").map((id) => adminApi.group(id)))
        : Promise.resolve([]),
    [plainGroupKey],
  );

  const iconUrl = useIconUrl(current?.id, current?.iconEtag);
  const storedIcon = iconPreview ?? iconUrl;

  const userName = (id: string) =>
    users.data?.users.find((person) => person.id === id)?.name ?? id.slice(0, 8);

  const grantedDepartments = useMemo(
    () => (departments.data ?? []).filter((item) => current?.departmentIds.includes(item.id)),
    [current?.departmentIds, departments.data],
  );

  /**
   * Read-only union: direct grants, everyone in a granted department, members of plain
   * groups and everyone in an auto-department group. All Users grants are retired server
   * side, so they add nobody.
   */
  const effectiveCount = useMemo(() => {
    if (!current) return 0;
    const people = new Set(current.userIds);

    // Department grants and auto-department groups both match people by department name.
    const departmentNames = new Set(grantedDepartments.map((item) => item.name));
    for (const group of grantedGroups) {
      if (group.autoDepartment) departmentNames.add(group.autoDepartment);
    }
    for (const person of users.data?.users ?? []) {
      if (person.department && departmentNames.has(person.department)) people.add(person.id);
    }

    // Explicit membership, fetched only for plain groups.
    for (const detail of groupDetails.data ?? []) {
      for (const id of detail.userIds) people.add(id);
    }
    return people.size;
  }, [current, grantedDepartments, grantedGroups, groupDetails.data, users.data]);

  const effectiveLoading =
    groups.loading || groupDetails.loading || departments.loading || users.loading;
  const effectiveError = groups.error ?? groupDetails.error ?? departments.error ?? users.error;

  /** Swap the object URL behind the local icon preview, revoking the previous one. */
  function replaceIconPreview(url: string | null) {
    if (iconPreviewRef.current && iconPreviewRef.current !== url) {
      URL.revokeObjectURL(iconPreviewRef.current);
    }
    iconPreviewRef.current = url;
    setIconPreview(url);
  }

  // A file dropped anywhere outside the icon zone would otherwise send the browser to it,
  // throwing away the drawer. Swallow drags for as long as the editor is mounted; the drop
  // zone runs its own handler first and still receives the file.
  useEffect(() => {
    function swallowDrag(event: Event) {
      event.preventDefault();
      if (event.type === "drop") {
        dragDepth.current = 0;
        setDraggingIcon(false);
      }
    }
    window.addEventListener("dragover", swallowDrag);
    window.addEventListener("drop", swallowDrag);
    return () => {
      window.removeEventListener("dragover", swallowDrag);
      window.removeEventListener("drop", swallowDrag);
    };
  }, []);

  // A drawer can close mid-upload; never leave an object URL behind.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (iconPreviewRef.current) URL.revokeObjectURL(iconPreviewRef.current);
    };
  }, []);

  const categoryOptions = useMemo(() => {
    const found = new Set<string>();
    for (const item of existingApps.data ?? []) {
      const value = item.category?.trim();
      if (value) found.add(value);
    }
    const own = current?.category?.trim();
    if (own) found.add(own);
    return [...found].sort((a, b) => a.localeCompare(b));
  }, [existingApps.data, current?.category]);

  /**
   * Adopt the server's copy of the app, which carries the authoritative grant lists.
   *
   * A newly created app is held back from the page until the drawer closes: the page
   * identifies a deletion from `editor?.app?.id`, which stays null for a drawer opened
   * with "New app", so announcing the create would leave a stale row if it is deleted
   * in the same session.
   */
  function applyUpdatedApp(updated: AdminApp) {
    // A delete is under way (or done): its response is the truth, so drop this one.
    if (removedRef.current) return;
    currentRef.current = updated;
    setCurrent(updated);
    setSelectedDepartments(new Set(updated.departmentIds));
    setSelectedUsers(new Set(updated.userIds));
    if (!createdHereRef.current) onChanged(updated);
  }

  /** Hand a created app to the list once, on the way out of the drawer. */
  function closeEditor() {
    // Synchronous: a create response can land before the passive unmount cleanup runs.
    closedRef.current = true;
    if (createdHereRef.current) {
      createdHereRef.current = false;
      const created = currentRef.current;
      // A delete in flight owns the outcome: hand nothing to the list.
      if (created && !removedRef.current) onChanged(created);
    }
    onClose();
  }

  /** Confirm briefly, then return to the list the editor was opened from. */
  function savedAndClose(message: string) {
    showToast(message);
    window.setTimeout(closeEditor, 200);
  }

  async function saveDetails() {
    setBusy(true);
    setError(null);
    setNotice(null);

    const payload: AppInput = {
      name: name.trim(),
      url: url.trim(),
      description: description.trim() ? description.trim() : null,
      category: category.trim() ? category.trim() : null,
      color: color.trim() ? color.trim() : null,
      sortOrder: Number(sortOrder) || 0,
      isEnabled,
      offlineVisible,
    };

    const creating = !current;
    try {
      const saved = creating
        ? await adminApi.createApp(payload)
        : await adminApi.updateApp(current!.id, payload);

      // A create can resolve after the drawer started closing: hand the new app to the
      // list straight away, because `closeEditor` has already run and will not flush it.
      if (creating && (closedRef.current || !mountedRef.current)) {
        onChanged(saved);
        return;
      }

      if (creating) createdHereRef.current = true;
      applyUpdatedApp(saved);

      if (creating) {
        // Stay open so grants can be set straight after creation.
        setTab("access");
        setNotice("App created. Choose who can see it — access changes save as you make them.");
        showToast("App created");
      } else {
        savedAndClose("Saved");
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  function isIconFile(file: File): boolean {
    const type = file.type.toLowerCase();
    if (ICON_TYPES.has(type)) return true;
    // Windows reports an empty type for .ico files (and sometimes for other images).
    return type === "" && ICON_EXTENSIONS.test(file.name);
  }

  /** Pick a dropped or chosen image, then show it locally while it uploads. */
  async function uploadIcon(file: File) {
    if (!current) return;

    setIconBusy(true);
    setError(null);
    setNotice(null);
    replaceIconPreview(URL.createObjectURL(file));

    try {
      const updated = await adminApi.uploadIcon(current.id, file);
      forgetIcon(updated.id);
      applyUpdatedApp(updated);
      setNotice("Icon updated.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      // Success shows the stored icon; failure falls back to the previous one.
      replaceIconPreview(null);
      setIconBusy(false);
    }
  }

  function acceptIconFile(file: File | null) {
    if (!file) return;
    if (file.size > ICON_MAX_BYTES) {
      setError("That image is larger than 512 KB. Use a smaller file.");
      return;
    }
    if (!isIconFile(file)) {
      setError("That file is not an image. Use a PNG, JPEG, GIF, WebP, SVG or ICO file.");
      return;
    }
    void uploadIcon(file);
  }

  const iconDropReady = Boolean(current) && !iconBusy;

  function onIconDragEnter(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (!iconDropReady) return;
    dragDepth.current += 1;
    setDraggingIcon(true);
  }

  function onIconDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = iconDropReady ? "copy" : "none";
  }

  function onIconDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!iconDropReady) return;
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDraggingIcon(false);
  }

  function onIconDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingIcon(false);
    if (!iconDropReady) return;
    acceptIconFile(event.dataTransfer.files[0] ?? null);
  }

  async function refetchIcon() {
    if (!current) return;
    setIconBusy(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await adminApi.refetchIcon(current.id);
      forgetIcon(updated.id);
      applyUpdatedApp(updated);
      setNotice("Favicon fetched from the app's site.");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setIconBusy(false);
    }
  }

  /** Ruling R6: direct grants save as they are added or removed, like department grants. */
  async function saveUserGrants(next: Set<string>) {
    if (!current) return;
    const previous = selectedUsers;

    setSelectedUsers(next);
    setAccessBusy(true);
    setError(null);
    setNotice(null);

    try {
      const updated = await adminApi.setAppUsers(current.id, [...next]);
      applyUpdatedApp(updated);
      showToast("Saved");
    } catch (cause) {
      setSelectedUsers(previous);
      setError(errorMessage(cause));
    } finally {
      setAccessBusy(false);
    }
  }

  function updateUserGrant(userId: string, granted: boolean) {
    if (!current || accessBusy) return;
    const next = new Set(selectedUsers);
    if (granted) next.add(userId);
    else next.delete(userId);
    void saveUserGrants(next);
  }

  async function saveDepartments(next: Set<string>) {
    if (!current) return;
    const previous = selectedDepartments;

    setSelectedDepartments(next);
    setAccessBusy(true);
    setError(null);
    setNotice(null);

    try {
      const updated = await adminApi.setAppDepartments(current.id, [...next]);
      applyUpdatedApp(updated);
      showToast("Saved");
    } catch (cause) {
      setSelectedDepartments(previous);
      setError(errorMessage(cause));
    } finally {
      setAccessBusy(false);
    }
  }

  function updateDepartmentGrant(departmentId: string, granted: boolean) {
    if (!current || accessBusy) return;
    const next = new Set(selectedDepartments);
    if (granted) next.add(departmentId);
    else next.delete(departmentId);
    void saveDepartments(next);
  }

  async function remove() {
    if (!current) return;
    closedRef.current = true;
    // Refuse any icon or grant response that is still in flight: its app no longer exists.
    removedRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await adminApi.deleteApp(current.id);
      // An app created in this drawer never reached the list, so there is no row to
      // remove; drop the pending hand-off and leave the editor's own state behind.
      createdHereRef.current = false;
      onChanged(null);
      onClose();
    } catch (cause) {
      // The delete failed, so the app is still live and later responses are valid again.
      removedRef.current = false;
      setError(errorMessage(cause));
      setBusy(false);
      setConfirmDelete(false);
    }
  }

  const trimmedName = name.trim();
  const hasTile = trimmedName.length > 0 || Boolean(storedIcon);

  const preview: AppTile = {
    id: current?.id ?? "preview",
    name: trimmedName || "New app",
    url: url.trim(),
    description: description.trim() || null,
    category: category.trim() || null,
    color: color.trim() || null,
    sortOrder: Number(sortOrder) || 0,
    offlineVisible,
    iconUrl: storedIcon,
    iconEtag: current?.iconEtag ?? null,
    updatedAt: current?.updatedAt ?? new Date().toISOString(),
  };

  const filteredUsers =
    users.data?.users
      .filter((person) => !selectedUsers.has(person.id))
      .filter((person) => {
        const needle = userQuery.trim().toLowerCase();
        if (!needle) return true;
        return (
          person.name.toLowerCase().includes(needle) ||
          person.email.toLowerCase().includes(needle) ||
          (person.department ?? "").toLowerCase().includes(needle)
        );
      })
      .slice(0, 12) ?? [];

  const dropClassName = [
    "editor-drop",
    draggingIcon ? "editor-drop--active" : null,
    current ? null : "editor-drop--disabled",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <>
      <Drawer
        title={current ? current.name : "New app"}
        subtitle={current ? current.url : "Add a tile to the directory."}
        size="wide"
        onClose={closeEditor}
        footer={
          <>
            {current ? (
              <Button
                variant="danger"
                onClick={() => setConfirmDelete(true)}
                disabled={busy || iconBusy || accessBusy}
              >
                Delete
              </Button>
            ) : (
              <span />
            )}
            <div className="admin-actions">
              <Button variant="ghost" onClick={closeEditor} disabled={busy}>
                Close
              </Button>
              {tab === "details" ? (
                <Button variant="primary" onClick={saveDetails} disabled={busy}>
                  {busy ? "Saving…" : current ? "Save changes" : "Create app"}
                </Button>
              ) : null}
            </div>
          </>
        }
      >
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {notice ? <Notice tone="success">{notice}</Notice> : null}

        <div className="admin-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            className="admin-tab"
            aria-selected={tab === "details"}
            onClick={() => setTab("details")}
          >
            Details
          </button>
          <button
            type="button"
            role="tab"
            className="admin-tab"
            aria-selected={tab === "access"}
            onClick={() => setTab("access")}
            disabled={!current}
            title={current ? undefined : "Create the app first"}
          >
            Access
          </button>
        </div>

        {tab === "details" ? (
          <div className="admin-form-stack">
            <div className="admin-form-grid">
              <TextField
                label="Name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={120}
                required
              />
              <TextField
                label="Category"
                value={category}
                onChange={(event) => setCategory(event.target.value)}
                placeholder="Finance"
                maxLength={80}
                list={categoryOptions.length > 0 ? CATEGORY_LIST_ID : undefined}
                hint="Pick a category that already exists or type a new one."
              />
            </div>
            <datalist id={CATEGORY_LIST_ID}>
              {categoryOptions.map((value) => (
                <option key={value} value={value} />
              ))}
            </datalist>

            <TextField
              label="URL"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              placeholder="http://172.168.50.50:8080/payroll"
              maxLength={500}
              required
            />

            <TextAreaField
              label="Description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={500}
              placeholder="Shown under the tile name"
            />

            <div className="admin-form-grid">
              <div className="admin-field">
                <label htmlFor="app-colour">Colour</label>
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <input
                    id="app-colour"
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(color) ? color : "#2F6FED"}
                    onChange={(event) => setColor(event.target.value.toUpperCase())}
                    style={{ width: 44, padding: 3 }}
                  />
                  <input
                    className="admin-mono"
                    value={color}
                    onChange={(event) => setColor(event.target.value)}
                    placeholder="#2F6FED"
                    maxLength={7}
                    aria-label="Colour hex value"
                  />
                </div>
              </div>

              <TextField
                label="Sort order"
                type="number"
                min={-10000}
                max={10000}
                value={sortOrder}
                onChange={(event) => setSortOrder(event.target.value)}
                hint="Lower numbers appear first."
              />
            </div>

            <div className="admin-stack-sm">
              <CheckboxField
                label="Enabled"
                hint="Disabled apps disappear from every client on the next sync."
                checked={isEnabled}
                onChange={setIsEnabled}
              />
              <CheckboxField
                label="Available offline"
                hint="When off, this app is never written to a client's encrypted snapshot."
                checked={offlineVisible}
                onChange={setOfflineVisible}
              />
            </div>

            <hr className="admin-divider" />

            <div className="admin-preview">
              {hasTile ? (
                <Tile app={preview} onOpen={() => undefined} />
              ) : (
                <div className="editor-preview" aria-hidden="true">
                  <span className="editor-preview__glyph">
                    <GridGlyph />
                  </span>
                  <span className="editor-preview__body">
                    <span className="editor-preview__name">New app</span>
                    <span className="editor-preview__meta">
                      Enter a name to preview this tile
                    </span>
                  </span>
                </div>
              )}
            </div>

            <div className="admin-stack-sm">
              <h3 className="admin-section-title">Icon</h3>
              <p className="admin-inline-hint">
                {current
                  ? current.iconEtag
                    ? `Stored from ${current.iconSource === "favicon" ? "the app's favicon" : "an upload"}.`
                    : "No icon yet — tiles show a coloured letter mark."
                  : "Create the app first, then upload an icon or refetch its favicon."}
              </p>

              <div
                className={dropClassName}
                onDragEnter={onIconDragEnter}
                onDragOver={onIconDragOver}
                onDragLeave={onIconDragLeave}
                onDrop={onIconDrop}
              >
                <span className="editor-drop__thumb">
                  {storedIcon ? <img src={storedIcon} alt="" /> : <ImageGlyph />}
                </span>

                <span className="editor-drop__body">
                  <span className="editor-drop__title">
                    {iconBusy
                      ? "Uploading icon…"
                      : current
                        ? "Drop an image here"
                        : "Save the app to add an icon"}
                  </span>
                  <span className="admin-inline-hint">PNG, JPEG, GIF, WebP, SVG or ICO.</span>
                </span>

                <span className="editor-drop__actions">
                  <Button
                    size="sm"
                    onClick={() => fileInput.current?.click()}
                    disabled={!current || iconBusy}
                  >
                    Upload icon
                  </Button>
                  {current ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={refetchIcon}
                      disabled={iconBusy}
                    >
                      Refetch favicon
                    </Button>
                  ) : null}
                  {iconBusy ? <Spinner label="" /> : null}
                </span>
              </div>

              <input
                ref={fileInput}
                type="file"
                accept={ICON_ACCEPT}
                hidden
                disabled={!current || iconBusy}
                onChange={(event) => {
                  acceptIconFile(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
            </div>
          </div>
        ) : null}

        {tab === "access" && current ? (
          <div className="admin-form-stack">
            <div className="admin-stack-sm">
              <h3 className="admin-section-title">Effective access</h3>
              <p className="admin-inline-hint">
                Who can see this app right now, including everyone reached through its departments
                and groups. Read-only: it is derived from the grants below and nothing here is
                saved.
              </p>

              {effectiveError ? (
                <Notice tone="danger">
                  Effective access could not be worked out: {effectiveError}
                </Notice>
              ) : effectiveLoading ? (
                <Spinner label="Working out who can see this app…" />
              ) : (
                <div className="access-panel">
                  <div className="access-rows">
                    {current.userIds.length > 0 ? (
                      <div className="access-row">
                        <span className="access-row__label">Direct users</span>
                        <span className="access-row__meta">
                          {current.userIds.length}{" "}
                          {current.userIds.length === 1 ? "person" : "people"}
                        </span>
                      </div>
                    ) : null}

                    {grantedDepartments.map((department) => (
                      <div className="access-row" key={`department-${department.id}`}>
                        <span className="access-row__label">{department.name}</span>
                        <span className="access-row__meta">
                          {department.userCount}{" "}
                          {department.userCount === 1 ? "person" : "people"}
                        </span>
                      </div>
                    ))}

                    {grantedGroups.map((group) => (
                      <div className="access-row" key={`group-${group.id}`}>
                        <span className="access-row__label">{group.name}</span>
                        <span className="access-row__meta">
                          {group.isAllUsers
                            ? "retired — gives no access"
                            : `${group.memberCount} ${group.memberCount === 1 ? "member" : "members"}`}
                        </span>
                      </div>
                    ))}

                    {current.userIds.length === 0 &&
                    grantedDepartments.length === 0 &&
                    grantedGroups.length === 0 ? (
                      <span className="admin-inline-hint">
                        No direct, department or group grants yet.
                      </span>
                    ) : null}
                  </div>

                  <p className="access-total">
                    <strong>{effectiveCount}</strong>{" "}
                    {effectiveCount === 1 ? "person can" : "people can"} see this app
                  </p>
                </div>
              )}
            </div>

            <hr className="admin-divider" />

            <div className="admin-stack-sm">
              <h3 className="admin-section-title">Departments with access</h3>
              <p className="admin-inline-hint">
                Everyone assigned to a selected department sees this tile. Changes apply on the
                next client sync.
              </p>
              <div className="admin-checklist">
                {departments.error ? (
                  <Notice tone="danger">{departments.error}</Notice>
                ) : !departments.data || departments.data.length === 0 ? (
                  <div className="admin-empty-inline">
                    No departments yet — add them on the Departments screen.
                  </div>
                ) : (
                  departments.data.map((department: Department) => (
                    <CheckboxField
                      key={department.id}
                      label={department.name}
                      hint={`${department.userCount} people · ${department.appCount} apps`}
                      checked={selectedDepartments.has(department.id)}
                      disabled={accessBusy}
                      onChange={(checked) => updateDepartmentGrant(department.id, checked)}
                    />
                  ))
                )}
              </div>
              <p className="admin-inline-hint" role="status">
                {accessBusy ? "Saving access…" : "Changes save automatically."}
              </p>
            </div>

            <hr className="admin-divider" />

            <div className="admin-stack-sm">
              <h3 className="admin-section-title">Direct user access</h3>
              {!isSuper ? (
                <Notice>
                  Searching accounts is limited to super admins. Department grants can still be
                  managed here; direct grants can be added by a super admin.
                </Notice>
              ) : (
                <>
                  <div className="admin-inline-hint">
                    Direct grants are on top of department access. Removing a grant here does not
                    take away access a person gets through their department.
                  </div>

                  <div className="admin-chiprow">
                    {[...selectedUsers].map((id) => (
                      <span className="admin-chip" key={id}>
                        {userName(id)}
                        <button
                          type="button"
                          aria-label={`Remove ${userName(id)}`}
                          disabled={accessBusy}
                          onClick={() => updateUserGrant(id, false)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                    {selectedUsers.size === 0 ? (
                      <span className="admin-inline-hint">No direct grants.</span>
                    ) : null}
                  </div>

                  <SearchInput
                    value={userQuery}
                    onValueChange={setUserQuery}
                    placeholder="Search people by name, email or department…"
                  />

                  {users.loading && !users.data ? <Spinner label="Loading people…" /> : null}

                  {users.error ? (
                    <Notice tone="danger">{users.error}</Notice>
                  ) : filteredUsers.length > 0 ? (
                    <div className="admin-checklist">
                      {filteredUsers.map((person: AdminUser) => (
                        <div key={person.id} className="editor-person">
                          <span>
                            <span className="admin-checkbox__label">{person.name}</span>{" "}
                            <span className="admin-muted-cell admin-mono">{person.email}</span>
                          </span>
                          <Button
                            size="sm"
                            disabled={accessBusy}
                            onClick={() => updateUserGrant(person.id, true)}
                          >
                            Add
                          </Button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="admin-empty-inline">No more matching people.</div>
                  )}

                  <p className="admin-inline-hint" role="status">
                    {accessBusy ? "Saving access…" : "Direct grants save automatically."}
                  </p>
                </>
              )}
            </div>
          </div>
        ) : null}
      </Drawer>

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${current?.name ?? "this app"}?`}
        description="The tile disappears from every client on the next sync. Grants and audit history are kept, so the app can be restored from the database if needed."
        confirmLabel="Delete app"
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={remove}
      />
    </>
  );
}
