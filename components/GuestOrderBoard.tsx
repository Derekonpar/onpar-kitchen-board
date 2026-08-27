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
const DENSE_GRID_VISIBLE_ITEM_LIMIT = 3;
const LOGO_SRC = "/images/on-par-logo.png";
const ORDER_FOOD_URL = "https://gotab.io/loc/onparentertainment/menu/food_2";
const ORDER_FOOD_QR_SRC = "/images/gotab-order-now-qr.svg";
const CLOCK_FORMATTER = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});

const PREVIEW_GUESTS = [
  "Christopher Bennett",
  "Samantha Rivera",
  "Matthew Johnson",
  "Taylor Morgan",
  "Jordan Williams",
  "Ashley Garcia",
  "Gregory Thompson",
  "Sydney Anderson",
  "Alex Rodriguez",
  "Morgan Campbell",
  "Jamie Mitchell",
] as const;

const PREVIEW_ITEMS: KitchenOrderItem[][] = [
  [
    { name: "Classic Cheeseburger", quantity: 1, status: "preparing", modifiers: "No onion · Add bacon" },
    { name: "Seasoned Fries", quantity: 1, status: "preparing", modifiers: null },
    { name: "Crispy Onion Rings", quantity: 1, status: "preparing", modifiers: null },
    { name: "Side Caesar Salad", quantity: 1, status: "preparing", modifiers: "Dressing on the side" },
    { name: "Chocolate Brownie", quantity: 1, status: "preparing", modifiers: null },
  ],
  [{ name: "Buffalo Chicken Wrap", quantity: 2, status: "preparing", modifiers: "Ranch on the side" }],
  [
    { name: "Pepperoni Flatbread", quantity: 1, status: "preparing", modifiers: null },
    { name: "Mozzarella Sticks", quantity: 1, status: "preparing", modifiers: null },
  ],
  [{ name: "Chicken Tenders & Fries", quantity: 1, status: "preparing", modifiers: "Honey mustard" }],
  [
    { name: "Loaded Nachos", quantity: 1, status: "preparing", modifiers: "No jalapeños" },
    { name: "Pretzel Bites", quantity: 1, status: "preparing", modifiers: null },
  ],
] as const;

function createPreviewPayload(orderCount: number): Payload {
  const now = Date.now();
  const active = Array.from({ length: orderCount }, (_, index): GuestKitchenOrder => ({
    orderUuid: `preview-order-${index + 1}`,
    orderNumber: 8201 + index,
    guestName: PREVIEW_GUESTS[index % PREVIEW_GUESTS.length],
    spotName: `Zone ${String.fromCharCode(65 + (index % 5))}`,
    status: "preparing",
    boardStatus: "preparing",
    placedAt: new Date(now - (orderCount - index) * 60_000).toISOString(),
    completedAt: null,
    elapsedSeconds: (orderCount - index) * 60,
    readyBy: null,
    items: PREVIEW_ITEMS[index % PREVIEW_ITEMS.length].map((item) => ({ ...item })),
  }));

  return {
    fiscalDay: "preview",
    refreshedAt: new Date(now).toISOString(),
    active,
    past: [],
  };
}

function getDevelopmentPreviewCount(): number | null {
  if (process.env.NODE_ENV === "production") return null;

  const rawCount = new URLSearchParams(window.location.search).get("previewCount");
  if (rawCount == null || rawCount.trim() === "") return null;

  const count = Number(rawCount);
  return Number.isInteger(count) && count >= 0 && count <= 20 ? count : null;
}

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

function queuePositionSuffix(position: number): string {
  const lastTwoDigits = position % 100;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 13) return "th";

  switch (position % 10) {
    case 1:
      return "st";
    case 2:
      return "nd";
    case 3:
      return "rd";
    default:
      return "th";
  }
}

function formatQueuePosition(position: number): string {
  return `${position}${queuePositionSuffix(position)}`;
}

function visibleItemLimitForQueue(cardCount: number): number {
  if (cardCount <= 2) return 13;
  if (cardCount === 3) return 12;
  if (cardCount === 4) return 5;
  if (cardCount <= 6) return 4;
  return DENSE_GRID_VISIBLE_ITEM_LIMIT;
}

