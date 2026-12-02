export const WEATHER_DOMAINS = ["geocoding-api.open-meteo.com", "api.open-meteo.com", "api.deepseek.com"];
const geocodingEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const summaryEndpoint = "https://api.deepseek.com/chat/completions";
const currentFields = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "wind_speed_10m", "weather_code"];
const dailyFields = ["temperature_2m_min", "temperature_2m_max", "precipitation_probability_max", "weather_code"];
const maxResponseBytes = 48 * 1024;
const placeCount = 5;
const forecastDays = 4;
const errorsByStatus = { 401: "auth", 402: "balance", 403: "auth", 408: "timeout", 429: "rateLimit" };
const fail = error => ({ ok: false, error });

const conditions = {
  0: "晴", 1: "大致晴朗", 2: "局部多云", 3: "阴", 45: "雾", 48: "雾凇",
  51: "小毛毛雨", 53: "中等毛毛雨", 55: "强毛毛雨", 56: "小冻毛毛雨", 57: "强冻毛毛雨",
  61: "小雨", 63: "中雨", 65: "大雨", 66: "小冻雨", 67: "强冻雨",
  71: "小雪", 73: "中雪", 75: "大雪", 77: "雪粒", 80: "小阵雨", 81: "中等阵雨", 82: "强阵雨",
  85: "小阵雪", 86: "强阵雪", 95: "雷暴", 96: "雷暴伴小冰雹", 99: "雷暴伴大冰雹",
};

function validNumber(value, minimum, maximum) {
  return Number.isFinite(value) && value >= minimum && value <= maximum;
}

function valueOrNull(value, minimum, maximum) {
  return validNumber(value, minimum, maximum) ? value : null;
}

function placeName(value) {
  return typeof value === "string" && value.length <= 120
    ? value.replace(/[\p{Cc}\p{Bidi_Control}]/gu, "").trim()
    : "";
}

function conditionName(code) {
  return Number.isInteger(code) ? conditions[code] ?? null : null;
}

export function normalizeCity(value) {
  if (typeof value !== "string") return "";
  const query = value.trim().replace(/，/g, ",");
  return query.length <= 80 && [...query].length >= 2 && !/[\p{Cc}\p{Bidi_Control}]/u.test(query) ? query : "";
}

function parsePlaces(data) {
  if (data && typeof data.generationtime_ms === "number" && !Object.hasOwn(data, "results")) return [];
  if (!Array.isArray(data?.results)) return undefined;
  const places = [];
  const seen = new Set();
  for (const row of data.results.slice(0, placeCount)) {
    const name = placeName(row?.name);
    if (!name || !validNumber(row.latitude, -90, 90) || !validNumber(row.longitude, -180, 180)) continue;
    const coordinateKey = row.latitude + "," + row.longitude;
    if (seen.has(coordinateKey)) continue;
    seen.add(coordinateKey);
    const label = [...new Set([name, placeName(row.admin2), placeName(row.admin1), placeName(row.country) || placeName(row.country_code)])]
      .filter(Boolean).join(" · ");
    places.push({ label, latitude: row.latitude, longitude: row.longitude });
  }
  return places.length || data.results.length === 0 ? places : undefined;
}

function dateStamp(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const stamp = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date ? stamp : NaN;
}

function parseWeather(data) {
  const { current, daily, current_units: currentUnits, daily_units: dailyUnits } = data ?? {};
  if (typeof current?.time !== "string" || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(current.time)
    || !Number.isFinite(dateStamp(current.time.slice(0, 10)))
    || currentUnits?.temperature_2m !== "°C" || currentUnits.apparent_temperature !== "°C"
    || currentUnits.relative_humidity_2m !== "%" || currentUnits.wind_speed_10m !== "km/h"
    || dailyUnits?.temperature_2m_min !== "°C" || dailyUnits.temperature_2m_max !== "°C"
    || dailyUnits.precipitation_probability_max !== "%"
    || !["time", ...dailyFields].every(field => Array.isArray(daily?.[field]) && daily[field].length === forecastDays)) {
    return undefined;
  }
  const today = dateStamp(current.time.slice(0, 10));
  const days = daily.time.map((date, index) => {
    if (dateStamp(date) !== today + index * 86_400_000) return undefined;
    const low = valueOrNull(daily.temperature_2m_min[index], -120, 80);
    const high = valueOrNull(daily.temperature_2m_max[index], -120, 80);
    if (low !== null && high !== null && low > high) return undefined;
    return {
      date, low, high,
      condition: conditionName(daily.weather_code[index]),
      precipitationProbability: valueOrNull(daily.precipitation_probability_max[index], 0, 100),
    };
  });
  if (days.some(day => !day)) return undefined;
  return {
    current: {
      localTime: current.time,
      temperature: valueOrNull(current.temperature_2m, -120, 80),
      apparentTemperature: valueOrNull(current.apparent_temperature, -150, 100),
      humidity: valueOrNull(current.relative_humidity_2m, 0, 100),
      windSpeed: valueOrNull(current.wind_speed_10m, 0, 500),
      condition: conditionName(current.weather_code),
    },
    days: days.slice(1),
  };
}

