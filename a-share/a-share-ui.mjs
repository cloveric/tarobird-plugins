import { DEFAULT_INDICES, STOCK_MARKETS, MARKET_INDICES, marketForSymbol, normalizeSymbol, fetchMarketQuotes, fetchQuote } from "./a-share-api.mjs";
import { createPluginCopy, observePluginLanguage } from "../scripts/plugin-locale.mjs";
import { stockCopy } from "./messages.mjs";
import { openPluginStorage } from "../scripts/plugin-host.mjs";

const stockLanguage = createPluginCopy(stockCopy);
const stockText = stockLanguage.text;
let stockLocale = "zh";
const byId = id => document.getElementById(id);
const form = byId("quote-form");
const marketSelect = byId("stock-market");
const marketLink = byId("market-link");
const queryInput = byId("stock-query");
const status = byId("quote-status");
const result = byId("quote-result");
const stockName = byId("stock-name");
const quoteTime = byId("quote-time");
const quoteSource = byId("quote-source");
const quoteDetails = byId("quote-details");
const quoteMetrics = byId("quote-metrics");
const refreshButton = byId("refresh-button");
const priceMove = byId("price-move");
const watchButton = byId("watch-button");
const watchlistPanel = byId("watchlist-panel");
const watchlist = byId("watchlist");
const watchlistStatus = byId("watchlist-status");
const watchFilter = byId("watch-filter");
const watchFilterRow = byId("watch-filter-row");
const clearFilter = byId("watch-filter-clear");
const noMatches = byId("watch-no-matches");
const indices = byId("market-indices");
const indexSelectors = [byId("index-first"), byId("index-second")];
const marketRefresh = byId("market-refresh");
const marketStatus = byId("market-status");
const watchlistKey = "tarobird.a-share.watchlist.v1";
const indicesKey = "tarobird.a-share.indices.v1";
const sessionOnly = "本机存储不可用，自选列表仅保留在当前页面。";
const pollMs = 30_000;
const exchanges = { sh: "上交所", sz: "深交所", bj: "北交所", hk: "港股", us: "美股", jp: "日股", kr: "韩股" };
const marketLinks = {
  cn: "https://stockapp.finance.qq.com/mstats/",
  hk: "https://www.hkex.com.hk/Market-Data/Securities-Prices/Equities?sc_lang=zh-HK",
  us: "https://www.nasdaq.com/market-activity/stocks/screener",
  jp: "https://www.jpx.co.jp/english/listing/co-search/index.html",
  kr: "https://data.krx.co.kr/",
};
const errors = {
  notFound: "腾讯暂未返回该股票行情，请核对市场和代码。",
  timeout: "腾讯行情请求超时，请重试。",
  network: "无法连接腾讯行情，请检查网络后重试。",
  rateLimit: "腾讯行情请求过多，请稍后重试。",
  service: "腾讯行情暂时不可用，请稍后重试。",
  invalidResponse: "腾讯返回的行情数据不完整，请稍后重试。",
};
const priceFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const signedFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 4, signDisplay: "exceptZero" });
const quantityFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 });
const moneyFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let quote;
let pending;
let savedStocks = [];
let stockStorage;
const unsavedWatchChanges = new Map();
let watchlistUpdates = Promise.resolve();
let indexWrites = Promise.resolve();
let indexWriteVersion = 0;
const marketQuotes = new Map();
const marketMisses = new Set();
let marketRequest;
let marketTimer;
let marketQuoteMisses = false;
let selectedIndices = [...DEFAULT_INDICES];
let indexStorageNotice = "";

function readIndices(raw) {
  try {
    const stored = JSON.parse(raw);
    if (Array.isArray(stored) && stored.length === 2 && stored[0] !== stored[1]
      && stored.every(symbol => typeof symbol === "string" && Object.hasOwn(MARKET_INDICES, symbol))) return stored;
  } catch {
    // Defaults are usable when storage is disabled or its contents are invalid.
  }
  return [...DEFAULT_INDICES];
}

function setSearchMarket(market) {
  marketSelect.value = market;
  queryInput.placeholder = stockText("如 {0}", STOCK_MARKETS[market].examples[0]);
  marketLink.href = marketLinks[market];
  marketLink.textContent = stockText(market === "cn" ? "去腾讯查代码" : "查股票代码");
}