function effectiveVisibleItemLimit(stageLimit: number, itemCount: number): number {
  // A four-card box can fit five rows or four rows plus the overflow flag.
  return stageLimit === 5 && itemCount > 5 ? 4 : stageLimit;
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
  visibleItemLimit = DENSE_GRID_VISIBLE_ITEM_LIMIT,
}: {
  order: GuestKitchenOrder;
  queuePosition?: number;
  queueTotal?: number;
  visibleItemLimit?: number;
}) {
  const displayName = formatGuestDisplayName(order.guestName);
  const queueOrdinal =
    order.boardStatus === "preparing" && queuePosition
      ? { number: queuePosition, suffix: queuePositionSuffix(queuePosition) }
      : null;
  const queueLabel = queueOrdinal ? formatQueuePosition(queueOrdinal.number) : null;
  const effectiveItemLimit = effectiveVisibleItemLimit(visibleItemLimit, order.items.length);
  const visibleItems = order.items.slice(0, effectiveItemLimit);
  const hiddenItemCount = Math.max(0, order.items.length - visibleItems.length);
  const hasDenseItemList = visibleItems.length >= DENSE_GRID_VISIBLE_ITEM_LIMIT;
  const hasPackedItemList = visibleItems.length >= 10;
  return (
    <article
      className={`board-card board-card--${order.boardStatus}${queueOrdinal ? " board-card--queued" : ""}${hasDenseItemList ? " board-card--item-dense" : ""}${hasPackedItemList ? " board-card--item-packed" : ""}`}
      aria-label={`${displayName}${order.orderNumber != null ? `, order ${order.orderNumber}` : ""}${queuePosition && queueTotal ? `, current preparation queue position ${queuePosition} of ${queueTotal}` : ""}, ${statusLabel(order.boardStatus)}`}
    >
      <header className="board-card__header">
        <div className={`board-card__name-block${queueLabel ? " board-card__name-block--queued" : ""}`}>
          <h3 className="board-card__name">{displayName}</h3>
          {queueOrdinal ? (
            <span className="board-card__queue-position" aria-hidden="true">
              <span className="board-card__queue-number">{queueOrdinal.number}</span>
              <span className="board-card__queue-suffix">{queueOrdinal.suffix}</span>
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

      <div className="board-card__order-summary">
        <ul className="board-card__items">
          {visibleItems.map((item, index) => (
            <li
              key={`${item.name}-${index}`}
              aria-label={`${item.quantity} ${item.name}${item.modifiers ? `, ${item.modifiers}` : ""}`}
            >
              <span className="board-item-qty">{item.quantity}×</span>
              <span className="board-item-copy">
                <span className="board-item-name">{item.name}</span>
                {item.modifiers ? <span className="board-item-mod">{item.modifiers}</span> : null}
              </span>
            </li>
          ))}
        </ul>
        {hiddenItemCount > 0 ? (
          <p
            className="board-card__more-items"
            aria-label={`${hiddenItemCount} more ${hiddenItemCount === 1 ? "item" : "items"} in this order`}
          >
            +{hiddenItemCount} more {hiddenItemCount === 1 ? "item" : "items"}
          </p>
        ) : null}
      </div>
    </article>
  );
}

export function GuestOrderBoard() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const previewCount = getDevelopmentPreviewCount();
    if (previewCount != null) {
      setData(createPreviewPayload(previewCount));
      setError(null);
      setLoading(false);
      return;
    }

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
  const preparingVisibleItemLimit = visibleItemLimitForQueue(visiblePreparing.length);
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
        <section className="board-empty board-order-now" aria-labelledby="order-now-title">
          <div className="board-order-now__copy">
            <h2 id="order-now-title">Order now be first in line</h2>
            <p>Scan to order food</p>
          </div>
          <a
            className="board-order-now__qr-link"
            href={ORDER_FOOD_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open the On Par food ordering menu in a new tab"
          >
            <Image
              src={ORDER_FOOD_QR_SRC}
              alt=""
              width={410}
              height={410}
              className="board-order-now__qr"
              unoptimized
              priority
            />
          </a>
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
          <div
            className="board-grid board-grid--capacity"
            data-card-count={visiblePreparing.length}
          >
            {visiblePreparing.map((order, index) => (
              <OrderCard
                key={order.orderUuid}
                order={order}
                queuePosition={index + 1}
                queueTotal={preparing.length}
                visibleItemLimit={preparingVisibleItemLimit}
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
