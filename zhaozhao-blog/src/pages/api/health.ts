import { env } from "cloudflare:workers";
import type { APIRoute } from "astro";

export interface HealthRouteDependencies {
  checkDatabase?: () => Promise<boolean>;
  checkMedia?: () => Promise<boolean>;
}

const noStoreHeaders = { "cache-control": "no-store" };

async function probeDatabase(): Promise<boolean> {
  try {
    const row = await env.DB.prepare("SELECT 1 AS ok").first<{ ok: number }>();
    return row?.ok === 1;
  } catch {
    return false;
  }
}

async function probeMedia(): Promise<boolean> {
  try {
    await env.MEDIA.get("__health_probe__", "arrayBuffer");
    return true;
  } catch {
    return false;
  }
}

export function createHealthRoute({
  checkDatabase = probeDatabase,
  checkMedia = probeMedia,
}: HealthRouteDependencies = {}): APIRoute {
  return async ({ url }) => {
    const deep = url.searchParams.get("deep");
    if (deep !== "1" && deep !== "true") {
      return Response.json({ status: "ok", mode: "ssr" }, { headers: noStoreHeaders });
    }

    const [databaseOk, mediaOk] = await Promise.all([checkDatabase(), checkMedia()]);
    const healthy = databaseOk && mediaOk;
    return Response.json(
      {
        status: healthy ? "ok" : "degraded",
        mode: "ssr",
        checks: {
          database: databaseOk ? "ok" : "error",
          media: mediaOk ? "ok" : "error",
        },
      },
      {
        status: healthy ? 200 : 503,
        headers: noStoreHeaders,
      },
    );
  };
}

export const GET = createHealthRoute();
