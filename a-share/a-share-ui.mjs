import { fetchMarketQuotes, fetchQuote, MARKET_INDICES, normalizeSymbol } from "./a-share-api.mjs";

const byId = id => document.getElementById(id);
const form = byId("quote-form");
const queryInput = byId("stock-query");
const status = byId("quote-status");
const result = byId("quote-result");
const stockName = byId("stock-name");
const quoteTime = byId("quote-time");
const quoteDetails = byId("quote-details");
const quoteMetrics = byId("quote-metrics");
const refreshButton = byId("refresh-button");
const priceMove = byId("price-move");
const watchButton = byId("watch-button");
const watchlistPanel = byId("watchlist-panel");
const watchlist = byId("watchlist");
const watchlistStatus = byId("watchlist-status");
const indices = byId("market-indices");
const marketRefresh = byId("market-refresh");
const marketStatus = byId("market-status");
const watchlistKey = "tarobird.a-share.watchlist.v1";
const sessionOnly = "浏览器无法保存自选股，列表仅保留在当前页面。";
const pollMs = 30_000;
const markets = { sh: "上交所", sz: "深交所", bj: "北交所" };
const errors = {
  invalidCode: "请输入有效的 A 股代码，如 600519 或 SZ000001。",
  notFound: "腾讯未返回这只 A 股的行情，请核对代码。",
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
let canSave = true;
const marketQuotes = new Map();
const marketMisses = new Set();
let marketRequest;
let marketTimer;

function readWatchlist() {
  if (!canSave) return;
  let raw;
  try {
    raw = localStorage.getItem(watchlistKey);
  } catch {
    canSave = false;
    watchlistStatus.dataset.state = "warning";
    watchlistStatus.textContent = sessionOnly;
    return;
  }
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
  savedStocks = [...unique.values()];
}

function renderWatchButton() {
  const saved = savedStocks.some(stock => stock.symbol === quote?.symbol);
  watchButton.dataset.saved = String(saved);
  watchButton.textContent = saved ? "移出自选" : "加入自选";
  for (const button of watchlist.querySelectorAll(".as-watch-link")) {
    if (button.dataset.symbol === quote?.symbol) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function renderWatchlist() {
  byId("watchlist-count").textContent = savedStocks.length + " 只";
  byId("watchlist-empty").hidden = savedStocks.length > 0;
  watchlist.hidden = savedStocks.length === 0;
  watchlist.replaceChildren(...savedStocks.map(({ name, symbol }, index) => {
    const row = document.createElement("li");
    const open = document.createElement("button");
    const code = document.createElement("span");
    const remove = document.createElement("button");
    const ticker = symbol.slice(2);
    open.type = remove.type = "button";
    open.className = "as-watch-link";
    open.dataset.symbol = symbol;
    open.textContent = name + " ";
    code.className = "as-watch-code";
    code.textContent = markets[symbol.slice(0, 2)] + " " + ticker;
    open.append(code, makeBrief(symbol));
    open.addEventListener("click", () => {
      open.focus({ preventScroll: true });
      queryInput.value = ticker;
      queryInput.removeAttribute("aria-invalid");
      loadQuote(symbol, open);
    });
    remove.className = "as-refresh-btn as-watch-remove";
    remove.textContent = "移除";
    remove.setAttribute("aria-label", "移除 " + name + " " + ticker);
    remove.addEventListener("click", () => {
      changeWatchlist(symbol, name, false);
      const nextRow = watchlist.children[Math.min(index, watchlist.children.length - 1)];
      (nextRow?.querySelector(".as-watch-remove") ?? byId("watchlist-heading")).focus();
    });
    row.append(open, remove);
    return row;
  }));
  renderWatchButton();
}

function changeWatchlist(symbol, name, add) {
  readWatchlist();
  savedStocks = savedStocks.filter(stock => stock.symbol !== symbol);
  if (add) {
    savedStocks.unshift({ symbol, name });
    if (quote?.symbol === symbol) marketQuotes.set(symbol, quote);
  } else {
    marketQuotes.delete(symbol);
    marketMisses.delete(symbol);
  }
  if (canSave) {
    try {
      localStorage.setItem(watchlistKey, JSON.stringify(savedStocks));
    } catch {
      canSave = false;
    }
  }
  renderWatchlist();
  const label = name + "（" + symbol.slice(2) + "）";
  const action = add ? "加入" : "移出";
  watchlistStatus.dataset.state = canSave ? "" : "warning";
  watchlistStatus.textContent = canSave ? "已将" + label + action + "自选。" : add
    ? "已临时加入自选。" + sessionOnly
    : "已从当前列表移出，但更改未能保存，重新打开后可能恢复。";
  if (watchlistPanel.open) refreshMarket({ immediate: true });
}

function setStatus(state, text) {
  status.dataset.state = state;
  status.textContent = text;
}

function previousQuoteNotice() {
  return quote ? " 仍显示 " + quote.code + " 的上次行情。" : "";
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
  price.textContent = display(data?.price ?? null, priceFormat);
  change.textContent = display(data?.changePercent ?? null, signedFormat, "%");
  const delta = data?.changePercent ?? 0;
  change.dataset.trend = delta > 0 ? "up" : delta < 0 ? "down" : "flat";
  time.hidden = !data;
  time.dateTime = data?.time ?? "";
  time.textContent = data ? data.time.slice(5, 19).replace("T", " ") : "";
  note.dataset.stale = String(missed);
  note.textContent = missed ? (data ? "未更新" : "暂不可用") : (data ? "" : "等待行情");
  note.hidden = !note.textContent;
}

function stopMarketRefresh() {
  clearTimeout(marketTimer);
  marketRequest?.controller.abort();
  marketRequest = undefined;
  marketRefresh.removeAttribute("aria-busy");
}

async function refreshMarket({ allSaved = false, immediate = false } = {}) {
  if (document.hidden && !immediate) return;
  const symbols = [...Object.keys(MARKET_INDICES), ...savedStocks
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
    if (!Object.hasOwn(MARKET_INDICES, symbol) && !savedStocks.some(stock => stock.symbol === symbol)) continue;
    const data = updates.get(symbol);
    const previous = marketQuotes.get(symbol);
    if (!data || (previous && data.time < previous.time)) {
      marketMisses.add(symbol);
      missed++;
      continue;
    }
    marketQuotes.set(symbol, data);
    marketMisses.delete(symbol);
    if (quote?.symbol === symbol && !pending && data.time >= quote.time) {
      quote = data;
      renderQuote(quote);
    }
  }
  for (const brief of document.querySelectorAll(".as-brief")) renderBrief(brief);
  marketStatus.textContent = missed ? "有行情未更新，可稍后重试。" : "";
  if (!document.hidden) marketTimer = setTimeout(refreshMarket, pollMs);
}

function renderQuote(data) {
  stockName.textContent = data.name;
  byId("stock-code").textContent = markets[data.market] + " " + data.code;
  byId("quote-price").textContent = display(data.price, priceFormat);
  byId("change-value").textContent = display(data.change, signedFormat);
  byId("change-percent").textContent = display(data.changePercent, signedFormat, "%");
  const direction = data.change ?? data.changePercent ?? 0;
  priceMove.dataset.trend = direction > 0 ? "up" : direction < 0 ? "down" : "flat";
  quoteTime.dateTime = data.time;
  quoteTime.textContent = data.time.slice(0, 19).replace("T", " ");
  byId("previous-close").textContent = display(data.previousClose, priceFormat);
  byId("open-price").textContent = display(data.open, priceFormat);
  byId("high-price").textContent = display(data.high, priceFormat);
  byId("low-price").textContent = display(data.low, priceFormat);
  byId("volume").textContent = display(data.volume, quantityFormat, " " + data.volumeUnit);

  const amount = byId("turnover");
  const divisor = data.turnover >= 1e8 ? 1e8 : data.turnover >= 1e4 ? 1e4 : 1;
  const unit = divisor === 1e8 ? " 亿元" : divisor === 1e4 ? " 万元" : " 元";
  amount.textContent = data.turnover === null ? "—" : moneyFormat.format(data.turnover / divisor) + unit;
  amount.title = display(data.turnover, moneyFormat, " 元");
  renderWatchButton();
  result.hidden = false;
}

async function loadQuote(symbol, trigger) {
  pending?.abort();
  const preservePrevious = quote?.symbol === symbol;
  const request = new AbortController();
  pending = request;
  refreshButton.setAttribute("aria-disabled", "true");
  setStatus("loading", preservePrevious ? "正在刷新行情…" : "正在查询腾讯行情…" + previousQuoteNotice());
  const response = await fetchQuote(symbol, { signal: request.signal });
  if (pending !== request) return;
  pending = undefined;
  refreshButton.removeAttribute("aria-disabled");
  const tracked = marketQuotes.get(symbol);
  const previous = preservePrevious && (!tracked || quote.time >= tracked.time) ? quote : tracked;
  if (!response.ok || (previous && response.data.time < previous.time)) {
    if (previous && previous !== quote) {
      quote = previous;
      renderQuote(quote);
      if (trigger !== refreshButton && document.activeElement === trigger) stockName.focus();
    }
    setStatus("error", response.ok
      ? "腾讯返回的行情时间早于上一次，已保留较新的行情。"
      : (errors[response.error] ?? errors.service) + previousQuoteNotice());
    return;
  }
  quote = response.data;
  renderQuote(quote);
  if (savedStocks.some(stock => stock.symbol === symbol) && (!marketQuotes.has(symbol) || quote.time >= marketQuotes.get(symbol).time)) {
    marketQuotes.set(symbol, quote);
    marketMisses.delete(symbol);
    for (const brief of watchlist.querySelectorAll(".as-brief")) renderBrief(brief);
  }
  setStatus(preservePrevious ? "ok" : "", preservePrevious ? "已刷新行情。" : "");
  if (trigger !== refreshButton && document.activeElement === trigger) stockName.focus();
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const symbol = normalizeSymbol(queryInput.value);
  if (!symbol) {
    pending?.abort();
    pending = undefined;
    refreshButton.removeAttribute("aria-disabled");
    queryInput.setAttribute("aria-invalid", "true");
    setStatus("error", errors.invalidCode + previousQuoteNotice());
    queryInput.focus();
    return;
  }
  queryInput.removeAttribute("aria-invalid");
  loadQuote(symbol, document.activeElement);
});

queryInput.addEventListener("input", () => {
  pending?.abort();
  pending = undefined;
  refreshButton.removeAttribute("aria-disabled");
  queryInput.removeAttribute("aria-invalid");
  setStatus("", previousQuoteNotice().trim());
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
  if (!canSave || (event.key !== watchlistKey && event.key !== null)) return;
  readWatchlist();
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

for (const [symbol, name] of Object.entries(MARKET_INDICES)) {
  const card = document.createElement("div");
  card.className = "as-index-card";
  card.dataset.symbol = symbol;
  card.textContent = name;
  card.append(makeBrief(symbol));
  indices.append(card);
}
readWatchlist();
renderWatchlist();
refreshMarket({ immediate: true });
