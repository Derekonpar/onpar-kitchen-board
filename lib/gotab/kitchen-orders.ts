import { isFoodMenuCategory } from "@/lib/food-categories";
import { gotabGraphQL } from "./client";
import { getGoTabNumericLocationId } from "./location";
import { elapsedSecondsBetween, parseGoTabTimestamp } from "./time";

const ACTIVE_ORDER_STATUSES = ["SENT", "SCHEDULED", "HELD", "IN_TRANSIT"] as const;
const PAST_ORDER_STATUSES = ["DELIVERED", "OFFLINE_DELIVERED"] as const;
const PAST_ORDER_LIMIT = 40;

/** Add-ons / modifiers on their own KDS line — don't block meal completion. */
const KITCHEN_ADDON_CATEGORIES = new Set([
  "Extra Sauces and Cheese Dips",
]);

const KITCHEN_DONE_STATUSES = new Set(["DISPATCHED", "PREPARED", "PARTIALED"]);

/** Never show on the kitchen board — rooms, karaoke, entertainment, reservations. */
const NON_KITCHEN_CATEGORIES = new Set([
  "Karaoke",
  "Entertainment",
  "Reservations",
  "Merchandise",
  "Open Item",
]);

const NON_KITCHEN_NAME_PATTERN =
  /\b(karaoke|royal room|ocean room|room rental|fri-sat|fri sat|sat-sun|reservation deposit|deposit -)\b/i;

const KITCHEN_ORDERS_QUERY = `query KitchenOrders(
  $locationId: BigInt!
  $fiscalDay: Date!
  $first: Int!
  $status: OrderStatus!
  $orderBy: [OrdersOrderBy!]!
) {
  orders(
    filter: {
      locationId: { equalTo: $locationId }
      fiscalDay: { equalTo: $fiscalDay }
      status: { equalTo: $status }
    }
    first: $first
    offset: 0
    orderBy: $orderBy
  ) {
    totalCount
    nodes {
      orderUuid
      name
      status
      placed
      scheduled
      dispatched
      prepared
      fulfilled
      orderSequenceNumber
      orderPrepTimeMs
      serverName
      spot {
        name
      }
      itemsList(
        first: 30
        filter: { voided: { equalTo: false }, comped: { equalTo: false } }
      ) {
        name
        quantity
        status
        dispatched
        notes
        optionsDisplay
        product {
          name
          category {
            name
          }
        }
        accountingStream {
          name
        }
      }
    }
  }
}`;

type RawItem = {
  name: string;
  quantity: number;
  status: string;
  dispatched: string | null;
  notes: string | null;
  optionsDisplay: unknown;
  product: { name: string; category: { name: string } | null } | null;
  accountingStream: { name: string } | null;
};

type RawOrder = {
  orderUuid: string;
  name: string;
  status: string;
  placed: string | null;
  scheduled: string | null;
  dispatched: string | null;
  prepared: string | null;
  fulfilled: string | null;
  orderSequenceNumber: number | null;
  orderPrepTimeMs: number | null;
  serverName: string | null;
  spot: { name: string } | null;
  itemsList: RawItem[];
};

export type KitchenOrderItem = {
  name: string;
  quantity: number;
  status: string;
  modifiers: string | null;
};

