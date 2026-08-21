"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import {
  elapsedSecondsBetween,
  formatElapsed,
  formatLocalTime,
  parseGoTabTimestamp,
} from "@/lib/gotab/time";

type BoardTab = "active" | "past";

type KitchenOrderItem = {
  name: string;
  quantity: number;
  status: string;
  modifiers: string | null;
};

type GuestKitchenOrder = {
  orderUuid: string;
  orderNumber: number | null;
  guestName: string;
  spotName: string | null;
  status: string;
  boardStatus: "preparing" | "ready" | "scheduled" | "completed";
  placedAt: string | null;
  completedAt: string | null;
  elapsedSeconds: number | null;
  readyBy: string | null;
  items: KitchenOrderItem[];
};

type Payload = {
  fiscalDay: string;
  refreshedAt: string;
  active: GuestKitchenOrder[];
  past: GuestKitchenOrder[];
};

const REFRESH_MS = 12_000;
const LOGO_SRC = "/images/on-par-logo.png";
const CLOCK_FORMATTER = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

function CurrentClock() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <time
      className="board-clock"
      dateTime={now?.toISOString()}
      aria-label={now ? `Current time ${CLOCK_FORMATTER.format(now)}` : "Current time"}
    >
      {now ? CLOCK_FORMATTER.format(now) : "\u00A0"}
    </time>
  );
}

function statusLabel(status: GuestKitchenOrder["boardStatus"]): string {
  switch (status) {
    case "ready":
      return "Ready for pickup";
    case "scheduled":
      return "Scheduled";
    case "completed":
      return "Completed";
    default:
      return "In progress";
  }
}

