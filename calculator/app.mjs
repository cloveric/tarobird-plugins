import { bindCalculator } from "./controller.mjs";
import { observePluginLanguage } from "../scripts/plugin-locale.mjs";

const root = document.querySelector("[data-calculator]");
const calculator = bindCalculator(root, {
  locale: navigator.language,
  keyboardTarget: document,
  async writeResult(text) {
    await navigator.clipboard.writeText(text);
    return true;
  },
});
observePluginLanguage("tarobird.calculator", locale => {
  document.title = calculator.setLocale(locale);
});

const dark = matchMedia("(prefers-color-scheme: dark)");
function updateTheme() {
  document.documentElement.dataset.theme = dark.matches ? "dark" : "light";
}
dark.addEventListener("change", updateTheme);
updateTheme();
