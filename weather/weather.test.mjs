import assert from "node:assert/strict";
import test from "node:test";
import { findPlaces, loadWeather } from "./weather-api.mjs";
import { parseWeatherPlaces, weatherPlaceKey } from "./weather-places.mjs";

const json = data => Response.json(data);
const position = { latitude: 31.22222, longitude: 121.45806 };
const forecast = {
  timezone: "Asia/Shanghai",
  current_units: { temperature_2m: "°C", apparent_temperature: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-12-31T23:45", temperature_2m: 2.7, apparent_temperature: 0, relative_humidity_2m: 60, wind_speed_10m: 8, weather_code: 0, is_day: 0 },
  daily_units: { temperature_2m_min: "°C", temperature_2m_max: "°C", precipitation_probability_max: "%" },
  daily: {
    time: ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"],
    temperature_2m_min: [0, -1, 1, 2], temperature_2m_max: [7, 5, 6, 8],
    precipitation_probability_max: [0, 0, 60, null], weather_code: [0, 2, 61, null],
  },
  hourly_units: { temperature_2m: "°C", precipitation_probability: "%" },
  hourly: {
    time: ["2026-12-30T00:00", "2026-12-31T00:00", "2026-12-31T23:00", "2027-01-01T23:00"],
    temperature_2m: [10, 0, 3, 11], precipitation_probability: [10, null, 0, 4], weather_code: [0, 45, 0, 99],
    is_day: [0, 0, 0, 0],
  },
};

test("saved places deduplicate coordinates, keep namesakes, and discard invalid defaults", () => {
  const shanghai = { label: "上海 · 上海市", ...position };
  const namesake = { label: "上海 · 浙江", latitude: 29.3, longitude: 121.1 };
  const duplicates = [shanghai, { ...shanghai, label: "重复地点" }, namesake,
    { ...shanghai, longitude: 200 }, { ...shanghai, longitude: 123, label: "不能保存\n" }];
  const data = parseWeatherPlaces(JSON.stringify({ places: duplicates, defaultKey: weatherPlaceKey(namesake) }));
  assert.deepEqual(data, { places: [shanghai, namesake], defaultKey: weatherPlaceKey(namesake) });
  assert.deepEqual(parseWeatherPlaces(JSON.stringify({ places: [shanghai], defaultKey: "missing" })), {
    places: [shanghai], defaultKey: null,
  });
  assert.deepEqual(parseWeatherPlaces("{broken"), { places: [], defaultKey: null });
});

test("search validates and encodes Chinese names, keeps distinct matches, and omits unusable rows", async () => {
  const response = await findPlaces("  上海  ", { send: async (url, init) => {
    const request = new URL(url);
    assert.equal(request.origin, "https://geocoding-api.open-meteo.com");
    assert.equal(request.searchParams.get("name"), "上海");
    assert.equal(init.headers, undefined);
    return json({ results: [
      { name: "上海", admin1: "上海市", admin2: "上海市", country: "中国", feature_code: "PPLA", ...position },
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
    return json({ results: [{ name: "上海", admin1: "浙江", latitude: 29, longitude: 121 }] });
  } });
  assert.deepEqual(await findPlaces("未找到", { send: async () => json({ generationtime_ms: 0.1 }) }), { ok: true, data: [] });
});

test("qualified city search can add 市 without discarding the province", async () => {
  const city = { name: "长沙市", admin1: "湖南", latitude: 28.227, longitude: 112.939 };
  const searches = [];
  const result = await findPlaces("长沙，湖南省", { send: async url => {
    const name = new URL(url).searchParams.get("name");
    searches.push(name);
    return json({ results: name === "长沙市,湖南" ? [city] : [] });
  } });
  assert.deepEqual(searches, ["长沙,湖南省", "长沙,湖南", "长沙市,湖南"]);
  assert.deepEqual(result, { ok: true, data: [
    { label: "长沙市 · 湖南", latitude: city.latitude, longitude: city.longitude },
  ] });
});

test("qualified searches prefer the city without losing same-name towns", async () => {
  const city = { name: "朝阳市", admin1: "辽宁", latitude: 41.57, longitude: 120.46, feature_code: "PPLA2" };
  const town = { name: "朝阳", admin1: "辽宁", latitude: 42.76, longitude: 124.3, feature_code: "PPL" };
  const searches = [];
  const result = await findPlaces("朝阳，辽宁", { send: async url => {
    const name = new URL(url).searchParams.get("name");
    searches.push(name);
    return json({ results: name === "朝阳市,辽宁" ? [city] : [town] });
  } });
  assert.deepEqual(searches, ["朝阳,辽宁", "朝阳市,辽宁"]);
  assert.deepEqual(result, { ok: true, data: [
    { label: "朝阳市 · 辽宁", latitude: city.latitude, longitude: city.longitude },
    { label: "朝阳 · 辽宁", latitude: town.latitude, longitude: town.longitude },
  ] });
});

test("unqualified Chinese city names include the city when the source indexes only the other form", async () => {
  const changsha = { name: "长沙市", admin1: "湖南", country: "中国", latitude: 28.19874, longitude: 112.97087, feature_code: "PPLA" };
  const town = { name: "长沙", admin1: "重庆市", country: "中国", latitude: 30.99997, longitude: 108.30463, feature_code: "PPLA4" };
  const shanghai = { name: "上海", admin1: "上海市", country: "中国", ...position, feature_code: "PPLA" };
  const namesake = { name: "上海市", admin1: "伊利诺伊州", country: "美国", latitude: 41.05, longitude: -90.49, feature_code: "PPL" };
  const responses = { 长沙: [town], 长沙市: [changsha], 上海市: [namesake], 上海: [shanghai] };
  const send = async url => json({ results: responses[new URL(url).searchParams.get("name")] });
  const places = [await findPlaces("长沙", { send }), await findPlaces("上海市", { send })];
  assert.deepEqual(places.map(result => result.data.map(place => place.label)), [
    ["长沙市 · 湖南 · 中国", "长沙 · 重庆市 · 中国"],
    ["上海 · 上海市 · 中国", "上海市 · 伊利诺伊州 · 美国"],
  ]);
});

test("localized searches resolve Japanese city names and can retry Han queries in the original index", async () => {
  const tokyo = { name: "東京都", latitude: 35.69, longitude: 139.69, feature_code: "PPLC" };
  const calls = [];
  const reply = await findPlaces("東京", { language: "ja", send: async url => {
    const params = new URL(url).searchParams;
    calls.push([params.get("name"), params.get("language")]);
    return json({ results: params.get("name") === "東京都" ? [tokyo] : [] });
  } });
  assert.deepEqual(calls, [["東京", "ja"], ["東京都", "ja"]]);
  assert.equal(reply.data[0].label, "東京都");

  const shanghai = { name: "上海", admin1: "上海市", ...position, feature_code: "PPLA" };
  const fallback = await findPlaces("上海，上海市", { language: "en", send: async url => {
    const params = new URL(url).searchParams;
    return json({ results: params.get("language") === "zh" ? [shanghai] : [] });
  } });
  assert.equal(fallback.data[0].label, "上海 · 上海市");
});

test("forecast keeps today and aligns hours to the city's date across the year boundary", async () => {
  const response = await loadWeather(position, { send: async (url, init) => {
    const request = new URL(url);
    assert.equal(request.origin, "https://api.open-meteo.com");
    assert.equal(request.searchParams.get("timezone"), "auto");
    assert.equal(request.searchParams.get("forecast_days"), "4");
    assert.equal(request.searchParams.get("hourly"), "temperature_2m,weather_code,precipitation_probability,is_day");
    assert.match(request.searchParams.get("current"), /\bis_day\b/);
    assert.equal(init.redirect, "error");
    assert.equal(init.headers, undefined);
    return json(forecast);
  } });
  assert.equal(response.ok, true);
  assert.equal(response.data.timeZone, "Asia/Shanghai");
  assert.equal(response.data.current.apparentTemperature, 0);
  assert.equal(response.data.current.condition, "晴");
  assert.equal(response.data.current.night, true);
  const { hours, ...summary } = response.data.today;
  assert.deepEqual(summary, { date: "2026-12-31", low: 0, high: 7, condition: "晴", weatherCode: 0, night: false, precipitationProbability: 0 });
  assert.equal(hours.length, 24);
  assert.deepEqual(hours[0], { time: "2026-12-31T00:00", temperature: 0, condition: "雾", weatherCode: 45, night: true, precipitationProbability: null });
  assert.deepEqual(hours[1], { time: "2026-12-31T01:00", temperature: null, condition: null, weatherCode: null, night: false, precipitationProbability: null });
  assert.deepEqual(hours[23], { time: "2026-12-31T23:00", temperature: 3, condition: "晴", weatherCode: 0, night: true, precipitationProbability: 0 });
  assert.deepEqual(response.data.days, [
    { date: "2027-01-01", low: -1, high: 5, condition: "局部多云", weatherCode: 2, night: false, precipitationProbability: 0 },
    { date: "2027-01-02", low: 1, high: 6, condition: "小雨", weatherCode: 61, night: false, precipitationProbability: 60 },
    { date: "2027-01-03", low: 2, high: 8, condition: null, weatherCode: null, night: false, precipitationProbability: null },
  ]);
});

test("unusable hourly data does not discard today's summary or the following days", async () => {
  const reply = structuredClone(forecast);
  reply.hourly.temperature_2m.pop();
  const response = await loadWeather(position, { send: async () => json(reply) });
  assert.equal(response.ok, true);
  assert.deepEqual(response.data.today.hours, []);
  assert.equal(response.data.today.high, 7);
  assert.equal(response.data.days.length, 3);
});

test("malformed forecast and oversized responses are rejected", async () => {
  const invalid = structuredClone(forecast);
  invalid.daily.time[2] = "2027-02-30";
  assert.deepEqual(await loadWeather(position, { send: async () => json(invalid) }), { ok: false, error: "invalidResponse" });
  assert.deepEqual(await findPlaces("上海", { send: async () => json({ padding: "a".repeat(49 * 1024) }) }), {
    ok: false, error: "invalidResponse",
  });
});
