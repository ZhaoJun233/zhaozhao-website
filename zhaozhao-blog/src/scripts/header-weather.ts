import { compactWeatherSymbol, compactWeatherText } from "../lib/header-widgets";

interface CompactWeatherSnapshot {
  area: string;
  code: number;
  temperature: number;
}

const desktopHeaderWeatherQuery = window.matchMedia("(min-width: 1121px)");

function hasActiveHomeWeather(): boolean {
  return document.querySelector('[data-home-weather-music][data-drawer-open="true"]') !== null;
}

function initializeHeaderWeather(): void {
  const root = document.querySelector<HTMLButtonElement>("[data-header-weather]");
  if (!root) return;

  const symbol = root.querySelector<HTMLElement>("[data-header-weather-symbol]");
  const text = root.querySelector<HTMLElement>("[data-header-weather-text]");
  const endpoint = root.dataset.weatherEndpoint ?? "/api/weather/";

  const applySnapshot = (snapshot: CompactWeatherSnapshot) => {
    const label = compactWeatherText(snapshot.area, snapshot.temperature);
    if (symbol) symbol.textContent = compactWeatherSymbol(snapshot.code);
    if (text) text.textContent = label;
    root.setAttribute("aria-label", `当前天气：${label}；点击刷新`);
    root.dataset.weatherLoaded = "true";
  };

  if (root.dataset.weatherReady === "true") {
    if (
      desktopHeaderWeatherQuery.matches &&
      root.dataset.weatherLoaded !== "true" &&
      !hasActiveHomeWeather()
    ) {
      root.dispatchEvent(new Event("header-weather:refresh"));
    }
    return;
  }
  root.dataset.weatherReady = "true";

  const refreshMs = 10 * 60 * 1000;
  let loading = false;

  const loadWeather = async (force = false) => {
    if (loading || document.hidden) return;
    if (!force && !desktopHeaderWeatherQuery.matches) return;
    if (!force && hasActiveHomeWeather()) return;
    loading = true;
    root.setAttribute("aria-busy", "true");
    try {
      const response = await fetch(endpoint, {
        cache: "no-store",
        headers: { accept: "application/json" },
      });
      const result = await response.json() as { data?: CompactWeatherSnapshot };
      if (!response.ok || !result.data) throw new Error("天气读取失败");
      applySnapshot(result.data);
    } catch {
      if (root.dataset.weatherLoaded !== "true" && text) text.textContent = "天气暂不可用";
    } finally {
      loading = false;
      root.removeAttribute("aria-busy");
    }
  };

  window.addEventListener("site:weather-snapshot", (event) => {
    const detail = (event as CustomEvent<CompactWeatherSnapshot>).detail;
    if (detail && typeof detail.area === "string" && typeof detail.temperature === "number") {
      applySnapshot(detail);
    }
  });

  desktopHeaderWeatherQuery.addEventListener("change", (event) => {
    if (event.matches && root.dataset.weatherLoaded !== "true") {
      void loadWeather();
    }
  });

  root.addEventListener("header-weather:refresh", () => void loadWeather());
  root.addEventListener("click", () => void loadWeather(true));
  window.setInterval(() => void loadWeather(), refreshMs);

  // Yield one microtask/tick on initial load when homepage weather drawer is present
  // so Hero drawer can restore its saved state before deciding whether header fetches.
  if (document.querySelector("[data-home-weather-music]")) {
    queueMicrotask(() => void loadWeather());
  } else {
    void loadWeather();
  }
}

initializeHeaderWeather();
document.addEventListener("astro:page-load", initializeHeaderWeather);

export {};