async function readJson(response) {
  if (!/^application\/json\b/i.test(response.headers.get("content-type") ?? "")
    || Number(response.headers.get("content-length")) > maxResponseBytes || !response.body) return undefined;
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > maxResponseBytes) return undefined;
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
}

async function request(url, parse, { send = fetch, signal } = {}, init = {}, limit = 15_000) {
  const timeout = AbortSignal.timeout(limit);
  const controller = new AbortController();
  const signals = signal ? [signal, timeout, controller.signal] : [timeout, controller.signal];
  const interrupted = () => signal?.aborted ? "cancelled" : timeout.aborted ? "timeout" : undefined;
  try {
    let response;
    try {
      response = await send(url, {
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
        signal: AbortSignal.any(signals), ...init,
      });
    } catch {
      return fail(interrupted() ?? "network");
    }
    if (response.redirected || (response.url && response.url !== url)) return fail("network");
    if (!response.ok) return fail(errorsByStatus[response.status] ?? "service");
    try {
      const data = parse(await readJson(response));
      return data === undefined ? fail("invalidResponse") : { ok: true, data };
    } catch {
      return fail(interrupted() ?? "invalidResponse");
    }
  } finally {
    controller.abort();
  }
}

export async function findPlaces(city, options) {
  const query = normalizeCity(city);
  if (!query) return fail("invalidCity");
  const search = name => {
    const params = new URLSearchParams({ name, count: String(placeCount), language: "zh" });
    return request(geocodingEndpoint + "?" + params, parsePlaces, options);
  };
  const result = await search(query);
  if (!result.ok || result.data.length || options?.signal?.aborted) return result;

  // Keep the exact name first. The geocoder indexes some Chinese locations only without these suffixes.
  const parts = query.split(",");
  const shortName = parts[0].trim().replace(/^(\p{Script=Han}{2,})[市县縣]$/u, "$1");
  const shortRegion = parts[1]?.trim().replace(/^(\p{Script=Han}{2,}?)(?:省|(?:维吾尔|壮族|回族)?自治区)$/u, "$1");
  if (shortName === parts[0].trim() && shortRegion === parts[1]?.trim()) return result;
  parts[0] = shortName;
  if (shortRegion !== undefined) parts[1] = shortRegion;
  return search(parts.join(","));
}

export function loadWeather(place, options) {
  if (!validNumber(place?.latitude, -90, 90) || !validNumber(place?.longitude, -180, 180)) {
    return Promise.resolve(fail("invalidCity"));
  }
  const params = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude, timezone: "auto",
    current: currentFields.join(","), daily: dailyFields.join(","), forecast_days: String(forecastDays),
    temperature_unit: "celsius", wind_speed_unit: "kmh",
  });
  return request(forecastEndpoint + "?" + params, parseWeather, options);
}

function parseSummary(data) {
  const choice = data?.choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason !== "stop" || typeof content !== "string" || !content.trim() || content.length > 1200) {
    return undefined;
  }
  return content.trim();
}

export function summarizeWeather(weather, apiKey, options) {
  const key = typeof apiKey === "string" ? apiKey.trim() : "";
  if (!key || key.length > 256 || !/^[!-~]+$/.test(key)) return Promise.resolve(fail("invalidKey"));
  const payload = {
    model: "deepseek-flash", thinking: { type: "disabled" }, max_tokens: 300,
    messages: [
      { role: "system", content: "你是天气播报员。用简体中文写两三句纯文本，总结给出的当前天气和未来三天的变化，可给出一般出行提示。只使用提供的天气数据。温度单位为摄氏度，风速为千米/小时，湿度和降水概率为百分比。null 表示缺测。不得推断缺测值，不得编造预警、降水时段或其他数据。" },
      { role: "user", content: JSON.stringify({ current: weather.current, nextThreeDays: weather.days }) },
    ],
  };
  return request(summaryEndpoint, parseSummary, options, {
    method: "POST", headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: JSON.stringify(payload),
  }, 30_000);
}
