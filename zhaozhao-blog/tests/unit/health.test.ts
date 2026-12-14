import type { APIContext } from "astro";
import { describe, expect, it, vi } from "vitest";
import { createHealthRoute } from "../../src/pages/api/health";

function makeContext(url: string): APIContext {
  return { url: new URL(url) } as APIContext;
}

describe("health API route", () => {
  it("returns lightweight ok response without probing dependencies by default", async () => {
    const checkDatabase = vi.fn(async () => true);
    const checkMedia = vi.fn(async () => true);
    const route = createHealthRoute({ checkDatabase, checkMedia });

    const response = await route(makeContext("https://zhao233.xyz/api/health"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", mode: "ssr" });
    expect(checkDatabase).not.toHaveBeenCalled();
    expect(checkMedia).not.toHaveBeenCalled();
  });

  it("probes D1 and KV when deep=1 is requested", async () => {
    const route = createHealthRoute({
      checkDatabase: async () => true,
      checkMedia: async () => true,
    });

    const response = await route(makeContext("https://zhao233.xyz/api/health?deep=1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      mode: "ssr",
      checks: { database: "ok", media: "ok" },
    });
  });

  it("returns 503 degraded when any backing dependency fails", async () => {
    const route = createHealthRoute({
      checkDatabase: async () => true,
      checkMedia: async () => false,
    });

    const response = await route(makeContext("https://zhao233.xyz/api/health?deep=1"));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      status: "degraded",
      mode: "ssr",
      checks: { database: "ok", media: "error" },
    });
  });
});
