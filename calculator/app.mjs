import { copyPluginText } from "../scripts/plugin-host.mjs";
import { bindCalculator } from "./controller.mjs";
import { observePluginLanguage } from "../scripts/plugin-locale.mjs";

const root = document.querySelector("[data-calculator]");
const calculator = bindCalculator(root, {
  locale: navigator.language,
  keyboardTarget: document,
  writeResult: text => copyPluginText("tarobird.calculator", text),
});
observePluginLanguage("tarobird.calculator", locale => {
  document.title = calculator.setLocale(locale);
});
