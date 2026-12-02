import assert from "node:assert/strict";
import test from "node:test";
import { findPlaces, loadWeather, summarizeWeather } from "./weather-api.mjs";

const json = data => Response.json(data);
const position = { latitude: 31.22222, longitude: 121.45806 };
const forecast = {
  current_units: { temperature_2m: "°C", apparent_temperature: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-12-31T23:45", temperature_2m: 2.7, apparent_temperature: 0, relative_humidity_2m: 60, wind_speed_10m: 8, weather_code: 0 },
  daily_units: { temperature_2m_min: "°C", temperature_2m_max: "°C", precipitation_probability_max: "%" },
  daily: {
    time: ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"],
    temperature_2m_min: [0, -1, 1, 2], temperature_2m_max: [7, 5, 6, 8],
    precipitation_probability_max: [0, 0, 60, null], weather_code: [0, 2, 61, null],
  },
};

test("search validates and encodes Chinese names, keeps distinct matches, and omits unusable rows", async () => {
  const response = await findPlaces("  上海  ", { send: async (url, init) => {
    const request = new URL(url);
    assert.equal(request.origin, "https://geocoding-api.open-meteo.com");
    assert.equal(request.searchParams.get("name"), "上海");
    assert.equal(init.headers, undefined);
    return json({ results: [
      { name: "上海", admin1: "上海市", admin2: "上海市", country: "中国", ...position },
      { name: "上海", admin1: "浙江", admin2: "绍兴市", country: "中国", latitude: 29, longitude: 121 },
      { name: "invalid coordinate", latitude: 180, longitude: 121 },
      { name: "上海", ...position },
    ] });
  } });
  assert.deepEqual(response, { ok: true, data: [
    { label: "上海 · 上海市 · 中国", ...position },
    { label: "上海 · 绍兴市 · 浙江 · 中国", latitude: 29, longitude: 121 },
  ] });
  assert.deepEqual(await findPlaces("京"), { ok: false, error: "invalidCity" });
  await findPlaces("上海，浙江", { send: async url => {
    assert.equal(new URL(url).searchParams.get("name"), "上海,浙江");
    return json({ results: [] });
  } });
  assert.deepEqual(await findPlaces("未找到", { send: async () => json({ generationtime_ms: 0.1 }) }), { ok: true, data: [] });
});

test("forecast uses the city's calendar, excludes today, and preserves zero and missing values", async () => {
  const response = await loadWeather(position, { send: async (url, init) => {
    const request = new URL(url);
    assert.equal(request.origin, "https://api.open-meteo.com");
    assert.equal(request.searchParams.get("timezone"), "auto");
    assert.equal(request.searchParams.get("forecast_days"), "4");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers, undefined);
    return json(forecast);
  } });
  assert.equal(response.ok, true);
  assert.equal(response.data.current.apparentTemperature, 0);
  assert.equal(response.data.current.condition, "晴");
  assert.deepEqual(response.data.days, [
    { date: "2027-01-01", low: -1, high: 5, condition: "局部多云", precipitationProbability: 0 },
    { date: "2027-01-02", low: 1, high: 6, condition: "小雨", precipitationProbability: 60 },
    { date: "2027-01-03", low: 2, high: 8, condition: null, precipitationProbability: null },
  ]);
});

test("malformed forecast and oversized responses are rejected", async () => {
  const invalid = structuredClone(forecast);
  invalid.daily.time[2] = "2027-02-30";
  assert.deepEqual(await loadWeather(position, { send: async () => json(invalid) }), { ok: false, error: "invalidResponse" });
  assert.deepEqual(await findPlaces("上海", { send: async () => json({ padding: "a".repeat(49 * 1024) }) }), {
    ok: false, error: "invalidResponse",
  });
});

test("DeepSeek receives only the weather, with the key in the authorization header", async () => {
  const weather = (await loadWeather(position, { send: async () => json(forecast) })).data;
  const response = await summarizeWeather({ ...weather, place: position }, " test-example-key ", { send: async (url, init) => {
    assert.equal(url, "https://api.deepseek.com/chat/completions");
    assert.equal(init.headers.authorization, "Bearer test-example-key");
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    assert.equal(init.referrerPolicy, "no-referrer");
    const payload = JSON.parse(init.body);
    assert.equal(payload.model, "deepseek-flash");
    assert.deepEqual(payload.thinking, { type: "disabled" });
    assert.deepEqual(JSON.parse(payload.messages[1].content), { current: weather.current, nextThreeDays: weather.days });
    assert.equal(init.body.includes("test-example-key"), false);
    return json({ choices: [{ finish_reason: "stop", message: { content: "  明天气温较低。  " } }] });
  } });
  assert.deepEqual(response, { ok: true, data: "明天气温较低。" });
});

test("DeepSeek key errors and truncated completions are surfaced", async () => {
  const weather = { current: {}, days: [] };
  assert.deepEqual(await summarizeWeather(weather, "bad key"), { ok: false, error: "invalidKey" });
  assert.deepEqual(await summarizeWeather(weather, "sk-example", { send: async () => new Response(null, { status: 401 }) }), {
    ok: false, error: "auth",
  });
  assert.deepEqual(await summarizeWeather(weather, "sk-example", { send: async () => json({
    choices: [{ finish_reason: "length", message: { content: "明天" } }],
  }) }), { ok: false, error: "invalidResponse" });
});
