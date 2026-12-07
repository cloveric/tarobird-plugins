import { buildStandalone } from "../scripts/build-standalone.mjs";
import { DICTIONARY_DOMAINS } from "./dictionary.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "dictionary",
  id: "cloveric.dictionary",
  version: "1.6.0",
  templateFile: "dictionary-ui.html",
  marker: "<!-- dictionary-script -->",
  icon: "dictionary",
  title: "Dictionary",
  titleZh: "词典",
  description: "Look up public English entries without a key, or select Microsoft Translator, DeepSeek, or Google Gemini.",
  descriptionZh: "免密钥查询公共英英词条，支持微软英汉词典、DeepSeek 和 Google Gemini。",
  modules: ["dictionary.mjs"],
  domains: DICTIONARY_DOMAINS,
  capabilities: ["clipboard.write", "network.domains"],
});
