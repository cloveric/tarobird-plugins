import { copyPluginText, openPluginStorage } from "../scripts/plugin-host.mjs";
import { fetchReferenceTable } from "./currency-rates.mjs";
import { bindConverter } from "./controller.mjs";
import { observePluginLanguage } from "../scripts/plugin-locale.mjs";

const cacheKey = "tarobird.fx.public-reference.v1";
const storage = openPluginStorage("tarobird.currency-converter");
const root = document.querySelector("[data-fx-converter]");
const converter = bindConverter(root, {
  locale: navigator.language,
  refreshTable: fetchReferenceTable,
  readCache: async () => JSON.parse(await (await storage).read(cacheKey)),
  writeCache: async table => (await storage).write(cacheKey, JSON.stringify(table)),
  writeResult: text => copyPluginText("tarobird.currency-converter", text),
});
observePluginLanguage("tarobird.currency-converter", locale => {
  document.title = converter.setLocale(locale);
});
