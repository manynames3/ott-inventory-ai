"use client";

import Link from "next/link";
import { FileDown, LayoutDashboard, RotateCcw, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

import { DataTable } from "@/components/data-table";
import { ConfirmDialog, PageError, PageLoading } from "@/components/feedback";
import { StatusPill } from "@/components/status-pill";
import {
  getActionReviews,
  ActionReviewUpsertResponse,
  AuthMeResponse,
  DashboardResponse,
  IS_DEMO_MODE,
  apiGet,
  apiPost,
  canEditWorkspace,
  formatCurrency
} from "@/lib/api";
import { csvValue } from "@/lib/csv";
import { usePriorityActions } from "@/components/use-priority-actions";
import { actionKey } from "@/lib/priority-actions";

const ACTION_REVIEW_KEY = "stocksense_action_review_v1";

type ReviewStatus = "open" | "accepted" | "dismissed";

type ActionReviewState = {
  status: ReviewStatus;
  revision?: string;
  note?: string;
  updated_by?: string;
  approved_by?: string;
  approved_at?: string;
  updated_at?: string;
};

function browserReviewState(): Record<string, ActionReviewState> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(ACTION_REVIEW_KEY);
    return raw ? JSON.parse(raw) as Record<string, ActionReviewState> : {};
  } catch {
    return {};
  }
}

function notesFromReviews(reviews: Record<string, ActionReviewState>) {
  return Object.fromEntries(
    Object.entries(reviews)
      .filter(([, value]) => value.note)
      .map(([key, value]) => [key, value.note || ""])
  );
}

function text(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "number") {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(value);
  }
  return String(value);
}

