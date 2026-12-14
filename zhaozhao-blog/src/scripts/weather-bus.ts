export interface WeatherSnapshot {
  area: string;
  code: number;
  condition: string;
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windDirection: number;
  windSpeed: number;
  observedAt: string;
}

export const WEATHER_REFRESH_MS = 10 * 60 * 1000;

let cachedSnapshot: WeatherSnapshot | undefined;
let cachedAt = 0;
let inFlightRequest: Promise<WeatherSnapshot> | undefined;

export function getCachedWeather(now = Date.now()): WeatherSnapshot | undefined {
  if (!cachedSnapshot || now - cachedAt >= WEATHER_REFRESH_MS) return undefined;
  return cachedSnapshot;
}

async function fetchWeatherSnapshot(
  endpoint: string,
  signal?: AbortSignal,
): Promise<WeatherSnapshot> {
  const response = await fetch(endpoint, {
    cache: "no-store",
    headers: { accept: "application/json" },
    ...(signal ? { signal } : {}),
  });
  const result = (await response.json()) as { data?: WeatherSnapshot; error?: string };
  if (!response.ok || !result.data) {
    throw new Error(result.error ?? "天气读取失败。");
  }
  cachedSnapshot = result.data;
  cachedAt = Date.now();
  window.dispatchEvent(
    new CustomEvent<WeatherSnapshot>("site:weather-snapshot", {
      detail: result.data,
    }),
  );
  return result.data;
}

export async function requestWeatherSnapshot(
  endpoint: string,
  options: { force?: boolean; signal?: AbortSignal } = {},
): Promise<WeatherSnapshot> {
  const { force = false, signal } = options;
  if (force) {
    return fetchWeatherSnapshot(endpoint, signal);
  }

  const cached = getCachedWeather();
  if (cached) return cached;

  if (!inFlightRequest) {
    inFlightRequest = fetchWeatherSnapshot(endpoint).finally(() => {
      inFlightRequest = undefined;
    });
  }
  return inFlightRequest;
}
