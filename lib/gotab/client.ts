import { getGoTabConfig, type GoTabConfig } from "./config";

type GraphQLResponse<T> = {
  data?: T;
  errors?: { message: string }[];
};

export async function getGoTabBearerToken(cfg: GoTabConfig): Promise<string> {
  if (cfg.bearer) return cfg.bearer;

  const res = await fetch("https://gotab.io/api/oauth/token", {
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

  const raw = await res.text();
  let body: { token?: string; message?: string };
  try {
    body = JSON.parse(raw) as { token?: string; message?: string };
  } catch {
    throw new Error(`GoTab OAuth invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
  }

  if (!body.token) {
    throw new Error(
      `GoTab OAuth failed (${res.status}): ${body.message || raw.slice(0, 300)}`,
    );
  }
  return body.token;
}

export async function gotabGraphQL<T>(
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const cfg = getGoTabConfig();
  const token = await getGoTabBearerToken(cfg);

  const res = await fetch(cfg.graphUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });

  const raw = await res.text();
  let body: GraphQLResponse<T>;
  try {
    body = JSON.parse(raw) as GraphQLResponse<T>;
  } catch {
    throw new Error(`GoTab GraphQL invalid JSON (${res.status}): ${raw.slice(0, 200)}`);
  }

  if (body.errors?.length) {
    throw new Error(
      `GoTab GraphQL: ${body.errors.map((e) => e.message).join("; ")}`,
    );
  }

  if (!body.data) {
    throw new Error(`GoTab GraphQL empty response (${res.status})`);
  }

  return body.data;
}