function formatTimestamp(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

export default function ActionsPage() {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [visibleCount, setVisibleCount] = useState(18);
  const [dashboard, setDashboard] = useState<DashboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewState, setReviewState] = useState<Record<string, ActionReviewState>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [reviewStorage, setReviewStorage] = useState<"server" | "browser" | "unavailable">(IS_DEMO_MODE ? "browser" : "server");
  const [reviewNotice, setReviewNotice] = useState<{ tone: "ok" | "warning"; text: string } | null>(null);
  const [reviewsLoading, setReviewsLoading] = useState(!IS_DEMO_MODE);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [noticeKey, setNoticeKey] = useState<string | null>(null);
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthMeResponse["user"] | null>(null);

  useEffect(() => {
    apiGet<DashboardResponse>("/api/dashboard")
      .then(setDashboard)
      .catch((err) => setError(err instanceof Error ? err.message : "Unable to load priority actions."));
  }, []);

  useEffect(() => {
    apiGet<AuthMeResponse>("/api/auth/me")
      .then((body) => setCurrentUser(body.user))
      .catch(() => setCurrentUser({ role: "unavailable" }));
  }, []);

  useEffect(() => {
    if (IS_DEMO_MODE) {
      const timeout = window.setTimeout(() => {
        const storedReviews = browserReviewState();
        setReviewState(storedReviews);
        setNoteDrafts(notesFromReviews(storedReviews));
      }, 0);
      return () => window.clearTimeout(timeout);
    }
    getActionReviews()
      .then((body) => {
        const serverState: Record<string, ActionReviewState> = {};
        const serverNotes: Record<string, string> = {};
        for (const row of body.rows) {
          serverState[row.action_key] = {
            status: row.status,
            revision: row.revision,
            note: row.note || "",
            updated_by: row.updated_by || "",
            approved_by: row.approved_by || "",
            approved_at: row.approved_at || (row.approved_at_epoch ? new Date(row.approved_at_epoch * 1000).toISOString() : undefined),
            updated_at: row.updated_at || (row.updated_at_epoch ? new Date(row.updated_at_epoch * 1000).toISOString() : undefined)
          };
          if (row.note) {
            serverNotes[row.action_key] = row.note;
          }
        }
        setReviewState(serverState);
        setNoteDrafts(serverNotes);
        setReviewStorage("server");
        setReviewNotice(null);
      })
      .catch(() => {
        setReviewStorage("unavailable");
        setReviewNotice({
          tone: "warning",
          text: "Planner review history is unavailable. Review controls are paused so decisions are not mistaken for saved workspace records."
        });
      })
      .finally(() => setReviewsLoading(false));
  }, []);

  const actions = usePriorityActions(dashboard);
  const [highlight, setHighlight] = useState("");
  const target = useRef<HTMLElement>(null);
  useEffect(() => {
    function readSelection() {
      const hash = new URLSearchParams(window.location.hash.slice(1));
      setHighlight(hash.get("review") || "");
    }
    readSelection();
    window.addEventListener("hashchange", readSelection);
    return () => window.removeEventListener("hashchange", readSelection);
  }, []);
  const targetIndex = highlight ? actions.findIndex(row => actionKey(row) === highlight) : -1;
  useEffect(() => {
    if (targetIndex < 0) return;
    const frame = window.requestAnimationFrame(() => {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView({ block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [targetIndex]);
  const p1Count = actions.filter((row) => row.priority === "P1").length;
  const historyReady = !reviewsLoading && reviewStorage !== "unavailable";
  const query = search.trim().toLowerCase();
  const matching = actions.filter(row => {
    const status = reviewState[actionKey(row)]?.status || "open";
    return (filter === "all" || filter === status) && (!query ||
      [row.sku, row.product_name, row.warehouse, row.lot_id, row.action_type]
        .some(value => String(value ?? "").toLowerCase().includes(query)));
  });
  const limit = !query && filter === "all" ? Math.max(visibleCount, targetIndex + 1) : visibleCount;
  const visibleActions = matching.slice(0, limit);
  const reorderValue = dashboard?.kpis.recommended_reorder_value || 0;
  const wasteValue = dashboard?.kpis.waste_reduction_opportunity || 0;
  const reviewCounts = useMemo(() => {
    const counts: Record<ReviewStatus, number> = { open: 0, accepted: 0, dismissed: 0 };
    for (const row of actions) {
      const status = reviewState[actionKey(row)]?.status;
      if (status === "accepted") {
        counts.accepted += 1;
      } else if (status === "dismissed") {
        counts.dismissed += 1;
      } else {
        counts.open += 1;
      }
    }
    return counts;
  }, [actions, reviewState]);
  const reviewStateCount = Object.keys(reviewState).length;
  const canApproveActions = Boolean(currentUser?.can_approve_actions || IS_DEMO_MODE);
  const canEditReviews = !reviewsLoading && (IS_DEMO_MODE || (reviewStorage === "server" && canEditWorkspace(currentUser?.role)));
  const userRole = currentUser?.role || (IS_DEMO_MODE ? "approver" : "checking");
  const username = currentUser?.username || (IS_DEMO_MODE ? "demo-planner" : "unknown");

  function persistReview(next: Record<string, ActionReviewState>) {
    window.localStorage.setItem(ACTION_REVIEW_KEY, JSON.stringify(next));
    setReviewState(next);
  }

  function applyServerReview(key: string, body: ActionReviewUpsertResponse) {
    const row = body.row;
    const nextState: ActionReviewState = {
      status: row.status,
      revision: row.revision,
      note: row.note || "",
      updated_by: row.updated_by || "",
      approved_by: row.approved_by || "",
      approved_at: row.approved_at || (row.approved_at_epoch ? new Date(row.approved_at_epoch * 1000).toISOString() : undefined),
      updated_at: row.updated_at || (row.updated_at_epoch ? new Date(row.updated_at_epoch * 1000).toISOString() : undefined)
    };
    setReviewState((current) => ({ ...current, [key]: nextState }));
    setNoteDrafts((current) => ({ ...current, [key]: row.note || "" }));
    setReviewStorage("server");
  }

  async function setActionStatus(key: string, status: ReviewStatus, row: Record<string, unknown>, noteOnly = false) {
    if (busyActionKey) return;
    setNoticeKey(key);
    if (!canEditReviews) {
      setReviewNotice({ tone: "warning", text: "Review controls are unavailable until the workspace review service reconnects." });
      return;
    }
    if (status === "accepted" && !canApproveActions) {
      setReviewNotice({ tone: "warning", text: "Your role can add notes or dismiss actions, but approver or admin access is required to approve." });
      return;
    }
    const note = noteDrafts[key] ?? reviewState[key]?.note ?? "";
    if (status === "dismissed" && note.trim().length < 3) {
      setReviewNotice({ tone: "warning", text: "Add a short planner note before dismissing an action so the decision remains auditable." });
      return;
    }
    setBusyActionKey(key);
    setReviewNotice(null);
    try {
      if (IS_DEMO_MODE) {
        const now = new Date().toISOString();
        persistReview({
          ...reviewState,
          [key]: {
            status,
            note,
            updated_by: username,
            approved_by: status === "accepted" ? reviewState[key]?.approved_by || username : "",
            approved_at: status === "accepted" ? reviewState[key]?.approved_at || now : "",
            updated_at: now
          }
        });
        setReviewNotice({ tone: "ok", text: "Demo review saved in this browser." });
        return;
      }
      const body = await apiPost<ActionReviewUpsertResponse>("/api/action-reviews", {
        action_key: key,
        expected_revision: reviewState[key]?.revision ?? null,
        status,
        note,
        action_snapshot: row
      });
      applyServerReview(key, body);
      setReviewNotice({ tone: "ok", text: noteOnly ? "Planner note saved." : `Action ${status === "accepted" ? "approved" : status}. The workspace review record is saved.` });
    } catch (err) {
      setReviewNotice({ tone: "warning", text: err instanceof Error ? err.message : "The review could not be saved." });
    } finally {
      setBusyActionKey(null);
    }
  }

  function downloadReviewedCsv() {
    const columns = [
      "review_status",
      "planner_note",
      "priority",
      "action_type",
      "sku",
      "product_name",
      "category",
      "warehouse",
      "lot_id",
      "due_date",
      "financial_impact",
      "recommended_action",
      "reason",
      "confidence",
      "confidence_reason",
      "updated_by",
      "updated_at",
      "approved_by",
      "approved_at"
    ];
    const rows: Record<string, unknown>[] = actions.map((row) => {
      const state = reviewState[actionKey(row)] || { status: "open" };
      return {
        ...row,
        review_status: state.status === "accepted" ? "approved" : state.status,
        planner_note: state.note || "",
        updated_by: state.updated_by || "",
        updated_at: state.updated_at || "",
        approved_by: state.approved_by || "",
        approved_at: state.approved_at || ""
      };
    });
    const csv = [
      columns.join(","),
      ...rows.map((row) => columns.map((column) => csvValue(row[column])).join(","))
    ].join("\n");
    const blob = new Blob([`${csv}\n`], { type: "text/csv" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "stocksense_reviewed_actions.csv";
    link.click();
    window.URL.revokeObjectURL(url);
  }

  async function clearReviewState() {
    setNoticeKey(null);
    if (!canApproveActions) {
      setReviewNotice({ tone: "warning", text: "Approver or admin access is required to clear planner review history." });
      return;
    }
    setBusyActionKey("__clear__");
    setReviewNotice(null);
    try {
      if (!IS_DEMO_MODE) {
        await apiPost<{ deleted: number; storage?: "server" }>("/api/action-reviews/clear", {});
      }
      setReviewState({});
      setNoteDrafts({});
      window.localStorage.removeItem(ACTION_REVIEW_KEY);
      setReviewStorage(IS_DEMO_MODE ? "browser" : "server");
      setReviewNotice({ tone: "ok", text: "Planner review history cleared." });
      setClearDialogOpen(false);
    } catch (err) {
      setReviewNotice({ tone: "warning", text: err instanceof Error ? err.message : "Review history could not be cleared." });
    } finally {
      setBusyActionKey(null);
    }
  }

  if (error) {
    return (
      <PageError
        title="Priority actions are unavailable"
        message={error}
        action={
          <div className="toolbar error-toolbar">
          <Link className="button secondary" href="/status">
            System status
          </Link>
          <Link className="button" href="/login">
            Sign in
          </Link>
          </div>
        }
      />
    );
  }

  if (!dashboard) {
    return <PageLoading label="Loading priority actions" />;
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Priority actions</h1>
          <p>Review stockout risks, expiring lots and replenishment decisions.</p>
        </div>
        <div className="toolbar">
          <Link className="button secondary" href="/">
            <LayoutDashboard size={17} />
            Overview
          </Link>
          <Link className="button" href="/query">
            Ask StockSense
          </Link>
        </div>
      </header>

      <dl className="queue-summary">
        <div><dt>Urgent (P1)</dt><dd>{p1Count.toLocaleString()}</dd></div>
        <div><dt>Open</dt><dd>{historyReady ? reviewCounts.open.toLocaleString() : "-"}</dd></div>
        <div><dt>Approved</dt><dd>{historyReady ? reviewCounts.accepted.toLocaleString() : "-"}</dd></div>
        <div><dt>Reorder value</dt><dd>{formatCurrency(reorderValue)}</dd></div>
        <div><dt>Recoverable</dt><dd>{formatCurrency(wasteValue)}</dd></div>
      </dl>

      <section className="panel review-queue">
        <div className="panel-header">
          <h2>Planner review</h2>
          <div className="toolbar">
            <button
              className="button secondary"
              type="button"
              onClick={() => setClearDialogOpen(true)}
              disabled={!reviewStateCount || !canApproveActions || !canEditReviews || Boolean(busyActionKey)}
            >
              <RotateCcw size={17} />
              Clear history
            </button>
            <button className="button secondary" type="button" onClick={downloadReviewedCsv} disabled={!actions.length || reviewsLoading || reviewStorage === "unavailable" || Boolean(busyActionKey)}>
              <FileDown size={17} />
              Export queue CSV
            </button>
          </div>
        </div>
        <div className="queue-filters">
          <label className="queue-search">
            <Search size={17} aria-hidden="true" />
            <input className="input" type="search" aria-label="Search actions" placeholder="Search SKU, product or lot"
              value={search} onChange={event => { setSearch(event.target.value); setVisibleCount(18); }} />
          </label>
          <select className="input" aria-label="Review status" value={filter} disabled={!historyReady}
            onChange={event => { setFilter(event.target.value); setVisibleCount(18); }}>
            <option value="all">All statuses</option>
            <option value="open">Open</option>
            <option value="accepted">Approved</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </div>
        <p className="queue-caption" role="status">
          {reviewsLoading ? "Loading review history..." : `Showing ${visibleActions.length} of ${matching.length} matching actions.`}
          {" "}Current role: {userRole}. {userRole === "viewer"
            ? "Read-only access."
            : userRole === "unavailable" ? "Refresh to verify permissions." : IS_DEMO_MODE
              ? "Reviews are saved in this browser only." : "Approvals do not place orders."}
        </p>
        {(!noticeKey || !visibleActions.some(row => actionKey(row) === noticeKey)) && reviewNotice ? (
          <div className={`message ${reviewNotice.tone}`} role={reviewNotice.tone === "warning" ? "alert" : "status"}>{reviewNotice.text}</div>
        ) : null}
        {highlight && targetIndex === -1 && (
          <p className="message warning" role="status">That recommendation is no longer in this queue. Check the latest actions below.</p>
        )}
        {visibleActions.length ? (
          <div className="planner-review-list">
            {visibleActions.map((row) => {
              const key = actionKey(row);
              const state = reviewState[key] || { status: "open" as ReviewStatus };
              const note = noteDrafts[key] ?? state.note ?? "";
              const locked = !canEditReviews || Boolean(busyActionKey) || (state.status === "accepted" && !canApproveActions);
              const dirty = note !== (state.note || "");
              return (
                <article className={highlight === key ? "planner-review-card highlight" : "planner-review-card"} key={key}
                  ref={highlight === key ? target : undefined} tabIndex={-1}>
                  <div className="planner-review-heading">
                    <div>
                      <div className="planner-review-tags">
                        <StatusPill value={row.priority} />
                        {historyReady ? <StatusPill value={state.status} /> : null}
                      </div>
                      <h3>
                        {text(row.action_type)}: <Link className="table-link" href={`/sku?sku=${encodeURIComponent(String(row.sku))}`}>{text(row.sku)}</Link>
                      </h3>
                      <p>{text(row.product_name)}{row.warehouse ? ` - ${text(row.warehouse)}` : ""}</p>
                    </div>
                    <strong>{text(row.financial_impact)}</strong>
                  </div>

                  <dl className="planner-review-meta">
                    <div>
                      <dt>Due date</dt>
                      <dd>{text(row.due_date)}</dd>
                    </div>
                    <div>
                      <dt>Category</dt>
                      <dd>{text(row.category)}</dd>
                    </div>
                    <div>
                      <dt>Lot</dt>
                      <dd>{text(row.lot_id)}</dd>
                    </div>
                  </dl>

                  <div className="planner-review-copy">
                    <div>
                      <span>Action</span>
                      <p>{text(row.recommended_action)}</p>
                    </div>
                    <div>
                      <span>Reason</span>
                      <p>{text(row.reason)}</p>
                    </div>
                  </div>

                  <details>
                    <summary>Confidence and review history</summary>
                    <div className="planner-review-status">
                      <p>{text(row.confidence_reason)}</p>
                      <p>
                        {!historyReady ? "Review status unavailable." : state.updated_at
                          ? `Last updated by ${state.updated_by || "unknown"} on ${formatTimestamp(state.updated_at)}.`
                          : "Not reviewed yet."}
                        {!historyReady ? null : state.approved_by
                          ? ` Approved by ${state.approved_by} on ${formatTimestamp(state.approved_at)}.`
                          : " Approval is required before this becomes an execution handoff."}
                      </p>
                    </div>
                  </details>

                  <label className="planner-note-label">
                    <span>Planner note{dirty ? " (unsaved)" : ""}</span>
                    <textarea
                      className="textarea"
                      value={note}
                      placeholder="Add buyer, transfer, promotion, or replenishment context."
                      onChange={(event) =>
                        setNoteDrafts((current) => ({
                          ...current,
                          [key]: event.target.value
                        }))
                      }
                      maxLength={500}
                      disabled={locked}
                    />
                  </label>

                  {noticeKey === key && reviewNotice ? (
                    <div className={`message ${reviewNotice.tone}`} role={reviewNotice.tone === "warning" ? "alert" : "status"}>
                      {reviewNotice.text}
                    </div>
                  ) : null}
                  <div className="toolbar planner-review-actions">
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => void setActionStatus(key, state.status, row, true)}
                      disabled={locked || !dirty}
                    >
                      {busyActionKey === key ? "Saving..." : "Save note"}
                    </button>
                    <button
                      className="button"
                      type="button"
                      onClick={() => void setActionStatus(key, "accepted", row)}
                      disabled={!canApproveActions || locked || state.status === "accepted"}
                    >
                      Approve
                    </button>
                    <button
                      className="button secondary"
                      type="button"
                      onClick={() => void setActionStatus(key, "dismissed", row)}
                      disabled={locked || state.status === "dismissed"}
                    >
                      Dismiss
                    </button>
                    {state.status !== "open" ? (
                      <button
                        className="button secondary"
                        type="button"
                        onClick={() => void setActionStatus(key, "open", row)}
                        disabled={locked}
                      >
                        Reopen
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
            {limit < matching.length ? (
              <button className="button secondary" type="button" onClick={() => setVisibleCount(limit + 18)}>
                Show more actions ({matching.length - limit} remaining)
              </button>
            ) : null}
          </div>
        ) : (
          <div className="empty-state" role="status">
            {actions.length ? (
              <>
                <p>No actions match these filters.</p>
                <button className="button secondary" type="button" onClick={() => { setSearch(""); setFilter("all"); setVisibleCount(18); }}>
                  Clear filters
                </button>
              </>
            ) : "No priority actions need planner review right now."}
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Ranked action queue</h2>
            <p>{actions.length.toLocaleString()} recommendations ranked by urgency and due date. The table remains available for audit and export checks.</p>
          </div>
        </div>
        <DataTable
          columns={[
            "priority",
            "action_type",
            "sku",
            "product_name",
            "category",
            "warehouse",
            "lot_id",
            "due_date",
            "financial_impact",
            "recommended_action",
            "reason",
            "confidence",
            "confidence_reason"
          ]}
          rows={actions}
        />
      </section>
      <ConfirmDialog
        open={clearDialogOpen}
        title="Clear planner review history?"
        description="This removes all saved review statuses and notes for the current workspace. The action cannot be undone."
        confirmLabel="Clear review history"
        destructive
        busy={busyActionKey === "__clear__"}
        onCancel={() => setClearDialogOpen(false)}
        onConfirm={() => void clearReviewState()}
      />
    </>
  );
}
