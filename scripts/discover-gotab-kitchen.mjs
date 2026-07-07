/**
 * GoTab kitchen / KDS order discovery
 *
 * Usage:
 *   npm run discover:gotab-kitchen
 *   node scripts/discover-gotab-kitchen.mjs 2026-06-18
 *   node scripts/discover-gotab-kitchen.mjs --all
 */

import "dotenv/config";

const GRAPH_URL = (process.env.GOTAB_GRAPHQL_URL || "https://gotab.io/api/v2/graph").trim();

const QUERY = `query KitchenOrders($locationId: BigInt!, $fiscalDay: Date!, $status: OrderStatus!) {
  orders(
    filter: { locationId: { equalTo: $locationId }, fiscalDay: { equalTo: $fiscalDay }, status: { equalTo: $status } }
    first: 20
    offset: 0
    orderBy: PLACED_ASC
  ) {
    totalCount
    nodes {
      orderUuid
      name
      status
      orderSequenceNumber
      orderPrepTimeMs
      placed
      spot { name }
      itemsList(first: 20, filter: { voided: { equalTo: false }, comped: { equalTo: false } }) {
        name
        quantity
        status
        accountingStream { name }
        product { category { name } }
      }
    }
  }
}`;

function firstEnv(...names) {
  for (const name of names) {
    const value = (process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const raw = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Invalid JSON (${res.status}): ${raw.slice(0, 300)}`);
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${JSON.stringify(parsed).slice(0, 400)}`);
  return parsed;
}

async function getBearerToken() {
  const bearer = firstEnv("GOTAB_API_TOKEN", "GO_TAB_API_TOKEN");
  if (bearer) return bearer;
  const body = await postJson("https://gotab.io/api/oauth/token", {
    api_access_id: firstEnv("GOTAB_API_ACCESS_ID", "GO_TAB_API_ACCESS_KEY"),
    api_access_secret: firstEnv("GOTAB_API_ACCESS_SECRET", "GO_TAB_API_ACCESS_SECRET"),
  });
  if (!body.token) throw new Error("GoTab OAuth failed");
  return body.token;
}

function fiscalDayIso(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isFoodItem(item) {
  const stream = item.accountingStream?.name?.toLowerCase() || "";
  const category = item.product?.category?.name?.toLowerCase() || "";
  if (stream === "food" || stream === "beverage") return true;
  return category && !["entertainment", "reservations", "merchandise"].includes(category);
}

async function main() {
  const locationUuid = firstEnv("GOTAB_LOCATION_UUID", "LOCATION_UUID");
  if (!locationUuid) throw new Error("Missing LOCATION_UUID in .env");

  const token = await getBearerToken();
  const locBody = await postJson(
    GRAPH_URL,
    {
      query: `query($uuid: String!){ location(locationUuid: $uuid){ locationId name } }`,
      variables: { uuid: locationUuid },
    },
    { Authorization: `Bearer ${token}` },
  );
  const locationId = locBody.data?.location?.locationId;
  if (!locationId) throw new Error("Location not found");

  const fiscalDay = process.argv[2]?.startsWith("--") ? fiscalDayIso() : process.argv[2] || fiscalDayIso();
  const foodOnly = !process.argv.includes("--all");

  console.log(`\n${locBody.data.location.name} — kitchen orders for ${fiscalDay}\n`);

  for (const status of ["SENT", "SCHEDULED", "HELD"]) {
    const body = await postJson(
      GRAPH_URL,
      { query: QUERY, variables: { locationId, fiscalDay, status } },
      { Authorization: `Bearer ${token}` },
    );
    if (body.errors?.length) throw new Error(body.errors.map((e) => e.message).join("; "));

    const nodes = body.data?.orders?.nodes || [];
    if (!nodes.length) continue;

    console.log(`=== ${status} (${body.data.orders.totalCount}) ===`);
    for (const order of nodes) {
      const items = (order.itemsList || []).filter((item) => !foodOnly || isFoodItem(item));
      if (foodOnly && !items.length) continue;
      console.log(`#${order.orderSequenceNumber ?? "?"} ${order.name.trim()} · ${order.spot?.name || "—"}`);
      for (const item of items) {
        console.log(`  ${item.quantity}x ${item.name} [${item.status}]`);
      }
      console.log("");
    }
  }
}

main().catch((err) => {
  console.error("Discovery failed:", err.message);
  process.exit(1);
});
