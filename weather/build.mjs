import { buildStandalone } from "../scripts/build-standalone.mjs";
import { WEATHER_DOMAINS } from "./weather-api.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "weather",
  id: "cloveric.weather",
  version: "1.8.0",
  templateFile: "weather-ui.html",
  marker: "<!-- weather-script -->",
  icon: "weather",
  title: "Weather",
  titleZh: "天气",
  description: "Open-Meteo forecasts with city shortcuts, hourly charts, and a three-day forecast.",
  descriptionZh: "在搜索页一键打开常用城市，查看逐小时天气图和未来三天预报。",
  modules: ["weather-api.mjs", "weather-graphics.mjs", "weather-places.mjs", "messages.mjs", "weather-ui.mjs"],
  domains: WEATHER_DOMAINS,
  capabilities: ["network.domains", "storage.device"],
});
