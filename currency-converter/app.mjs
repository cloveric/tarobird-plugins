import { fetchReferenceTable } from "./currency-rates.mjs";
import { bindConverter } from "./controller.mjs";
import { observePluginLanguage } from "../scripts/plugin-locale.mjs";

const cacheKey = "tarobird.fx.public-reference.v1";
const root = document.querySelector("[data-fx-converter]");
const converter = bindConverter(root, {
  locale: navigator.language,
  refreshTable: fetchReferenceTable,
  readCache: () => JSON.parse(localStorage.getItem(cacheKey)),
  writeCache: (table) => localStorage.setItem(cacheKey, JSON.stringify(table)),
  async writeResult(text) {
    await navigator.clipboard.writeText(text);
    return true;
  },
});
observePluginLanguage("tarobird.currency-converter", locale => {
  document.title = converter.setLocale(locale);
});

const dark = matchMedia("(prefers-color-scheme: dark)");
function updateTheme() {
  document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
}
dark.addEventListener("change", updateTheme);
updateTheme();
