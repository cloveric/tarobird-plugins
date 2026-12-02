import assert from "node:assert/strict";
import test from "node:test";
import { convertAmount, formatRatio, invertRatio, parseAmount, parseManualRate } from "./arithmetic.mjs";
import { FX_CURRENCIES, normalizeReferenceTable, parseReferenceRows } from "./currency-rates.mjs";

test("keeps precision and valid editable text when exchanging the rate direction", () => {
  const original = parseManualRate("７５００００００００００");
  const inverse = invertRatio(original);
  assert.equal(formatRatio(inverse), "0.00000000000133333333333");
  const amount = parseAmount("999999999999999");
  assert.equal(convertAmount(amount, inverse, 2), "1333.33");
  assert.equal(convertAmount(amount, parseManualRate(formatRatio(inverse)), 2), "1333.33");
  assert.equal(formatRatio(invertRatio(parseManualRate("0.000000000001"))), "1000000000000");
  assert.equal(parseManualRate("0.000000000000999999999999"), undefined);
  assert.equal(parseManualRate("1000000000000.000000000001"), undefined);
});

test("only replaces reference data with a complete table from one date", () => {
  const date = "2026-11-25";
  const full = FX_CURRENCIES.filter(code => code !== "EUR").map(quote => ({ date, base: "EUR", quote, rate: 1 }));
  const partial = [
    { date: "2026-11-26", base: "EUR", quote: "USD", rate: 1.1 },
    { date: "2026-11-26", base: "EUR", quote: "CNY", rate: 7 },
  ];
  const result = parseReferenceRows([...partial, ...full]);
  assert.equal(result.date, date);
  assert.equal(Object.keys(result.rates).length, FX_CURRENCIES.length);
  assert.throws(() => parseReferenceRows(partial), /fx_rates_invalid/);
  assert.throws(() => normalizeReferenceTable({ date, rates: { USD: "1", CNY: "7" } }), /fx_rates_invalid/);
});
