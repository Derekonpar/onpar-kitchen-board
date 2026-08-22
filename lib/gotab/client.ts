import { getGoTabConfig, type GoTabConfig } from "./config";

type GraphQLResponse<T> = {
  data?: T;
  errors?: { message: string }[];
};

type CachedBearer = {
  token: string;
  expiresAt: number;
};

const GRAPHQL_MAX_ATTEMPTS = 3;
const GOTAB_FETCH_TIMEOUT_MS = 8_000;
const GRAPHQL_REQUEST_SPACING_MS = 300;
let cachedBearer: CachedBearer | null = null;
let bearerRequest: Promise<string> | null = null;
let graphQLRequestQueue: Promise<void> = Promise.resolve();
let nextGraphQLRequestAt = 0;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithTimeout(
  input: string,
  init: RequestInit,
): Promise<{ response: Response; raw: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GOTAB_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const raw = await response.text();
    return { response, raw };
  } finally {
    clearTimeout(timeout);
  }
}

export async function getGoTabBearerToken(cfg: GoTabConfig): Promise<string> {
  if (cfg.bearer) return cfg.bearer;

  if (cachedBearer && cachedBearer.expiresAt > Date.now()) {
    return cachedBearer.token;
  }

  if (bearerRequest) return bearerRequest;

  bearerRequest = requestGoTabBearerToken(cfg);
  try {
    return await bearerRequest;
  } finally {
    bearerRequest = null;
  }
}

async function requestGoTabBearerToken(cfg: GoTabConfig): Promise<string> {
  const { response: res, raw } = await fetchTextWithTimeout("https://gotab.io/api/oauth/token", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      api_access_id: cfg.accessId,
      api_access_secret: cfg.accessSecret,
    }),
  });

  let body: { token?: string; message?: string; expiresIn?: number };
  try {
    body = JSON.parse(raw) as { token?: string; message?: string; expiresIn?: number };
  } catch {
    throw new Error(`GoTab OAuth invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
  }

  if (!body.token) {
    throw new Error(
      `GoTab OAuth failed (${res.status}): ${body.message || raw.slice(0, 300)}`,
    );
  }

  const expiresInSeconds = Number(body.expiresIn);
  const safeLifetimeMs = Number.isFinite(expiresInSeconds) && expiresInSeconds > 0
    ? Math.max(1, Math.floor(expiresInSeconds * 0.9)) * 1000
    : 55 * 60 * 1000;
  cachedBearer = {
    token: body.token,
    expiresAt: Date.now() + safeLifetimeMs,
  };

  return body.token;
}

function invalidateCachedBearer(token: string): void {
  if (cachedBearer?.token === token) cachedBearer = null;
}

export function gotabGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const task = graphQLRequestQueue.then(async () => {
    const waitMs = Math.max(0, nextGraphQLRequestAt - Date.now());
    if (waitMs > 0) await wait(waitMs);

    try {
      return await runGoTabGraphQL<T>(query, variables);
    } finally {
      nextGraphQLRequestAt = Date.now() + GRAPHQL_REQUEST_SPACING_MS;
    }
  });

  graphQLRequestQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

async function runGoTabGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const cfg = getGoTabConfig();
  let token = await getGoTabBearerToken(cfg);

  for (let attempt = 0; attempt < GRAPHQL_MAX_ATTEMPTS; attempt += 1) {
    const { response: res, raw } = await fetchTextWithTimeout(cfg.graphUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
    });

    if (res.status === 401 && !cfg.bearer && attempt + 1 < GRAPHQL_MAX_ATTEMPTS) {
      invalidateCachedBearer(token);
      token = await getGoTabBearerToken(cfg);
      continue;
    }

    if (res.status === 429 && attempt + 1 < GRAPHQL_MAX_ATTEMPTS) {
      const retryAfterSeconds = Number(res.headers.get("retry-after"));
      const retryDelayMs = Number.isFinite(retryAfterSeconds)
        ? Math.max(300, retryAfterSeconds * 1000)
        : 500 * (attempt + 1);
      await wait(retryDelayMs);
      continue;
    }

    let body: GraphQLResponse<T>;
    try {
      body = JSON.parse(raw) as GraphQLResponse<T>;
    } catch {
      throw new Error(`GoTab GraphQL invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
    }

    if (body.errors?.length) {
      throw new Error(
        `GoTab GraphQL (${res.status}): ${body.errors.map((e) => e.message).join("; ")}`,
      );
    }

    if (!res.ok) {
      throw new Error(`GoTab GraphQL HTTP ${res.status}: ${raw.slice(0, 300)}`);
    }

    if (!body.data) {
      throw new Error(`GoTab GraphQL empty response (${res.status})`);
    }

    return body.data;
  }

  throw new Error("GoTab GraphQL request failed after retries");
}
