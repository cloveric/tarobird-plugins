import { readFile } from "node:fs/promises";
import { buildStandalone } from "../scripts/build-standalone.mjs";
import { FX_RATE_DOMAIN, normalizeReferenceTable } from "./currency-rates.mjs";

const snapshot = normalizeReferenceTable(JSON.parse(await readFile(new URL("reference-snapshot.json", import.meta.url), "utf8")));
await buildStandalone({
  directory: import.meta.url,
  slug: "currency-converter",
  version: "1.2.4",
  icon: "currency",
  title: "Currency Converter",
  titleZh: "汇率换算",
  description: "Convert 30 currencies using dated ECB reference rates or a manual rate.",
  descriptionZh: "使用带日期的欧洲央行参考汇率或自定义汇率，在 30 种货币间换算。",
  modules: ["currency-rates.mjs", "arithmetic.mjs", "messages.mjs", "controller.mjs", "app.mjs"],
  domains: [FX_RATE_DOMAIN],
  capabilities: ["clipboard.write", "storage.device", "network.domains"],
  extras: ["ECB_DATA_NOTICE.txt"],
  inlineData: "const snapshot = " + JSON.stringify(snapshot) + ";",
});
