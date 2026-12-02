import { findPlaces, loadWeather, normalizeCity } from "./weather-api.mjs";

const byId = id => document.getElementById(id);
const searchForm = byId("search-form");
const cityInput = byId("city-query");
const searchStatus = byId("search-status");
const placesList = byId("places");
const result = byId("weather-result");
const locationName = byId("location-name");
const refreshButton = byId("refresh-weather");
const choosePlaceButton = byId("choose-place");
const weatherErrors = {
  invalidCity: "请输入 2 至 80 个字符的城市名。",
  rateLimit: "天气服务请求过多，请稍后重试。",
  timeout: "天气服务响应超时，请重试。",
  network: "无法连接天气服务，请检查网络后重试。",
  invalidResponse: "天气服务返回的数据不完整，请稍后重试。",
  service: "天气服务暂时不可用，请稍后重试。",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC", month: "numeric", day: "numeric", weekday: "short",
});
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const unitText = (value, unit) => value === null ? "—" : numberFormat.format(value) + unit;
let weather;
let currentPlace;
let weatherRequest;

function showStatus(element, state, text) {
  element.dataset.state = state;
  element.textContent = text;
}

function cancelWeather() {
  weatherRequest?.abort();
  weatherRequest = undefined;
  refreshButton.removeAttribute("aria-disabled");
}

function updatePlaceControl() {
  choosePlaceButton.hidden = placesList.childElementCount < 2;
  choosePlaceButton.setAttribute("aria-expanded", String(!placesList.hidden));
  choosePlaceButton.textContent = placesList.hidden ? "换地点" : "收起候选";
}

function previousWeatherNotice() {
  return weather ? " 仍显示上次获取的天气。" : "";
}

function renderForecast(days) {
  const entries = days.map(day => {
    const item = document.createElement("li");
    const date = document.createElement("time");
    date.className = "day-date";
    date.dateTime = day.date;
    date.textContent = dateFormat.format(new Date(day.date + "T00:00:00Z"));
    const details = [
      ["day-condition", day.condition ?? "—"],
      ["day-temperatures", unitText(day.low, "°C") + " / " + unitText(day.high, "°C")],
      ["day-precipitation", "最高降水概率 " + unitText(day.precipitationProbability, "%")],
    ];
    item.append(date);
    for (const [className, text] of details) {
      const element = document.createElement("span");
      element.className = className;
      element.textContent = text;
      item.append(element);
    }
    return item;
  });
  byId("forecast-list").replaceChildren(...entries);
}

function renderWeather(place, { current, days }) {
  locationName.textContent = place.label;
  const time = byId("weather-time");
  time.dateTime = current.localTime;
  time.textContent = current.localTime.replace("T", " ");
  byId("current-temperature").textContent = unitText(current.temperature, "°C");
  byId("current-condition").textContent = current.condition ?? "—";
  byId("apparent-temperature").textContent = unitText(current.apparentTemperature, "°C");
  byId("humidity").textContent = unitText(current.humidity, "%");
  byId("wind-speed").textContent = unitText(current.windSpeed, " km/h");
  renderForecast(days);
  result.hidden = false;
}

function weatherError(error) {
  showStatus(searchStatus, "error", (weatherErrors[error] ?? weatherErrors.service) + previousWeatherNotice());
}

async function selectPlace(place, trigger, refresh = false) {
  cancelWeather();
  const request = new AbortController();
  weatherRequest = request;
  refreshButton.setAttribute("aria-disabled", "true");
  showStatus(searchStatus, "loading", refresh ? "正在刷新天气…" : "正在获取天气…");
  const response = await loadWeather(place, { signal: request.signal });
  if (weatherRequest !== request) return;
  weatherRequest = undefined;
  refreshButton.removeAttribute("aria-disabled");
  if (!response.ok) {
    weatherError(response.error);
    return;
  }
  const samePlace = currentPlace?.latitude === place.latitude && currentPlace?.longitude === place.longitude;
  if (samePlace && response.data.current.localTime < weather.current.localTime) {
    showStatus(searchStatus, "warning", "天气服务返回了较早的记录，已保留较新的天气。");
    return;
  }
  currentPlace = place;
  weather = response.data;
  renderWeather(place, weather);
  const shouldFocus = document.activeElement === trigger || placesList.contains(document.activeElement);
  placesList.hidden = true;
  updatePlaceControl();
  showStatus(searchStatus, refresh ? "ok" : "", refresh ? "已刷新天气。" : "");
  if (!refresh && shouldFocus) locationName.focus();
}

function renderPlaces(places) {
  placesList.replaceChildren(...places.map(place => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = place.label;
    button.addEventListener("click", () => selectPlace(place, button));
    item.append(button);
    return item;
  }));
  placesList.hidden = false;
  updatePlaceControl();
}

searchForm.addEventListener("submit", async event => {
  event.preventDefault();
  const trigger = document.activeElement;
  cancelWeather();
  placesList.hidden = true;
  placesList.replaceChildren();
  updatePlaceControl();
  const city = normalizeCity(cityInput.value);
  if (!city) {
    cityInput.setAttribute("aria-invalid", "true");
    weatherError("invalidCity");
    cityInput.focus();
    return;
  }
  const request = new AbortController();
  weatherRequest = request;
  showStatus(searchStatus, "loading", "正在查找城市…" + previousWeatherNotice());
  const response = await findPlaces(city, { signal: request.signal });
  if (weatherRequest !== request) return;
  weatherRequest = undefined;
  if (!response.ok) {
    weatherError(response.error);
    return;
  }
  const places = response.data;
  if (!places.length) {
    showStatus(searchStatus, "empty", "没有找到这个地点。可试试「城市，省份」。" + previousWeatherNotice());
    return;
  }
  renderPlaces(places);
  if (places.length === 1) {
    await selectPlace(places[0], trigger);
    return;
  }
  showStatus(searchStatus, "", "找到 " + places.length + " 个地点，请选择。" + previousWeatherNotice());
  if (document.activeElement === trigger) placesList.querySelector("button")?.focus();
});

cityInput.addEventListener("input", () => {
  cancelWeather();
  cityInput.removeAttribute("aria-invalid");
  placesList.replaceChildren();
  placesList.hidden = true;
  updatePlaceControl();
  showStatus(searchStatus, "", previousWeatherNotice().trim());
});
choosePlaceButton.addEventListener("click", () => {
  placesList.hidden = !placesList.hidden;
  updatePlaceControl();
  if (!placesList.hidden) placesList.querySelector("button")?.focus();
});
refreshButton.addEventListener("click", () => {
  if (currentPlace && !weatherRequest) void selectPlace(currentPlace, refreshButton, true);
});
window.addEventListener("pagehide", () => {
  if (weatherRequest) {
    cancelWeather();
    showStatus(searchStatus, "", "");
  }
});
