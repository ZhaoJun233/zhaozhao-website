import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  clearRateLimit,
  hashRateLimitKey,
  isRateLimited,
  recordRateLimitHit,
  resolveClientIp,
} from "../../src/lib/database/rate-limit";

describe("D1 persistent rate limiter", () => {
  it("resolves cf-connecting-ip before x-forwarded-for", () => {
    const cfRequest = new Request("https://zhao233.xyz/api/messages", {
      headers: {
        "cf-connecting-ip": "203.0.113.10",
        "x-forwarded-for": "198.51.100.2, 198.51.100.3",
      },
    });
    expect(resolveClientIp(cfRequest)).toBe("203.0.113.10");

    const proxyRequest = new Request("https://zhao233.xyz/api/messages", {
      headers: { "x-forwarded-for": "198.51.100.2, 198.51.100.3" },
    });
    expect(resolveClientIp(proxyRequest)).toBe("198.51.100.2");

    expect(resolveClientIp(new Request("https://zhao233.xyz/api/messages"))).toBe("local");
  });

  it("enforces window limits, resets after expiry, and clears on demand", async () => {
    const scope = "guestbook_message";
    const keyHash = hashRateLimitKey("203.0.113.42", env.ADMIN_SESSION_SECRET);
    const start = new Date("2026-12-14T10:00:00.000Z");
    const windowMs = 10 * 60 * 1_000;

    expect(await isRateLimited(env.DB, { scope, keyHash, limit: 2, now: start })).toBe(false);

    const first = await recordRateLimitHit(env.DB, { scope, keyHash, windowMs, now: start });
    expect(first.count).toBe(1);
    expect(await isRateLimited(env.DB, { scope, keyHash, limit: 2, now: start })).toBe(false);

    const second = await recordRateLimitHit(env.DB, {
      scope,
      keyHash,
      windowMs,
      now: new Date(start.getTime() + 60_000),
    });
    expect(second.count).toBe(2);
    expect(second.resetAt).toBe(first.resetAt);
    expect(
      await isRateLimited(env.DB, {
        scope,
        keyHash,
        limit: 2,
        now: new Date(start.getTime() + 60_000),
      }),
    ).toBe(true);

    const afterExpiry = new Date(start.getTime() + windowMs + 1_000);
    expect(await isRateLimited(env.DB, { scope, keyHash, limit: 2, now: afterExpiry })).toBe(false);

    const renewed = await recordRateLimitHit(env.DB, {
      scope,
      keyHash,
      windowMs,
      now: afterExpiry,
    });
    expect(renewed.count).toBe(1);

    await clearRateLimit(env.DB, { scope, keyHash });
    expect(await isRateLimited(env.DB, { scope, keyHash, limit: 1, now: afterExpiry })).toBe(false);
  });
});
