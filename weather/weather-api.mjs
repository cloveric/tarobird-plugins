export const WEATHER_DOMAINS = ["geocoding-api.open-meteo.com", "api.open-meteo.com"];
const geocodingEndpoint = "https://geocoding-api.open-meteo.com/v1/search";
const forecastEndpoint = "https://api.open-meteo.com/v1/forecast";
const currentFields = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "wind_speed_10m", "weather_code", "is_day"];
const dailyFields = ["temperature_2m_min", "temperature_2m_max", "precipitation_probability_max", "weather_code"];
const hourlyFields = ["temperature_2m", "weather_code", "precipitation_probability"];
const maxResponseBytes = 48 * 1024;
const placeCount = 5;
const forecastDays = 4;
const errorsByStatus = { 408: "timeout", 429: "rateLimit" };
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

export function hasWeatherCoordinates(place) {
  return validNumber(place?.latitude, -90, 90) && validNumber(place?.longitude, -180, 180);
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

function weatherCondition(code, day) {
  const condition = conditionName(code);
  return { condition, weatherCode: condition === null ? null : code, night: day === 0 };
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
  for (const row of data.results.slice(0, placeCount)) {
    const name = placeName(row?.name);
    if (!name || !hasWeatherCoordinates(row)) continue;
    const coordinateKey = row.latitude + "," + row.longitude;
    const label = [...new Set([name, placeName(row.admin2), placeName(row.admin1), placeName(row.country) || placeName(row.country_code)])]
      .filter(Boolean).join(" · ");
    const majorCity = /^PPL(?:C|A[23]?)$/.test(row.feature_code) ? name : "";
    places.push({ coordinateKey, majorCity, place: { label, latitude: row.latitude, longitude: row.longitude } });
  }
  return places.length || data.results.length === 0 ? places : undefined;
}

function placeResults(matches) {
  const places = new Map();
  for (const { coordinateKey, place } of matches) {
    if (!places.has(coordinateKey)) places.set(coordinateKey, place);
    if (places.size === placeCount) break;
  }
  return { ok: true, data: [...places.values()] };
}

function dateStamp(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const stamp = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === date ? stamp : NaN;
}

function parseTodayHours(hourly, units, date) {
  const times = hourly?.time;
  if (!Array.isArray(times) || units?.temperature_2m !== "°C" || units.precipitation_probability !== "%"
    || !hourlyFields.every(field => Array.isArray(hourly[field]) && hourly[field].length === times.length)) {
    return [];
  }
  const indices = new Map(times.map((time, index) => [time, index]));
  const daylight = Array.isArray(hourly.is_day) && hourly.is_day.length === times.length ? hourly.is_day : [];
  const hours = Array.from({ length: 24 }, (_, hour) => {
    const time = date + "T" + String(hour).padStart(2, "0") + ":00";
    const index = indices.get(time);
    return {
      time,
      temperature: valueOrNull(hourly.temperature_2m[index], -120, 80),
      ...weatherCondition(hourly.weather_code[index], daylight[index]),
      precipitationProbability: valueOrNull(hourly.precipitation_probability[index], 0, 100),
    };
  });
  return hours.some(({ temperature, condition, precipitationProbability }) =>
    temperature !== null || condition !== null || precipitationProbability !== null) ? hours : [];
}

function parseWeather(data) {
  const { current, daily, hourly, current_units: currentUnits, daily_units: dailyUnits, hourly_units: hourlyUnits } = data ?? {};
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
      ...weatherCondition(daily.weather_code[index]),
      precipitationProbability: valueOrNull(daily.precipitation_probability_max[index], 0, 100),
    };
  });
  if (days.some(day => !day)) return undefined;
  return {
    timeZone: typeof data.timezone === "string" ? data.timezone : null,
    current: {
      localTime: current.time,
      temperature: valueOrNull(current.temperature_2m, -120, 80),
      apparentTemperature: valueOrNull(current.apparent_temperature, -150, 100),
      humidity: valueOrNull(current.relative_humidity_2m, 0, 100),
      windSpeed: valueOrNull(current.wind_speed_10m, 0, 500),
      ...weatherCondition(current.weather_code, current.is_day),
    },
    today: { ...days[0], hours: parseTodayHours(hourly, hourlyUnits, days[0].date) },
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

async function request(url, parse, { send = fetch, signal } = {}) {
  const timeout = AbortSignal.timeout(15_000);
  const controller = new AbortController();
  const signals = signal ? [signal, timeout, controller.signal] : [timeout, controller.signal];
  const interrupted = () => signal?.aborted ? "cancelled" : timeout.aborted ? "timeout" : undefined;
  try {
    let response;
    try {
      response = await send(url, {
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
        signal: AbortSignal.any(signals),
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
  const language = ["en", "ja"].includes(options?.language) ? options.language : "zh";
  const search = name => {
    const params = new URLSearchParams({ name, count: String(placeCount), language });
    return request(geocodingEndpoint + "?" + params, parsePlaces, options);
  };
  const result = await search(query);
  if (!result.ok) return result;
  if (options?.signal?.aborted) return fail("cancelled");

  // GeoNames may index a Chinese city with or without 市. Keep the region on every retry.
  const parts = query.split(",");
  const cityName = parts[0].trim();
  const tokyo = cityName === "東京" || cityName === "東京都";
  const shortName = tokyo ? "東京" : cityName.replace(/^(\p{Script=Han}{2,})[市县縣]$/u, "$1");
  const fullName = shortName + (tokyo ? "都" : "市");
  const cityForms = [shortName, fullName];
  const isExactCity = match => cityForms.includes(match.majorCity);
  const canTryCityVariant = /^\p{Script=Han}{2,}$/u.test(cityName) && !/[县縣区區镇鎮乡鄉]$/u.test(cityName);
  const alternateCity = cityName === shortName ? cityForms[1] : cityForms[0];
  const finishSearch = matches => !matches.length && language !== "zh" && /\p{Script=Han}/u.test(cityName)
    ? findPlaces(city, { ...options, language: "zh" })
    : placeResults(matches);
  if (parts.length === 1 && canTryCityVariant) {
    if (result.data.some(isExactCity)) return placeResults(result.data);
    const alternative = await search(alternateCity);
    if (options?.signal?.aborted) return fail("cancelled");
    if (!alternative.ok) return result.data.length ? placeResults(result.data) : alternative;
    if (!result.data.length) return finishSearch(alternative.data);
    return placeResults([...alternative.data.filter(isExactCity), ...result.data]);
  }
  const shortRegion = parts[1]?.trim().replace(/^(\p{Script=Han}{2,}?)(?:省|(?:维吾尔|壮族|回族)?自治区)$/u, "$1");
  const qualifiedCity = parts.length === 2 && canTryCityVariant && /^\p{Script=Han}{2,}$/u.test(shortRegion);
  if (!qualifiedCity && result.data.length) return placeResults(result.data);
  const exactCities = result.data.filter(isExactCity);
  if (qualifiedCity && exactCities.length) return placeResults([...exactCities, ...result.data]);
  const shortened = [shortName, shortRegion, ...parts.slice(2)].filter(part => part !== undefined).join(",");
  const alternatives = new Set([shortened]);
  if (qualifiedCity) {
    alternatives.add(fullName + "," + shortRegion);
  }
  alternatives.delete(query);
  let matches = result.data;
  for (const name of alternatives) {
    if (options?.signal?.aborted) return fail("cancelled");
    const reply = await search(name);
    if (options?.signal?.aborted) return fail("cancelled");
    if (!reply.ok) return matches.length ? placeResults(matches) : reply;
    if (!qualifiedCity && reply.data.length) return placeResults(reply.data);
    matches = [...matches, ...reply.data];
    const cities = reply.data.filter(isExactCity);
    if (cities.length) return placeResults([...cities, ...matches]);
  }
  return finishSearch(matches);
}

export function loadWeather(place, options) {
  if (!hasWeatherCoordinates(place)) {
    return Promise.resolve(fail("invalidCity"));
  }
  const params = new URLSearchParams({
    latitude: place.latitude, longitude: place.longitude, timezone: "auto",
    current: currentFields.join(","), daily: dailyFields.join(","), hourly: [...hourlyFields, "is_day"].join(","),
    forecast_days: String(forecastDays),
    temperature_unit: "celsius", wind_speed_unit: "kmh",
  });
  return request(forecastEndpoint + "?" + params, parseWeather, options);
}
