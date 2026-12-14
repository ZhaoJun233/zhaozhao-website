import { describe, expect, it, vi } from "vitest";
import type { AdminMessage } from "../../src/lib/database/message-repository";
import {
  buildGuestbookNotificationPayload,
  buildPasswordChangeCodePayload,
  sendGuestbookNotification,
  sendPasswordChangeCodeEmail,
} from "../../src/lib/notify-email";

const sampleMessage: AdminMessage = {
  id: "msg-123",
  name: "来访者\r\n<script>",
  email: "visitor@example.com",
  website: "https://visitor.example/",
  content: "你好 & <b>世界</b>\n第二行",
  status: "pending",
  createdAt: "2026-12-14T08:00:00.000Z",
  updatedAt: "2026-12-14T08:00:00.000Z",
};

describe("guestbook email notification", () => {
  it("skips sending when RESEND_API_KEY is not configured", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const result = await sendGuestbookNotification(sampleMessage, { apiKey: "" }, fetcher);

    expect(result).toEqual({ sent: false, skipped: true });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("escapes HTML, strips header newlines, and attaches idempotency key", async () => {
    const payload = buildGuestbookNotificationPayload(sampleMessage, {
      from: "233昭博客 <zhao@zhao233.xyz>",
      to: "zhao@zhao233.xyz, backup@example.com",
      siteUrl: "https://zhao233.xyz/",
    });

    expect(payload.subject).toBe("[zhao233.xyz] 新留言待审核：来访者 <script>");
    expect(payload.to).toEqual(["zhao@zhao233.xyz", "backup@example.com"]);
    expect(payload.reply_to).toBe("visitor@example.com");
    expect(payload.html).toContain("&lt;script&gt;");
    expect(payload.html).toContain("&amp; &lt;b&gt;世界&lt;/b&gt;");
    expect(payload.html).toContain("https://zhao233.xyz/admin/messages/");
    expect(payload.text).toContain("https://zhao233.xyz/admin/messages/");

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ id: "email-1" }), { status: 200 }));
    const result = await sendGuestbookNotification(
      sampleMessage,
      { apiKey: "re_test_key", siteUrl: "https://zhao233.xyz" },
      fetcher,
    );

    expect(result).toEqual({ sent: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const firstCall = fetcher.mock.calls[0];
    expect(firstCall).toBeDefined();
    if (!firstCall) return;
    const [url, init] = firstCall;
    expect(url).toBe("https://api.resend.com/emails");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toMatchObject({
      authorization: "Bearer re_test_key",
      "idempotency-key": "guestbook-msg-123",
    });
  });

  it("returns structured failure without throwing on upstream or network errors", async () => {
    const httpErrorFetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("rate limited", { status: 429 }));
    expect(
      await sendGuestbookNotification(sampleMessage, { apiKey: "re_test_key" }, httpErrorFetcher),
    ).toEqual({ sent: false, error: "resend_http_429" });

    const networkErrorFetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error("timeout"));
    expect(
      await sendGuestbookNotification(
        sampleMessage,
        { apiKey: "re_test_key" },
        networkErrorFetcher,
      ),
    ).toEqual({ sent: false, error: "timeout" });
  });

  it("builds and sends password change verification code emails via Resend", async () => {
    const payload = buildPasswordChangeCodePayload({
      code: "482910",
      recipient: "zhao@zhao233.xyz",
      expiresMinutes: 10,
      siteUrl: "https://zhao233.xyz/",
    });
    expect(payload.to).toEqual(["zhao@zhao233.xyz"]);
    expect(payload.subject).toBe("[zhao233.xyz] 后台密码修改验证码：482910");
    expect(payload.html).toContain("482910");

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ id: "code-email-1" }), { status: 200 }));
    const result = await sendPasswordChangeCodeEmail(
      {
        id: "code-uuid-1",
        code: "482910",
        recipient: "zhao@zhao233.xyz",
        expiresMinutes: 10,
        apiKey: "re_test_key",
      },
      fetcher,
    );
    expect(result).toEqual({ sent: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [, init] = fetcher.mock.calls[0]!;
    expect(init?.headers).toMatchObject({
      authorization: "Bearer re_test_key",
      "idempotency-key": "password-code-code-uuid-1",
    });
  });
});
