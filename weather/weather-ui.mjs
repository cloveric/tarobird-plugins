import { findPlaces, loadWeather, normalizeCity } from "./weather-api.mjs";
import { chartHourAt, paintWeatherSymbol, paintWeatherTimeline } from "./weather-graphics.mjs";
import { MAX_WEATHER_PLACES, WEATHER_PLACES_KEY, openWeatherPlaceStorage, parseWeatherPlaces, weatherPlaceKey } from "./weather-places.mjs";
import { createPluginCopy, observePluginLanguage } from "../scripts/plugin-locale.mjs";
import { weatherCopy } from "./messages.mjs";

const weatherLanguage = createPluginCopy(weatherCopy);
const weatherText = weatherLanguage.text;
const byId = id => document.getElementById(id);
const cityHome = byId("city-home");
const searchForm = byId("search-form");
const searchButton = byId("search-button");
const cityInput = byId("city-query");
const searchStatus = byId("search-status");
const detailStatus = byId("detail-status");
const placesList = byId("places");
const result = byId("weather-result");
const locationName = byId("location-name");
const refreshButton = byId("refresh-weather");
const choosePlaceButton = byId("choose-place");
const favoriteButton = byId("favorite-place");
const currentFavorite = byId("favorite-current");
const favoriteFeedback = byId("favorite-feedback");
const recommended = byId("recommended-place");
const recentPlace = byId("recent-place");
const recentPlaceButton = byId("open-recent-place");
const savedPlacesSection = byId("saved-places");
const savedPlacesList = byId("saved-place-list");
const managePlaces = byId("manage-places");
const managePlacesList = byId("manage-place-list");
const placesFeedback = byId("saved-places-feedback");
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
let weatherLocale = "zh";
let dateFormat;
const numberFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
const unitText = (value, unit) => value === null ? "—" : numberFormat.format(value) + unit;
const periodNames = ["凌晨", "上午", "下午", "晚间"];
const shanghai = { label: "上海 · 上海市 · 中国", latitude: 31.22222, longitude: 121.45806 };
let weather;
let currentPlace;
let weatherRequest;
let selectedHour = null;
let currentChartHour = -1;
let savedPlaces = parseWeatherPlaces();
let placeStorage;
let placesReady = false;
let savingPlaces = false;

function showStatus(element, state, message, values = [], suffix = "") {
  element.dataset.state = state;
  weatherLanguage.bind(element, () => [weatherText(message, ...values), weatherText(suffix)].filter(Boolean).join(" "));
}

function cancelWeather() {
  weatherRequest?.abort();
  weatherRequest = undefined;
  refreshButton.removeAttribute("aria-disabled");
}

function previousWeatherNotice() {
  return result.hidden ? "" : "仍显示上次获取的天气。";
}

function appendText(parent, tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  element.textContent = text;
  parent.append(element);
  return element;
}

function placeTitle(place) {
  return localizedPlace(place).split(" · ", 1)[0];
}

function localizedPlace(place) {
  return weatherPlaceKey(place) === weatherPlaceKey(shanghai) ? weatherText(shanghai.label) : place.label;
}

function placeRegion(label) {
  return label.split(" · ").slice(1).join(" · ");
}

function placeLabel(place, places) {
  const label = localizedPlace(place);
  return places.some(other => other !== place && localizedPlace(other) === label)
    ? label + " · " + place.latitude + "°, " + place.longitude + "°"
    : label;
}

function shortcutTitle(place, namesakes, fullName) {
  const name = placeTitle(place);
  if (!namesakes.length) return name;
  const distinctRegion = placeRegion(localizedPlace(place)).split(" · ").find(region =>
    region && namesakes.every(other => !placeRegion(localizedPlace(other)).split(" · ").includes(region)));
  return distinctRegion ? name + " · " + distinctRegion : fullName;
}

function placeButton(parent, place, label, className, action, onClick) {
  const button = appendText(parent, "button", className, label);
  button.type = "button";
  button.dataset.placeKey = weatherPlaceKey(place);
  button.dataset.placeAction = action;
  if (action !== "open" && savingPlaces) button.setAttribute("aria-disabled", "true");
  button.addEventListener("click", onClick);
  return button;
}

