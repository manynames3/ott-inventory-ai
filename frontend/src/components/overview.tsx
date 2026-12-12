"use client";

import Link from "next/link";
import {
  ArrowRight, ArrowUp, ArrowUpRight, Boxes, CalendarClock, ChevronRight, CircleAlert,
  CircleCheck, Download, PackageOpen, PackageX, ShoppingCart, Sparkles
} from "lucide-react";
import { useRef, useState } from "react";

import { ChartPoint, DashboardResponse, formatCurrency, formatNumber } from "@/lib/api";
import { actionKey } from "@/lib/priority-actions";
import styles from "./overview.module.css";

const filters = { All: "All actions", P1: "Urgent", P2: "High", P3: "Normal" };
type Filter = keyof typeof filters;
type Action = Record<string, unknown>;

const colors: Record<string, string> = {
  expired: "#c64338",
  "0-30 days": "#e5854c",
  "31-60 days": "#e9bd46",
  "61-90 days": "#8bbfaf",
  "90+ days": "#0d7267"
};

function reason(row: Action) {
  switch (row.action_type) {
    case "Prevent waste": return { label: "Expiry", tone: styles.orange };
    case "Ship FEFO lot": return { label: "Ship first", tone: styles.green };
    case "Reorder": return { label: "Reorder", tone: styles.blue };
    default: return { label: "Stockout", tone: styles.red };
  }
}

function due(value: unknown) {
  const date = new Date(String(value) + "T00:00:00");
  if (!Number.isFinite(date.getTime())) return { label: "Not set", urgent: false };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const label = date.getTime() === today.getTime() ? "Today" : date.toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric"
  });
  return { label, urgent: date <= today };
}

function month(label: string) {
  if (!/^\d{4}-\d{2}$/.test(label)) return label;
  return new Date(label + "-01T00:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" });
}

function Demand({ points }: { points: ChartPoint[] }) {
  const last = points.at(-1);
  if (!last) return null;
  const values = points.map(point => point.value);
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const y = (value: number) => range ? 55 - 49 * (value - min) / range : 31;
  const line = points.map((point, index) => `${2 + 297 * index / Math.max(1, points.length - 1)},${y(point.value)}`).join(" ");

  return (
    <figure className={styles.demand}>
      <figcaption>Monthly demand <strong>{formatNumber(last.value)} cases</strong></figcaption>
      {points.length > 1 && (
        <svg viewBox="0 0 304 63" role="img" aria-label={points.map(p => month(p.label) + ": " + p.value).join(", ")}>
          <path d="M0 15 H304 M0 35 H304 M0 55 H304" stroke="#d5e4de" strokeDasharray="3 3" />
          <polygon points={`2,63 ${line} 299,63`} fill="#d9eee6" />
          <polyline points={line} fill="none" stroke="#097268" strokeWidth="2.2" strokeLinejoin="round" />
          <circle cx="299" cy={y(last.value)} r="4" fill="#097268" />
        </svg>
      )}
      <div>{points.length > 1 && <span>{month(points[0].label)}</span>}<span>{month(last.label)}</span></div>
    </figure>
  );
}

