import { createHmac } from "node:crypto";

export interface RateLimitCheckOptions {
  scope: string;
  keyHash: string;
  limit: number;
  now?: Date;
}

export interface RateLimitHitOptions {
  scope: string;
  keyHash: string;
  windowMs: number;
  now?: Date;
}

export interface RateLimitScopeKey {
  scope: string;
  keyHash: string;
}

export function resolveClientIp(request: Request): string {
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || "local";
}

export function hashRateLimitKey(
  rawKey: string,
  secret = process.env.ADMIN_SESSION_SECRET ?? "local-development-session-secret",
): string {
  return createHmac("sha256", secret).update(rawKey, "utf8").digest("hex");
}

export async function isRateLimited(
  database: D1Database,
  { scope, keyHash, limit, now = new Date() }: RateLimitCheckOptions,
): Promise<boolean> {
  const row = await database
    .withSession("first-primary")
    .prepare("SELECT count, reset_at FROM rate_limit_buckets WHERE scope = ? AND key_hash = ?")
    .bind(scope, keyHash)
    .first<{ count: number; reset_at: string }>();

  if (!row) return false;
  if (row.reset_at <= now.toISOString()) return false;
  return row.count >= limit;
}

export async function recordRateLimitHit(
  database: D1Database,
  { scope, keyHash, windowMs, now = new Date() }: RateLimitHitOptions,
): Promise<{ count: number; resetAt: string }> {
  const nowIso = now.toISOString();
  const nextResetIso = new Date(now.getTime() + windowMs).toISOString();
  const session = database.withSession("first-primary");

  await session.batch([
    session.prepare("DELETE FROM rate_limit_buckets WHERE reset_at <= ?").bind(nowIso),
    session
      .prepare(
        `INSERT INTO rate_limit_buckets (scope, key_hash, count, reset_at)
         VALUES (?, ?, 1, ?)
         ON CONFLICT(scope, key_hash) DO UPDATE SET
           count = CASE WHEN rate_limit_buckets.reset_at <= ? THEN 1 ELSE rate_limit_buckets.count + 1 END,
           reset_at = CASE WHEN rate_limit_buckets.reset_at <= ? THEN excluded.reset_at ELSE rate_limit_buckets.reset_at END`,
      )
      .bind(scope, keyHash, nextResetIso, nowIso, nowIso),
  ]);

  const row = await session
    .prepare("SELECT count, reset_at FROM rate_limit_buckets WHERE scope = ? AND key_hash = ?")
    .bind(scope, keyHash)
    .first<{ count: number; reset_at: string }>();

  return {
    count: row?.count ?? 1,
    resetAt: row?.reset_at ?? nextResetIso,
  };
}

export async function clearRateLimit(
  database: D1Database,
  { scope, keyHash }: RateLimitScopeKey,
): Promise<void> {
  await database
    .prepare("DELETE FROM rate_limit_buckets WHERE scope = ? AND key_hash = ?")
    .bind(scope, keyHash)
    .run();
}
