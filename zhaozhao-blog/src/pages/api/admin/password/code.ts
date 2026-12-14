import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { AdminHttpError, handleAdminRequest } from "../../../../lib/admin/http";
import {
  ADMIN_VERIFICATION_EMAIL,
  createPasswordChangeCode,
  deletePasswordChangeCode,
} from "../../../../lib/admin/password-store";
import {
  hashRateLimitKey,
  isRateLimited,
  recordRateLimitHit,
  resolveClientIp,
} from "../../../../lib/database/rate-limit";
import { sendPasswordChangeCodeEmail } from "../../../../lib/notify-email";

const RATE_LIMIT_SCOPE = "admin_password_code";
const RATE_LIMIT_MAX = 3;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1_000;

export function createPasswordCodeRoute(fetcher: typeof fetch = fetch): APIRoute {
  return ({ request }) =>
    handleAdminRequest(request, async (database) => {
      if (!env.RESEND_API_KEY?.trim()) {
        throw new AdminHttpError(503, "尚未配置 RESEND_API_KEY，无法发送邮箱验证码。");
      }

      const ip = resolveClientIp(request);
      const keyHash = hashRateLimitKey(ip, env.ADMIN_SESSION_SECRET);
      if (
        await isRateLimited(database, {
          scope: RATE_LIMIT_SCOPE,
          keyHash,
          limit: RATE_LIMIT_MAX,
        })
      ) {
        throw new AdminHttpError(429, "验证码发送过于频繁，请 10 分钟后再试。");
      }

      const created = await createPasswordChangeCode(database, {
        recipient: ADMIN_VERIFICATION_EMAIL,
        secret: env.ADMIN_SESSION_SECRET,
      });

      if (!created.ok) {
        throw new AdminHttpError(
          429,
          `发送过于频繁，请在 ${created.cooldownRemainingSeconds} 秒后重试。`,
        );
      }

      const delivery = await sendPasswordChangeCodeEmail(
        {
          id: created.id,
          code: created.code,
          recipient: created.recipient,
          expiresMinutes: Math.max(1, Math.round(created.expiresInSeconds / 60)),
          apiKey: env.RESEND_API_KEY,
          from: env.NOTIFY_EMAIL_FROM,
          siteUrl: env.PUBLIC_SITE_URL,
        },
        fetcher,
      );

      if (!delivery.sent) {
        await deletePasswordChangeCode(database, created.id);
        throw new AdminHttpError(502, "验证码邮件发送失败，请检查 Resend 配置后重试。");
      }

      await recordRateLimitHit(database, {
        scope: RATE_LIMIT_SCOPE,
        keyHash,
        windowMs: RATE_LIMIT_WINDOW_MS,
      });

      return {
        recipient: created.recipient,
        expiresInSeconds: created.expiresInSeconds,
        cooldownSeconds: created.cooldownSeconds,
      };
    });
}

export const POST = createPasswordCodeRoute();