function readWatchlist(raw) {
  let entries;
  try {
    entries = raw ? JSON.parse(raw) : [];
  } catch {
    entries = [];
  }
  const unique = new Map();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const { symbol, name } = entry ?? {};
      if (!symbol || normalizeSymbol(symbol) !== symbol || typeof name !== "string" || !name.trim()
        || name.length > 80 || /[\p{Cc}\p{Bidi_Control}]/u.test(name) || unique.has(symbol)) continue;
      unique.set(symbol, { symbol, name });
    }
  }
  return [...unique.values()];
}

function renderWatchButton() {
  const saved = savedStocks.some(stock => stock.symbol === quote?.symbol);
  watchButton.dataset.saved = String(saved);
  watchButton.textContent = stockText(saved ? "移出自选" : "加入自选");
  watchButton.title = stockText(saved ? "移出自选股" : "加入自选股");
  for (const button of watchlist.querySelectorAll(".as-watch-link")) {
    if (button.dataset.symbol === quote?.symbol) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function filterWatchlist() {
  const query = watchFilter.value.normalize("NFKC").trim().toLowerCase();
  let matches = 0;
  for (const row of watchlist.children) {
    row.hidden = !row.dataset.filter.includes(query);
    if (!row.hidden) matches++;
  }
  const total = savedStocks.length;
  clearFilter.hidden = !watchFilter.value;
  noMatches.hidden = !query || matches > 0;
  watchlist.hidden = matches === 0;
  byId("watchlist-count").textContent = stockText("{0} 只", query ? matches + " / " + total : total);
}

function resetWatchFilter() {
  watchFilter.value = "";
  filterWatchlist();
  watchFilter.focus();
}

watchFilter.addEventListener("input", filterWatchlist);
watchFilter.addEventListener("keydown", event => {
  if (event.key !== "Escape" || event.isComposing || !watchFilter.value) return;
  event.preventDefault();
  event.stopPropagation();
  resetWatchFilter();
});
clearFilter.addEventListener("click", resetWatchFilter);

function renderWatchlist() {
  const active = document.activeElement;
  const focusRow = watchlist.contains(active) && active.closest("li")?.dataset.symbol;
  watchFilterRow.hidden = savedStocks.length < 2;
  if (watchFilterRow.hidden) watchFilter.value = "";
  byId("watchlist-empty").hidden = savedStocks.length > 0;
  watchlist.replaceChildren(...savedStocks.map(({ name, symbol }) => {
    const row = document.createElement("li");
    const open = document.createElement("button");
    const code = document.createElement("span");
    const remove = document.createElement("button");
    const ticker = symbol.slice(2);
    row.dataset.symbol = symbol;
    row.dataset.filter = [name, symbol, stockText(exchanges[symbol.slice(0, 2)]), ticker.replace(".", "-")]
      .join(" ").normalize("NFKC").toLowerCase();
    open.type = remove.type = "button";
    open.className = "as-watch-link";
    open.dataset.symbol = symbol;
    open.textContent = name + " ";
    code.className = "as-watch-code";
    code.textContent = stockText(exchanges[symbol.slice(0, 2)]) + " " + ticker;
    open.append(code, makeBrief(symbol));
    open.addEventListener("click", () => {
      open.focus({ preventScroll: true });
      setSearchMarket(marketForSymbol(symbol));
      queryInput.value = ticker;
      queryInput.removeAttribute("aria-invalid");
      loadQuote(symbol, open);
    });
    remove.className = "as-refresh-btn as-watch-remove";
    remove.textContent = stockText("移除");
    remove.setAttribute("aria-label", stockText("移除 {0} {1}", name, ticker));
    remove.addEventListener("click", () => {
      const index = [...watchlist.children].filter(item => !item.hidden).indexOf(row);
      changeWatchlist(symbol, name, false, () => {
        if (document.activeElement !== document.body && document.activeElement !== remove) return;
        const visible = [...watchlist.children].filter(item => !item.hidden);
        const nextRow = visible[Math.min(index, visible.length - 1)];
        const fallback = watchFilterRow.hidden ? byId("watchlist-heading") : watchFilter;
        (nextRow?.querySelector(".as-watch-remove") ?? fallback).focus();
      });
    });
    row.append(open, remove);
    return row;
  }));
  filterWatchlist();
  renderWatchButton();
  if (focusRow) {
    const sameStock = [...watchlist.children].find(row => !row.hidden && row.dataset.symbol === focusRow);
    sameStock?.querySelector(active.matches(".as-watch-remove") ? ".as-watch-remove" : ".as-watch-link")?.focus({ preventScroll: true });
  } else if (watchFilterRow.hidden && watchFilterRow.contains(active)) {
    byId("watchlist-heading").focus();
  }
}

function changeWatchlist(symbol, name, add, afterRender) {
  watchlistUpdates = watchlistUpdates.then(() => updateWatchlist(symbol, name, add, afterRender));
}

async function updateWatchlist(symbol, name, add, afterRender) {
  await preferencesReady;
  const label = name + "（" + symbol.slice(2) + "）";
  watchlistStatus.dataset.state = "";
  stockLanguage.bind(watchlistStatus, "正在保存自选…");

  let previous = savedStocks;
  let loaded = false;
  if (stockStorage) {
    try {
      previous = readWatchlist(await stockStorage.read(watchlistKey));
      loaded = true;
    } catch {
      // Apply the edit in memory and retry with the saved records on the next edit.
    }
  }
  unsavedWatchChanges.delete(symbol);
  unsavedWatchChanges.set(symbol, add ? { symbol, name } : null);
  savedStocks = [
    ...[...unsavedWatchChanges.values()].filter(Boolean).reverse(),
    ...previous.filter(stock => !unsavedWatchChanges.has(stock.symbol)),
  ];
  if (add) {
    if (quote?.symbol === symbol && canUpdateQuote(marketQuotes.get(symbol), quote)) marketQuotes.set(symbol, quote);
  } else {
    marketQuotes.delete(symbol);
    marketMisses.delete(symbol);
  }
  renderWatchlist();
  afterRender?.();
  if (watchlistPanel.open) refreshMarket({ immediate: true });
  let saved = false;
  if (loaded) {
    try {
      await stockStorage.write(watchlistKey, JSON.stringify(savedStocks));
      unsavedWatchChanges.clear();
      saved = true;
    } catch {
      // Keep the pending edits in memory instead of claiming they were saved.
    }
  }
  watchlistStatus.dataset.state = saved ? "" : "warning";
  const message = saved ? add ? "已将{0}加入自选。" : "已将{0}移出自选。" : add
    ? "已临时加入自选。" : "已从当前列表移出，但更改未能保存，重新打开后可能恢复。";
  const suffix = !saved && add ? sessionOnly : "";
  stockLanguage.bind(watchlistStatus, () => [stockText(message, label), stockText(suffix)].filter(Boolean).join(" "));
}

function setStatus(state, text) {
  status.dataset.state = state;
  stockLanguage.bind(status, text);
}

function previousQuoteNotice() {
  return quote ? " " + stockText("仍显示 {0} 的上次行情。", quote.code) : "";
}

function display(value, format, unit = "") {
  return value === null ? "—" : format.format(value) + unit;
}

function makeBrief(symbol) {
  const brief = document.createElement("span");
  brief.className = "as-brief";
  brief.dataset.symbol = symbol;
  for (const [tag, name] of [["span", "price"], ["span", "change"], ["time", "time"], ["span", "state"]]) {
    const field = document.createElement(tag);
    field.className = "as-brief-" + name;
    brief.append(field);
  }
  renderBrief(brief);
  return brief;
}

function renderBrief(brief) {
  const { symbol } = brief.dataset;
  const data = marketQuotes.get(symbol);
  const missed = marketMisses.has(symbol);
  const [price, change, time, note] = brief.children;
  const market = marketForSymbol(symbol);
  const suffix = !Object.hasOwn(MARKET_INDICES, symbol) && market !== "cn" && data?.currency ? " " + data.currency : "";
  price.textContent = display(data?.price ?? null, priceFormat, suffix);
  change.textContent = display(data?.changePercent ?? null, signedFormat, "%");
  const delta = data?.changePercent ?? 0;
  change.dataset.trend = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  time.hidden = !data;
  time.dateTime = data?.time ?? "";
  time.textContent = data ? data.time.slice(5, 19).replace("T", " ") : "";
  time.title = stockText(STOCK_MARKETS[market].zone) + (market === "jp" || market === "kr" ? " · " + stockText("行情可能延迟") : "");
  note.dataset.stale = String(missed);
  note.textContent = stockText(missed ? (data ? "未更新" : "暂不可用") : (data ? "" : "等待行情"));
  note.hidden = !note.textContent;
}

function stopMarketRefresh() {
  clearTimeout(marketTimer);
  marketRequest?.controller.abort();
  marketRequest = undefined;
  marketRefresh.removeAttribute("aria-busy");
}

function canUpdateQuote(previous, incoming) {
  return !previous || (Date.parse(incoming.time) >= Date.parse(previous.time)
    && (incoming.price !== null || previous.price === null));
}

function renderMarketStatus() {
  stockLanguage.bind(marketStatus, () => [
    stockText(marketQuoteMisses ? "有行情未更新，可稍后重试。" : ""),
    stockText(indexStorageNotice),
  ].filter(Boolean).join(" "));
}

async function refreshMarket({ allSaved = false, immediate = false } = {}) {
  if (document.hidden && !immediate) return;
  const symbols = [...selectedIndices, ...savedStocks
    .filter(stock => allSaved || watchlistPanel.open || stock.symbol === quote?.symbol)
    .map(stock => stock.symbol)];
  const key = symbols.join(",");
  if (marketRequest?.key === key) return;
  stopMarketRefresh();
  const request = { key, controller: new AbortController() };
  marketRequest = request;
  marketRefresh.setAttribute("aria-busy", "true");
  const updates = await fetchMarketQuotes(symbols, { signal: request.controller.signal });
  if (marketRequest !== request) return;
  marketRequest = undefined;
  marketRefresh.removeAttribute("aria-busy");
  let missed = 0;
  for (const symbol of symbols) {
    if (!selectedIndices.includes(symbol) && !savedStocks.some(stock => stock.symbol === symbol)) continue;
    const data = updates.get(symbol);
    const previous = marketQuotes.get(symbol);
    if (!data || !canUpdateQuote(previous, data)) {
      marketMisses.add(symbol);
      missed++;
      continue;
    }
    marketQuotes.set(symbol, data);
    marketMisses.delete(symbol);
    if (quote?.symbol === symbol && !pending && canUpdateQuote(quote, data)) {
      quote = data;
      renderQuote(quote);
    }
  }
  for (const brief of document.querySelectorAll(".as-brief")) renderBrief(brief);
  marketQuoteMisses = missed > 0;
  renderMarketStatus();
  if (!document.hidden) marketTimer = setTimeout(refreshMarket, pollMs);
}

function renderQuote(data) {
  const market = marketForSymbol(data.symbol);
  stockName.textContent = data.name;
  byId("stock-code").textContent = stockText(exchanges[data.market]) + " " + data.code;
  byId("quote-price").textContent = display(data.price, priceFormat);
  byId("change-value").textContent = display(data.change, signedFormat);
  byId("change-percent").textContent = display(data.changePercent, signedFormat, "%");
  const direction = data.change ?? data.changePercent ?? 0;
  priceMove.dataset.trend = direction > 0 ? "up" : direction < 0 ? "down" : "flat";
  quoteTime.dateTime = data.time;
  quoteTime.textContent = data.time.slice(0, 19).replace("T", " ");
  quoteTime.title = stockText(STOCK_MARKETS[market].zone);
  quoteSource.textContent = [stockText("腾讯"), quoteTime.title, data.currency,
    market === "jp" || market === "kr" ? stockText("行情可能延迟") : ""].filter(Boolean).join(" · ");
  byId("previous-close").textContent = display(data.previousClose, priceFormat);
  byId("open-price").textContent = display(data.open, priceFormat);
  byId("high-price").textContent = display(data.high, priceFormat);
  byId("low-price").textContent = display(data.low, priceFormat);
  byId("volume").textContent = display(data.volume, quantityFormat, " " + stockText(data.volumeUnit));

  const amount = byId("turnover");
  const scales = stockLocale === "en" ? [[1e9, "B"], [1e6, "M"], [1e3, "K"]]
    : [[1e8, stockLocale === "ja" ? " 億" : " 亿"], [1e4, " 万"]];
  const [divisor, scale] = scales.find(([threshold]) => data.turnover >= threshold) ?? [1, ""];
  const currency = data.currency === "CNY" && stockLocale !== "en" ? "元" : data.currency;
  const unit = currency === "元" ? (scale || " ") + currency : scale + (currency ? " " + currency : "");
  amount.textContent = display(data.turnover === null ? null : data.turnover / divisor, moneyFormat, unit);
  amount.title = display(data.turnover, moneyFormat, currency ? " " + currency : "");
  renderWatchButton();
  result.hidden = false;
}

async function loadQuote(symbol, trigger) {
  pending?.abort();
  const preservePrevious = quote?.symbol === symbol;
  const request = new AbortController();
  pending = request;
  refreshButton.setAttribute("aria-disabled", "true");
  setStatus("loading", preservePrevious ? "正在刷新行情…" : () => stockText("正在查询腾讯行情…") + previousQuoteNotice());
  const response = await fetchQuote(symbol, { signal: request.signal });
  if (pending !== request) return;
  pending = undefined;
  refreshButton.removeAttribute("aria-disabled");
  const tracked = marketQuotes.get(symbol);
  const previous = preservePrevious && (!tracked || !canUpdateQuote(quote, tracked)) ? quote : tracked;
  if (!response.ok || !canUpdateQuote(previous, response.data)) {
    if (previous && previous !== quote) {
      quote = previous;
      renderQuote(quote);
      if (trigger !== refreshButton && document.activeElement === trigger) stockName.focus();
    }
    const message = response.ok
      ? response.data.price === null && previous.price !== null
        ? "腾讯未返回最新价，已保留上次行情。"
        : "腾讯返回的行情时间早于上一次，已保留较新的行情。"
      : () => stockText(errors[response.error] ?? errors.service) + previousQuoteNotice();
    setStatus("error", message);
    return;
  }
  quote = response.data;
  renderQuote(quote);
  if (savedStocks.some(stock => stock.symbol === symbol) && canUpdateQuote(marketQuotes.get(symbol), quote)) {
    marketQuotes.set(symbol, quote);
    marketMisses.delete(symbol);
    for (const brief of watchlist.querySelectorAll(".as-brief")) renderBrief(brief);
  }
  setStatus(preservePrevious ? "ok" : "", preservePrevious ? "已刷新行情。" : "");
  if (trigger !== refreshButton && document.activeElement === trigger) stockName.focus();
}

function searchQuote() {
  const market = marketSelect.value;
  const symbol = normalizeSymbol(queryInput.value, market);
  if (!symbol) {
    pending?.abort();
    pending = undefined;
    refreshButton.removeAttribute("aria-disabled");
    queryInput.setAttribute("aria-invalid", "true");
    const { label, examples } = STOCK_MARKETS[market];
    setStatus("error", () => stockText("请输入 {0}代码，如 {1}。", stockText(label), examples.join(" " + stockText("或") + " ")) + previousQuoteNotice());
    queryInput.focus();
    return;
  }
  queryInput.removeAttribute("aria-invalid");
  setSearchMarket(marketForSymbol(symbol));
  loadQuote(symbol, document.activeElement);
}

form.addEventListener("submit", event => {
  event.preventDefault();
  searchQuote();
});
byId("query-button").addEventListener("click", searchQuote);
queryInput.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  searchQuote();
});

