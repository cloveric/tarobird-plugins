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
  const systemTheme = window.matchMedia("(prefers-color-scheme: dark)");
  let hostTheme;
  function updateTheme() {
    const theme = hostTheme ?? (systemTheme.matches ? "dark" : "light");
    if (document.documentElement.dataset.theme === theme) return;
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    window.dispatchEvent(new Event("plugin-themechange"));
  }
  systemTheme.addEventListener("change", updateTheme);
  updateTheme();
  setLanguage(navigator.language);
  if (window.parent === window) {
    window.addEventListener("languagechange", () => setLanguage(navigator.language));
    return;
  }
  // Context events are incremental. A delayed hello must not roll back
  // either field, even when only the other field is present in the event.
  let liveLocale = false;
  let liveTheme = false;
  window.addEventListener("message", event => {
    const data = event.data;
    if (event.source !== window.parent || data?.protocol !== pluginLocaleProtocol) return;
    const live = data.type === "host.context";
    if (!live && (data.id !== pluginLocaleRequestId || data.ok !== true || data.result?.pluginId !== pluginId)) return;
    const { theme, locale } = live ? data : data.result;
    if ((live || !liveTheme) && (theme === "dark" || theme === "light")) {
      liveTheme = live;
      hostTheme = theme;
      updateTheme();
    }
    if ((live || !liveLocale) && typeof locale === "string" && locale.trim()) {
      liveLocale = live;
      setLanguage(locale);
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