function openShortcut(place) {
  placesList.hidden = true;
  placesList.replaceChildren();
  cityInput.value = "";
  cityInput.removeAttribute("aria-invalid");
  showStatus(placesFeedback, "", "");
  void selectPlace(place);
}

function renderSavedPlaces() {
  const active = document.activeElement;
  const restoreFocus = savedPlacesSection.contains(active) && active.matches("button[data-place-key]");
  const currentKey = currentPlace && weatherPlaceKey(currentPlace);
  const recentUnsaved = currentPlace && !savedPlaces.places.some(place => weatherPlaceKey(place) === currentKey);
  recentPlace.hidden = !recentUnsaved;
  recommended.hidden = savedPlaces.places.length > 0 || currentKey === weatherPlaceKey(shanghai);
  if (recentUnsaved) {
    byId("recent-place-name").textContent = placeTitle(currentPlace);
    const label = localizedPlace(currentPlace);
    byId("recent-place-region").textContent = placeRegion(label);
    recentPlaceButton.setAttribute("aria-label", weatherText("查看天气，{0}", label));
    recentPlaceButton.title = label;
    favoriteButton.setAttribute("aria-label", weatherText("加入常用地点，{0}", label));
  }
  favoriteButton.disabled = !placesReady;
  currentFavorite.disabled = !currentPlace || !placesReady;
  for (const control of [currentFavorite, favoriteButton]) {
    control.setAttribute("aria-disabled", String(control.disabled || savingPlaces));
  }
  if (currentPlace) {
    currentFavorite.setAttribute("aria-pressed", String(!recentUnsaved));
    currentFavorite.querySelector("span").textContent = recentUnsaved ? "☆" : "★";
    const label = localizedPlace(currentPlace);
    currentFavorite.setAttribute("aria-label", weatherText("收藏{0}", label));
    currentFavorite.title = weatherText(recentUnsaved ? "加入常用地点，{0}" : "移除常用地点，{0}", label);
  }

  const shortcuts = [];
  const management = [];
  for (const place of savedPlaces.places) {
    const key = weatherPlaceKey(place);
    const namesakes = savedPlaces.places.filter(other => other !== place && placeTitle(other) === placeTitle(place));
    const fullName = placeLabel(place, namesakes);
    const shortName = shortcutTitle(place, namesakes, fullName);
    const item = document.createElement("li");
    const shortcut = placeButton(item, place, "", "wx-saved-chip", "open", () => openShortcut(place));
    shortcut.title = fullName;
    shortcut.setAttribute("aria-label", fullName);
    appendText(shortcut, "span", "wx-saved-chip-name", shortName);
    const pinned = key === savedPlaces.defaultKey;
    if (pinned) {
      shortcut.dataset.pinned = "true";
      shortcut.setAttribute("aria-label", weatherText("已置顶，{0}", fullName));
      shortcuts.unshift(item);
    } else shortcuts.push(item);

    const row = document.createElement("li");
    appendText(row, "span", "wx-managed-name", placeTitle(place));
    const region = placeRegion(fullName);
    if (region) appendText(row, "span", "wx-managed-region", region);
    const actions = appendText(row, "div", "wx-managed-actions", "");
    const pin = placeButton(actions, place, weatherText(pinned ? "取消置顶" : "置顶"), "wx-manage-action", "pin",
      () => void updateSavedPlaces(pinned ? "unpin" : "pin", place));
    pin.setAttribute("aria-label", weatherText(pinned ? "取消置顶，{0}" : "置顶，{0}", fullName));
    const remove = placeButton(actions, place, weatherText("移除"), "wx-manage-action", "remove", () => void updateSavedPlaces("remove", place));
    remove.setAttribute("aria-label", weatherText("移除常用地点，{0}", fullName));
    management.push(row);
  }
  savedPlacesSection.hidden = shortcuts.length === 0;
  if (!shortcuts.length) managePlaces.open = false;
  savedPlacesList.replaceChildren(...shortcuts);
  managePlacesList.replaceChildren(...management);
  if (restoreFocus) {
    const replacement = [...savedPlacesSection.querySelectorAll("button[data-place-key]")].find(button =>
      button.dataset.placeKey === active.dataset.placeKey && button.dataset.placeAction === active.dataset.placeAction);
    const fallback = shortcuts.length ? managePlaces.querySelector("summary") : cityHome;
    (replacement ?? fallback)?.focus();
  } else if (active === favoriteButton && !recentUnsaved && !cityHome.hidden) {
    shortcuts.find(item => item.firstElementChild.dataset.placeKey === currentKey)?.firstElementChild.focus();
  }
}

