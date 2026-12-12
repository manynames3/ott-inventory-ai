"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { ArrowRight, Building2, Eye, EyeOff, LoaderCircle, LockKeyhole, Mail, UserRound } from "lucide-react";

import {
  completeCognitoLoginFromUrl,
  safeLocalPath,
  getAuthToken,
  IS_COGNITO_AUTH,
  IS_DEMO_MODE,
  login,
  loginWithCognitoPassword,
  startCognitoLogin,
  WORKSPACE_NAME
} from "@/lib/api";

import styles from "./login.module.css";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [redirect, setRedirect] = useState<"login" | "recover" | null>(null);
  const [cognitoCallbackLoading, setCognitoCallbackLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{ username?: string; password?: string }>({});

  const nextPath = useMemo(() => {
    if (typeof window === "undefined") return "/";
    return safeLocalPath(new URLSearchParams(window.location.search).get("next"));
  }, []);

  useEffect(() => {
    if (!IS_COGNITO_AUTH || IS_DEMO_MODE) return;
    const params = new URLSearchParams(window.location.search);
    if (!params.get("code") && getAuthToken() && !IS_DEMO_MODE) {
      window.location.replace(nextPath);
      return;
    }
    if (!params.get("code")) {
      if (params.has("error")) {
        const timer = window.setTimeout(() => setError("Company sign-in was interrupted. Please try again."), 0);
        return () => window.clearTimeout(timer);
      }
      return;
    }
    let active = true;
    const loadingTimer = window.setTimeout(() => {
      if (active) setCognitoCallbackLoading(true);
    }, 0);
    completeCognitoLoginFromUrl()
      .then((next) => {
        window.location.href = next || "/";
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Sign-in could not be completed.");
      })
      .finally(() => {
        window.clearTimeout(loadingTimer);
        if (active) setCognitoCallbackLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(loadingTimer);
    };
  }, [nextPath]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const normalizedUsername = username.trim();
    const nextErrors: { username?: string; password?: string } = {};
    if (!normalizedUsername) {
      nextErrors.username = IS_COGNITO_AUTH ? "Enter your work email." : "Enter your username.";
    } else if (IS_COGNITO_AUTH && !/^\S+@\S+\.\S+$/.test(normalizedUsername)) {
      nextErrors.username = "Enter a valid email address.";
    }
    if (!password) nextErrors.password = "Enter your password.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      document.getElementById(nextErrors.username ? "username" : "password")?.focus();
      return;
    }

    setLoading(true);
    setError(null);
    try {
      if (IS_COGNITO_AUTH) {
        await loginWithCognitoPassword(normalizedUsername, password);
      } else {
        await login(normalizedUsername, password);
      }
      window.location.href = nextPath;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setLoading(false);
    }
  }

  async function companySignIn(flow: "login" | "recover") {
    setError(null);
    setRedirect(flow);
    try {
      await startCognitoLogin(nextPath, flow);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Secure sign-in is not configured.");
      setRedirect(null);
    }
  }

  const busy = loading || Boolean(redirect) || cognitoCallbackLoading;
  const workspace = /workspace$/i.test(WORKSPACE_NAME) ? WORKSPACE_NAME : WORKSPACE_NAME + " workspace";

  return (
    <main className={styles.scene}>
      <img className={styles.art} src="/assets/harbor.webp" alt="" fetchPriority="high" />
      <div className={styles.brand}>
        <img className="auth-logo" src="/assets/stocksense-ottogi-logo.svg" alt="" />
        <strong>StockSense <span>AI</span></strong>
      </div>
      <section aria-labelledby="login-heading">
        <h1 id="login-heading">{IS_DEMO_MODE ? "StockSense demo" : "Sign in"}</h1>
        {IS_DEMO_MODE ? (
          <>
            <p>This workspace uses sample inventory. No account is required.</p>
            <a className={styles.primary} href={nextPath}>Open demo workspace <ArrowRight size={18} /></a>
          </>
        ) : (
          <>
            <p>{workspace}</p>
            <form method="post" onSubmit={submit} noValidate aria-busy={busy}>
              <label htmlFor="username">{IS_COGNITO_AUTH ? "Work email" : "Username"}</label>
              <div className={styles.field}>
                {IS_COGNITO_AUTH ? <Mail size={18} /> : <UserRound size={18} />}
                <input id="username" type={IS_COGNITO_AUTH ? "email" : "text"}
                  placeholder={IS_COGNITO_AUTH ? "you@company.com" : undefined}
                  autoComplete="username" autoCapitalize="none" spellCheck={false} required
                  value={username} onChange={event => {
                    setUsername(event.target.value);
                    setFieldErrors(current => ({ ...current, username: undefined }));
                  }}
                  aria-invalid={Boolean(fieldErrors.username)}
                  aria-describedby={fieldErrors.username ? "username-error" : undefined} />
              </div>
              {fieldErrors.username && <span className={styles.error} id="username-error">{fieldErrors.username}</span>}
              <div className={styles.row}>
                <label htmlFor="password">Password</label>
                {IS_COGNITO_AUTH && (
                  <button type="button" onClick={() => void companySignIn("recover")} disabled={busy}>
                    {redirect === "recover" ? "Opening recovery..." : "Forgot password?"}
                  </button>
                )}
              </div>
              <div className={styles.field}>
                <LockKeyhole size={18} />
                <input id="password" type={showPassword ? "text" : "password"}
                  autoComplete="current-password" required value={password} onChange={event => {
                    setPassword(event.target.value);
                    setFieldErrors(current => ({ ...current, password: undefined }));
                  }}
                  aria-invalid={Boolean(fieldErrors.password)}
                  aria-describedby={fieldErrors.password ? "password-error" : undefined} />
                <button type="button" aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword} onClick={() => setShowPassword(current => !current)}>
                  {showPassword ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
              {fieldErrors.password && <span className={styles.error} id="password-error">{fieldErrors.password}</span>}
              {error && <div className="message error" role="alert">{error}</div>}
              <button className={styles.primary} type="submit" disabled={busy}>
                {loading || cognitoCallbackLoading
                  ? <>Signing in <LoaderCircle className="spin" size={18} /></>
                  : <>Sign in <ArrowRight size={18} /></>}
              </button>
              {IS_COGNITO_AUTH && (
                <>
                  <div className={styles.divider}>or</div>
                  <button type="button" className={styles.company} disabled={busy} onClick={() => void companySignIn("login")}>
                    <Building2 size={19} /> {redirect === "login" ? "Opening company sign-in..." : "Company sign-in"}
                  </button>
                </>
              )}
            </form>
          </>
        )}
      </section>
      {!IS_DEMO_MODE && <footer><b>Need access?</b> Contact your workspace admin.</footer>}
    </main>
  );
}
