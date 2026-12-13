import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { inspectImage } from "../image-compressor/image-compression.mjs";

// The installed app gives plugins an opaque origin, no direct clipboard or
// downloads, and an explicit list of capabilities. Exercise the packaged HTML.
test.beforeEach(async ({ page }) => {
  await page.evaluate(() => {
    const protocol = "tarobird.plugin.v1";
    window.calls = [];
    window.store = {};
    window.exports = [];
    window.replies = [];
    window.mountTool = ({ html, manifest }) => {
      document.querySelector("iframe")?.remove();
      const guest = document.createElement("iframe");
      guest.title = "Plugin";
      guest.style.cssText = "width:100%;height:700px;border:0";
      guest.setAttribute("sandbox", "allow-scripts allow-forms");
      guest.srcdoc = html;
      window.host = { pluginId: manifest.id, grantedCapabilities: manifest.capabilities, locale: "zh-CN" };
      document.body.append(guest);
    };
    window.addEventListener("message", event => {
      const request = event.data;
      if (event.source !== document.querySelector("iframe")?.contentWindow || request?.protocol !== protocol) return;
      const { id, method, key, value, filename, content, mime } = request;
      window.calls.push({ method, key, text: request.text });
      const reply = (result, ok = true) => event.source.postMessage({ protocol, id, ok, result }, "*");
      if (method === "host.hello") return reply(window.host);
      if (method === "storage.get") return reply(window.store[key] ?? null);
      if (method === "storage.set") {
        if (window.storageFull) return reply(false);
        window.store[key] = value;
        if (window.holdDraft && key.includes("project")) return window.replies.push(reply);
        return reply(true);
      }
      if (method === "workspace.export" && content instanceof Uint8Array) {
        window.lastExport = content;
        window.exports.push({
          filename, mime, header: Array.from(content.slice(0, 8)),
          project: filename.endsWith(".tarodraw") ? new TextDecoder().decode(content) : null,
        });
      } else if (method !== "clipboard.write") return reply(null, false);
      window.replies.push(reply);
    });
  });
});

async function mount(page, slug) {
  const base = new URL("../" + slug + "/dist/", import.meta.url);
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", base), "utf8"));
  const html = readFileSync(new URL(manifest.entry, base), "utf8");
  await page.evaluate(data => window.mountTool(data), { html, manifest });
  const guest = page.frameLocator("iframe");
  await expect(guest.locator("html")).toHaveAttribute("lang", "zh-CN");
  return guest;
}

async function reply(page, result, ok = true) {
  await expect.poll(() => page.evaluate(() => window.replies.length)).toBe(1);
  await page.evaluate(([result, ok]) => window.replies.shift()(result, ok), [result, ok]);
}

const cors = { "access-control-allow-origin": "*" };
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];

test("calculator only copies with the correct host grant and ignores late replies", async ({ page }) => {
  const tool = await mount(page, "calculator");
  const part = name => tool.locator("[data-calculator-part=" + name + "]");
  await part("expression").fill("18/3");
  await part("expression").press("Enter");
  await page.evaluate(() => { window.host.pluginId = "other"; });
  await part("copy").click();
  await expect(part("status")).toContainText("复制不可用");
  await page.evaluate(() => { window.host = { pluginId: "tarobird.calculator", grantedCapabilities: [] }; });
  await part("expression").press("Enter");
  await part("copy").click();
  await expect(part("status")).toContainText("复制不可用");
  expect(await page.evaluate(() => window.calls.some(call => call.method === "clipboard.write"))).toBe(false);
  await page.evaluate(() => window.host.grantedCapabilities.push("clipboard.write"));
  await part("copy").click();
  await expect(part("copy")).toBeDisabled();
  await part("expression").fill("1/0");
  await part("expression").press("Enter");
  await reply(page, true);
  await expect(part("status")).toContainText("除数不能为零");
  await part("expression").fill("9+4");
  await part("expression").press("Enter");
  await part("copy").click();
  await reply(page, false);
  await expect(part("status")).toContainText("复制不可用");
  await part("copy").click();
  await reply(page, true);
  await expect(part("status")).toContainText("已复制");
  expect(await page.evaluate(() => window.calls.filter(call => call.method === "clipboard.write").map(c => c.text)))
    .toEqual(["6", "13", "13"]);
});

test("converter caches only reference data in the host and can copy after reopening", async ({ page }) => {
  const snapshot = JSON.parse(readFileSync(new URL("../currency-converter/reference-snapshot.json", import.meta.url), "utf8"));
  const rows = Object.entries(snapshot.rates).filter(([quote]) => quote !== "EUR")
    .map(([quote, rate]) => ({ date: snapshot.date, base: "EUR", quote, rate: Number(rate) }));
  await page.route("https://api.frankfurter.dev/**", route => route.fulfill({ json: rows, headers: cors }));
  const tool = await mount(page, "currency-converter");
  const part = name => tool.locator("[data-fx-part=" + name + "]");
  await part("amount").fill("761.234");
  await part("refresh").click();
  const key = "tarobird.fx.public-reference.v1";
  await expect.poll(() => page.evaluate(key => window.store[key], key)).toBeTruthy();
  const cached = JSON.parse(await page.evaluate(key => window.store[key], key));
  expect(Object.keys(cached).sort()).toEqual(["date", "rates"]);
  await mount(page, "currency-converter");
  await expect(part("as-of")).toContainText("上次获取");
  await expect(part("amount")).toHaveValue("");
  await part("amount").fill("5");
  await part("copy").click();
  await reply(page, true);
  await expect(part("status")).toContainText("已复制");
  expect(await page.evaluate(() => window.calls.find(c => c.method === "clipboard.write").text)).toMatch(/ CNY$/);
});

