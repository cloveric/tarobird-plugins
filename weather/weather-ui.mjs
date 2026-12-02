import { findPlaces, loadWeather, normalizeCity, summarizeWeather } from "./weather-api.mjs";

const byId = id => document.getElementById(id);
const searchForm = byId("search-form");
const cityInput = byId("city-query");
const searchStatus = byId("search-status");
const placesList = byId("places");
const result = byId("weather-result");
const locationName = byId("location-name");
const refreshButton = byId("refresh-weather");
const choosePlaceButton = byId("choose-place");
const summaryForm = byId("summary-form");
const apiKeyInput = byId("api-key");
const keyDetails = apiKeyInput.closest("details");
const summaryButton = byId("summary-button");
const summaryStatus = byId("summary-status");
const summaryText = byId("summary-text");

const weatherErrors = {
  invalidCity: "请输入 2 至 80 个字符的城市名。",
  rateLimit: "天气服务请求过多，请稍后重试。",
  timeout: "天气服务响应超时，请重试。",
  network: "无法连接天气服务，请检查网络后重试。",
  invalidResponse: "天气服务返回的数据不完整，请稍后重试。",
  service: "天气服务暂时不可用，请稍后重试。",
};
const summaryErrors = {
  invalidKey: "请输入有效的 DeepSeek API Key。",
  auth: "DeepSeek 拒绝了此密钥，请检查后重试。",
  balance: "DeepSeek 账户余额不足。",
  rateLimit: "DeepSeek 请求过多，请稍后重试。",
  timeout: "生成摘要超时，请重试。",
  network: "无法连接 DeepSeek，请检查网络后重试。",
  invalidResponse: "DeepSeek 返回的摘要不完整，请重试。",
  service: "DeepSeek 暂时无法生成摘要，请稍后重试。",
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "UTC", month: "numeric", day: "numeric", weekday: "short",
});
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const unitText = (value, unit) => value === null ? "—" : numberFormat.format(value) + unit;
let weather;
let currentPlace;
let weatherRequest;
let summaryRequest;

function showStatus(element, state, text) {
  element.dataset.state = state;
  element.textContent = text;
}

function clearSummary() {
  summaryRequest?.abort();
  summaryRequest = undefined;
  showStatus(summaryStatus, "", "");
  summaryText.textContent = "";
  summaryText.hidden = true;
  summaryButton.disabled = false;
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
  clearSummary();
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
apiKeyInput.addEventListener("input", () => {
  if (summaryRequest) clearSummary();
});
summaryForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!weather || summaryRequest) return;
  if (!apiKeyInput.value.trim()) {
    showStatus(summaryStatus, "error", summaryErrors.invalidKey);
    keyDetails.open = true;
    apiKeyInput.focus();
    return;
  }
  clearSummary();
  const request = new AbortController();
  summaryRequest = request;
  showStatus(summaryStatus, "loading", "正在生成 DeepSeek 摘要…");
  summaryButton.disabled = true;
  const response = await summarizeWeather(weather, apiKeyInput.value, { signal: request.signal });
  if (summaryRequest !== request) return;
  summaryRequest = undefined;
  summaryButton.disabled = false;
  if (!response.ok) {
    showStatus(summaryStatus, "error", summaryErrors[response.error] ?? summaryErrors.service);
    if (response.error === "auth" || response.error === "invalidKey") {
      keyDetails.open = true;
      apiKeyInput.focus();
    }
    return;
  }
  summaryText.textContent = response.data;
  summaryText.hidden = false;
  showStatus(summaryStatus, "ok", "摘要已生成。");
});

window.addEventListener("pagehide", () => {
  apiKeyInput.value = "";
  if (weatherRequest) {
    cancelWeather();
    showStatus(searchStatus, "", "");
  }
  clearSummary();
});
apiKeyInput.value = "";