function resetLookup() {
  pending?.abort();
  pending = undefined;
  refreshButton.removeAttribute("aria-disabled");
  queryInput.removeAttribute("aria-invalid");
  setStatus("", () => previousQuoteNotice().trim());
}
queryInput.addEventListener("input", resetLookup);
marketSelect.addEventListener("change", () => {
  setSearchMarket(marketSelect.value);
  resetLookup();
});
refreshButton.addEventListener("click", () => {
  if (quote && !pending) loadQuote(quote.symbol, refreshButton);
});

quoteDetails.addEventListener("click", () => {
  const expanded = quoteMetrics.hidden;
  quoteMetrics.hidden = !expanded;
  quoteDetails.setAttribute("aria-expanded", String(expanded));
});

watchButton.addEventListener("click", () => {
  if (!quote) return;
  const add = watchButton.dataset.saved !== "true";
  changeWatchlist(quote.symbol, quote.name, add);
});

window.addEventListener("storage", event => {
  if (window.parent !== window || !stockStorage) return;
  if ((event.key === indicesKey || event.key === null) && !indexStorageNotice) {
    selectedIndices = readIndices(event.newValue);
    renderIndices();
    refreshMarket();
  }
  if (unsavedWatchChanges.size || (event.key !== watchlistKey && event.key !== null)) return;
  savedStocks = readWatchlist(event.newValue);
  renderWatchlist();
  if (watchlistPanel.open) refreshMarket();
});

