import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import { z } from "astro/zod";
import { serializeAdminSessionCookie } from "../../../../lib/admin/auth";
import { AdminHttpError, handleAdminRequest, readAdminJson } from "../../../../lib/admin/http";
import {
  updateAdminPasswordAndRotateSessions,
  verifyAndConsumePasswordChangeCode,
  verifyEffectiveAdminPassword,
} from "../../../../lib/admin/password-store";
import {
  clearRateLimit,
  hashRateLimitKey,
  isRateLimited,
  recordRateLimitHit,
  resolveClientIp,
} from "../../../../lib/database/rate-limit";

const RATE_LIMIT_SCOPE = "admin_password_change";
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1_000;

const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, "请输入当前密码。"),
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/, "请输入 6 位数字邮箱验证码。"),
    newPassword: z
      .string()
      .min(10, "新密码长度至少为 10 位。")
      .max(128, "新密码长度不能超过 128 位。"),
    confirmPassword: z.string().min(1, "请再次输入新密码。"),
  })
  .superRefine((value, context) => {
    if (value.newPassword !== value.confirmPassword) {
      context.addIssue({
        code: "custom",
        path: ["confirmPassword"],
        message: "两次输入的新密码不一致。",
      });
    }
    if (value.newPassword === value.currentPassword) {
      context.addIssue({
        code: "custom",
        path: ["newPassword"],
        message: "新密码不能与当前密码相同。",
      });
    }
  });

export const POST: APIRoute = ({ request }) =>
  handleAdminRequest(request, async (database) => {
    const ip = resolveClientIp(request);
    const keyHash = hashRateLimitKey(ip, env.ADMIN_SESSION_SECRET);
    if (
      await isRateLimited(database, {
        scope: RATE_LIMIT_SCOPE,
        keyHash,
        limit: RATE_LIMIT_MAX,
      })
    ) {
      throw new AdminHttpError(429, "密码修改尝试次数过多，请 15 分钟后再试。");
    }

    const body = passwordChangeSchema.parse(await readAdminJson(request));

    const currentValid = await verifyEffectiveAdminPassword(
      database,
      body.currentPassword,
      env.ADMIN_PASSWORD,
    );
    if (!currentValid) {
      await recordRateLimitHit(database, {
        scope: RATE_LIMIT_SCOPE,
        keyHash,
        windowMs: RATE_LIMIT_WINDOW_MS,
      });
      throw new AdminHttpError(400, "当前密码不正确。");
    }

    const codeResult = await verifyAndConsumePasswordChangeCode(database, {
      code: body.code,
      secret: env.ADMIN_SESSION_SECRET,
    });
    if (!codeResult.ok) {
      await recordRateLimitHit(database, {
        scope: RATE_LIMIT_SCOPE,
        keyHash,
        windowMs: RATE_LIMIT_WINDOW_MS,
      });
      const reasonMessages = {
        missing: "请先获取邮箱验证码。",
        expired: "验证码已过期，请重新发送。",
        locked: "验证码错误次数过多，请重新发送新验证码。",
        invalid: "邮箱验证码不正确。",
      } as const;
      throw new AdminHttpError(400, reasonMessages[codeResult.reason]);
    }

    const { session, updatedAt } = await updateAdminPasswordAndRotateSessions(database, {
      newPassword: body.newPassword,
      secret: env.ADMIN_SESSION_SECRET,
    });
    await clearRateLimit(database, { scope: RATE_LIMIT_SCOPE, keyHash });

    return Response.json(
      { data: { updated: true, updatedAt } },
      {
        headers: {
          "cache-control": "no-store",
          "set-cookie": serializeAdminSessionCookie(
            session.token,
            session.expiresAt,
            new URL(request.url).protocol === "https:",
          ),
        },
      },
    );
  });
