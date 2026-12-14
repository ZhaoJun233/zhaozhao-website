import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import {
  clearAdminSessionCookie,
  createAdminSession,
  deleteAdminSession,
  readAdminSessionToken,
  serializeAdminSessionCookie,
} from "../../../../lib/admin/auth";
import {
  hasConfiguredAdminPassword,
  verifyEffectiveAdminPassword,
} from "../../../../lib/admin/password-store";
import {
  clearRateLimit,
  hashRateLimitKey,
  isRateLimited,
  recordRateLimitHit,
  resolveClientIp,
} from "../../../../lib/database/rate-limit";
import { verifyTurnstileToken } from "../../../../lib/turnstile";

const RATE_LIMIT_SCOPE = "admin_login";
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1_000;

function noStore(headers: HeadersInit = {}): HeadersInit {
  return { "cache-control": "no-store", ...headers };
}

export const POST: APIRoute = async ({ request }) => {
  if (!(await hasConfiguredAdminPassword(env.DB, env.ADMIN_PASSWORD))) {
    return Response.json({ error: "后台密码尚未配置。" }, { status: 503, headers: noStore() });
  }
  const ip = resolveClientIp(request);
  const keyHash = hashRateLimitKey(ip, env.ADMIN_SESSION_SECRET);
  if (
    await isRateLimited(env.DB, {
      scope: RATE_LIMIT_SCOPE,
      keyHash,
      limit: RATE_LIMIT_MAX,
    })
  ) {
    return Response.json(
      { error: "尝试次数过多，请稍后再试。" },
      { status: 429, headers: noStore() },
    );
  }

  let password = "";
  let turnstileToken = "";
  try {
    const body = (await request.json()) as { password?: unknown; turnstileToken?: unknown };
    password = typeof body.password === "string" ? body.password : "";
    turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken : "";
  } catch {
    return Response.json({ error: "请求内容格式不正确。" }, { status: 400, headers: noStore() });
  }
  if (!(await verifyTurnstileToken(env.TURNSTILE_SECRET_KEY, turnstileToken, ip))) {
    return Response.json(
      { error: "人机验证未通过，请重试。" },
      { status: 403, headers: noStore() },
    );
  }
  if (!(await verifyEffectiveAdminPassword(env.DB, password, env.ADMIN_PASSWORD))) {
    await recordRateLimitHit(env.DB, {
      scope: RATE_LIMIT_SCOPE,
      keyHash,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    return Response.json({ error: "密码不正确。" }, { status: 401, headers: noStore() });
  }

  await clearRateLimit(env.DB, { scope: RATE_LIMIT_SCOPE, keyHash });
  const session = await createAdminSession(env.DB, undefined, undefined, env.ADMIN_SESSION_SECRET);
  return Response.json(
    { authenticated: true },
    {
      headers: noStore({
        "set-cookie": serializeAdminSessionCookie(
          session.token,
          session.expiresAt,
          new URL(request.url).protocol === "https:",
        ),
      }),
    },
  );
};

export const DELETE: APIRoute = async ({ request }) => {
  await deleteAdminSession(env.DB, readAdminSessionToken(request), env.ADMIN_SESSION_SECRET);
  return Response.json(
    { authenticated: false },
    {
      headers: noStore({
        "set-cookie": clearAdminSessionCookie(new URL(request.url).protocol === "https:"),
      }),
    },
  );
};