export type GuestKitchenOrder = {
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

export type KitchenOrdersPayload = {
  fiscalDay: string;
  locationName: string | null;
  refreshedAt: string;
  active: GuestKitchenOrder[];
  past: GuestKitchenOrder[];
  source: "gotab_graphql";
};

function fiscalDayIso(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isDepositOrder(order: RawOrder): boolean {
  const name = order.name.trim().toLowerCase();
  if (name.startsWith("deposit")) return true;
  return order.itemsList.every((item) => {
    const itemName = item.name.trim().toLowerCase();
    const category = item.product?.category?.name?.toLowerCase() || "";
    return itemName.includes("deposit") || category === "reservations";
  });
}

function isKitchenItem(item: RawItem): boolean {
  const stream = item.accountingStream?.name?.toLowerCase() || "";
  const category = String(item.product?.category?.name || "").trim();
  const categoryLower = category.toLowerCase();
  const itemName = item.name.trim().toLowerCase();

  if (itemName.includes("deposit")) return false;
  if (categoryLower === "reservations") return false;
  if (NON_KITCHEN_CATEGORIES.has(category)) return false;
  if (NON_KITCHEN_NAME_PATTERN.test(item.name)) return false;
  if (stream === "beverage") return false;
  if (categoryLower === "beverage" || categoryLower === "wine" || categoryLower === "soda pop") {
    return false;
  }
  if (stream === "sales" && categoryLower === "karaoke") return false;

  if (stream === "food") return true;
  if (isFoodMenuCategory(category)) return true;

  return false;
}

function isKitchenAddon(item: RawItem): boolean {
  const category = String(item.product?.category?.name || "").trim();
  const name = item.name.trim().toLowerCase();

  if (KITCHEN_ADDON_CATEGORIES.has(category)) return true;
  if (name.startsWith("extra ")) return true;
  return false;
}

function isKitchenMealItem(item: RawItem): boolean {
  return isKitchenItem(item) && !isKitchenAddon(item);
}

function isItemKitchenDone(item: RawItem): boolean {
  return KITCHEN_DONE_STATUSES.has(item.status);
}

function getKitchenMealItems(raw: RawOrder): RawItem[] {
  return raw.itemsList.filter((item) => isKitchenMealItem(item));
}

function isKitchenComplete(raw: RawOrder): boolean {
  const mealItems = getKitchenMealItems(raw);
  if (mealItems.length === 0) return false;
  return mealItems.every((item) => isItemKitchenDone(item));
}

function isGuestFacingItem(item: RawItem, foodOnly: boolean): boolean {
  if (foodOnly) return isKitchenMealItem(item);

  const stream = item.accountingStream?.name?.toLowerCase() || "";
  const category = item.product?.category?.name?.toLowerCase() || "";
  const itemName = item.name.trim().toLowerCase();

  if (itemName.includes("deposit")) return false;
  if (category === "reservations") return false;

  return true;
}

function formatModifiers(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  if (typeof value === "object") {
    if (Array.isArray(value) && value.length === 0) return null;
    const text = JSON.stringify(value);
    return text === "{}" || text === "[]" ? null : text;
  }
  return String(value);
}

function cleanGuestName(raw: string): string {
  return raw
    .replace(/^deposit\s*-\s*/i, "")
    .replace(/\s*-\s*reservation.*/i, "")
    .trim();
}

function boardStatusFor(
  order: RawOrder,
  mode: "active" | "past",
): GuestKitchenOrder["boardStatus"] {
  if (
    mode === "past" ||
    order.status === "DELIVERED" ||
    order.status === "OFFLINE_DELIVERED" ||
    isKitchenComplete(order)
  ) {
    return "completed";
  }
  if (order.status === "SCHEDULED") return "scheduled";

  const mealItems = getKitchenMealItems(order);
  if (mealItems.length === 0) return "preparing";
  return mealItems.every((item) => isItemKitchenDone(item)) ? "ready" : "preparing";
}

function completedAtFor(order: RawOrder, items: RawItem[]): string | null {
  const mealItems = items.filter((item) => isKitchenMealItem(item));
  const sourceItems = mealItems.length > 0 ? mealItems : items;
  const bumpedItems = sourceItems.filter((item) => isItemKitchenDone(item));
  const itemTimes = bumpedItems
    .map((item) => item.dispatched)
    .filter(Boolean) as string[];

  if (itemTimes.length > 0) {
    return itemTimes.sort(
      (a, b) => (parseGoTabTimestamp(b) ?? 0) - (parseGoTabTimestamp(a) ?? 0),
    )[0];
  }

  return order.prepared || order.dispatched || order.placed || order.scheduled;
}

function readyByIso(placed: string | null, prepMs: number | null): string | null {
  const placedTime = parseGoTabTimestamp(placed);
  if (placedTime == null || !prepMs) return null;
  return new Date(placedTime + prepMs).toISOString();
}

function mapOrder(
  order: RawOrder,
  foodOnly: boolean,
  mode: "active" | "past",
): GuestKitchenOrder | null {
  if (isDepositOrder(order)) return null;

  const filteredItems = order.itemsList.filter((item) => isGuestFacingItem(item, foodOnly));
  const items = filteredItems
    .map((item) => ({
      name: item.name.trim(),
      quantity: Math.round(Number(item.quantity || 1) * 100) / 100,
      status: item.status,
      modifiers: formatModifiers(item.optionsDisplay),
    }))
    .filter((item) => item.quantity > 0);

  if (items.length === 0) return null;

  const placedAt = order.placed || order.scheduled;
  const kitchenDone = isKitchenComplete(order);
  const boardStatus = boardStatusFor(order, mode);
  const treatAsPast =
    mode === "past" || kitchenDone || order.status === "DELIVERED" || order.status === "OFFLINE_DELIVERED";
  const completedAt = treatAsPast ? completedAtFor(order, filteredItems) : null;
  const elapsedSeconds =
    treatAsPast && placedAt && completedAt
      ? elapsedSecondsBetween(placedAt, completedAt)
      : null;

  return {
    orderUuid: order.orderUuid,
    orderNumber: order.orderSequenceNumber,
    guestName: cleanGuestName(order.name) || "Guest",
    spotName: order.spot?.name?.trim() || null,
    status: order.status,
    boardStatus,
    placedAt,
    completedAt,
    elapsedSeconds,
    readyBy: readyByIso(placedAt, order.orderPrepTimeMs),
    items,
  };
}

async function fetchOrdersForStatusSafe(
  locationId: string,
  fiscalDay: string,
  status: string,
  options: { first: number; orderBy: "PLACED_ASC" | "CREATED_DESC" },
): Promise<RawOrder[]> {
  try {
    return await fetchOrdersForStatus(locationId, fiscalDay, status, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`GoTab orders ${status} failed:`, message);
    return [];
  }
}

async function fetchOrdersForStatus(
  locationId: string,
  fiscalDay: string,
  status: string,
  options: { first: number; orderBy: "PLACED_ASC" | "CREATED_DESC" },
): Promise<RawOrder[]> {
  const data = await gotabGraphQL<{ orders: { nodes: RawOrder[] } }>(KITCHEN_ORDERS_QUERY, {
    locationId,
    fiscalDay,
    first: options.first,
    status,
    orderBy: [options.orderBy],
  });
  return data.orders?.nodes || [];
}

function sortActiveOrders(orders: GuestKitchenOrder[]): GuestKitchenOrder[] {
  return [...orders].sort((a, b) => {
    const rank = (status: GuestKitchenOrder["boardStatus"]) =>
      status === "ready" ? 1 : status === "preparing" ? 0 : 2;
    const statusDiff = rank(a.boardStatus) - rank(b.boardStatus);
    if (statusDiff !== 0) return statusDiff;
    return (a.orderNumber ?? 9999) - (b.orderNumber ?? 9999);
  });
}

function sortPastOrders(orders: GuestKitchenOrder[]): GuestKitchenOrder[] {
  return [...orders].sort((a, b) => {
    const aTime = parseGoTabTimestamp(a.completedAt) ?? 0;
    const bTime = parseGoTabTimestamp(b.completedAt) ?? 0;
    return bTime - aTime;
  });
}

export async function fetchGuestKitchenOrders(options?: {
  foodOnly?: boolean;
  fiscalDay?: string;
}): Promise<KitchenOrdersPayload> {
  const foodOnly = options?.foodOnly !== false;
  const fiscalDay = options?.fiscalDay || fiscalDayIso();
  const locationId = await getGoTabNumericLocationId();

  const [activeBatches, pastBatches] = await Promise.all([
    Promise.all(
      ACTIVE_ORDER_STATUSES.map((status) =>
        fetchOrdersForStatusSafe(locationId, fiscalDay, status, {
          first: 40,
          orderBy: "PLACED_ASC",
        }),
      ),
    ),
    Promise.all(
      PAST_ORDER_STATUSES.map((status) =>
        fetchOrdersForStatusSafe(locationId, fiscalDay, status, {
          first: PAST_ORDER_LIMIT,
          orderBy: "CREATED_DESC",
        }),
      ),
    ),
  ]);

  const activeByUuid = new Map<string, GuestKitchenOrder>();
  const pastByUuid = new Map<string, GuestKitchenOrder>();

  for (const batch of activeBatches) {
    for (const raw of batch) {
      if (isKitchenComplete(raw)) {
        const mapped = mapOrder(raw, foodOnly, "past");
        if (mapped) pastByUuid.set(mapped.orderUuid, mapped);
        continue;
      }
      const mapped = mapOrder(raw, foodOnly, "active");
      if (mapped) activeByUuid.set(mapped.orderUuid, mapped);
    }
  }

  for (const batch of pastBatches) {
    for (const raw of batch) {
      const mapped = mapOrder(raw, foodOnly, "past");
      if (mapped) pastByUuid.set(mapped.orderUuid, mapped);
    }
  }

  // Don't show delivered orders in both tabs.
  for (const uuid of pastByUuid.keys()) {
    activeByUuid.delete(uuid);
  }

  return {
    fiscalDay,
    locationName: null,
    refreshedAt: new Date().toISOString(),
    active: sortActiveOrders([...activeByUuid.values()]),
    past: sortPastOrders([...pastByUuid.values()]).slice(0, PAST_ORDER_LIMIT),
    source: "gotab_graphql",
  };
}
