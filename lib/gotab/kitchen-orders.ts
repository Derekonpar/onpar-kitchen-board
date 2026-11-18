import { isFoodMenuCategory } from "@/lib/food-categories";
import { gotabGraphQL } from "./client";
import { formatGuestDisplayName } from "./guest-name";
import { getGoTabNumericLocationId } from "./location";
import { elapsedSecondsBetween, parseGoTabTimestamp } from "./time";

const ACTIVE_ORDER_STATUSES = ["SENT", "SCHEDULED", "HELD", "IN_TRANSIT"] as const;
const ORDER_PAGE_SIZE = 100;
const GOTAB_TIME_ZONE = process.env.GOTAB_TIME_ZONE?.trim() || "America/New_York";
const PAYLOAD_CACHE_MS = 5_000;

/** Add-ons / modifiers on their own KDS line — don't block meal completion. */
const KITCHEN_ADDON_CATEGORIES = new Set([
  "Extra Sauces and Cheese Dips",
]);

const KITCHEN_READY_STATUSES = new Set(["DISPATCHED", "PREPARED"]);

/** Internal EventHost tickets use this dedicated GoTab spot, never a guest pickup spot. */
const INTERNAL_EVENT_SPOT_NAMES = new Set(["tripleseat spot"]);

/** EventHost contract/refill products belong on the staff KDS, not the guest queue. */
const INTERNAL_EVENT_CATEGORIES = new Set(["event food"]);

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
  $after: Cursor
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
    after: $after
    orderBy: $orderBy
  ) {
    totalCount
    pageInfo {
      endCursor
      hasNextPage
    }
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
        first: 100
        filter: { voided: { equalTo: false } }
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
  name: string | null;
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
  name: string | null;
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

type RawOrdersConnection = {
  totalCount: number;
  nodes: RawOrder[];
  pageInfo: { endCursor: string | null; hasNextPage: boolean };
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

const payloadCache = new Map<
  string,
  { expiresAt: number; payload: KitchenOrdersPayload }
>();
const payloadRequests = new Map<string, Promise<KitchenOrdersPayload>>();

function fiscalDayIso(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: GOTAB_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function itemDisplayName(item: RawItem): string {
  return cleanText(item.name) || cleanText(item.product?.name) || "Menu item";
}

function isDepositOrder(order: RawOrder): boolean {
  const name = cleanText(order.name).toLowerCase();
  if (name.startsWith("deposit")) return true;
  return order.itemsList.every((item) => {
    const itemName = itemDisplayName(item).toLowerCase();
    const category = item.product?.category?.name?.toLowerCase() || "";
    return itemName.includes("deposit") || category === "reservations";
  });
}

function isInternalEventOrder(order: RawOrder): boolean {
  const spotName = order.spot?.name?.trim().toLowerCase() || "";
  return INTERNAL_EVENT_SPOT_NAMES.has(spotName);
}

function isKitchenItem(item: RawItem): boolean {
  const stream = item.accountingStream?.name?.toLowerCase() || "";
  const category = String(item.product?.category?.name || "").trim();
  const categoryLower = category.toLowerCase();
  const itemName = itemDisplayName(item).toLowerCase();

  if (itemName.includes("deposit")) return false;
  if (categoryLower === "reservations") return false;
  if (NON_KITCHEN_CATEGORIES.has(category)) return false;
  if (NON_KITCHEN_NAME_PATTERN.test(itemName)) return false;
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
  const name = itemDisplayName(item).toLowerCase();

  if (KITCHEN_ADDON_CATEGORIES.has(category)) return true;
  if (name.startsWith("extra ")) return true;
  return false;
}

function isKitchenMealItem(item: RawItem): boolean {
  return isKitchenItem(item) && !isKitchenAddon(item);
}

function isItemKitchenReady(item: RawItem): boolean {
  return KITCHEN_READY_STATUSES.has(item.status);
}

function getKitchenMealItems(raw: RawOrder): RawItem[] {
  return raw.itemsList.filter(
    (item) => Number(item.quantity) > 0 && isKitchenMealItem(item),
  );
}

function isGuestFacingItem(item: RawItem, foodOnly: boolean): boolean {
  const category = item.product?.category?.name?.trim().toLowerCase() || "";
  if (INTERNAL_EVENT_CATEGORIES.has(category)) return false;
  if (foodOnly) return isKitchenItem(item);

  const itemName = itemDisplayName(item).toLowerCase();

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

function cleanGuestName(raw: string | null | undefined): string {
  return cleanText(raw)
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
    order.status === "OFFLINE_DELIVERED"
  ) {
    return "completed";
  }
  if (order.status === "SCHEDULED") return "scheduled";

  const mealItems = getKitchenMealItems(order);
  const readinessItems = mealItems.length > 0
    ? mealItems
    : order.itemsList.filter(
        (item) => Number(item.quantity) > 0 && isKitchenItem(item),
      );
  if (readinessItems.length === 0) return "preparing";
  return readinessItems.every((item) => isItemKitchenReady(item)) ? "ready" : "preparing";
}

function completedAtFor(order: RawOrder, items: RawItem[]): string | null {
  const mealItems = items.filter((item) => isKitchenMealItem(item));
  const sourceItems = mealItems.length > 0 ? mealItems : items;
  const bumpedItems = sourceItems.filter((item) => isItemKitchenReady(item));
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
  if (isDepositOrder(order) || isInternalEventOrder(order)) return null;

  const filteredItems = order.itemsList.filter((item) => isGuestFacingItem(item, foodOnly));
  const items = filteredItems
    .map((item) => ({
      name: itemDisplayName(item),
      quantity: Math.round(Number(item.quantity || 1) * 100) / 100,
      status: item.status,
      modifiers: formatModifiers(item.optionsDisplay),
    }))
    .filter((item) => item.quantity > 0);

  if (items.length === 0) return null;

  const placedAt = order.placed || order.scheduled;
  const boardStatus = boardStatusFor(order, mode);
  const treatAsPast =
    mode === "past" || order.status === "DELIVERED" || order.status === "OFFLINE_DELIVERED";
  const completedAt = treatAsPast ? completedAtFor(order, filteredItems) : null;
  const elapsedSeconds =
    treatAsPast && placedAt && completedAt
      ? elapsedSecondsBetween(placedAt, completedAt)
      : null;

  return {
    orderUuid: order.orderUuid,
    orderNumber: order.orderSequenceNumber,
    guestName: formatGuestDisplayName(cleanGuestName(order.name)),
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

async function fetchOrdersForStatus(
  locationId: string,
  fiscalDay: string,
  status: string,
  options: {
    maxOrders?: number;
    orderBy: "PLACED_ASC" | "CREATED_DESC";
  },
): Promise<RawOrder[]> {
  const ordersByUuid = new Map<string, RawOrder>();
  let after: string | null = null;
  let expectedCount: number | null = null;
  let hasNextPage = true;

  do {
    const previousCursor: string | null = after;
    const previousSize: number = ordersByUuid.size;
    const remaining = options.maxOrders == null
      ? ORDER_PAGE_SIZE
      : Math.min(ORDER_PAGE_SIZE, options.maxOrders - ordersByUuid.size);
    if (remaining <= 0) break;

    const data: { orders: RawOrdersConnection | null } = await gotabGraphQL<{
      orders: RawOrdersConnection | null;
    }>(KITCHEN_ORDERS_QUERY, {
      locationId,
      fiscalDay,
      first: remaining,
      after,
      status,
      orderBy: [options.orderBy, "ORDER_UUID_ASC"],
    });

    if (!data.orders) {
      throw new Error(`GoTab orders ${status} returned no connection`);
    }

    const totalCount = Number(data.orders.totalCount);
    if (!Number.isFinite(totalCount) || totalCount < 0) {
      throw new Error(`GoTab orders ${status} returned an invalid total count`);
    }

    expectedCount = Math.min(totalCount, options.maxOrders ?? totalCount);
    const page = data.orders.nodes || [];
    for (const order of page) ordersByUuid.set(order.orderUuid, order);
    hasNextPage = Boolean(data.orders.pageInfo?.hasNextPage);
    after = data.orders.pageInfo?.endCursor || null;

    if (hasNextPage && !after) {
      throw new Error(`GoTab orders ${status} omitted its next-page cursor`);
    }

    if (hasNextPage && after === previousCursor) {
      throw new Error(`GoTab orders ${status} repeated its page cursor`);
    }

    if (hasNextPage && ordersByUuid.size === previousSize) {
      throw new Error(`GoTab orders ${status} made no pagination progress`);
    }

    if (page.length === 0 && ordersByUuid.size < expectedCount) {
      throw new Error(
        `GoTab orders ${status} stopped at ${ordersByUuid.size} of ${expectedCount}`,
      );
    }
  } while (hasNextPage && (expectedCount == null || ordersByUuid.size < expectedCount));

  if (expectedCount != null && ordersByUuid.size < expectedCount) {
    throw new Error(
      `GoTab orders ${status} returned ${ordersByUuid.size} of ${expectedCount}`,
    );
  }

  return [...ordersByUuid.values()];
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

async function fetchGuestKitchenOrdersFresh(
  foodOnly: boolean,
  fiscalDay: string,
): Promise<KitchenOrdersPayload> {
  const locationId = await getGoTabNumericLocationId();

  const activeResults = await Promise.allSettled(
    ACTIVE_ORDER_STATUSES.map((status) =>
      fetchOrdersForStatus(locationId, fiscalDay, status, {
        orderBy: "PLACED_ASC",
      }),
    ),
  );
  const activeBatches: RawOrder[][] = [];
  for (const result of activeResults) {
    if (result.status === "rejected") throw result.reason;
    activeBatches.push(result.value);
  }

  const activeByUuid = new Map<string, GuestKitchenOrder>();

  for (const batch of activeBatches) {
    for (const raw of batch) {
      const mapped = mapOrder(raw, foodOnly, "active");
      // This screen is the live preparation queue. GoTab can leave an order in
      // SENT after every real kitchen item has been bumped, so ready tickets
      // must fall off here instead of lingering on the guest display.
      if (mapped && mapped.boardStatus !== "ready") {
        activeByUuid.set(mapped.orderUuid, mapped);
      }
    }
  }

  return {
    fiscalDay,
    locationName: null,
    refreshedAt: new Date().toISOString(),
    active: sortActiveOrders([...activeByUuid.values()]),
    past: [],
    source: "gotab_graphql",
  };
}

export async function fetchGuestKitchenOrders(options?: {
  foodOnly?: boolean;
  fiscalDay?: string;
}): Promise<KitchenOrdersPayload> {
  const foodOnly = options?.foodOnly !== false;
  const fiscalDay = options?.fiscalDay || fiscalDayIso();
  const cacheKey = `${fiscalDay}:${foodOnly ? "food" : "all"}`;
  const now = Date.now();
  for (const [key, entry] of payloadCache) {
    if (entry.expiresAt <= now) payloadCache.delete(key);
  }
  const cached = payloadCache.get(cacheKey);

  if (cached) {
    return cached.payload;
  }

  const existingRequest = payloadRequests.get(cacheKey);
  if (existingRequest) return existingRequest;

  const request = fetchGuestKitchenOrdersFresh(foodOnly, fiscalDay)
    .then((payload) => {
      payloadCache.set(cacheKey, {
        expiresAt: Date.now() + PAYLOAD_CACHE_MS,
        payload,
      });
      return payload;
    })
    .finally(() => {
      payloadRequests.delete(cacheKey);
    });

  payloadRequests.set(cacheKey, request);
  return request;
}
