import { findPlaces, loadWeather, normalizeCity } from "./weather-api.mjs";
import { chartHourAt, paintWeatherSymbol, paintWeatherTimeline } from "./weather-graphics.mjs";

const byId = id => document.getElementById(id);
const searchForm = byId("search-form");
const cityInput = byId("city-query");
const searchStatus = byId("search-status");
const placesList = byId("places");
const result = byId("weather-result");
const locationName = byId("location-name");
const refreshButton = byId("refresh-weather");
const choosePlaceButton = byId("choose-place");
const hourlyDetails = byId("today-hourly");
const timeline = byId("hour-chart");
const hourControl = byId("chart-hour-control");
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
const periodNames = ["凌晨", "上午", "下午", "晚间"];
let weather;
let currentPlace;
let weatherRequest;
let selectedHour = null;
let currentChartHour = -1;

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

function appendText(parent, tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function formatDate(date) {
  return dateFormat.format(new Date(date + "T00:00:00Z"));
}

function weatherSymbol(parent, name, { weatherCode, night }) {
  const canvas = appendText(parent, "canvas", name, "");
  canvas.width = canvas.height = 72;
  canvas.setAttribute("aria-hidden", "true");
  paintWeatherSymbol(canvas, weatherCode, night);
}

function redrawTimeline() {
  if (weather?.today.hours.length) {
    paintWeatherTimeline(timeline, weather.today.hours, Number(hourControl.value), currentChartHour);
  }
}

function showTimelineHour(index) {
  const hour = weather.today.hours[index];
  if (!hour) return;
  const label = hour.time.slice(11);
  const temperature = unitText(hour.temperature, "°C");
  const condition = hour.condition ?? "天气暂无";
  const rain = hour.precipitationProbability === null ? "降水概率暂无" : "降水 " + unitText(hour.precipitationProbability, "%");
  const time = byId("chart-time");
  time.textContent = label;
  time.dateTime = hour.time;
  byId("chart-temperature").textContent = temperature;
  byId("chart-condition").textContent = condition;
  byId("chart-precipitation").textContent = rain;
  paintWeatherSymbol(byId("chart-icon"), hour.weatherCode, hour.night);
  hourControl.value = index;
  const spokenTemperature = hour.temperature === null ? "气温暂无" : temperature;
  hourControl.setAttribute("aria-valuetext", [label, spokenTemperature, condition, rain].join("，"));
  redrawTimeline();
}

function syncTodayLabel() {
  if (!weather) return;
  let isToday = true;
  let hour = Number(weather.current.localTime.slice(11, 13));
  if (weather.timeZone) {
    try {
      const formatter = new Intl.DateTimeFormat("sv-SE", {
        timeZone: weather.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", hourCycle: "h23",
      });
      const local = new Map(formatter.formatToParts(new Date()).map(({ type, value }) => [type, value]));
      isToday = [local.get("year"), local.get("month"), local.get("day")].join("-") === weather.today.date;
      hour = Number(local.get("hour"));
    } catch {
      // Keep the date shown by the provider when its time zone is not supported.
    }
  }
  const title = byId("today-title");
  const label = isToday ? "今天" : "上次预报";
  if (title.textContent !== label) title.textContent = label;
  byId("today-is-stale").hidden = isToday;
  const now = byId("current-label");
  const currentLabel = isToday ? "现在" : "上次实况";
  if (now.textContent !== currentLabel) now.textContent = currentLabel;
  currentChartHour = isToday ? hour : -1;
  markCurrentTime(byId("today-periods"), Math.floor(currentChartHour / 6));
  markCurrentTime(byId("today-hours"), currentChartHour);
  const fallbackHour = isToday ? hour : Number(weather.current.localTime.slice(11, 13));
  showTimelineHour(selectedHour ?? fallbackHour);
}

function markCurrentTime(list, currentIndex) {
  Array.from(list.children).forEach((item, index) => {
    if (index === currentIndex) item.setAttribute("aria-current", "time");
    else item.removeAttribute("aria-current");
    item.classList.toggle("wx-time-past", index < currentIndex);
  });
}

function renderPeriod(hours, index) {
  const item = document.createElement("li");
  const temperatures = hours.map(hour => hour.temperature);
  const complete = temperatures.every(value => value !== null);
  const sample = hours[3].condition ? hours[3] : hours.find(hour => hour.condition);
  const low = complete ? Math.min(...temperatures) : null;
  const high = complete ? Math.max(...temperatures) : null;
  appendText(item, "span", "wx-period-name", periodNames[index]);
  if (sample) weatherSymbol(item, "wx-period-icon", sample);
  appendText(item, "span", "wx-period-condition", sample?.condition ?? "—");
  const compactRange = !complete ? "—" : Math.round(low) === Math.round(high)
    ? Math.round(high) + "°" : Math.round(low) + "–" + Math.round(high) + "°";
  const reading = appendText(item, "span", "wx-period-temperature", compactRange);
  if (complete) reading.title = unitText(low, "°C") + " 至 " + unitText(high, "°C");
  return item;
}

function renderHour(hour) {
  const item = document.createElement("li");
  appendText(item, "time", "wx-hour-time", hour.time.slice(11)).dateTime = hour.time;
  appendText(item, "span", "wx-hour-temperature", unitText(hour.temperature, "°C"));
  appendText(item, "span", "wx-hour-condition", hour.condition ?? "—");
  appendText(item, "span", "wx-hour-precipitation", "降水 " + unitText(hour.precipitationProbability, "%"));
  return item;
}

function renderHours(hours) {
  byId("today-hours").replaceChildren(...(hourlyDetails.open ? hours.map(renderHour) : []));
}

function renderToday(today) {
  const date = byId("today-date");
  date.dateTime = today.date;
  date.textContent = formatDate(today.date);
  byId("today-low").textContent = unitText(today.low, "°C");
  byId("today-high").textContent = unitText(today.high, "°C");
  byId("today-condition").textContent = today.condition ?? "—";
  byId("today-precipitation").textContent = unitText(today.precipitationProbability, "%");
  const hasHours = today.hours.length > 0;
  byId("today-no-hours").hidden = hasHours;
  byId("hour-graph").hidden = !hasHours;
  byId("today-periods").hidden = hourlyDetails.hidden = !hasHours;
  byId("today-periods").replaceChildren(...(hasHours
    ? periodNames.map((_, index) => renderPeriod(today.hours.slice(index * 6, index * 6 + 6), index)) : []));
  renderHours(today.hours);
  syncTodayLabel();
}

function renderForecast(today, days) {
  const lows = [today, ...days].map(day => day.low).filter(Number.isFinite);
  const highs = [today, ...days].map(day => day.high).filter(Number.isFinite);
  const minimum = Math.min(...lows);
  const span = Math.max(1, Math.max(...highs) - minimum);
  const entries = days.map(day => {
    const item = document.createElement("li");
    appendText(item, "time", "day-date", formatDate(day.date)).dateTime = day.date;
    const condition = appendText(item, "div", "day-weather", "");
    weatherSymbol(condition, "day-icon", day);
    appendText(condition, "span", "day-condition", day.condition ?? "—");
    const range = appendText(item, "div", "day-temperatures", "");
    appendText(range, "span", "day-low", unitText(day.low, "°"));
    const track = appendText(range, "span", "day-track", "");
    track.setAttribute("aria-hidden", "true");
    if (day.low !== null && day.high !== null) {
      const bar = appendText(track, "span", "day-bar", "");
      bar.style.insetInlineStart = ((day.low - minimum) * 100 / span) + "%";
      bar.style.insetInlineEnd = ((minimum + span - day.high) * 100 / span) + "%";
    }
    appendText(range, "span", "day-high", unitText(day.high, "°"));
    appendText(item, "span", "day-precipitation", "降水 " + unitText(day.precipitationProbability, "%"));
    return item;
  });
  byId("forecast-list").replaceChildren(...entries);
}

function renderWeather(place, { current, today, days }) {
  locationName.textContent = place.label;
  const time = byId("weather-time");
  time.dateTime = current.localTime;
  time.textContent = current.localTime.slice(5).replace("-", "/").replace("T", " ");
  byId("current-temperature").textContent = unitText(current.temperature, "°C");
  byId("current-condition").textContent = current.condition ?? "—";
  const currentIcon = byId("current-icon");
  currentIcon.closest("article").dataset.sky = current.night ? "night" : current.weatherCode >= 51 ? "rain" : "day";
  paintWeatherSymbol(currentIcon, current.weatherCode, current.night);
  byId("apparent-temperature").textContent = unitText(current.apparentTemperature, "°C");
  byId("humidity").textContent = unitText(current.humidity, "%");
  byId("wind-speed").textContent = unitText(current.windSpeed, " km/h");
  result.hidden = false;
  renderToday(today);
  renderForecast(today, days);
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
  if (!samePlace || weather.today.date !== response.data.today.date) selectedHour = null;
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
hourControl.addEventListener("input", () => {
  selectedHour = Number(hourControl.value);
  showTimelineHour(selectedHour);
});
timeline.addEventListener("click", event => {
  selectedHour = chartHourAt(timeline, event.clientX);
  showTimelineHour(selectedHour);
});
new ResizeObserver(redrawTimeline).observe(byId("hour-graph"));
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", redrawTimeline);
hourlyDetails.addEventListener("toggle", () => {
  if (weather) {
    renderHours(weather.today.hours);
    syncTodayLabel();
  }
});
window.addEventListener("pageshow", syncTodayLabel);
document.addEventListener("visibilitychange", syncTodayLabel);
window.setInterval(syncTodayLabel, 60_000);
window.addEventListener("pagehide", () => {
  if (weatherRequest) {
    cancelWeather();
    showStatus(searchStatus, "", "");
  }
});
