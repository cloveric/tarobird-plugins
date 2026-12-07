import { buildStandalone } from "../scripts/build-standalone.mjs";
import { QUOTE_DOMAIN } from "./a-share-api.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "a-share",
  id: "cloveric.a-share",
  version: "2.1.1",
  templateFile: "a-share-ui.html",
  marker: "<!-- a-share-script -->",
  icon: "stocks",
  title: "Stock Quotes",
  titleZh: "股票行情",
  description: "Follow Mainland Chinese, Hong Kong, US, Japanese and Korean stocks, with a local watchlist and two selectable indices.",
  descriptionZh: "使用腾讯行情查询 A 股、港股、美股、日股和韩股，支持本地自选和两个可选大盘指数。",
  modules: ["a-share-api.mjs", "stock-storage.mjs", "messages.mjs", "a-share-ui.mjs"],
  domains: [QUOTE_DOMAIN],
  capabilities: ["network.domains", "storage.device"],
});