function ActionDetail({ row, dashboard }: { row: Action; dashboard: DashboardResponse }) {
  const kind = reason(row).label;
  const replenishment = kind === "Stockout" || kind === "Reorder";
  const waste = kind === "Expiry";
  const sameLocation = (item: Action) => item.sku === row.sku && item.warehouse === row.warehouse;
  const quantity = replenishment
    ? dashboard.recommendations.find(sameLocation)?.recommended_order_qty
    : dashboard.waste_risk_alerts.find(item => sameLocation(item) && item.lot_id === row.lot_id)?.quantity_at_risk;
  const points = dashboard.charts.demand_trend_by_sku.find(series => series.sku === row.sku)?.points;
  const date = due(row.due_date);

  return (
    <>
      <div className={styles.detailHead}>
        <span><PackageOpen size={17} /> {replenishment ? "Replenishment" : waste ? "Waste prevention" : "Ship first"}</span>
        <span className={`${styles.badge} ${date.urgent ? styles.red : styles.green}`}>
          {date.label === "Today" ? "Due today" : "Due: " + date.label}
        </span>
      </div>
      <h2>{String(row.product_name || row.sku)}</h2>
      <div className={styles.meta}>
        <Link href={`/sku?sku=${encodeURIComponent(String(row.sku))}`}>{String(row.sku)}</Link>
        {row.warehouse ? " · " + row.warehouse : ""}{row.category ? " · " + row.category : ""}
      </div>
      <dl>
        <div>
          <dt>{replenishment ? "Suggested order" : "Lot"}</dt>
          <dd>{replenishment ? (quantity == null ? "Unavailable" : formatNumber(quantity) + " cases") : String(row.lot_id)}</dd>
        </div>
        <div>
          <dt>{replenishment ? "Order value" : waste ? "At risk" : "Priority"}</dt>
          <dd>{replenishment || waste ? String(row.financial_impact || "—") : String(filters[row.priority as Filter])}</dd>
        </div>
      </dl>
      <h3>{replenishment ? "Why order now?" : waste ? "How to reduce waste" : "Why ship this lot?"}</h3>
      <p>{String((waste ? row.recommended_action : row.reason) || row.recommended_action || row.confidence_reason)}</p>
      <Link className="button" href={`/actions/#review=${encodeURIComponent(actionKey(row))}`}>
        Review recommendation <ArrowRight size={17} />
      </Link>
      {points?.length ? <Demand points={points} /> : (
        <Link className={styles.productLink} href={`/sku?sku=${encodeURIComponent(String(row.sku))}`}>
          View product details <ArrowUpRight size={15} />
        </Link>
      )}
    </>
  );
}

type OverviewProps = {
  actions: Action[];
  dashboard: DashboardResponse;
  refresh: string;
  complete: number;
  total: number;
  failed: number;
  onExport: () => void;
};