async function updateSavedPlaces(action, place) {
  if (!placesReady || savingPlaces) return;
  savingPlaces = true;
  const key = weatherPlaceKey(place);
  const feedback = () => !cityHome.hidden ? placesFeedback
    : currentPlace && weatherPlaceKey(currentPlace) === key ? favoriteFeedback : null;
  const notify = (...args) => {
    const target = feedback();
    if (target) showStatus(target, ...args);
  };
  notify("loading", "正在保存地点…");
  // Keep the initiating button focused while the host writes the change.
  for (const control of [currentFavorite, favoriteButton, ...managePlacesList.querySelectorAll("button")]) {
    control.setAttribute("aria-disabled", "true");
  }
  try {
    if (placeStorage) {
      try {
        savedPlaces = parseWeatherPlaces(await placeStorage.read());
      } catch {
        placeStorage = undefined;
      }
    }
    const exists = savedPlaces.places.some(entry => weatherPlaceKey(entry) === key);
    const next = { ...savedPlaces };
    const name = placeTitle(place);
    let message;
    if (action === "add" && !exists) {
      if (savedPlaces.places.length >= MAX_WEATHER_PLACES) {
        notify("warning", "常用地点已满，请先移除一个地点。");
        return;
      }
      next.places = [...savedPlaces.places, place];
      message = "已收藏{0}。";
    } else if (action === "remove" && exists) {
      next.places = savedPlaces.places.filter(entry => weatherPlaceKey(entry) !== key);
      if (next.defaultKey === key) next.defaultKey = null;
      message = "已移除{0}。";
    } else if (action === "pin" && exists) {
      next.defaultKey = key;
      message = "已置顶{0}。";
    } else if (action === "unpin" && savedPlaces.defaultKey === key) {
      next.defaultKey = null;
      message = "已取消置顶{0}。";
    }
    if (!message) {
      notify("", "");
      return;
    }
    savedPlaces = next;
    if (placeStorage) {
      try {
        await placeStorage.write(JSON.stringify(next));
      } catch {
        placeStorage = undefined;
      }
    }
    notify(placeStorage ? "ok" : "warning", message, [name],
      placeStorage ? "" : "本机存储不可用，改动仅在当前窗口有效。");
  } finally {
    savingPlaces = false;
    renderSavedPlaces();
  }
}

async function restoreSavedPlaces() {
  try {
    placeStorage = await openWeatherPlaceStorage();
    savedPlaces = parseWeatherPlaces(await placeStorage.read());
  } catch {
    placeStorage = undefined;
  }
  placesReady = true;
  renderSavedPlaces();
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
    paintWeatherTimeline(timeline, weather.today.hours, Number(hourControl.value), currentChartHour, weatherText);
  }
}

function showTimelineHour(index) {
  const hour = weather.today.hours[index];
  if (!hour) return;
  const label = hour.time.slice(11);
  const temperature = unitText(hour.temperature, "°C");
  const condition = weatherText(hour.condition ?? "天气暂无");
  const rain = hour.precipitationProbability === null ? weatherText("降水概率暂无") : weatherText("降水 {0}", unitText(hour.precipitationProbability, "%"));
  const time = byId("chart-time");
  time.textContent = label;
  time.dateTime = hour.time;
  byId("chart-temperature").textContent = temperature;
  byId("chart-condition").textContent = condition;
  byId("chart-precipitation").textContent = rain;
  paintWeatherSymbol(byId("chart-icon"), hour.weatherCode, hour.night);
  hourControl.value = index;
  const spokenTemperature = hour.temperature === null ? weatherText("气温暂无") : temperature;
  hourControl.setAttribute("aria-valuetext", [label, spokenTemperature, condition, rain].join(weatherLocale === "en" ? ", " : "，"));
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
  const label = weatherText(isToday ? "今天" : "上次预报");
  if (title.textContent !== label) title.textContent = label;
  byId("today-is-stale").hidden = isToday;
  const now = byId("current-label");
  const currentLabel = weatherText(isToday ? "现在" : "上次实况");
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
  appendText(item, "span", "wx-period-name", weatherText(periodNames[index]));
  if (sample) weatherSymbol(item, "wx-period-icon", sample);
  appendText(item, "span", "wx-period-condition", weatherText(sample?.condition ?? "—"));
  const compactRange = !complete ? "—" : Math.round(low) === Math.round(high)
    ? Math.round(high) + "°" : Math.round(low) + (high < 0 ? "° ~ " : "–") + Math.round(high) + "°";
  const reading = appendText(item, "span", "wx-period-temperature", compactRange);
  if (complete) reading.title = weatherText("{0} 至 {1}", unitText(low, "°C"), unitText(high, "°C"));
  return item;
}

