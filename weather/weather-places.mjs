import { hasWeatherCoordinates } from "./weather-api.mjs";

export const WEATHER_PLACES_KEY = "cloveric.weather.saved-places.v1";
export const MAX_WEATHER_PLACES = 32;
const SAVED_PLACES_CAPABILITY = "storage.device";
const PLUGIN_HOST_PROTOCOL = "tarobird.plugin.v1";
let requestId = 0;

export function weatherPlaceKey(place) {
  return place.latitude + "," + place.longitude;
}

export function parseWeatherPlaces(raw) {
  const empty = { places: [], defaultKey: null };
  if (typeof raw !== "string" || raw.length > 32_768) return empty;
  let stored;
  try {
    stored = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!Array.isArray(stored?.places)) return empty;
  const places = new Map();
  for (const place of stored.places) {
    if (!hasWeatherCoordinates(place) || typeof place.label !== "string" || place.label.length > 500
      || /[\p{Cc}\p{Bidi_Control}]/u.test(place.label)) continue;
    const label = place.label.trim();
    const key = weatherPlaceKey(place);
    if (!label || places.has(key)) continue;
    places.set(key, { label, latitude: place.latitude, longitude: place.longitude });
    if (places.size === MAX_WEATHER_PLACES) break;
  }
  return { places: [...places.values()], defaultKey: places.has(stored.defaultKey) ? stored.defaultKey : null };
}

function requestWeatherHost(method, fields = {}) {
  return new Promise((resolve, reject) => {
    const id = "weather-places-" + (++requestId);
    const finish = () => {
      clearTimeout(timeout);
      window.removeEventListener("message", onMessage);
    };
    const onMessage = event => {
      const data = event.data;
      if (event.source !== window.parent || data?.protocol !== PLUGIN_HOST_PROTOCOL || data.id !== id) return;
      finish();
      if (data.ok === true) resolve(data.result);
      else reject(new Error("weather_storage_unavailable"));
    };
    const timeout = setTimeout(() => {
      finish();
      reject(new Error("weather_storage_timeout"));
    }, 4000);
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ protocol: PLUGIN_HOST_PROTOCOL, id, method, ...fields }, "*");
  });
}

export async function openWeatherPlaceStorage() {
  if (window.parent === window) {
    const storage = window.localStorage;
    return {
      read: async () => storage.getItem(WEATHER_PLACES_KEY),
      write: async value => storage.setItem(WEATHER_PLACES_KEY, value),
    };
  }
  const host = await requestWeatherHost("host.hello");
  if (host?.pluginId !== "cloveric.weather" || !Array.isArray(host.grantedCapabilities)
    || !host.grantedCapabilities.includes(SAVED_PLACES_CAPABILITY)) {
    throw new Error("weather_storage_unavailable");
  }
  return {
    read: () => requestWeatherHost("storage.get", { key: WEATHER_PLACES_KEY }),
    write: async value => {
      const result = await requestWeatherHost("storage.set", { key: WEATHER_PLACES_KEY, value });
      if (result !== true) throw new Error("weather_storage_unavailable");
    },
  };
}