export function Overview({ dashboard, actions, refresh, complete, total, failed, onExport }: OverviewProps) {
  const [filter, setFilter] = useState<Filter>("All");
  const [selection, setSelection] = useState("");
  const detail = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const filtered = filter === "All" ? actions : actions.filter(row => row.priority === filter);
  const visible = filtered.slice(0, 6);
  const selected = visible.find(row => actionKey(row) === selection) ?? visible[0];
  const { kpis, charts } = dashboard;
  const buckets = charts.inventory_by_expiration_bucket;
  const expiring = buckets.filter(row => row.bucket === "0-30 days" || row.bucket === "31-60 days")
    .reduce((sum, row) => sum + row.value, 0);
  const share = kpis.total_inventory_value ? formatNumber(100 * expiring / kpis.total_inventory_value) + "% of inventory" : "No inventory";
  const ready = complete === total && total > 0;
  const metrics = [
    { icon: Boxes, label: "Inventory value", value: formatCurrency(kpis.total_inventory_value), note: "All warehouses" },
    { icon: CalendarClock, label: "Expiring in 60 days", value: formatCurrency(expiring), note: share },
    { icon: PackageX, label: "Stockout risk", value: formatNumber(kpis.projected_stockouts), note: "Products at risk" },
    { icon: ShoppingCart, label: "Recommended orders", value: formatCurrency(kpis.recommended_reorder_value), note: "Before approval" }
  ];

  function select(row: Action) {
    setSelection(actionKey(row));
    if (window.matchMedia("(max-width: 1120px)").matches) {
      window.requestAnimationFrame(() => {
        detail.current?.focus({ preventScroll: true });
        detail.current?.scrollIntoView({ block: "start" });
      });
    }
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Inventory overview</h1>
          <Link className={styles.freshness} href="/imports">
            {ready && !failed ? <CircleCheck size={15} /> : <CircleAlert size={15} className={styles.urgent} />}
            {refresh} <span>·</span> {ready ? "All " + total + " datasets imported" : complete + " of " + total + " datasets imported"}
            {failed > 0 && <strong className={styles.urgent}>{failed} failed</strong>}
          </Link>
        </div>
        <div className="toolbar">
          <button className="button secondary" type="button" onClick={onExport}><Download size={16} /> Export report</button>
          <Link className="button" href="/query"><Sparkles size={16} /> Ask StockSense</Link>
        </div>
      </header>
      <dl className={styles.metrics} aria-label="Operations metrics">
        {metrics.map(({ icon: Icon, label, value, note }) => (
          <div key={label}>
            <dt><Icon size={17} />{label}</dt>
            <dd>{value}<small>{note}</small></dd>
          </div>
        ))}
      </dl>
      <section className={styles.expiry} aria-label="Shelf life">
        <div className={styles.spread}><h3>Shelf life</h3><small>Inventory value by days to expiry</small></div>
        {buckets.some(row => row.value > 0) ? (
          <>
            <div className={styles.bar} aria-hidden="true">
              {buckets.filter(row => row.value > 0).map(row => (
                <i key={row.bucket} style={{ background: colors[row.bucket], flex: row.value }} />
              ))}
            </div>
            <div className={styles.legend}>
              {buckets.map(row => (
                <span key={row.bucket}>
                  <i style={{ background: colors[row.bucket] }} />
                  {row.bucket === "expired" ? "Expired" : row.bucket.replace("-", "–")} <b>{formatCurrency(row.value)}</b>
                </span>
              ))}
            </div>
          </>
        ) : <p>No inventory value to display. <Link className="table-link" href="/imports">Check inventory lots</Link></p>}
      </section>

      <section className={styles.layout} aria-labelledby="priority-heading">
        <div ref={list}>
          <div className={styles.spread}>
            <h2 id="priority-heading">Priority actions</h2>
            <Link href="/actions">Open review queue <ArrowUpRight size={16} /></Link>
          </div>
          <div className={styles.filters} role="group" aria-label="Priority filters">
            {(Object.keys(filters) as Filter[]).map(key => (
              <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setSelection(""); }}>
                {filters[key]} <span>{key === "All" ? actions.length : actions.filter(row => row.priority === key).length}</span>
              </button>
            ))}
          </div>
          <div className={styles.columns} aria-hidden="true">
            <span>Product / location</span><span>Reason</span><span>Due</span><span>Impact</span>
          </div>
          {visible.map(row => {
            const date = due(row.due_date);
            const { tone, label } = reason(row);
            return (
              <button key={actionKey(row)} className={styles.action} type="button" onClick={() => select(row)}
                aria-pressed={row === selected} aria-controls="selected-action">
                <span>
                  <strong>{String(row.product_name || row.sku)}</strong>
                  <small>{[row.lot_id || row.sku, row.warehouse].filter(Boolean).join(" · ")}</small>
                </span>
                <span><span className={`${styles.badge} ${tone}`}>{label}</span></span>
                <span className={date.urgent ? styles.urgent : undefined}><span className="sr-only">Due </span>{date.label}</span>
                <span><span className="sr-only">Impact </span>{String(row.financial_impact || "—")}</span>
                <ChevronRight size={16} />
              </button>
            );
          })}
          {!visible.length && <div className="empty-state" role="status">
            {actions.length ? "No actions at this priority." : "No inventory actions to review."}
          </div>}
        </div>
        {selected && (
          <aside className={styles.detail} id="selected-action" ref={detail} tabIndex={-1}
            aria-label="Selected action details" aria-live="polite">
            <ActionDetail row={selected} dashboard={dashboard} />
            <button type="button" className={styles.back} onClick={() => {
              list.current?.querySelector<HTMLButtonElement>('button[aria-controls][aria-pressed="true"]')?.focus();
            }}><ArrowUp size={15} /> Back to actions</button>
          </aside>
        )}
      </section>
    </>
  );
}
