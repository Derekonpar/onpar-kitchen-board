import { getGoTabConfig } from "./config";
import { gotabGraphQL } from "./client";

let cachedNumericLocationId: string | null = null;

const LOCATION_QUERY = `query LocationByUuid($locationUuid: String!) {
  location(locationUuid: $locationUuid) {
    locationId
    locationUuid
    name
  }
}`;

export async function getGoTabNumericLocationId(): Promise<string> {
  if (cachedNumericLocationId) return cachedNumericLocationId;

  const { locationUuid } = getGoTabConfig();
  const data = await gotabGraphQL<{
    location: { locationId: string; locationUuid: string; name: string } | null;
  }>(LOCATION_QUERY, { locationUuid });

  const locationId = data.location?.locationId;
  if (!locationId) {
    throw new Error(`GoTab location not found for UUID ${locationUuid}`);
  }

  cachedNumericLocationId = String(locationId);
  return cachedNumericLocationId;
}
