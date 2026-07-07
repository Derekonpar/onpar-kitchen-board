import { NextResponse } from "next/server";
import { fetchGuestKitchenOrders } from "@/lib/gotab/kitchen-orders";
import { isGoTabConfigured } from "@/lib/gotab/config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    if (!isGoTabConfigured()) {
      return NextResponse.json(
        { error: "GoTab API is not configured. Add LOCATION_UUID and API keys in .env." },
        { status: 503 },
      );
    }

    const url = new URL(request.url);
    const foodOnly = url.searchParams.get("foodOnly") !== "false";

    const payload = await fetchGuestKitchenOrders({ foodOnly });
    return NextResponse.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load kitchen orders.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
