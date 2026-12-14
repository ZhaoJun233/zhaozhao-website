import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";
import {
  createGuestbookMessage,
  listApprovedMessages,
} from "../../lib/database/message-repository";
import {
  hashRateLimitKey,
  isRateLimited,
  recordRateLimitHit,
  resolveClientIp,
} from "../../lib/database/rate-limit";
import { sendGuestbookNotification } from "../../lib/notify-email";
import { verifyTurnstileToken } from "../../lib/turnstile";

const RATE_LIMIT_SCOPE = "guestbook_message";
const RATE_LIMIT_MAX = 5;
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1_000;
const noStoreHeaders = { "cache-control": "no-store" };

interface CloudflareExecutionLocals {
  cfContext?: {
    waitUntil?: (promise: Promise<unknown>) => void;
  };
}

function scheduleBackground(locals: unknown, task: Promise<unknown>): void {
  const safeTask = task.catch(() => undefined);
  const waitUntil = (locals as CloudflareExecutionLocals | undefined)?.cfContext?.waitUntil;
  if (typeof waitUntil === "function") {
    waitUntil.call((locals as CloudflareExecutionLocals).cfContext, safeTask);
    return;
  }
  void safeTask;
}

export const GET: APIRoute = async () =>
  Response.json(await listApprovedMessages(env.DB), {
    headers: noStoreHeaders,
  });

export const POST: APIRoute = async ({ request, locals }) => {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (origin && origin !== url.origin) {
    return Response.json({ error: "请求来源不受信任。" }, { status: 403, headers: noStoreHeaders });
  }
  if (!request.headers.get("content-type")?.includes("application/json")) {
    return Response.json(
      { error: "留言接口只接受 JSON。" },
      { status: 415, headers: noStoreHeaders },
    );
  }

  const ip = resolveClientIp(request);
  const ipHash = hashRateLimitKey(ip, env.ADMIN_SESSION_SECRET);
  if (
    await isRateLimited(env.DB, {
      scope: RATE_LIMIT_SCOPE,
      keyHash: ipHash,
      limit: RATE_LIMIT_MAX,
    })
  ) {
    return Response.json(
      { error: "提交过于频繁，请稍后再试。" },
      { status: 429, headers: noStoreHeaders },
    );
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    if (typeof body.company === "string" && body.company.trim()) {
      return Response.json({ accepted: true }, { status: 202, headers: noStoreHeaders });
    }
    const turnstileToken =
      typeof body["cf-turnstile-response"] === "string" ? body["cf-turnstile-response"] : "";
    if (!(await verifyTurnstileToken(env.TURNSTILE_SECRET_KEY, turnstileToken, ip))) {
      return Response.json(
        { error: "人机验证未通过，请重试。" },
        { status: 403, headers: noStoreHeaders },
      );
    }

    const created = await createGuestbookMessage(env.DB, { ...body, ipHash });
    await recordRateLimitHit(env.DB, {
      scope: RATE_LIMIT_SCOPE,
      keyHash: ipHash,
      windowMs: RATE_LIMIT_WINDOW_MS,
    });
    scheduleBackground(
      locals,
      sendGuestbookNotification(created, {
        apiKey: env.RESEND_API_KEY,
        from: env.NOTIFY_EMAIL_FROM,
        to: env.NOTIFY_EMAIL_TO,
        siteUrl: env.PUBLIC_SITE_URL,
      }),
    );

    return Response.json(
      { accepted: true, message: "留言已提交，审核后会出现在这里。" },
      { status: 202, headers: noStoreHeaders },
    );
  } catch (error) {
    const message =
      error instanceof Error && error.name.includes("Zod")
        ? "请检查昵称、网址、邮箱和留言长度。"
        : "留言提交失败，请稍后再试。";
    return Response.json({ error: message }, { status: 422, headers: noStoreHeaders });
  }
};