test("dictionary copies the visible entry only after explicit confirmation", async ({ page }) => {
  await page.route("https://api.dictionaryapi.dev/**", route => route.fulfill({ headers: cors, json: [{
    word: "harbor", meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A sheltered port." }] }],
  }] }));
  const tool = await mount(page, "dictionary");
  await tool.locator("#term").fill("harbor");
  await tool.locator("#lookup").click();
  await tool.locator("#copy").click();
  await reply(page, null, false);
  await expect(tool.locator("#status")).toContainText("复制不可用");
  await tool.locator("#copy").click();
  await tool.locator('[data-dictionary-part="clear-term"]').click();
  await tool.locator("#term").fill("harbor");
  await tool.locator("#lookup").click();
  await reply(page, true);
  await expect(tool.locator("#copy")).toBeEnabled();
  await expect(tool.locator("#status")).toBeEmpty();
  await tool.locator("#copy").click();
  await reply(page, true);
  await expect(tool.locator("#status")).toContainText("已复制");
  expect(await page.evaluate(() => window.calls.find(c => c.method === "clipboard.write").text)).toContain("A sheltered port.");
});

test("image paste and mediated export handle cancellation, stale replies and retry", async ({ page }) => {
  const tool = await mount(page, "image-compressor");
  const pasteImage = (selector, filename) => tool.locator(selector).evaluate(async (target, name) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 32;
    const blob = await new Promise(resolve => canvas.toBlob(resolve));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], name, { type: "image/png" }));
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: transfer });
    target.dispatchEvent(paste);
    return paste.defaultPrevented;
  }, filename);
  expect(await pasteImage("body", "photo.png")).toBe(true);
  await tool.locator('label.card:has(input[value="image/png"])').click();
  // Native PNG encoding can wait for idle time in an embedded frame.
  const encoding = { timeout: 12_000 };
  const dimensions = tool.locator("#result-meta");
  await expect(tool.locator("#result-label")).toContainText("PNG", encoding);
  await expect(dimensions).toContainText("32 × 32");
  const save = tool.locator("#download-image");
  const status = tool.locator("#export-status");
  await expect(save).toBeEnabled();
  await expect(save).not.toHaveAttribute("href", /./);
  await save.press("Enter");
  await reply(page, { saved: false });
  await expect(status).toHaveText("已取消保存。");
  await save.click();
  await expect(save).toBeDisabled();
  await tool.locator('label.card:has(input[value="percent"])').click();
  await tool.locator("#percent").fill("50");
  await reply(page, { saved: true });
  await expect(dimensions).toContainText("16 × 16", encoding);
  await expect(status).toBeEmpty();
  await save.click();
  await reply(page, { saved: "yes" });
  await expect(status).toContainText("无法保存");
  await save.click();
  await reply(page, { saved: true });
  await expect(status).toHaveText("图片已保存。");
  expect(await page.evaluate(() => window.exports.at(-1))).toEqual({
    filename: "photo-compressed.png", mime: "image/png", header: pngHeader, project: null,
  });
  const bytes = await page.evaluate(() => Array.from(window.lastExport));
  expect(inspectImage(Uint8Array.from(bytes).buffer)).toEqual({ type: "image/png", width: 16, height: 16 });

  // Preserve normal editing, but allow repeat pastes on non-text controls.
  expect(await pasteImage("#percent", "ignored.png")).toBe(false);
  expect(await pasteImage('input[value="image/png"]', "next.png")).toBe(true);
  await expect(tool.locator("#file-name")).toHaveText("next.png");
  await expect(dimensions).toContainText("32 × 32", encoding);
});

test("drawing board serializes draft writes, restores layers, exports PNG and editable data", async ({ page }) => {
  const tool = await mount(page, "drawing-board");
  const name = tool.locator("#layer-name");
  await expect(name).toBeEnabled();
  await page.evaluate(() => { window.holdDraft = true; });
  await tool.locator("#board").press("Space");
  await expect.poll(() => page.evaluate(() => window.replies.length)).toBe(1);
  await name.fill("A new layer name");
  await name.press("Tab");
  await page.evaluate(() => { window.holdDraft = false; });
  await reply(page, true);
  await expect.poll(() => page.evaluate(() => window.store["tarobird.drawing-board.project.v1"])).toContain("A new layer name");
  await mount(page, "drawing-board");
  await expect(tool.locator("#status")).toContainText("已恢复");
  await expect(name).toHaveValue("A new layer name");
  await tool.locator("#export").click();
  await expect(tool.locator("#save-project")).toBeDisabled();
  await reply(page, { saved: true });
  await expect(tool.locator("#save-status")).toHaveText("PNG 已保存。");
  expect(await page.evaluate(() => window.exports[0].header)).toEqual(pngHeader);
  await tool.locator("#save-project").click();
  await reply(page, { saved: false });
  await expect(tool.locator("#save-status")).toHaveText("已取消保存。");
  const project = await page.evaluate(() => window.exports.at(-1));
  expect(project.filename).toMatch(/\.tarodraw$/);
  expect(JSON.parse(project.project).layers[0].name).toBe("A new layer name");
  await page.evaluate(() => { window.storageFull = true; });
  await tool.locator("#board").press("Space");
  await expect(tool.locator("#draft-status")).toContainText("未更新");
});
