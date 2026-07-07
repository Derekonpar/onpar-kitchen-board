export type GoTabConfig = {
  locationUuid: string;
  accessId: string;
  accessSecret: string;
  bearer: string;
  graphUrl: string;
};

function firstEnv(...names: string[]): string {
  for (const name of names) {
    const value = (process.env[name] || "").trim();
    if (value) return value;
  }
  return "";
}

export function getGoTabConfig(): GoTabConfig {
  const locationUuid = firstEnv(
    "GOTAB_LOCATION_UUID",
    "LOCATION_UUID",
    "GO_TAB_LOCATION_UUID",
  );
  const accessId = firstEnv(
    "GOTAB_API_ACCESS_ID",
    "GO_TAB_API_ACCESS_KEY",
    "GO_TAB_API_ACCESS_ID",
    "GOTAB_API_ACCESS_KEY",
  );
  const accessSecret = firstEnv(
    "GOTAB_API_ACCESS_SECRET",
    "GO_TAB_API_ACCESS_SECRET",
  );
  const bearer = firstEnv("GOTAB_API_TOKEN", "GO_TAB_API_TOKEN");
  const graphUrl = (
    process.env.GOTAB_GRAPHQL_URL ||
    process.env.GO_TAB_GRAPHQL_URL ||
    "https://gotab.io/api/v2/graph"
  ).trim();

  if (!locationUuid) {
    throw new Error(
      "Missing GoTab location. Set LOCATION_UUID or GOTAB_LOCATION_UUID in .env",
    );
  }
  if (!bearer && (!accessId || !accessSecret)) {
    throw new Error(
      "Missing GoTab API credentials. Set GO_TAB_API_ACCESS_KEY and GO_TAB_API_ACCESS_SECRET (or GOTAB_API_TOKEN) in .env",
    );
  }

  return { locationUuid, accessId, accessSecret, bearer, graphUrl };
}

export function isGoTabConfigured(): boolean {
  try {
    getGoTabConfig();
    return true;
  } catch {
    return false;
  }
}
