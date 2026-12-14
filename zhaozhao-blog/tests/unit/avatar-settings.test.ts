import { describe, expect, it } from "vitest";
import {
  formatAvatarCompressionSummary,
  maxAvatarBytes,
  resolveSettingImageUrl,
  shouldSyncSharedAvatar,
  validateAvatarFile,
} from "../../src/lib/admin/avatar-settings";

describe("avatar settings helpers", () => {
  it("resolves safe preview URLs and rejects unsafe schemes", () => {
    expect(resolveSettingImageUrl("/media/profile/avatar.jpg")).toBe("/media/profile/avatar.jpg");
    expect(resolveSettingImageUrl("/media/uploads/2026/12/test.webp/")).toBe(
      "/media/uploads/2026/12/test.webp/",
    );
    expect(resolveSettingImageUrl("src\\assets\\profile\\avatar.png")).toBe(
      "/media/profile/avatar.png",
    );
    expect(resolveSettingImageUrl("https://cdn.example/avatar.webp")).toBe(
      "https://cdn.example/avatar.webp",
    );
    expect(resolveSettingImageUrl("avatar.png")).toBe("/media/uploads/avatar.png");
    expect(resolveSettingImageUrl("javascript:alert(1)")).toBe("");
    expect(resolveSettingImageUrl("data:image/svg+xml,<svg/>")).toBe("");
    expect(resolveSettingImageUrl("   ")).toBe("");
    expect(resolveSettingImageUrl("..")).toBe("");
  });

  it("validates avatar image types and size limits", () => {
    expect(validateAvatarFile(new File(["img"], "a.png", { type: "image/png" }))).toBeUndefined();
    expect(validateAvatarFile(new File(["img"], "a.webp", { type: "image/webp" }))).toBeUndefined();
    expect(validateAvatarFile(new File(["img"], "a.jpg", { type: "image/jpeg" }))).toBeUndefined();
    expect(validateAvatarFile(new File(["img"], "a.gif", { type: "image/gif" }))).toBeUndefined();
    expect(validateAvatarFile(new File(["svg"], "a.svg", { type: "image/svg+xml" }))).toContain(
      "JPEG、PNG、WebP 或 GIF",
    );
    expect(validateAvatarFile(new File([], "empty.png", { type: "image/png" }))).toContain("空的");
    expect(
      validateAvatarFile(
        new File([new Uint8Array(maxAvatarBytes + 1)], "big.png", { type: "image/png" }),
      ),
    ).toContain("5 MiB");
  });

  it("formats compression summaries clearly", () => {
    const compressedFile = new File([new Uint8Array(500)], "avatar.webp", { type: "image/webp" });
    expect(
      formatAvatarCompressionSummary({
        file: compressedFile,
        originalBytes: 1000,
        compressed: true,
        animationPreserved: false,
      }),
    ).toBe("，无损压缩 1000 B → 500 B（减少 50%）");

    expect(
      formatAvatarCompressionSummary({
        file: compressedFile,
        originalBytes: 1000,
        compressed: false,
        animationPreserved: true,
      }),
    ).toBe("，动画已保留原格式");

    expect(
      formatAvatarCompressionSummary({
        file: compressedFile,
        originalBytes: 1000,
        compressed: false,
        animationPreserved: false,
      }),
    ).toBe("");
  });

  it("syncs shared avatar only when non-empty and changed", () => {
    expect(
      shouldSyncSharedAvatar("/media/uploads/2026/12/new.webp/", "/media/profile/old.jpg"),
    ).toBe(true);
    expect(shouldSyncSharedAvatar(" /media/profile/old.jpg ", "/media/profile/old.jpg")).toBe(
      false,
    );
    expect(shouldSyncSharedAvatar("   ", "/media/profile/old.jpg")).toBe(false);
    expect(shouldSyncSharedAvatar(undefined, "/media/profile/old.jpg")).toBe(false);
  });
});
