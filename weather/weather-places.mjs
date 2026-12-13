import { openPluginStorage } from "../scripts/plugin-host.mjs";
import { hasWeatherCoordinates } from "./weather-api.mjs";

export const WEATHER_PLACES_KEY = "cloveric.weather.saved-places.v1";
export const MAX_WEATHER_PLACES = 32;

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

export async function openWeatherPlaceStorage() {
  const storage = await openPluginStorage("cloveric.weather");
  return {
    read: () => storage.read(WEATHER_PLACES_KEY),
    write: value => storage.write(WEATHER_PLACES_KEY, value),
  };
}
