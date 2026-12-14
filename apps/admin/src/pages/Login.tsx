import { useEffect, useState, type FormEvent, type KeyboardEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { Button, Spinner } from "@app-directory/ui";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth";

type ServerState = "checking" | "reachable" | "unreachable";

/** How often a failed health check is retried while the sign-in form is open. */
const HEALTH_RETRY_MS = 5_000;

export function Login() {
  const { user, loading, signIn } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [server, setServer] = useState<ServerState>("checking");
  const [version, setVersion] = useState<string | null>(null);
  const [healthAttempt, setHealthAttempt] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setServer("checking");
    api
      .health()
      .then((health) => {
        if (cancelled) return;
        setVersion(health.version);
        setServer("reachable");
      })
      .catch(() => {
        if (!cancelled) setServer("unreachable");
      });
    return () => {
      cancelled = true;
    };
  }, [healthAttempt]);

  // Keep retrying while the API is down so the form recovers without a page reload.
  useEffect(() => {
    if (server !== "unreachable") return;
    const timer = window.setInterval(
      () => setHealthAttempt((attempt) => attempt + 1),
      HEALTH_RETRY_MS,
    );
    return () => window.clearInterval(timer);
  }, [server]);

  if (loading) {
    return (
      <div className="admin-loading">
        <Spinner label="Checking your session…" />
      </div>
    );
  }

  if (user) {
    return <Navigate to={user.mustChangePassword ? "/change-password" : "/dashboard"} replace />;
  }

  function syncCapsLock(event: KeyboardEvent<HTMLInputElement>) {
    setCapsLock(event.getModifierState("CapsLock"));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);

    try {
      const signedIn = await signIn(email.trim(), password);
      navigate(signedIn.mustChangePassword ? "/change-password" : "/dashboard", { replace: true });
    } catch (error) {
      if (error instanceof ApiError) {
        setMessage(
          error.code === "account_locked" || error.code === "account_inactive"
            ? error.message
            : error.code === "invalid_credentials"
              ? "Email or password is incorrect."
              : error.code === "network_error"
                ? "Could not reach the server. Check that the API is running."
                : `${error.code}: ${error.message}`,
        );
      } else {
        setMessage("Could not reach the server.");
      }
      setBusy(false);
    }
  }

  return (
    <div className="admin-login">
      <form className="admin-login__card" onSubmit={onSubmit}>
        <div>
          <h1 className="admin-login__title">App Directory</h1>
          <p className="admin-muted">Administration portal</p>
        </div>

        <div className="admin-field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoFocus
            required
          />
        </div>

        <div className="admin-field">
          <label htmlFor="password">Password</label>
          <div className="admin-field__control">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              onKeyDown={syncCapsLock}
              onKeyUp={syncCapsLock}
              onBlur={() => setCapsLock(false)}
              aria-describedby={capsLock ? "password-caps" : undefined}
              required
            />
            <button
              type="button"
              className="admin-field__toggle"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-pressed={showPassword}
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? "Hide" : "Show"}
            </button>
          </div>
          {capsLock ? (
            <span
              className="admin-field__hint admin-field__hint--warning"
              id="password-caps"
              role="status"
            >
              Caps Lock is on.
            </span>
          ) : null}
        </div>

        <Button type="submit" variant="primary" disabled={busy || server === "unreachable"}>
          {busy ? "Signing in…" : "Sign in"}
        </Button>

        {server === "checking" ? (
          <div className="admin-notice">Checking server connection…</div>
        ) : null}

        {server === "unreachable" ? (
          <div className="admin-notice admin-notice--danger admin-notice--inline">
            <span>Server not reachable. Retrying every 5 seconds.</span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setHealthAttempt((attempt) => attempt + 1)}
            >
              Retry now
            </Button>
          </div>
        ) : null}

        {server === "reachable" && !message ? (
          <div className="admin-notice">Server online{version ? ` · v${version}` : ""}</div>
        ) : null}

        {message ? <div className="admin-notice admin-notice--danger">{message}</div> : null}
      </form>
    </div>
  );
}
