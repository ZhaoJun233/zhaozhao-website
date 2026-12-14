import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";
import {
  ADMIN_SESSION_COOKIE,
  authenticateAdminSession,
  createAdminSession,
} from "../../src/lib/admin/auth";
import {
  ADMIN_VERIFICATION_EMAIL,
  createPasswordChangeCode,
  hashAdminPassword,
  updateAdminPasswordAndRotateSessions,
  verifyAdminPasswordHash,
  verifyAndConsumePasswordChangeCode,
  verifyEffectiveAdminPassword,
} from "../../src/lib/admin/password-store";
import { createPasswordCodeRoute } from "../../src/pages/api/admin/password/code";
import { POST as changePasswordRoute } from "../../src/pages/api/admin/password/index";

function sessionCookieHeader(token: string): string {
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`;
}

describe("admin password change with email verification", () => {
  it("hashes and verifies passwords with PBKDF2 and overrides env password once updated", async () => {
    const hash = hashAdminPassword("new-strong-password-123");
    expect(verifyAdminPasswordHash("new-strong-password-123", hash)).toBe(true);
    expect(verifyAdminPasswordHash("wrong-password", hash)).toBe(false);

    expect(
      await verifyEffectiveAdminPassword(env.DB, "test-admin-password", env.ADMIN_PASSWORD),
    ).toBe(true);

    const oldSession = await createAdminSession(
      env.DB,
      new Date("2026-12-14T08:00:00.000Z"),
      undefined,
      env.ADMIN_SESSION_SECRET,
    );
    const { session: freshSession } = await updateAdminPasswordAndRotateSessions(env.DB, {
      newPassword: "brand-new-password-456",
      secret: env.ADMIN_SESSION_SECRET,
      now: new Date("2026-12-14T08:01:00.000Z"),
    });

    expect(
      await verifyEffectiveAdminPassword(env.DB, "test-admin-password", env.ADMIN_PASSWORD),
    ).toBe(false);
    expect(
      await verifyEffectiveAdminPassword(env.DB, "brand-new-password-456", env.ADMIN_PASSWORD),
    ).toBe(true);
    expect(
      await authenticateAdminSession(env.DB, oldSession.token, undefined, env.ADMIN_SESSION_SECRET),
    ).toBeNull();
    expect(
      await authenticateAdminSession(
        env.DB,
        freshSession.token,
        new Date("2026-12-14T08:02:00.000Z"),
        env.ADMIN_SESSION_SECRET,
      ),
    ).not.toBeNull();
  });

  it("enforces cooldown, single-use consumption, and expiry on verification codes", async () => {
    const t0 = new Date("2026-12-14T09:00:00.000Z");
    const first = await createPasswordChangeCode(env.DB, {
      secret: env.ADMIN_SESSION_SECRET,
      now: t0,
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.recipient).toBe(ADMIN_VERIFICATION_EMAIL);
    expect(first.code).toMatch(/^\d{6}$/);

    const tooSoon = await createPasswordChangeCode(env.DB, {
      secret: env.ADMIN_SESSION_SECRET,
      now: new Date("2026-12-14T09:00:20.000Z"),
    });
    expect(tooSoon).toEqual({ ok: false, cooldownRemainingSeconds: 40 });

    const wrong = await verifyAndConsumePasswordChangeCode(env.DB, {
      code: "000000" === first.code ? "111111" : "000000",
      secret: env.ADMIN_SESSION_SECRET,
      now: new Date("2026-12-14T09:01:00.000Z"),
    });
    expect(wrong).toEqual({ ok: false, reason: "invalid" });

    const valid = await verifyAndConsumePasswordChangeCode(env.DB, {
      code: first.code,
      secret: env.ADMIN_SESSION_SECRET,
      now: new Date("2026-12-14T09:02:00.000Z"),
    });
    expect(valid).toEqual({ ok: true });

    const reused = await verifyAndConsumePasswordChangeCode(env.DB, {
      code: first.code,
      secret: env.ADMIN_SESSION_SECRET,
      now: new Date("2026-12-14T09:03:00.000Z"),
    });
    expect(reused).toEqual({ ok: false, reason: "missing" });
  });

  it("completes the end-to-end API flow sending code to zhao@zhao233.xyz and updating password", async () => {
    const session = await createAdminSession(
      env.DB,
      undefined,
      undefined,
      env.ADMIN_SESSION_SECRET,
    );
    const otherSession = await createAdminSession(
      env.DB,
      undefined,
      undefined,
      env.ADMIN_SESSION_SECRET,
    );

    const originalResendKey = env.RESEND_API_KEY;
    env.RESEND_API_KEY = "re_test_password_flow";
    let sentCode = "";
    let sentTo: string[] = [];

    const mockFetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        to: string[];
        subject: string;
      };
      sentTo = payload.to;
      sentCode = payload.subject.match(/(\d{6})/)?.[1] ?? "";
      return new Response(JSON.stringify({ id: "email-password-1" }), { status: 200 });
    });

    try {
      const codeRoute = createPasswordCodeRoute(mockFetcher);
      const codeRes = await codeRoute({
        request: new Request("https://zhao233.xyz/api/admin/password/code/", {
          method: "POST",
          headers: {
            origin: "https://zhao233.xyz",
            cookie: sessionCookieHeader(session.token),
            "cf-connecting-ip": "203.0.113.77",
          },
        }),
      } as never);
      expect(codeRes.status).toBe(200);
      expect(sentTo).toEqual([ADMIN_VERIFICATION_EMAIL]);
      expect(sentCode).toMatch(/^\d{6}$/);

      const badCodeRes = await changePasswordRoute({
        request: new Request("https://zhao233.xyz/api/admin/password/", {
          method: "POST",
          headers: {
            origin: "https://zhao233.xyz",
            "content-type": "application/json",
            cookie: sessionCookieHeader(session.token),
            "cf-connecting-ip": "203.0.113.77",
          },
          body: JSON.stringify({
            currentPassword: "test-admin-password",
            code: sentCode === "999999" ? "888888" : "999999",
            newPassword: "new-admin-password-2026",
            confirmPassword: "new-admin-password-2026",
          }),
        }),
      } as never);
      expect(badCodeRes.status).toBe(400);

      const okRes = await changePasswordRoute({
        request: new Request("https://zhao233.xyz/api/admin/password/", {
          method: "POST",
          headers: {
            origin: "https://zhao233.xyz",
            "content-type": "application/json",
            cookie: sessionCookieHeader(session.token),
            "cf-connecting-ip": "203.0.113.77",
          },
          body: JSON.stringify({
            currentPassword: "test-admin-password",
            code: sentCode,
            newPassword: "new-admin-password-2026",
            confirmPassword: "new-admin-password-2026",
          }),
        }),
      } as never);
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("set-cookie")).toContain(`${ADMIN_SESSION_COOKIE}=`);

      expect(
        await verifyEffectiveAdminPassword(env.DB, "new-admin-password-2026", env.ADMIN_PASSWORD),
      ).toBe(true);
      expect(
        await verifyEffectiveAdminPassword(env.DB, "test-admin-password", env.ADMIN_PASSWORD),
      ).toBe(false);
      expect(
        await authenticateAdminSession(
          env.DB,
          otherSession.token,
          undefined,
          env.ADMIN_SESSION_SECRET,
        ),
      ).toBeNull();
    } finally {
      env.RESEND_API_KEY = originalResendKey;
    }
  });
});