function renderHour(hour) {
  const item = document.createElement("li");
  appendText(item, "time", "wx-hour-time", hour.time.slice(11)).dateTime = hour.time;
  appendText(item, "span", "wx-hour-temperature", unitText(hour.temperature, "°C"));
  appendText(item, "span", "wx-hour-condition", weatherText(hour.condition ?? "—"));
  appendText(item, "span", "wx-hour-precipitation", weatherText("降水 {0}", unitText(hour.precipitationProbability, "%")));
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
  byId("today-condition").textContent = weatherText(today.condition ?? "—");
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
    appendText(condition, "span", "day-condition", weatherText(day.condition ?? "—"));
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
    appendText(item, "span", "day-precipitation", weatherText("降水 {0}", unitText(day.precipitationProbability, "%")));
    return item;
  });
  byId("forecast-list").replaceChildren(...entries);
}

function renderWeather(place, { current, today, days }) {
  locationName.textContent = localizedPlace(place);
  const time = byId("weather-time");
  time.dateTime = current.localTime;
  time.textContent = current.localTime.slice(5).replace("-", "/").replace("T", " ");
  byId("current-temperature").textContent = unitText(current.temperature, "°C");
  byId("current-condition").textContent = weatherText(current.condition ?? "—");
  const currentIcon = byId("current-icon");
  currentIcon.closest("article").dataset.sky = current.night ? "night" : current.weatherCode >= 51 ? "rain" : "day";
  paintWeatherSymbol(currentIcon, current.weatherCode, current.night);
  byId("apparent-temperature").textContent = unitText(current.apparentTemperature, "°C");
  byId("humidity").textContent = unitText(current.humidity, "%");
  byId("wind-speed").textContent = unitText(current.windSpeed, " km/h");
  renderToday(today);
  renderForecast(today, days);
}

function weatherError(error, status = searchStatus) {
  showStatus(status, "error", weatherErrors[error] ?? weatherErrors.service, [], previousWeatherNotice());
}

function showWeatherDetails() {
  cityHome.hidden = true;
  result.hidden = false;
  locationName.focus();
}

async function selectPlace(place, refresh = false) {
  cancelWeather();
  const request = new AbortController();
  const status = refresh ? detailStatus : searchStatus;
  weatherRequest = request;
  refreshButton.setAttribute("aria-disabled", "true");
  showStatus(status, "loading", refresh ? "正在刷新天气…" : "正在获取天气…");
  const response = await loadWeather(place, { signal: request.signal });
  if (weatherRequest !== request) return;
  weatherRequest = undefined;
  refreshButton.removeAttribute("aria-disabled");
  const samePlace = currentPlace?.latitude === place.latitude && currentPlace?.longitude === place.longitude;
  if (!response.ok) {
    if (samePlace && !refresh) {
      showStatus(searchStatus, "", "");
      showWeatherDetails();
    }
    weatherError(response.error, samePlace ? detailStatus : status);
    return;
  }
  if (samePlace && response.data.current.localTime < weather.current.localTime) {
    showStatus(searchStatus, "", "");
    if (!refresh) showWeatherDetails();
    showStatus(detailStatus, "warning", "天气服务返回了较早的记录，已保留较新的天气。");
    return;
  }
  if (!samePlace) showStatus(favoriteFeedback, "", "");
  currentPlace = place;
  if (!samePlace || weather.today.date !== response.data.today.date) selectedHour = null;
  weather = response.data;
  if (!refresh) {
    cityHome.hidden = true;
    result.hidden = false;
  }
  renderWeather(place, weather);
  renderSavedPlaces();
  showStatus(searchStatus, "", "");
  showStatus(detailStatus, refresh ? "ok" : "", refresh ? "已刷新天气。" : "");
  if (!refresh) locationName.focus();
}