function ElapsedTimer({
  startIso,
  endIso,
  referenceIso,
  live = false,
  label,
}: {
  startIso: string | null;
  endIso?: string | null;
  referenceIso?: string | null;
  live?: boolean;
  label?: string;
}) {
  const [now, setNow] = useState<number | null>(() => parseGoTabTimestamp(referenceIso));

  useEffect(() => {
    if (!live || !startIso) return;
    const referenceMs = parseGoTabTimestamp(referenceIso);
    const offsetMs = referenceMs == null ? 0 : referenceMs - Date.now();
    const tick = () => setNow(Date.now() + offsetMs);
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [live, referenceIso, startIso]);

  if (!startIso) return null;

  const startMs = parseGoTabTimestamp(startIso);
  if (startMs == null) return null;

  const endMs = endIso ? parseGoTabTimestamp(endIso) : live ? now : null;
  if (endMs == null) return null;

  const seconds = Math.max(0, Math.floor((endMs - startMs) / 1000));

  return (
    <div className="board-elapsed" aria-live="off">
      {label ? <span className="board-elapsed__label">{label}</span> : null}
      <span className="board-elapsed__value">{formatElapsed(seconds)}</span>
    </div>
  );
}

function OrderCard({
  order,
  referenceIso,
  variant = "active",
}: {
  order: GuestKitchenOrder;
  referenceIso: string | null;
  variant?: "active" | "past";
}) {
  const readyLabel = formatLocalTime(order.readyBy);
  const orderedLabel = formatLocalTime(order.placedAt);
  const completedLabel = formatLocalTime(order.completedAt);
  const isLive = variant === "active" && order.boardStatus !== "scheduled";
  const frozenSeconds =
    order.elapsedSeconds ??
    (order.placedAt && order.completedAt
      ? elapsedSecondsBetween(order.placedAt, order.completedAt)
      : null);

  return (
    <article className={`board-card board-card--${order.boardStatus}`}>
      <header className="board-card__header">
        <div className="board-card__number">
          {order.orderNumber != null ? `#${order.orderNumber}` : "Order"}
        </div>
        <div className="board-card__meta">
          <strong>{order.guestName}</strong>
          {order.spotName && !/karaoke|royal room|reservation/i.test(order.spotName) ? (
            <span>{order.spotName}</span>
          ) : null}
        </div>
        <span className={`board-badge board-badge--${order.boardStatus}`}>
          {statusLabel(order.boardStatus)}
        </span>
      </header>

      {isLive ? (
        <ElapsedTimer
          startIso={order.placedAt}
          referenceIso={referenceIso}
          live
          label="Time since order"
        />
      ) : variant === "past" && frozenSeconds != null ? (
        <div className="board-elapsed board-elapsed--frozen">
          <span className="board-elapsed__label">Total time</span>
          <span className="board-elapsed__value">{formatElapsed(frozenSeconds)}</span>
        </div>
      ) : null}

      <ul className="board-card__items">
        {order.items.map((item, index) => (
          <li key={`${item.name}-${index}`}>
            <span className="board-item-qty">{item.quantity}×</span>
            <span className="board-item-name">{item.name}</span>
            {item.modifiers ? <span className="board-item-mod">{item.modifiers}</span> : null}
          </li>
        ))}
      </ul>

      <footer className="board-card__footer">
        {variant === "past" ? (
          <>
            {orderedLabel && completedLabel ? (
              <span>
                {orderedLabel} → {completedLabel}
              </span>
            ) : null}
          </>
        ) : (
          <>
            {orderedLabel ? <span>Ordered {orderedLabel}</span> : null}
            {readyLabel ? <span>Est. ready {readyLabel}</span> : null}
          </>
        )}
      </footer>
    </article>
  );
}

export function GuestOrderBoard() {
  const [tab, setTab] = useState<BoardTab>("active");
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/kitchen-orders?foodOnly=true", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load orders");
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  const activeOrders = data?.active ?? [];
  const pastOrders = data?.past ?? [];
  const preparing = activeOrders.filter((o) => o.boardStatus === "preparing");
  const ready = activeOrders.filter((o) => o.boardStatus === "ready");
  const scheduled = activeOrders.filter((o) => o.boardStatus === "scheduled");

  return (
    <div className="board-shell">
      <header className="board-header">
        <div className="board-brand">
          <Image
            src={LOGO_SRC}
            alt="On Par Entertainment"
            width={300}
            height={154}
            className="board-brand__logo"
            priority
          />
          <h1 className="board-brand__title">Kitchen Queue</h1>
        </div>
        <CurrentClock />
      </header>

      <nav className="board-tabs" aria-label="Board views">
        <button
          type="button"
          className={`board-tab ${tab === "active" ? "active" : ""}`}
          onClick={() => setTab("active")}
          aria-pressed={tab === "active"}
        >
          Active
          {activeOrders.length > 0 ? <span className="board-tab__count">{activeOrders.length}</span> : null}
        </button>
        <button
          type="button"
          className={`board-tab ${tab === "past" ? "active" : ""}`}
          onClick={() => setTab("past")}
          aria-pressed={tab === "past"}
        >
          Past orders
          {pastOrders.length > 0 ? <span className="board-tab__count">{pastOrders.length}</span> : null}
        </button>
      </nav>

      {tab === "active" ? (
        <>
          {!loading && !error && activeOrders.length === 0 ? (
            <section className="board-empty">
              <span className="board-empty__icon" aria-hidden="true">✓</span>
              <h2>Kitchen is all caught up</h2>
              <p>New food orders will appear here automatically.</p>
            </section>
          ) : null}

          {ready.length > 0 ? (
            <section className="board-section">
              <h2 className="board-section__title board-section__title--ready">
                Ready for pickup <span className="board-section__count">{ready.length}</span>
              </h2>
              <div className="board-grid">
                {ready.map((order) => (
                  <OrderCard key={order.orderUuid} order={order} referenceIso={data?.refreshedAt ?? null} />
                ))}
              </div>
            </section>
          ) : null}

          {preparing.length > 0 ? (
            <section className="board-section">
              <h2 className="board-section__title board-section__title--preparing">
                Being prepared <span className="board-section__count">{preparing.length}</span>
              </h2>
              <div className="board-grid">
                {preparing.map((order) => (
                  <OrderCard key={order.orderUuid} order={order} referenceIso={data?.refreshedAt ?? null} />
                ))}
              </div>
            </section>
          ) : null}

          {scheduled.length > 0 ? (
            <section className="board-section">
              <h2 className="board-section__title board-section__title--scheduled">
                Scheduled <span className="board-section__count">{scheduled.length}</span>
              </h2>
              <div className="board-grid">
                {scheduled.map((order) => (
                  <OrderCard key={order.orderUuid} order={order} referenceIso={data?.refreshedAt ?? null} />
                ))}
              </div>
            </section>
          ) : null}
        </>
      ) : (
        <>
          {!loading && !error && pastOrders.length === 0 ? (
            <section className="board-empty">
              <span className="board-empty__icon board-empty__icon--past" aria-hidden="true">↺</span>
              <h2>No completed orders yet</h2>
              <p>Delivered food orders from today will show up here.</p>
            </section>
          ) : null}

          {pastOrders.length > 0 ? (
            <section className="board-section">
              <h2 className="board-section__title board-section__title--completed">
                Completed <span className="board-section__count">{pastOrders.length}</span>
              </h2>
              <p className="board-section__note">Most recent first · last {pastOrders.length} orders</p>
              <div className="board-grid">
                {pastOrders.map((order) => (
                  <OrderCard
                    key={order.orderUuid}
                    order={order}
                    referenceIso={data?.refreshedAt ?? null}
                    variant="past"
                  />
                ))}
              </div>
            </section>
          ) : null}
        </>
      )}

    </div>
  );
}
