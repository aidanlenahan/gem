// Shared target for the integration tests. They create users, groups and
// events, so they must never run against production. There are no defaults:
// CI sets both variables (see .github/workflows/security.yml).
const PROD_API = [/^https?:\/\/(127\.0\.0\.1|localhost):4000\b/, /api-gem\.alenahan\.net/];

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Integration tests need ${name} set explicitly (a throwaway API and database, never prod).`);
  }
  return value;
}

export const API_BASE = required("API_BASE_URL");
export const DB_URL = required("DATABASE_URL");

if (PROD_API.some((re) => re.test(API_BASE))) {
  throw new Error(`Refusing to run integration tests against ${API_BASE}: that is the production API.`);
}
const dbName = new URL(DB_URL).pathname.replace(/^\//, "");
if (/prod/i.test(dbName)) {
  throw new Error(`Refusing to run integration tests against database "${dbName}".`);
}

/**
 * Reads a /auth/dev-token response. The API sets the JWT as the httpOnly
 * `gem_token` cookie (body has only `user`); the tests send it back as a
 * Bearer header, which @fastify/jwt accepts when no cookie is present.
 */
export async function readDevToken(response: Response): Promise<{ token: string; user: any }> {
  const cookies = response.headers.getSetCookie?.() ?? [response.headers.get("set-cookie") ?? ""];
  const token = cookies.map((c) => /(?:^|,\s*)gem_token=([^;]+)/.exec(c)?.[1]).find(Boolean);
  if (!token) throw new Error("dev-token response did not set a gem_token cookie");
  const body = (await response.json()) as { user: any };
  return { token, user: body.user };
}