watchlistPanel.addEventListener("toggle", () => {
  if (watchlistPanel.open && savedStocks.length) refreshMarket({ immediate: true });
});
marketRefresh.addEventListener("click", () => refreshMarket({ allSaved: true, immediate: true }));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopMarketRefresh();
  else refreshMarket();
});

function renderIndices() {
  indices.replaceChildren(...selectedIndices.map((symbol, slot) => {
    indexSelectors[slot].value = symbol;
    const card = document.createElement("div");
    card.className = "as-index-card";
    card.dataset.symbol = symbol;
    card.textContent = stockText(MARKET_INDICES[symbol].name);
    card.append(makeBrief(symbol));
    return card;
  }));
}

async function selectIndex(slot, symbol) {
  if (!Object.hasOwn(MARKET_INDICES, symbol)) return;
  await preferencesReady;
  const otherSlot = 1 - slot;
  if (selectedIndices[otherSlot] === symbol) selectedIndices[otherSlot] = selectedIndices[slot];
  selectedIndices[slot] = symbol;
  renderIndices();
  refreshMarket({ immediate: true });

  const version = ++indexWriteVersion;
  const snapshot = JSON.stringify(selectedIndices);
  indexWrites = indexWrites.then(async () => {
    if (!stockStorage) return false;
    try {
      await stockStorage.write(indicesKey, snapshot);
      return true;
    } catch {
      return false;
    }
  });
  const saved = await indexWrites;
  if (version === indexWriteVersion) {
    indexStorageNotice = saved ? "" : "指数选择仅保留在当前页面。";
    renderMarketStatus();
  }
}

