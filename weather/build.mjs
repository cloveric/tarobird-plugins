import { buildStandalone } from "../scripts/build-standalone.mjs";
import { WEATHER_DOMAINS } from "./weather-api.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "weather",
  id: "cloveric.weather",
  version: "1.9.0",
  templateFile: "weather-ui.html",
  marker: "<!-- weather-script -->",
  icon: "weather",
  title: "Weather",
  titleZh: "天气",
  description: "View hourly charts and three-day forecasts from Open-Meteo. Save cities and pin a favorite.",
  descriptionZh: "查看逐小时天气图和未来三天预报，可直接收藏城市并置顶常用地点。",
  modules: ["weather-api.mjs", "weather-graphics.mjs", "weather-places.mjs", "messages.mjs", "weather-ui.mjs"],
  domains: WEATHER_DOMAINS,
  capabilities: ["network.domains", "storage.device"],
});
