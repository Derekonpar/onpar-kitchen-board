"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { formatGuestDisplayName } from "@/lib/gotab/guest-name";
import { parseGoTabTimestamp } from "@/lib/gotab/time";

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
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_VISIBLE_PREPARING_ORDERS = 10;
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

function formatQueuePosition(position: number): string {
  const lastTwoDigits = position % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 13) return `${position}th`;

  switch (position % 10) {
    case 1:
      return `${position}st`;
    case 2:
      return `${position}nd`;
    case 3:
      return `${position}rd`;
    default:
      return `${position}th`;
  }
}

function compareQueueOrder(a: GuestKitchenOrder, b: GuestKitchenOrder): number {
  const aPlacedAt = parseGoTabTimestamp(a.placedAt);
  const bPlacedAt = parseGoTabTimestamp(b.placedAt);

  if (aPlacedAt != null && bPlacedAt != null && aPlacedAt !== bPlacedAt) {
    return aPlacedAt - bPlacedAt;
  }
  if (aPlacedAt != null) return -1;
  if (bPlacedAt != null) return 1;

  if (a.orderNumber != null && b.orderNumber != null && a.orderNumber !== b.orderNumber) {
    return a.orderNumber - b.orderNumber;
  }
  if (a.orderNumber != null) return -1;
  if (b.orderNumber != null) return 1;
  return a.orderUuid.localeCompare(b.orderUuid);
}

function OrderCard({
  order,
  queuePosition,
  queueTotal,
}: {
  order: GuestKitchenOrder;
  queuePosition?: number;
  queueTotal?: number;
}) {
  const displayName = formatGuestDisplayName(order.guestName);
  const queueLabel =
    order.boardStatus === "preparing" && queuePosition
      ? formatQueuePosition(queuePosition)
      : null;
  return (
    <article
      className={`board-card board-card--${order.boardStatus}`}
      aria-label={`${displayName}${order.orderNumber != null ? `, order ${order.orderNumber}` : ""}${queuePosition && queueTotal ? `, current preparation queue position ${queuePosition} of ${queueTotal}` : ""}, ${statusLabel(order.boardStatus)}`}
    >
      <header className="board-card__header">
        <div className={`board-card__name-block${queueLabel ? " board-card__name-block--queued" : ""}`}>
          <h3 className="board-card__name">{displayName}</h3>
          {queueLabel ? (
            <span className="board-card__queue-position" aria-hidden="true">
              {queueLabel}
            </span>
          ) : null}
        </div>
        <div className="board-card__details">
          <div className="board-card__meta">
            {order.orderNumber != null ? <span>Order #{order.orderNumber}</span> : null}
            {order.spotName && !/karaoke|royal room|reservation/i.test(order.spotName) ? (
              <span>{order.spotName}</span>
            ) : null}
          </div>
          <span className={`board-badge board-badge--${order.boardStatus}`}>
            {statusLabel(order.boardStatus)}
          </span>
        </div>
      </header>

      <ul className="board-card__items">
        {order.items.map((item, index) => (
          <li key={`${item.name}-${index}`}>
            <span className="board-item-qty">{item.quantity}×</span>
            <span className="board-item-name">{item.name}</span>
            {item.modifiers ? <span className="board-item-mod">{item.modifiers}</span> : null}
          </li>
        ))}
      </ul>
    </article>
  );
}

export function GuestOrderBoard() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stopped = false;
    let controller: AbortController | null = null;
    let timer: number | null = null;

    const refresh = async () => {
      const startedAt = Date.now();
      const requestController = new AbortController();
      controller = requestController;
      const requestTimeout = window.setTimeout(
        () => requestController.abort(),
        REQUEST_TIMEOUT_MS,
      );

      try {
        const res = await fetch("/api/kitchen-orders?foodOnly=true", {
          cache: "no-store",
          signal: requestController.signal,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to load orders");
        if (stopped) return;
        setData(json);
        setError(null);
      } catch (err) {
        if (stopped) return;
        setError(
          requestController.signal.aborted
            ? "Kitchen queue refresh timed out"
            : err instanceof Error ? err.message : "Load failed",
        );
      } finally {
        window.clearTimeout(requestTimeout);
        if (!stopped) {
          setLoading(false);
          const elapsedMs = Date.now() - startedAt;
          timer = window.setTimeout(
            () => void refresh(),
            Math.max(1_000, REFRESH_MS - elapsedMs),
          );
        }
      }
    };

    void refresh();

    return () => {
      stopped = true;
      if (timer != null) window.clearTimeout(timer);
      controller?.abort();
    };
  }, []);

  const activeOrders = data?.active ?? [];
  const preparing = activeOrders
    .filter((o) => o.boardStatus === "preparing")
    .sort(compareQueueOrder);
  const visiblePreparing = preparing.slice(0, MAX_VISIBLE_PREPARING_ORDERS);
  const hiddenPreparingCount = preparing.length - visiblePreparing.length;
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

      {loading && !data ? (
        <section className="board-empty" role="status">
          <span className="board-empty__icon" aria-hidden="true">…</span>
          <h2>Connecting to kitchen queue</h2>
          <p>Orders will appear automatically.</p>
        </section>
      ) : null}

      {!loading && error && !data ? (
        <section className="board-empty" role="status">
          <span className="board-empty__icon" aria-hidden="true">!</span>
          <h2>Kitchen queue is reconnecting</h2>
          <p>Orders will return automatically.</p>
        </section>
      ) : null}

      {error && data ? (
        <aside className="board-overflow-notice" role="status">
          <span className="board-overflow-notice__count" aria-hidden="true">!</span>
          <span>Reconnecting — showing the last update</span>
        </aside>
      ) : null}

      {!loading && !error && data && activeOrders.length === 0 ? (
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
              <OrderCard key={order.orderUuid} order={order} />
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
            {visiblePreparing.map((order, index) => (
              <OrderCard
                key={order.orderUuid}
                order={order}
                queuePosition={index + 1}
                queueTotal={preparing.length}
              />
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
              <OrderCard key={order.orderUuid} order={order} />
            ))}
          </div>
        </section>
      ) : null}

      {hiddenPreparingCount > 0 ? (
        <aside
          className="board-overflow-notice"
          aria-label={`${hiddenPreparingCount} additional ${hiddenPreparingCount === 1 ? "order is" : "orders are"} being prepared but not shown`}
        >
          <span className="board-overflow-notice__count">+{hiddenPreparingCount}</span>
          <span>
            {hiddenPreparingCount === 1 ? "additional order is" : "additional orders are"} being prepared
          </span>
        </aside>
      ) : null}

    </div>
  );
}
