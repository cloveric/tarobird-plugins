const pluginLocaleProtocol = "tarobird.plugin.v1";
const pluginLocaleRequestId = "standalone-plugin-locale";

export function pluginLanguage(value) {
  const base = typeof value === "string" ? value.trim().toLowerCase().split(/[-_]/)[0] : "";
  return base === "zh" || base === "ja" ? base : "en";
}

export function pluginLanguageTag(language) {
  return language === "zh" ? "zh-CN" : language;
}

export function observePluginLanguage(pluginId, apply) {
  let active;
  function setLanguage(value) {
    const language = pluginLanguage(value);
    if (language === active) return;
    active = language;
    document.documentElement.lang = pluginLanguageTag(language);
    apply(language);
  }
  setLanguage(navigator.language);
  if (window.parent === window) {
    window.addEventListener("languagechange", () => setLanguage(navigator.language));
    return;
  }
  let liveContext = false;
  window.addEventListener("message", event => {
    const data = event.data;
    if (event.source !== window.parent || data?.protocol !== pluginLocaleProtocol) return;
    if (data.type === "host.context" && typeof data.locale === "string" && data.locale.trim()) {
      liveContext = true;
      setLanguage(data.locale);
    } else if (!liveContext && data.id === pluginLocaleRequestId && data.ok === true
      && data.result?.pluginId === pluginId && typeof data.result.locale === "string" && data.result.locale.trim()) {
      setLanguage(data.result.locale);
    }
  });
  window.parent.postMessage({ protocol: pluginLocaleProtocol, id: pluginLocaleRequestId, method: "host.hello" }, "*");
}

export function createPluginCopy(catalog) {
  let language = "zh";
  const text = (source, ...values) => {
    if (typeof source !== "string") return "";
    const pair = Object.hasOwn(catalog, source) ? catalog[source] : undefined;
    const pattern = (language === "zh" ? source : pair?.[language === "en" ? 0 : 1]) ?? source;
    return pattern.replace(/\{(\d+)\}/g, (whole, index) => values[index] ?? whole);
  };
  const staticEntries = [];
  const dynamicEntries = new Map();
  const attributes = ["aria-label", "title", "placeholder", "alt", "aria-description", "aria-valuetext"];
  for (const element of document.querySelectorAll("title, body *")) {
    if (element.matches("script, style, template")) continue;
    for (const attr of attributes) {
      const source = element.getAttribute(attr);
      if (source && Object.hasOwn(catalog, source)) {
        staticEntries.push(() => element.setAttribute(attr, text(source)));
      }
    }
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE) continue;
      const original = node.data;
      const source = original.trim();
      if (source && Object.hasOwn(catalog, source)) {
        staticEntries.push(() => { node.data = original.replace(source, () => text(source)); });
      }
    }
  }
  return {
    text,
    bind(node, source, ...values) {
      const render = typeof source === "function" ? source : () => text(source, ...values);
      dynamicEntries.set(node, render);
      const translation = render();
      if (node.textContent !== translation) node.textContent = translation;
    },
    setLanguage(next) {
      language = next;
      for (const update of staticEntries) update();
      for (const [node, render] of dynamicEntries) node.textContent = render();
    },
  };
}
