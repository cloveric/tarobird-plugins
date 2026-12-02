// Opt-in live smoke check. Uses fresh browser storage and no API keys.
// Run npm run build first; public services may be unavailable or rate limited.
import { chromium, expect } from "@playwright/test";
import { readFileSync } from "node:fs";

const browser = await chromium.launch();
const report = { checkedAt: new Date().toISOString(), browser: browser.version(), observations: [] };
try {
  for (const plugin of ["weather", "currency-converter", "a-share"]) {
    const context = await browser.newContext({ locale: "zh-CN", viewport: { width: 320, height: 760 } });
    const page = await context.newPage();
    const observation = { plugin, protocol: "file:", responses: [], failures: [] };
    page.on("response", response => {
      if (response.url().startsWith("https://")) observation.responses.push({ url: response.url(), status: response.status() });
    });
    page.on("requestfailed", request => observation.failures.push({ url: request.url(), error: request.failure()?.errorText }));
    const base = new URL("../" + plugin + "/dist/", import.meta.url);
    const { entry } = JSON.parse(readFileSync(new URL("manifest.json", base), "utf8"));
    try {
      await page.goto(new URL(entry, base).href);
      if (plugin === "weather") {
        await page.locator("#city-query").fill("南京市，江苏省");
        await page.locator("#city-query").press("Enter");
        await expect(page.locator("#weather-result")).toBeVisible({ timeout: 35_000 });
        observation.location = await page.locator("#location-name").innerText();
        observation.time = await page.locator("#weather-time").getAttribute("datetime");
        observation.temperature = await page.locator("#current-temperature").innerText();
        observation.forecastDays = await page.locator("#forecast-list li").count();
        await page.locator("#city-query").fill("上海");
        await page.locator("#city-query").press("Enter");
        await expect(page.locator("#search-status")).not.toHaveAttribute("data-state", "loading", { timeout: 35_000 });
        observation.candidates = await page.locator("#places button").allTextContents();
      } else if (plugin === "currency-converter") {
        await page.locator("[data-fx-part=amount]").fill("100");
        await page.locator("[data-fx-part=refresh]").click();
        await expect(page.locator("[data-fx-part=as-of]")).toHaveAttribute("data-state", "online", { timeout: 16_000 });
        observation.date = await page.locator("[data-fx-part=as-of] time").getAttribute("datetime");
        observation.conversion = await page.locator("[data-fx-part=result]").innerText();
      } else {
        await page.locator("#stock-query").fill("600519");
        await page.locator("#stock-query").press("Enter");
        await expect(page.locator("#quote-result")).toBeVisible({ timeout: 16_000 });
        await expect(page.locator("#market-indices time").last()).toBeVisible({ timeout: 16_000 });
        observation.name = await page.locator("#stock-name").innerText();
        observation.price = await page.locator("#quote-price").innerText();
        observation.time = await page.locator("#quote-time").getAttribute("datetime");
        observation.indices = await page.locator(".as-index-card").allTextContents();
      }
      observation.ok = true;
    } catch (error) {
      observation.ok = false;
      observation.error = error.message.split("Call log:")[0];
      process.exitCode = 1;
    }
    report.observations.push(observation);
    await context.close();
  }
} finally {
  await browser.close();
  console.log(JSON.stringify(report, null, 2));
}