async function restorePreferences() {
  try {
    stockStorage = await openPluginStorage("cloveric.a-share");
    const [stocks, benchmarks] = await Promise.allSettled([
      stockStorage.read(watchlistKey), stockStorage.read(indicesKey),
    ]);
    if (stocks.status === "fulfilled") savedStocks = readWatchlist(stocks.value);
    if (benchmarks.status === "fulfilled") selectedIndices = readIndices(benchmarks.value);
  } catch {
    // Quotes and current-page settings still work without persistent storage.
  }
  renderWatchlist();
  renderIndices();
  refreshMarket({ immediate: true });
}

for (const [slot, select] of indexSelectors.entries()) {
  for (const [market, { label }] of Object.entries(STOCK_MARKETS)) {
    const group = document.createElement("optgroup");
    group.dataset.marketLabel = label;
    for (const [symbol, index] of Object.entries(MARKET_INDICES)) {
      if (index.market === market) group.append(new Option(index.name, symbol));
    }
    select.append(group);
  }
  select.addEventListener("change", () => void selectIndex(slot, select.value));
}
observePluginLanguage("cloveric.a-share", language => {
  stockLocale = language;
  stockLanguage.setLanguage(language);
  for (const select of indexSelectors) {
    for (const group of select.querySelectorAll("optgroup")) group.label = stockText(group.dataset.marketLabel);
    for (const option of select.options) option.textContent = stockText(MARKET_INDICES[option.value].name);
  }
  setSearchMarket(marketSelect.value);
  renderIndices();
  renderWatchlist();
  if (quote) renderQuote(quote);
});
const preferencesReady = restorePreferences();
