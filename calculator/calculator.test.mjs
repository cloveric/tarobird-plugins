import assert from "node:assert/strict";
import test from "node:test";
import { calculate, solve } from "./calculator.mjs";

test("keeps exact values when continuing a rounded calculation", () => {
  const third = solve("1 ÷ 3");
  assert.equal(third.text, "0.3333333333333333");
  assert.equal(calculate(third.continuation + " × 3"), "1");
  const large = solve("99999999999999999");
  assert.equal(large.text, "1e17");
  assert.equal(calculate(large.continuation + "-99999999999999999"), "0");
  assert.deepEqual(solve("0.1 + 0.2"), { text: "0.3", continuation: "0.3", rounded: false });
});

test("ignores insignificant decimal zeros at the exponent boundary", () => {
  assert.equal(calculate("1.000e-1000"), calculate("1e-1000"));
  assert.equal(calculate(".000"), "0");
  assert.throws(() => calculate(".1e-1000"), { code: "outOfRange" });
});

test("accepts full-width arithmetic without turning unsupported notation into digits", () => {
  assert.equal(calculate("（１２＋８）×１５％"), "3");
  assert.equal(calculate("１ｅ－２＋０．０１"), "0.02");
  assert.throws(() => calculate("2²"), { code: "invalidExpression" });
  assert.throws(() => calculate("1÷0"), { code: "divideByZero" });
  assert.throws(() => calculate("1".repeat(257)), { code: "tooLong" });
});
