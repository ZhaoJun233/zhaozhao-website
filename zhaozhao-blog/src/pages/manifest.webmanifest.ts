import { siteConfig } from "../config/site";
import { loadRuntimeProfile } from "../lib/runtime-content";

export async function GET() {
  const profile = await loadRuntimeProfile();
  return new Response(
    JSON.stringify({
      name: `${profile.name} - ${profile.siteTitle}`,
      short_name: profile.name,
      description: profile.description,
      lang: siteConfig.locale,
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#faf9f6",
      theme_color: "#0d757f",
      icons: [
        {
          src: profile.avatar,
          purpose: "any",
        },
      ],
    }),
    {
      headers: {
        "content-type": "application/manifest+json; charset=utf-8",
        "cache-control": "no-store",
      },
    },
  );
}