function renderPlaces(places) {
  placesList.replaceChildren(...places.map(place => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    const label = placeLabel(place, places);
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => selectPlace({ ...place, label }));
    item.append(button);
    return item;
  }));
  placesList.hidden = false;
}

async function searchWeather(trigger) {
  showStatus(placesFeedback, "", "");
  cancelWeather();
  placesList.hidden = true;
  placesList.replaceChildren();
  const city = normalizeCity(cityInput.value);
  if (!city) {
    cityInput.setAttribute("aria-invalid", "true");
    weatherError("invalidCity");
    cityInput.focus();
    return;
  }
  const request = new AbortController();
  weatherRequest = request;
  showStatus(searchStatus, "loading", "正在查找城市…", [], previousWeatherNotice());
  const response = await findPlaces(city, { signal: request.signal, language: weatherLocale });
  if (weatherRequest !== request) return;
  weatherRequest = undefined;
  if (!response.ok) {
    weatherError(response.error);
    return;
  }
  const places = response.data;
  if (!places.length) {
    showStatus(searchStatus, "empty", "没有找到这个地点。可试试「城市，省份」。", [], previousWeatherNotice());
    return;
  }
  if (places.length === 1) {
    await selectPlace(places[0]);
    return;
  }
  renderPlaces(places);
  showStatus(searchStatus, "", "找到 {0} 个地点，请选择。", [places.length], previousWeatherNotice());
  if (document.activeElement === trigger) placesList.querySelector("button")?.focus();
}

searchForm.addEventListener("submit", event => {
  event.preventDefault();
  void searchWeather(document.activeElement);
});
searchButton.addEventListener("click", () => void searchWeather(searchButton));
cityInput.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void searchWeather(cityInput);
});

cityInput.addEventListener("input", () => {
  cancelWeather();
  cityInput.removeAttribute("aria-invalid");
  placesList.replaceChildren();
  placesList.hidden = true;
  showStatus(searchStatus, "", "");
});
choosePlaceButton.addEventListener("click", () => {
  cancelWeather();
  showStatus(searchStatus, "", "");
  showStatus(detailStatus, "", "");
  showStatus(favoriteFeedback, "", "");
  showStatus(placesFeedback, "", "");
  result.hidden = true;
  cityHome.hidden = false;
  managePlaces.open = false;
  cityHome.focus();
});
refreshButton.addEventListener("click", () => {
  if (currentPlace && !weatherRequest) void selectPlace(currentPlace, true);
});
byId("open-recommended-place").addEventListener("click", () => openShortcut(shanghai));
recentPlaceButton.addEventListener("click", () => {
  cancelWeather();
  showStatus(searchStatus, "", "");
  showWeatherDetails();
});
favoriteButton.addEventListener("click", () => {
  if (currentPlace) void updateSavedPlaces("add", currentPlace);
});
currentFavorite.addEventListener("click", () => {
  if (!currentPlace) return;
  const saved = currentFavorite.getAttribute("aria-pressed") === "true";
  void updateSavedPlaces(saved ? "remove" : "add", currentPlace);
});
window.addEventListener("storage", event => {
  if (window.parent === window && (event.key === WEATHER_PLACES_KEY || event.key === null) && !savingPlaces) {
    savedPlaces = parseWeatherPlaces(event.newValue);
    showStatus(placesFeedback, "", "");
    showStatus(favoriteFeedback, "", "");
    renderSavedPlaces();
  }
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
window.addEventListener("plugin-themechange", redrawTimeline);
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
    showStatus(detailStatus, "", "");
  }
});
observePluginLanguage("cloveric.weather", language => {
  weatherLocale = language;
  weatherLanguage.setLanguage(language);
  dateFormat = new Intl.DateTimeFormat(language, { timeZone: "UTC", month: "numeric", day: "numeric", weekday: "short" });
  renderSavedPlaces();
  if (weather) renderWeather(currentPlace, weather);
});
void restoreSavedPlaces();
