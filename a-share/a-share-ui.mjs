import { fetchQuote, normalizeSymbol } from "./a-share-api.mjs";

const byId = id => document.getElementById(id);
const form = byId("quote-form");
const queryInput = byId("stock-query");
const status = byId("quote-status");
const result = byId("quote-result");
const stockName = byId("stock-name");
const quoteTime = byId("quote-time");
const refreshButton = byId("refresh-button");
const priceMove = byId("price-move");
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

function setStatus(state, text) {
  status.dataset.state = state;
  status.textContent = text;
}

function display(value, format, unit = "") {
  return value === null ? "—" : format.format(value) + unit;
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
  result.hidden = false;
}

async function loadQuote(symbol, trigger) {
  pending?.abort();
  const preservePrevious = quote?.symbol === symbol;
  if (!preservePrevious) {
    result.hidden = true;
    quote = undefined;
  }
  const request = new AbortController();
  pending = request;
  refreshButton.setAttribute("aria-disabled", "true");
  setStatus("loading", preservePrevious ? "正在刷新行情…" : "正在查询腾讯行情…");
  const response = await fetchQuote(symbol, { signal: request.signal });
  if (pending !== request) return;
  pending = undefined;
  refreshButton.removeAttribute("aria-disabled");
  if (!response.ok) {
    const message = errors[response.error] ?? errors.service;
    setStatus("error", preservePrevious ? message + " 下方仍是上次查询的行情。" : message);
    return;
  }
  if (preservePrevious && response.data.time < quote.time) {
    setStatus("error", "腾讯返回的行情时间早于上一次，已保留较新的行情。");
    return;
  }
  quote = response.data;
  renderQuote(quote);
  setStatus(preservePrevious ? "ok" : "", preservePrevious ? "已刷新行情。" : "");
  if (!preservePrevious && document.activeElement === trigger) stockName.focus();
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const symbol = normalizeSymbol(queryInput.value);
  if (!symbol) {
    pending?.abort();
    pending = undefined;
    quote = undefined;
    refreshButton.removeAttribute("aria-disabled");
    result.hidden = true;
    queryInput.setAttribute("aria-invalid", "true");
    setStatus("error", errors.invalidCode);
    queryInput.focus();
    return;
  }
  queryInput.removeAttribute("aria-invalid");
  loadQuote(symbol, document.activeElement);
});

queryInput.addEventListener("input", () => queryInput.removeAttribute("aria-invalid"));
refreshButton.addEventListener("click", () => {
  if (quote && !pending) loadQuote(quote.symbol, refreshButton);
});
