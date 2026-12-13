import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { inspectImage } from "../image-compressor/image-compression.mjs";
import { inspectConversionImage } from "../image-compressor/conversion.mjs";

const artifact = plugin => {
  const base = new URL("../" + plugin + "/dist/", import.meta.url);
  const { entry } = JSON.parse(readFileSync(new URL("manifest.json", base), "utf8"));
  return new URL(entry, base).href;
};
const part = (page, widget, name) => page.locator('[data-' + widget + '-part="' + name + '"]');
const successfulChat = content => ({ choices: [{ finish_reason: "stop", message: { content } }] });
const pageErrors = new WeakMap();

test.beforeEach(({ page }) => {
  const errors = [];
  pageErrors.set(page, errors);
  page.on("pageerror", error => errors.push(error.message));
});

test.afterEach(({ page }) => {
  expect(pageErrors.get(page)).toEqual([]);
});

async function verifyScreen(page, name, info, { audit = true } = {}) {
  const width = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
  }));
  expect(width.document).toBe(width.viewport);
  if (process.env.PLUGINS_CAPTURE) {
    await page.screenshot({ path: info.outputPath(name + ".png"), fullPage: true });
  }
  if (!audit) return;
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  const violations = result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
  expect.soft(violations, name + " accessibility").toEqual([]);
}

async function transparentImage(page) {
  return await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 480;
    canvas.height = 240;
    const paint = canvas.getContext("2d");
    paint.fillStyle = "#09666a";
    paint.fillRect(0, 0, 300, 150);
    return canvas.toDataURL("image/png").split(",")[1];
  });
}

const imageOption = (page, name, value) => page.locator("label.card").filter({
  has: page.locator('input[name="' + name + '"][value="' + value + '"]'),
});

test("image compressor exports actual formats offline, resizes, and preserves PNG transparency", async ({ page, browserName }, info) => {
  const network = [];
  const firefox = browserName === "firefox";
  const macFirefox = firefox && process.platform === "darwin";
  if (firefox) await page.addInitScript(() => {
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    window.localImageBlobs = new Map();
    URL.createObjectURL = blob => {
      const url = create.call(URL, blob);
      window.localImageBlobs.set(url, blob);
      return url;
    };
    URL.revokeObjectURL = url => {
      window.localImageBlobs.delete(url);
      revoke.call(URL, url);
    };
  });
  page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  if (!macFirefox) await page.context().setOffline(true);
  await page.goto(artifact("image-compressor"));
  const picture = await transparentImage(page);
  const choose = page.getByRole("button", { name: "选择图片" });
  await choose.focus();
  await expect(choose).toBeFocused();
  const image = { name: "测试截图.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") };
  if (macFirefox) {
    await page.locator("#image-file").setInputFiles(image);
  } else {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), choose.press("Enter")]);
    await chooser.setFiles(image);
  }
  const downloadButton = page.getByRole("link", { name: "下载图片" });
  await expect(downloadButton).toBeEnabled();
  const chooseFormat = type => imageOption(page, "output-format", type).click();
  const linkedBytes = () => downloadButton.evaluate(async link =>
    Array.from(new Uint8Array(await window.localImageBlobs.get(link.href).arrayBuffer())));
  if (macFirefox) {
    // The headless macOS build is unstable with offline emulation, axe,
    // and WebP download events. Verify the generated file directly.
    await expect(page.locator('[name="output-format"]:checked')).toHaveValue("image/webp");
    await expect(downloadButton).toHaveAttribute("download", "测试截图-compressed.webp");
    const bytes = await linkedBytes();
    expect(inspectImage(Uint8Array.from(bytes).buffer)).toMatchObject({ type: "image/webp", width: 480, height: 240 });
    await verifyScreen(page, "14-image-compressor", info, { audit: false });
    expect(network).toEqual([]);
    return;
  }
  const edge = page.locator("#edge-limit");
  const downloadAs = async (mime, suffix) => {
    await expect(downloadButton).toBeEnabled();
    const name = "测试截图-compressed." + suffix;
    await expect(downloadButton).toHaveAttribute("download", name);
    if (firefox && mime === "image/webp") {
      // Headless Firefox can suppress the WebP download event. Check the linked file bytes.
      expect(inspectImage(Uint8Array.from(await linkedBytes()).buffer)).toMatchObject({ type: mime, width: 96, height: 48 });
      return;
    }
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), downloadButton.click()]);
    expect(download.suggestedFilename()).toBe(name);
    const bytes = readFileSync(await download.path());
    expect(inspectImage(Uint8Array.from(bytes).buffer)).toMatchObject({ type: mime, width: 96, height: 48 });
  };
  const corner = async () => await page.locator("#image-preview").evaluate(async image => {
    await image.decode();
    const canvas = document.createElement("canvas");
    const paint = canvas.getContext("2d");
    paint.drawImage(image, 0, 0);
    return Array.from(paint.getImageData(95, 47, 1, 1).data);
  });

  await imageOption(page, "resize-mode", "edge").click();
  await edge.fill("9000");
  await expect(edge).toHaveAttribute("aria-invalid", "true");
  await expect(downloadButton).toBeDisabled();
  await edge.fill("96");
  await chooseFormat("image/png");
  await expect(page.getByLabel("压缩质量")).toBeHidden();
  await expect(page.locator("#source-meta")).toContainText("480 × 240");
  await expect(page.locator("#result-meta")).toContainText("96 × 48");
  await expect(page.getByRole("img", { name: "转换后图片预览" })).toBeVisible();
  // The Linux Firefox automation build crashes in axe on this blob-backed preview.
  // Keep the layout and format checks here; Chromium and WebKit run the axe scan.
  await verifyScreen(page, "14-image-compressor", info, { audit: browserName !== "firefox" });
  await downloadAs("image/png", "png");
  expect((await corner())[3]).toBe(0);

  await chooseFormat("image/jpeg");
  await expect(page.getByLabel("压缩质量")).toBeVisible();
  await expect(page.locator("#format-note")).toContainText("填白");
  await downloadAs("image/jpeg", "jpg");
  expect((await corner()).every(channel => channel >= 250)).toBe(true);

  const webp = imageOption(page, "output-format", "image/webp");
  if (await webp.locator("input").isDisabled()) {
    await expect(webp).toContainText("当前不支持");
  } else {
    await chooseFormat("image/webp");
    await downloadAs("image/webp", "webp");
    expect((await corner())[3]).toBe(0);
  }
  expect(network).toEqual([]);
});

test("image compressor drops a superseded encode and recovers from a non-image file", async ({ page }) => {
  await page.addInitScript(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    let started = false;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
      if (started) return encode.call(this, callback, ...args);
      started = true;
      encode.call(this, blob => { window.releaseFirstImage = () => callback(blob); }, ...args);
    };
  });
  await page.goto(artifact("image-compressor"));
  const picture = await transparentImage(page);
  const input = page.locator("#image-file");
  await input.setInputFiles({ name: "坏图片.png", mimeType: "image/png", buffer: Buffer.from("not an actual image") });
  await expect(page.locator("#file-status")).toContainText("有效的静态");
  await expect(page.locator("#image-workspace")).toBeHidden();

  await input.setInputFiles({ name: "旧图.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64") });
  await page.waitForFunction(() => typeof window.releaseFirstImage === "function");
  await page.evaluate(base64 => {
    const png = Uint8Array.from(atob(base64), value => value.charCodeAt(0));
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([png], "新图.png", { type: "image/png" }));
    document.querySelector("#drop-zone").dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  }, picture);
  const downloadButton = page.getByRole("link", { name: "下载图片" });
  await expect(page.locator("#file-name")).toHaveText("新图.png");
  await expect(downloadButton).toBeDisabled();
  await page.evaluate(() => window.releaseFirstImage());
  await expect(downloadButton).toBeEnabled();
  await expect(downloadButton).toHaveAttribute("download", /^新图-compressed\.(webp|jpg)$/);
});

test("image compressor compares source and output with a draggable keyboard-accessible split", async ({ page, browserName }, info) => {
  await page.goto(artifact("image-compressor"));
  const picture = Buffer.from(await transparentImage(page), "base64");
  const pick = name => page.locator("#image-file").setInputFiles({ name, mimeType: "image/png", buffer: picture });
  await pick("compare.png");
  await imageOption(page, "output-format", "image/jpeg").click();
  await page.locator("#view-compare").click();
  const split = page.locator("#comparison-split");
  await expect(split).toBeFocused();
  await expect(split).toHaveValue("50");
  await expect(page.locator("#comparison-original")).toHaveJSProperty("naturalWidth", 480);
  await split.press("ArrowRight");
  await expect(split).toHaveAttribute("aria-valuetext", "原图 51%，输出 49%");
  await verifyScreen(page, "25-image-comparison", info, { audit: browserName !== "firefox" });
  const rect = await split.boundingBox();
  await split.click({ position: { x: rect.width * 0.25, y: rect.height / 2 } });
  expect(Number(await split.inputValue())).toBeLessThan(40);
  await pick("second.png");
  await expect(page.locator("#comparison")).toBeHidden();
  await expect(page.locator("#comparison-original")).not.toHaveAttribute("src", /./);
  await page.locator("#view-compare").click();
  await expect(split).toHaveValue("50");
  await page.locator("#view-output").click();
  await expect(split).toBeHidden();
});

test("image compressor has percentage, locked and unlocked dimensions, and size presets", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 480 });
  await page.goto(artifact("image-compressor"));
  const picture = await transparentImage(page);
  await page.locator("#image-file").setInputFiles({
    name: "调尺寸.png", mimeType: "image/png", buffer: Buffer.from(picture, "base64"),
  });
  const result = page.locator("#result-meta");
  await expect(result).toContainText("480 × 240");
  await page.locator("#view-source").click();
  await expect(page.locator("#image-preview")).toHaveAttribute("alt", "原图预览");
  await imageOption(page, "resize-mode", "percent").click();
  await page.locator("#percent").fill("５０");
  await expect(result).toContainText("240 × 120");
  await expect(page.locator("#view-source")).toHaveAttribute("aria-pressed", "true");
  await page.locator("#view-output").click();
  await expect(page.locator("#image-preview")).toHaveJSProperty("naturalWidth", 240);

  await imageOption(page, "resize-mode", "exact").click();
  const width = page.locator("#target-width");
  const height = page.locator("#target-height");
  await width.fill("250");
  await expect(height).toHaveValue("125");
  await height.fill("72");
  await expect(width).toHaveValue("144");
  await expect(result).toContainText("144 × 72");
  await page.locator("#lock-aspect").uncheck();
  await width.fill("75");
  await expect(height).toHaveValue("72");
  await expect(result).toContainText("75 × 72");
  await width.fill("0");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await expect(width).toHaveAccessibleDescription(/1–8192/);
  await expect(page.locator("#download-image")).toBeDisabled();
  await width.fill("6000");
  await height.fill("6000");
  await expect(page.locator("#resize-error")).toContainText("3200 万");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await expect(height).toHaveAttribute("aria-invalid", "true");

  await page.getByRole("button", { name: "512 px" }).click();
  await expect(page.locator("#edge-limit")).toHaveValue("512");
  await expect(result).toContainText("480 × 240");
  await expect(page.locator("#resize-error")).toBeEmpty();
  await page.locator("#edge-limit").fill("128");
  await expect(result).toContainText("128 × 64");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(280);
});

test("image compressor converts a static GIF to BMP and reopens the actual download", async ({ page }) => {
  await page.goto(artifact("image-compressor"));
  const input = page.locator("#image-file");
  const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  await input.setInputFiles({ name: "像素.gif", mimeType: "image/gif", buffer: gif });
  await expect(page.locator("#source-label")).toHaveText("原图 · GIF");
  await imageOption(page, "output-format", "image/bmp").click();
  const button = page.locator("#download-image");
  await expect(button).toHaveAttribute("download", "像素-compressed.bmp");
  await expect(page.locator("#quality-group")).toBeHidden();
  const [file] = await Promise.all([page.waitForEvent("download", { timeout: 8000 }), button.click()]);
  expect(file.suggestedFilename()).toBe("像素-compressed.bmp");
  const bytes = readFileSync(await file.path());
  expect(inspectConversionImage(Uint8Array.from(bytes).buffer)).toEqual({ type: "image/bmp", width: 1, height: 1 });
  await input.setInputFiles({ name: "重新导入.bmp", mimeType: "image/bmp", buffer: bytes });
  await expect(page.locator("#source-label")).toHaveText("原图 · BMP");
  await expect(button).toHaveAttribute("download", "重新导入-compressed.bmp");
  await expect(page.locator("#image-preview")).toHaveJSProperty("naturalWidth", 1);
  await input.setInputFiles({ name: "无效.bmp", mimeType: "image/bmp", buffer: Buffer.from("BM") });
  await expect(page.locator("#file-status")).toContainText("有效的静态");
  await expect(button).toHaveAttribute("download", "重新导入-compressed.bmp");
});

const rgba = colors => colors.flatMap(color => [...color, 255]);

for (const [name, pixels] of [
  ["core-rgb.bmp", rgba([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255], [0, 0, 0], [255, 255, 0]])],
  ["core-palette.bmp", rgba([[255, 255, 255], [0, 0, 0], [255, 255, 255], [0, 0, 0], [255, 255, 255], [0, 0, 0]])],
]) {
  test("image compressor converts a valid " + name + " with its original colors", async ({ page }) => {
    await page.goto(artifact("image-compressor"));
    const bytes = readFileSync(new URL("./fixtures/" + name, import.meta.url));
    // First prove this fixture is decodable independently of the plugin's sniffing.
    expect(await page.evaluate(async bytes => {
      const url = URL.createObjectURL(new Blob([Uint8Array.from(bytes)], { type: "image/bmp" }));
      try {
        const image = new Image();
        image.src = url;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      } finally { URL.revokeObjectURL(url); }
    }, [...bytes])).toEqual([3, 2]);
    await page.locator("#image-file").setInputFiles({ name, mimeType: "image/bmp", buffer: bytes });
    await expect(page.locator("#source-label")).toHaveText("原图 · BMP");
    await imageOption(page, "output-format", "image/png").click();
    await expect(page.locator("#download-image")).toHaveAttribute("download", name.replace(".bmp", "-compressed.png"));
    expect(await page.locator("#image-preview").evaluate(async image => {
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = 3;
      canvas.height = 2;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, 3, 2).data];
    })).toEqual(pixels);
  });
}

test("calculator handles exact continuation and keyboard-only use offline", async ({ page }, info) => {
  await page.route("https://**/*", () => { throw new Error("Calculator made a network request"); });
  await page.context().setOffline(true);
  await page.goto(artifact("calculator"));
  await page.keyboard.press("Tab");
  const expression = part(page, "calculator", "expression");
  const result = part(page, "calculator", "result");
  await expect(expression).toBeFocused();
  await expression.fill("1/3");
  await expression.press("Enter");
  await expect(part(page, "calculator", "precision")).toHaveText("显示值已舍入");
  await expression.press("*");
  await expression.press("3");
  await expression.press("Enter");
  await expect(result).toHaveText("1");
  await expect(part(page, "calculator", "precision")).toBeHidden();
  await verifyScreen(page, "01-calculator", info);
  await expression.fill("1/0");
  await expression.press("Enter");
  await expect(part(page, "calculator", "status")).toContainText("除数不能为零");
  await expression.fill("200 + 10%");
  await expression.press("Enter");
  await expect(result).toHaveText("200.1");
  await expect(part(page, "calculator", "percentage-help")).toContainText("乘以 1.1 或 0.9");
});

test("calculator restores exact values from session history and rejects untruncated long expressions", async ({ page }, info) => {
  await page.goto(artifact("calculator"));
  const calc = name => part(page, "calculator", name);
  const input = calc("expression");
  const history = page.locator("#calculation-history");
  await expect(calc("history")).toBeHidden();
  for (const value of ["1/3", "99+1", "1/0", "99+1"]) {
    await input.fill(value);
    await input.press("Enter");
  }
  await calc("history").click();
  await expect(history.locator("li")).toHaveCount(2);
  await expect(history.locator("li").last()).toContainText("≈ 0.3333333333333333");
  await verifyScreen(page, "19-calculator-history", info);
  await history.locator("li button").last().press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("1/3");
  await input.press("*");
  await input.press("3");
  await input.press("Enter");
  await expect(calc("result")).toHaveText("1");
  const long = "1".repeat(256) + "+1";
  await input.fill(long);
  await input.press("Enter");
  await expect(input).toHaveValue(long);
  await expect(calc("status")).toContainText("256");
  await expect(calc("copy")).toBeDisabled();
  await calc("history").click();
  await history.locator("[data-clear-history]").click();
  await expect(calc("history")).toBeHidden();
  await expect(input).toBeFocused();
  await input.fill("123");
  await input.press("Enter");
  await page.reload();
  await expect(calc("history")).toBeHidden();
});

test("currency remains usable offline when the device date predates the bundle", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2025-01-01T00:00:00Z"));
  await page.goto(artifact("currency-converter"));
  const fx = name => part(page, "fx", name);
  await expect(fx("status")).toContainText("检查系统时间");
  await fx("amount").fill("2");
  await expect(fx("result")).toContainText("CNY");
  await fx("manual-mode").click();
  await fx("manual-rate").fill("1.25");
  await expect(fx("status")).toBeEmpty();
  await expect(fx("result")).toContainText("2.50");
});

test("currency clarifies reference precision, rejects excessive digits and handles identical pairs", async ({ page }, info) => {
  await page.goto(artifact("currency-converter"));
  const fx = name => part(page, "fx", name);
  await expect(fx("rate")).toContainText("≈");
  await expect(fx("as-of")).toContainText("内置");
  await fx("from").selectOption("EUR");
  await expect(fx("rate")).toContainText(" = ");
  const long = "123456789012345.123456789";
  await fx("amount").fill(long);
  await expect(fx("amount")).toHaveValue(long);
  await expect(fx("amount")).toHaveAttribute("aria-invalid", "true");
  await expect(fx("copy")).toBeDisabled();
  await fx("amount").fill("30");
  await fx("to").selectOption("EUR");
  await fx("manual-mode").click();
  await expect(fx("swap")).toBeDisabled();
  await expect(fx("manual-fields")).toBeHidden();
  await expect(fx("result")).toContainText("30.00");
  await expect(fx("as-of")).toContainText("无需汇率");
  await fx("to").selectOption("CNY");
  await expect(fx("manual-fields")).toBeVisible();
  await fx("manual-rate").fill("7.125");
  await expect(fx("result")).toContainText("213.75");
  await verifyScreen(page, "20-currency-manual", info);
});

test("currency converter preserves dated rates on failure and can still swap and copy", async ({ page }, info) => {
  const fx = name => part(page, "fx", name);
  await page.route("https://api.frankfurter.dev/**", route => route.fulfill({ status: 503 }));
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.lastCopied = text; } } });
  });
  await page.goto(artifact("currency-converter"));
  await expect(fx("amount")).toHaveValue("");
  await expect(fx("result")).toHaveText("—");
  await expect(fx("copy")).toBeDisabled();
  await page.keyboard.press("Tab");
  await expect(fx("amount")).toBeFocused();
  await page.keyboard.type("100");
  await expect(fx("amount")).toHaveValue("100");
  await page.reload();
  await fx("amount").click();
  await page.keyboard.insertText("350");
  await expect(fx("amount")).toHaveValue("350");
  await expect(fx("result")).not.toHaveText("—");
  const date = await fx("as-of").locator("time").textContent();
  await fx("refresh").click();
  await expect(fx("status")).toContainText("刷新失败");
  await expect(fx("as-of").locator("time")).toHaveText(date);
  await verifyScreen(page, "02-currency", info);
  await fx("manual-mode").click();
  await expect(fx("refresh")).toBeHidden();
  await fx("amount").fill("120");
  await fx("manual-rate").fill("3");
  await fx("swap").click();
  await expect(fx("result")).toContainText("40.00");
  await fx("copy").click();
  expect(await page.evaluate(() => window.lastCopied)).toBe("40.00 USD");

  await fx("amount").fill("999999999999999");
  await fx("manual-rate").fill("1.234567890123456789012345");
  const exactResult = await fx("result").textContent();
  await fx("swap").click();
  await expect(fx("rate")).toContainText("≈");
  await fx("swap").click();
  await expect(fx("manual-rate")).toHaveValue("1.234567890123456789012345");
  await expect(fx("result")).toHaveText(exactResult);
});

test("dictionary opens with a keyless public source and shows the returned entry and example", async ({ page }, info) => {
  const dict = name => part(page, "dictionary", name);
  const requests = [];
  await page.route("https://api.dictionaryapi.dev/api/v2/entries/en/**", route => {
    requests.push(route.request().url());
    expect(route.request().method()).toBe("GET");
    expect(route.request().headers().authorization).toBeUndefined();
    if (route.request().url().endsWith("/absentword")) return route.fulfill({ status: 404 });
    return route.fulfill({ json: [{
      word: "charge", phonetic: "/tʃɑɹdʒ/",
      meanings: [{ partOfSpeech: "noun", definitions: [{ definition: "A fee.", example: "There is a small charge." }] }],
      sourceUrls: ["https://en.wiktionary.org/wiki/charge"],
      license: { name: "CC BY-SA 3.0", url: "https://creativecommons.org/licenses/by-sa/3.0" },
    }] });
  });
  await page.goto(artifact("dictionary"));
  await expect(dict("provider")).toHaveValue("public");
  await expect(dict("api-key")).toBeHidden();
  await dict("term").fill("Charge");
  expect(requests).toHaveLength(0);
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("A fee.");
  await expect(dict("entry-source")).toHaveAttribute("href", "https://en.wiktionary.org/wiki/charge");
  await expect(dict("entry-license")).toHaveText("CC BY-SA 3.0");
  await dict("usage-button").click();
  await expect(dict("usage-content")).toContainText("There is a small charge.");
  expect(requests).toHaveLength(1);
  await verifyScreen(page, "16-dictionary-public", info);
  const example = dict("usage-content").locator("blockquote");
  expect(await example.evaluate(node => node.clientWidth / node.parentElement.clientWidth)).toBeGreaterThan(0.9);
  await dict("provider").selectOption("deepseek");
  await expect(dict("entry")).toBeHidden();
  await dict("provider").selectOption("public");
  expect(requests).toHaveLength(1);
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("A fee.");
  expect(requests).toHaveLength(1);
  await dict("term").fill("absentword");
  await dict("term").press("Enter");
  await expect(dict("status")).toContainText("没有找到词条");
});

test("dictionary clears safely, validates complete pastes and never replays a pending query to a different provider", async ({ page }) => {
  const dict = name => part(page, "dictionary", name);
  const requests = [];
  await page.route("https://**/*", route => {
    requests.push(route.request().url());
    return route.fulfill({ status: 503 });
  });
  await page.goto(artifact("dictionary"));
  await dict("term").fill("x".repeat(121));
  await dict("term").press("Enter");
  await expect(dict("status")).toContainText("120");
  await dict("term").press("Escape");
  await expect(dict("term")).toBeEmpty();
  await expect(dict("clear-term")).toBeHidden();
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("charge");
  await dict("context-details").locator("summary").click();
  await dict("sentence").fill("They charge a fee.");
  await dict("explain").click();
  await expect(dict("api-key")).toBeFocused();
  await dict("provider").selectOption("gemini");
  await expect(dict("key-save")).toHaveText("在本页使用");
  await dict("api-key").fill("z".repeat(257));
  await dict("key-save").click();
  await expect(dict("api-key")).toHaveAttribute("aria-invalid", "true");
  await dict("api-key").fill("test-gemini-session");
  await dict("key-save").click();
  await expect(dict("term")).toBeFocused();
  await expect(dict("sentence")).toHaveValue("They charge a fee.");
  await dict("clear-term").click();
  await expect(dict("term")).toHaveValue("");
  await expect(dict("term")).toBeFocused();
  expect(requests).toEqual([]);
});

test("dictionary sends Azure credentials only to Microsoft and accepts both lookup directions", async ({ page }) => {
  const dict = name => part(page, "dictionary", name);
  const sent = [];
  await page.route("https://api.cognitive.microsofttranslator.com/dictionary/lookup**", route => {
    const req = route.request();
    const url = new URL(req.url());
    const chinese = url.searchParams.get("from") === "zh-Hans";
    sent.push([url.searchParams.get("from"), url.searchParams.get("to")]);
    expect(req.headers()["ocp-apim-subscription-key"]).toBe("test-azure-key");
    expect(req.headers()["ocp-apim-subscription-region"]).toBe("eastasia");
    expect(req.postDataJSON()).toEqual([{ Text: chinese ? "充电" : "charge" }]);
    return route.fulfill({ json: [{ displaySource: chinese ? "充电" : "charge",
      translations: [{ displayTarget: chinese ? "charge" : "充电", posTag: "VERB" }] }] });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("microsoft");
  await dict("term").fill("charge");
  await dict("term").press("Enter");
  await expect(dict("api-key")).toBeFocused();
  await expect(dict("context-details")).toBeHidden();
  await dict("api-key").fill("test-azure-key");
  await dict("region").fill("east asia");
  await dict("key-save").click();
  await expect(dict("region")).toBeFocused();
  expect(sent).toHaveLength(0);
  await dict("region").fill("EastAsia");
  await dict("key-save").click();
  await expect(dict("senses")).toContainText("充电");
  await dict("term").fill("充电");
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("charge");
  expect(sent).toEqual([["en", "zh-Hans"], ["zh-Hans", "en"]]);
  await dict("provider").selectOption("deepseek");
  await expect(dict("key-status")).toContainText("待设置 DeepSeek");
  await expect(dict("region")).toBeHidden();
});

test("dictionary recovers from a provider failure without losing its session key", async ({ page }, info) => {
  const dict = name => part(page, "dictionary", name);
  let failing = true;
  const keys = [];
  await page.route("https://api.deepseek.com/chat/completions", async route => {
    keys.push(route.request().headers().authorization);
    if (failing) return route.fulfill({ status: 503 });
    const entry = {
      found: true, headword: "resilient", pronunciation: "/rɪˈzɪliənt/",
      senses: [{ partOfSpeech: "形容词", definition: "适应力强的，有韧性的", example: "The team stayed resilient.", exampleTranslation: "团队保持了韧性。" }],
    };
    return route.fulfill({ json: successfulChat(JSON.stringify(entry)) });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("resilient");
  await dict("lookup").click();
  await expect(dict("api-key")).toBeFocused();
  await expect(dict("api-key")).toHaveAttribute("placeholder", "粘贴 API Key");
  await expect(dict("key-help")).toHaveAttribute("href", "https://platform.deepseek.com/api_keys");
  await expect(dict("key-save")).toHaveText("使用密钥并查词");
  await verifyScreen(page, "03-dictionary-setup", info);
  await dict("api-key").fill("test-dictionary-key");
  await dict("key-save").click();
  await expect(dict("status")).toContainText("暂时不可用");
  expect(keys).toEqual(["Bearer test-dictionary-key"]);
  failing = false;
  await dict("lookup").click();
  await expect(dict("entry")).toContainText("有韧性的");
  await expect(dict("headword")).toBeFocused();
  expect(keys).toEqual(["Bearer test-dictionary-key", "Bearer test-dictionary-key"]);
  await verifyScreen(page, "03-dictionary", info);
  await page.reload();
  await dict("provider").selectOption("deepseek");
  await expect(dict("key-status")).toContainText("待设置");
});

test("dictionary keeps provider keys separate and handles Gemini permissions", async ({ page }) => {
  const dict = name => part(page, "dictionary", name);
  let denied = true;
  await page.route("https://generativelanguage.googleapis.com/**", route => {
    expect(route.request().headers()["x-goog-api-key"]).toBe("test-gemini-key");
    expect(route.request().headers().authorization).toBeUndefined();
    if (denied) return route.fulfill({ status: 403, json: { error: { status: "PERMISSION_DENIED" } } });
    const entry = { found: true, headword: "breeze", pronunciation: "", senses: [{ definition: "微风" }] };
    return route.fulfill({ json: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(entry) }] } }] } });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await dict("settings").locator("summary").click();
  await dict("provider").selectOption("gemini");
  await expect(dict("key-help")).toHaveAttribute("href", "https://aistudio.google.com/apikeys");
  await expect(dict("key-save")).toHaveText("在本页使用");
  await dict("api-key").fill("test-gemini-key");
  await dict("key-save").click();
  await dict("term").fill("breeze");
  await dict("term").press("Enter");
  await expect(dict("status")).toContainText("API 权限");
  denied = false;
  await dict("term").press("Enter");
  await expect(dict("entry")).toContainText("微风");
  await dict("settings").locator("summary").click();
  await dict("provider").selectOption("deepseek");
  await expect(dict("key-status")).toContainText("待设置 DeepSeek");
});

test("dictionary renders a quick entry first, loads usage on demand and reuses the session cache", async ({ page }, info) => {
  const dict = name => part(page, "dictionary", name);
  const requests = [];
  let usageUnavailable = true;
  await page.route("https://api.deepseek.com/chat/completions", route => {
    const payload = route.request().postDataJSON();
    const withUsage = payload.max_tokens === 320;
    requests.push(withUsage ? "usage" : "quick");
    if (withUsage && usageUnavailable) return route.fulfill({ status: 503 });
    const reply = withUsage ? {
      example: "The team stayed resilient.", translation: "团队保持了韧性。",
      collocations: ["a resilient team"], note: "常用于描述面对困难时的恢复能力。",
    } : { found: true, headword: "resilient", pronunciation: "/rɪˈzɪliənt/", senses: [{ definition: "有韧性的" }] };
    return route.fulfill({ json: successfulChat(JSON.stringify(reply)) });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("resilient");
  await dict("term").press("Enter");
  await dict("api-key").fill("test-fast-dictionary-key");
  await dict("key-save").click();
  await expect(dict("senses")).toContainText("有韧性的");
  await expect(dict("usage-panel")).toBeHidden();
  expect(requests).toEqual(["quick"]);

  await dict("usage-button").click();
  await expect(dict("usage-status")).toContainText("暂时不可用");
  await expect(dict("senses")).toContainText("有韧性的");
  usageUnavailable = false;
  await dict("usage-button").click();
  await expect(dict("usage-content")).toContainText("a resilient team");
  await expect(dict("usage-content")).toContainText("团队保持了韧性");
  await verifyScreen(page, "11-dictionary-usage", info);

  await dict("term").fill("different");
  await dict("term").fill("resilient");
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("有韧性的");
  await expect(dict("usage-panel")).toBeHidden();
  await dict("usage-button").click();
  await expect(dict("usage-content")).toContainText("a resilient team");
  await dict("usage-button").click();
  await expect(dict("usage-panel")).toBeHidden();
  expect(requests).toEqual(["quick", "usage", "usage"]);

  await dict("language").selectOption("en");
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("有韧性的");
  expect(requests).toEqual(["quick", "usage", "usage", "quick"]);
  await page.reload();
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("resilient");
  await dict("term").press("Enter");
  await expect(dict("api-key")).toBeFocused();
  await expect(dict("entry")).toBeHidden();
  expect(requests).toHaveLength(4);
});

test("dictionary resumes a contextual lookup after key entry and keeps sentences out of quick lookups", async ({ page }, info) => {
  const dict = name => part(page, "dictionary", name);
  const payment = "The shop charged me ten dollars.";
  const battery = "I charged my phone.";
  const requests = [];
  await page.route("https://api.deepseek.com/chat/completions", route => {
    const { messages } = route.request().postDataJSON();
    const query = JSON.parse(messages[1].content);
    requests.push(query);
    const reply = query.sentence === payment ? { found: true, meaning: "收取费用", clue: "后面接 ten dollars。" }
      : query.sentence === battery ? { found: true, meaning: "给设备充电", clue: "宾语是手机。" }
      : { found: true, headword: "charge", senses: [{ definition: "充电；收费" }] };
    return route.fulfill({ json: successfulChat(JSON.stringify(reply)) });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await expect(dict("sentence")).toBeHidden();
  await dict("term").fill("charge");
  await dict("context-details").locator("summary").press("Enter");
  await dict("explain").click();
  await expect(dict("sentence")).toBeFocused();
  await expect(dict("context-status")).toContainText("请粘贴");
  await dict("sentence").fill("x".repeat(601));
  await dict("explain").click();
  await expect(dict("context-status")).toContainText("600");
  await dict("sentence").fill(payment);
  await dict("explain").click();
  await expect(dict("api-key")).toBeFocused();
  await expect(dict("key-save")).toHaveText("使用密钥并解释");
  expect(requests).toHaveLength(0);

  await dict("api-key").fill("test-context-key");
  await dict("api-key").press("Enter");
  await expect(dict("context-content")).toContainText("收取费用");
  await expect(dict("entry")).toBeHidden();
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("充电；收费");
  await dict("sentence").fill(battery);
  await dict("explain").click();
  await expect(dict("context-content")).toContainText("给设备充电");
  await dict("sentence").fill(payment);
  await dict("explain").click();
  await expect(dict("context-content")).toContainText("收取费用");
  await expect(dict("senses")).toContainText("充电；收费");
  expect(requests).toEqual([{ term: "charge", sentence: payment }, { term: "charge" }, { term: "charge", sentence: battery }]);
  await verifyScreen(page, "12-dictionary-context", info);
});

test("dictionary drops an old contextual reply after editing and allows another quick lookup", async ({ page }) => {
  const dict = name => part(page, "dictionary", name);
  const endpoint = "https://api.deepseek.com/chat/completions";
  const stale = { found: true, meaning: "过期的句中含义" };
  const held = await holdResponse(page, endpoint, { json: successfulChat(JSON.stringify(stale)) });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("charge");
  await dict("context-details").locator("summary").click();
  await dict("sentence").fill("The shop charges $10.");
  await dict("explain").click();
  await dict("api-key").fill("test-stale-context-key");
  await dict("api-key").press("Enter");
  await held.requested;
  await expect(dict("explain")).toHaveAttribute("aria-busy", "true");
  await dict("sentence").fill("I charged the phone.");
  held.release();
  await expect(dict("explain")).toHaveAttribute("aria-busy", "false");
  await expect(dict("context-content")).toBeEmpty();
  await expect(dict("context-status")).toBeEmpty();

  await page.route(endpoint, route => {
    const query = JSON.parse(route.request().postDataJSON().messages[1].content);
    const reply = query.sentence ? { found: false } : { found: true, headword: "charge", senses: [{ definition: "收费" }] };
    return route.fulfill({ json: successfulChat(JSON.stringify(reply)) });
  });
  await dict("term").press("Enter");
  await expect(dict("senses")).toContainText("收费");
  await dict("explain").click();
  await expect(dict("context-status")).toContainText("没有找到明确的句中含义");
  await expect(dict("senses")).toContainText("收费");
});

const places = [{ name: "上海", admin1: "上海市", country: "中国", latitude: 31.22, longitude: 121.45, feature_code: "PPLA" }];
const forecast = {
  timezone: "Asia/Shanghai",
  current_units: { temperature_2m: "°C", apparent_temperature: "°C", relative_humidity_2m: "%", wind_speed_10m: "km/h" },
  current: { time: "2026-12-02T14:00", temperature_2m: 20.3, apparent_temperature: 19.8, relative_humidity_2m: 75, wind_speed_10m: 9, weather_code: 2 },
  daily_units: { temperature_2m_min: "°C", temperature_2m_max: "°C", precipitation_probability_max: "%" },
  daily: { time: ["2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05"], temperature_2m_min: [14, 13, 12, 14],
    temperature_2m_max: [23, 19, 22, 24], precipitation_probability_max: [30, 60, 10, 5], weather_code: [2, 61, 1, 0] },
  hourly_units: { temperature_2m: "°C", precipitation_probability: "%" },
  hourly: {
    time: Array.from({ length: 24 }, (_, hour) => "2026-12-02T" + String(hour).padStart(2, "0") + ":00"),
    temperature_2m: [16, 15, 14, 14, 14, 15, null, 17, 19, 21, 22, 23, 23, 22, 20.3, 20, 20, 19, 18, 17, 16, 15, 15, 14],
    precipitation_probability: Array.from({ length: 24 }, (_, hour) => hour === 6 ? null : hour < 18 ? 0 : 30),
    weather_code: Array.from({ length: 24 }, (_, hour) => hour < 18 ? 2 : 61),
  },
};

test("all seven tools adopt the host language and keep their open inputs", async ({ page }) => {
  const tools = [
    ["calculator", "[data-calculator-part=expression]", "12+3", "Calculator", "電卓", "计算器"],
    ["currency-converter", "#currency-amount", "75", "Currency Converter", "通貨換算", "汇率换算"],
    ["dictionary", "#term", "weather", "Dictionary", "辞書", "词典"],
    ["weather", "#city-query", "Kyoto", "Weather", "天気", "天气查询"],
    ["a-share", "#stock-query", "7203", "Stock Quotes", "株価情報", "股票行情"],
    ["image-compressor", "#target-width", "", "Image Converter", "画像変換・圧縮", "图片压缩与转换"],
    ["drawing-board", "#layer-name", "Custom ink layer", "Drawing Board", "お絵描きボード", "绘画板"],
  ];
  const ids = {
    calculator: "tarobird.calculator", "currency-converter": "tarobird.currency-converter",
    dictionary: "cloveric.dictionary", weather: "cloveric.weather", "a-share": "cloveric.a-share",
    "image-compressor": "tarobird.image-compressor", "drawing-board": "tarobird.drawing-board",
  };
  await page.route("https://**/*", route => route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" } }));
  await page.evaluate(() => {
    const protocol = "tarobird.plugin.v1";
    let guest;
    let pluginId;
    let hello;
    window.mountLocaleTool = (html, id) => {
      guest?.remove();
      guest = document.createElement("iframe");
      guest.title = "Tool";
      guest.setAttribute("sandbox", "allow-scripts");
      guest.style.cssText = "width:280px;height:720px;border:0";
      pluginId = id;
      hello = undefined;
      guest.srcdoc = html;
      document.body.append(guest);
    };
    window.pushPluginTheme = theme => {
      guest.contentWindow.postMessage({ protocol, type: "host.context", theme }, "*");
    };
    window.pushPluginLocale = locale => {
      guest.contentWindow.postMessage({ protocol, type: "host.context", locale }, "*");
      guest.contentWindow.postMessage({ protocol, id: hello, ok: true, result: { pluginId, locale: "en", theme: "dark" } }, "*");
    };
    window.addEventListener("message", event => {
      const request = event.data;
      if (event.source !== guest?.contentWindow || request?.protocol !== protocol || request.method !== "host.hello") return;
      if (request.id === "standalone-plugin-locale") hello = request.id;
      guest.contentWindow.postMessage({
        protocol, id: request.id, ok: true, result: { pluginId, locale: "en", theme: "dark", grantedCapabilities: [] },
      }, "*");
    });
  });
  const plugin = page.frameLocator('iframe[title="Tool"]');
  const title = () => plugin.locator("html").evaluate(el => el.ownerDocument.title);
  for (const [slug, selector, value, english, japanese, chinese] of tools) {
    await test.step(slug, async () => {
      const html = readFileSync(new URL(artifact(slug)), "utf8");
      await page.evaluate(([html, id]) => window.mountLocaleTool(html, id), [html, ids[slug]]);
      await expect.poll(title).toBe(english);
      await expect(plugin.locator("html")).toHaveAttribute("lang", "en");
      await expect(plugin.locator(selector)).toHaveCSS("color-scheme", "dark");
      if (value) {
        if (slug === "a-share") await plugin.locator("#stock-market").selectOption("jp");
        await plugin.locator(selector).fill(value);
      }
      const errors = {
        dictionary: ["#lookup", "#status", /temporarily unavailable/i, /一時的/],
        "a-share": ["#query-button", "#quote-status", /temporarily unavailable/i, /一時的/],
        weather: ["#search-button", "#search-status", /temporarily unavailable/i, /一時的/],
      };
      const error = errors[slug];
      if (error) {
        await plugin.locator(error[0]).click();
        await expect(plugin.locator(error[1])).toContainText(error[2]);
      }
      await page.evaluate(() => window.pushPluginTheme("light"));
      await page.evaluate(() => window.pushPluginLocale("ja-JP"));
      await expect.poll(title).toBe(japanese);
      await expect(plugin.locator("html")).toHaveAttribute("lang", "ja");
      await expect(plugin.locator(selector)).toHaveCSS("color-scheme", "light");
      if (error) await expect(plugin.locator(error[1])).toContainText(error[3]);
      if (value) await expect(plugin.locator(selector)).toHaveValue(value);
      expect(await plugin.locator("html").evaluate(el => el.scrollWidth === el.clientWidth)).toBe(true);
      await page.evaluate(() => window.pushPluginLocale("zh-CN"));
      await expect.poll(title).toBe(chinese);
      await expect(plugin.locator("html")).toHaveAttribute("lang", "zh-CN");
      if (value) await expect(plugin.locator(selector)).toHaveValue(value);
    });
  }
});

test("weather uses only Open-Meteo and keeps the forecast when a refresh fails", async ({ page }) => {
  const destinations = new Set();
  page.on("request", request => {
    if (request.url().startsWith("https://")) destinations.add(new URL(request.url()).hostname);
  });
  let weatherResponse = "initial";
  const time = page.locator("#weather-time");
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results: places } }));
  await page.route("https://api.open-meteo.com/**", route => {
    if (weatherResponse === "failure") return route.fulfill({ status: 503 });
    if (weatherResponse === "offline") return route.abort("internetdisconnected");
    const data = structuredClone(forecast);
    if (weatherResponse === "update") data.current.time = "2026-12-02T14:15";
    return route.fulfill({ json: data });
  });
  await page.goto(artifact("weather"));
  await page.locator("#city-query").fill("上海，上海市");
  await page.locator("#city-query").press("Enter");
  await expect(page.locator("#weather-result")).toBeVisible();
  await expect(page.locator("#forecast-list li")).toHaveCount(3);
  await expect(page.getByLabel("API Key")).toHaveCount(0);
  const refresh = page.locator("#refresh-weather");
  weatherResponse = "failure";
  await refresh.click();
  await expect(page.locator("#detail-status")).toContainText("仍显示上次");
  await expect(time).toHaveAttribute("datetime", forecast.current.time);
  await expect(page.locator("#forecast-list li")).toHaveCount(3);
  weatherResponse = "update";
  await refresh.click();
  await expect(time).toHaveAttribute("datetime", "2026-12-02T14:15");

  await page.locator("#choose-place").click();
  await page.locator("#favorite-place").click();
  const saved = page.locator("#saved-place-list button");
  await expect(saved).toHaveText("上海");
  weatherResponse = "offline";
  await saved.click();
  await expect(page.locator("#detail-status")).toContainText("仍显示上次");
  await expect(time).toBeVisible();
  await expect(time).toHaveAttribute("datetime", "2026-12-02T14:15");
  weatherResponse = "update";
  await refresh.click();
  await expect(page.locator("#detail-status")).toHaveText("已刷新天气。");
  expect(destinations).toEqual(new Set(["geocoding-api.open-meteo.com", "api.open-meteo.com"]));
});

test("weather shows the full local day, expands 24 hours, and marks a past forecast after midnight", async ({ page }, info) => {
  await page.clock.setFixedTime(new Date("2026-12-02T15:59:00Z"));
  let currentForecast = forecast;
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results: places } }));
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: currentForecast }));
  await page.goto(artifact("weather"));
  await page.locator("#city-query").fill("上海");
  await page.locator("#city-query").press("Enter");
  await expect(page.locator("#today-title")).toHaveText("今天");
  await expect(page.locator("#today-date")).toHaveAttribute("datetime", "2026-12-02");
  await expect(page.locator("#today-low")).toHaveText("14°C");
  await expect(page.locator("#today-high")).toHaveText("23°C");
  await expect(page.locator("#today-condition")).toHaveText("局部多云");
  await expect(page.locator("#today-periods li")).toHaveCount(4);
  await expect(page.locator("#today-periods li").first()).toContainText("14–16°");
  await expect(page.locator("#today-periods li").last()).toContainText("小雨");
  await expect(page.locator("#current-label")).toHaveText("现在");
  await expect(page.locator("#today-periods li").last()).toHaveAttribute("aria-current", "time");
  await expect(page.locator("#current-icon")).toBeVisible();
  await expect(page.locator("#forecast-list .day-bar")).toHaveCount(3);
  const graph = page.locator("#hour-chart");
  await expect(graph).toBeVisible();
  expect(await graph.evaluate(canvas =>
    canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data.some(value => value > 0))).toBe(true);
  const scrubber = page.getByRole("slider", { name: "查看某个小时的天气" });
  await expect(scrubber).toHaveValue("23");
  await scrubber.press("Home");
  await scrubber.press("ArrowRight");
  await expect(page.locator("#chart-time")).toHaveText("01:00");
  await expect(scrubber).toHaveAttribute("aria-valuetext", /01:00，15°C/);
  const graphWidth = (await graph.boundingBox()).width;
  await graph.click({ position: { x: 30 + 6 * (graphWidth - 47) / 23, y: 60 } });
  await expect(page.locator("#chart-time")).toHaveText("06:00");
  await expect(page.locator("#chart-temperature")).toHaveText("—");
  await expect(page.locator("#chart-precipitation")).toHaveText("降水概率暂无");
  await verifyScreen(page, "04-weather", info);
  const summary = page.locator("#today-hourly summary");
  await summary.press("Enter");
  const hours = page.locator("#today-hours li");
  await expect(hours).toHaveCount(24);
  await expect(hours.first()).toBeVisible();
  await expect(hours.first()).toContainText("00:00");
  await expect(hours.first()).toContainText("降水 0%");
  await expect(hours.last()).toContainText("23:00");
  await expect(hours.last()).toContainText("小雨");
  await expect(hours.last()).toHaveAttribute("aria-current", "time");
  await expect(page.locator("#forecast-list li time").first()).toHaveAttribute("datetime", "2026-12-03");
  await verifyScreen(page, "04-weather-hourly", info);

  await page.clock.setFixedTime(new Date("2026-12-02T16:00:00Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
  await expect(page.locator("#today-title")).toHaveText("上次预报");
  await expect(page.locator("#current-label")).toHaveText("上次实况");
  await expect(page.locator('#today-section [aria-current="time"]')).toHaveCount(0);
  await expect(page.locator("#today-is-stale")).toBeVisible();
  await expect(page.locator("#today-date")).toHaveAttribute("datetime", "2026-12-02");
  currentForecast = structuredClone(forecast);
  currentForecast.current.time = "2026-12-03T00:00";
  currentForecast.daily.time = ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"];
  delete currentForecast.hourly;
  await page.locator("#refresh-weather").click();
  await expect(page.locator("#today-title")).toHaveText("今天");
  await expect(page.locator("#today-date")).toHaveAttribute("datetime", "2026-12-03");
  await expect(page.locator("#today-no-hours")).toBeVisible();
  await expect(page.locator("#today-hourly")).toBeHidden();
  await expect(page.locator("#hour-graph")).toBeHidden();
  await expect(page.locator("#today-precipitation")).toHaveText("30%");
});

test("weather lets users switch a same-name location and return to the last forecast after a failed search", async ({ page }) => {
  const alternative = { name: "上海", admin2: "绍兴市", admin1: "浙江", country: "中国", latitude: 29.33, longitude: 121.05 };
  let searches = 0;
  await page.route("https://geocoding-api.open-meteo.com/**", route => {
    searches++;
    return searches === 1 ? route.fulfill({ json: { results: [...places, alternative] } }) : route.fulfill({ status: 503 });
  });
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: forecast }));
  await page.goto(artifact("weather"));
  const city = page.locator("#city-query");
  await city.fill("上海");
  await city.press("Enter");
  await page.locator("#places").getByRole("button", { name: /上海市/ }).click();
  await expect(page.locator("#location-name")).toContainText("上海市");
  await page.locator("#choose-place").click();
  await page.locator("#places").getByRole("button", { name: /浙江/ }).click();
  await expect(page.locator("#location-name")).toContainText("浙江");
  expect(searches).toBe(1);
  await page.locator("#choose-place").click();
  await city.fill("深圳");
  await city.press("Enter");
  await expect(page.locator("#search-status")).toHaveAttribute("data-state", "error");
  await expect(page.locator("#city-home")).toBeVisible();
  await page.locator("#open-recent-place").click();
  await expect(page.locator("#location-name")).toContainText("浙江");
});

test("weather distinguishes different locations that have identical provider labels", async ({ page }) => {
  const first = { ...places[0], name: "朝阳", admin1: "辽宁" };
  const second = { ...first, latitude: 42.76, longitude: 124.3, feature_code: "PPL" };
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results: [first, second] } }));
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: forecast }));
  await page.goto(artifact("weather"));
  const city = page.locator("#city-query");
  await city.fill("朝阳");
  await city.press("Enter");
  const matches = page.locator("#places button");
  await expect(matches).toHaveCount(2);
  const labels = await matches.allTextContents();
  expect(labels[0]).not.toBe(labels[1]);
  await matches.last().click();
  await expect(page.locator("#location-name")).toHaveText(labels[1]);
  await page.locator("#choose-place").click();
  await page.locator("#favorite-place").click();
  await expect(page.locator("#saved-place-list button")).toHaveAccessibleName(labels[1]);
});

test("weather toggles a favorite from its forecast and preserves error feedback when device storage is unavailable", async ({ page }, info) => {
  let forecasts = 0;
  await page.route("https://api.open-meteo.com/**", route => ++forecasts === 1
    ? route.fulfill({ json: forecast }) : route.fulfill({ status: 503 }));
  await page.goto(artifact("weather"));
  await page.locator("#open-recommended-place").click();
  const favorite = page.locator("#favorite-current");
  await expect(favorite).toBeVisible();
  await expect(favorite).toBeEnabled();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await favorite.press("Enter");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#favorite-feedback")).toContainText("已收藏");
  await verifyScreen(page, "21-weather-favorite", info);
  await page.locator("#choose-place").click();
  await expect(page.locator("#saved-place-list button")).toHaveText("上海");
  await page.locator("#saved-place-list button").click();
  await expect(page.locator("#detail-status")).toContainText("仍显示上次");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Full", "QuotaExceededError"); };
  });
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#favorite-feedback")).toContainText("当前窗口");
  await expect(page.locator("#detail-status")).toContainText("仍显示上次");
  await page.locator("#choose-place").click();
  await expect(page.locator("#saved-places")).toBeHidden();
  expect(forecasts).toBe(2);
});

test("weather opens on the city page, shows saved places there, and loads a forecast on demand", async ({ page }, info) => {
  const queries = [];
  const latitudes = [];
  const namesake = { name: "上海", admin1: "浙江", latitude: 29.3, longitude: 121.1, feature_code: "PPL" };
  await page.route("https://geocoding-api.open-meteo.com/**", route => {
    queries.push(new URL(route.request().url()).searchParams.get("name"));
    return route.fulfill({ json: { results: [...places, namesake] } });
  });
  await page.route("https://api.open-meteo.com/**", route => {
    latitudes.push(new URL(route.request().url()).searchParams.get("latitude"));
    return route.fulfill({ json: forecast });
  });
  await page.goto(artifact("weather"));
  const shortcuts = page.locator("#saved-place-list button");
  const favorite = page.locator("#favorite-place");
  const manage = page.locator("#manage-places summary");
  const feedback = page.locator("#saved-places-feedback");
  const city = page.locator("#city-query");
  await expect(page.locator("#open-recommended-place")).toHaveAccessibleName(/上海/);
  await expect(page.locator("#saved-places")).toBeHidden();
  await expect(page.locator("#weather-result")).toBeHidden();
  expect(queries).toEqual([]);
  expect(latitudes).toEqual([]);
  await page.locator("#search-button").hover();
  await verifyScreen(page, "04-weather-home", info);
  await page.locator("#open-recommended-place").click();
  await expect(page.locator("#location-name")).toContainText("上海市");
  await expect(page.locator("#city-home")).toBeHidden();
  await expect(favorite).toBeHidden();
  expect(queries).toEqual([]);
  expect(latitudes).toEqual(["31.22222"]);
  await page.locator("#choose-place").click();
  await city.fill("上海");
  await city.press("Enter");
  await page.locator("#places button").first().click();
  await expect(page.locator("#location-name")).toBeVisible();
  await page.locator("#choose-place").click();
  await expect(favorite).toBeVisible();
  await favorite.press("Enter");
  await expect(favorite).toBeHidden();
  await expect(shortcuts).toHaveCount(1);

  await page.locator("#places button").last().click();
  await expect(page.locator("#location-name")).toContainText("浙江");
  await page.locator("#choose-place").click();
  await favorite.click();
  await expect(shortcuts).toHaveCount(2);
  await expect(shortcuts.last()).toContainText("浙江");
  await verifyScreen(page, "04-weather-places", info);

  expect(queries).toEqual(["上海"]);
  await manage.click();
  const pin = page.getByRole("button", { name: /^置顶，.*浙江/ });
  await pin.click();
  await expect(feedback).toContainText("已置顶");
  await expect(shortcuts.first()).toContainText("浙江");
  await expect(shortcuts.first()).toHaveAttribute("data-pinned", "true");
  await page.getByRole("button", { name: /^取消置顶，.*浙江/ }).click();
  await expect(shortcuts.last()).toContainText("浙江");
  await pin.click();
  await expect(feedback).toContainText("已置顶");
  await verifyScreen(page, "22-weather-pinned", info);
  await page.reload();
  await expect(shortcuts).toHaveCount(2);
  await expect(shortcuts.first()).toContainText("浙江");
  await expect(city).toHaveValue("");
  await expect(page.locator("#weather-result")).toBeHidden();
  expect(queries).toEqual(["上海"]);
  expect(latitudes).toEqual(["31.22222", "31.22", "29.3"]);

  await manage.press("Enter");
  await page.getByRole("button", { name: /移除常用地点.*浙江/ }).click();
  await expect(feedback).toContainText("已移除");
  await expect(shortcuts).toHaveCount(1);
  await shortcuts.first().press("Enter");
  await expect(page.locator("#location-name")).toContainText("上海市");
  await expect(page.locator("#location-name")).toBeFocused();
  await expect(page.locator("#city-home")).toBeHidden();
  expect(queries).toEqual(["上海"]);
});

test("weather saves and restores city shortcuts through the TaroBird storage bridge in an opaque iframe", async ({ page }) => {
  const cors = { "access-control-allow-origin": "*" };
  let citySearches = 0;
  let forecasts = 0;
  await page.route("https://geocoding-api.open-meteo.com/**", route => {
    citySearches++;
    return route.fulfill({ json: { results: places }, headers: cors });
  });
  await page.route("https://api.open-meteo.com/**", route => {
    forecasts++;
    return route.fulfill({ json: forecast, headers: cors });
  });
  const html = readFileSync(new URL(artifact("weather")), "utf8");
  await page.evaluate(html => {
    let saved;
    let frame;
    window.installWeather = () => {
      const next = document.createElement("iframe");
      next.title = "天气插件";
      next.setAttribute("sandbox", "allow-scripts");
      next.srcdoc = html;
      if (frame) frame.replaceWith(next);
      else document.body.append(next);
      frame = next;
    };
    window.weatherStorageCalls = [];
    window.addEventListener("message", event => {
      const request = event.data;
      if (event.source !== frame?.contentWindow || request?.protocol !== "tarobird.plugin.v1") return;
      if (request.id !== "standalone-plugin-locale") window.weatherStorageCalls.push([request.method, event.origin]);
      let result;
      if (request.method === "host.hello") {
        result = { pluginId: "cloveric.weather", grantedCapabilities: ["network.domains", "storage.device"] };
      } else if (request.key === "cloveric.weather.saved-places.v1") {
        if (request.method === "storage.get") result = saved ?? null;
        if (request.method === "storage.set") {
          saved = request.value;
          result = true;
        }
      }
      frame.contentWindow.postMessage({ protocol: request.protocol, id: request.id, ok: result !== undefined, result }, "*");
    });
    window.installWeather();
  }, html);
  const plugin = page.frameLocator('iframe[title="天气插件"]');
  await plugin.locator("#city-query").fill("上海");
  await plugin.locator("#city-query").press("Enter");
  await expect(plugin.locator("#location-name")).toBeVisible();
  await plugin.locator("#choose-place").click();
  await plugin.locator("#favorite-place").click();
  await expect(plugin.locator("#saved-place-list")).toContainText("上海");
  await page.evaluate(() => window.installWeather());
  await expect(plugin.locator("#saved-place-list")).toContainText("上海");
  await expect(plugin.locator("#weather-result")).toBeHidden();
  expect(forecasts).toBe(1);
  expect(citySearches).toBe(1);
  expect(await page.evaluate(() => window.weatherStorageCalls)).toEqual([
    ["host.hello", "null"], ["storage.get", "null"], ["storage.get", "null"], ["storage.set", "null"],
    ["host.hello", "null"], ["storage.get", "null"],
  ]);
  await plugin.locator("#saved-place-list button").click();
  await expect(plugin.locator("#location-name")).toBeVisible();
  expect(forecasts).toBe(2);
  expect(citySearches).toBe(1);
  await plugin.locator("#choose-place").click();
  await plugin.locator("#city-query").fill("上海");
  await plugin.locator("#search-button").click();
  await expect.poll(() => citySearches).toBe(2);
});

test("weather accepts the full Chinese city and province names when only shorter names are indexed", async ({ page }) => {
  const queries = [];
  await page.route("https://geocoding-api.open-meteo.com/**", async route => {
    const name = new URL(route.request().url()).searchParams.get("name");
    queries.push(name);
    const results = name === "南京,江苏" ? [{ ...places[0], name: "南京", admin1: "江苏" }] : [];
    return route.fulfill({ json: { results } });
  });
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: forecast }));
  await page.goto(artifact("weather"));
  await page.locator("#city-query").fill("南京市，江苏省");
  await page.locator("#city-query").press("Enter");
  await expect(page.locator("#location-name")).toContainText("南京 · 江苏");
  expect(queries).toEqual(["南京市,江苏省", "南京,江苏"]);
});

function quote(time, price, change, { symbol = "sh600519", name = "测试股份", type = "GP-A", extras = {} } = {}) {
  const fields = Array(62).fill("");
  const close = price ? Number(price) - Number(change) : 350.96;
  const current = price ? Number(price) : close;
  Object.assign(fields, { 1: name, 2: symbol.slice(2), 3: price, 4: close.toFixed(2), 5: close.toFixed(2), 30: time,
    31: change, 32: (100 * Number(change) / close).toFixed(2),
    33: Math.max(close, current).toFixed(2), 34: Math.min(close, current).toFixed(2), 35: price + "/1200/1250000",
    36: "1200", 61: type, ...extras });
  return 'v_' + symbol + '="' + fields.join("~") + '";';
}

const indexTime = "20261202100000";
const nameBySymbol = { sh000001: "上证指数", sz399001: "深证成指", sh600519: "贵州茅台", sz000001: "平安银行" };
const indexRows = time => [
  quote(time, "3500", "0.20", { symbol: "sh000001", name: nameBySymbol.sh000001, type: "ZS" }),
  quote(time, "11000", "-0.15", { symbol: "sz399001", name: nameBySymbol.sz399001, type: "ZS" }),
];

test("stock quotes supports five markets and persists two independently selected benchmarks", async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 440 });
  const symbols = [];
  const foreignDate = "2026-12-02 14:30:00";
  const stockRows = {
    sh600519: quote(indexTime, "1481.78", "0.72", { name: "贵州茅台" }),
    hk80700: quote("2026/12/02 16:08:19", "291.80", "-5.00", {
      symbol: "hk80700", name: "腾讯控股-R", extras: { 0: "100", 63: "GP", 75: "CNY" },
    }),
    "usBRK.B": quote("2026-12-01 16:04:44", "573.72", "-0.40", {
      symbol: "usBRK.B", name: "伯克希尔B", extras: { 0: "200", 2: "BRK.B.N", 35: "USD", 56: "GP" },
    }),
    jp285A: quote(foreignDate, "9644", "164", {
      symbol: "jp285A", name: "Kioxia Holdings Corp.", extras: { 0: "351", 2: "285A.T" },
    }),
    kr247540: quote(foreignDate, "91400", "-1800", {
      symbol: "kr247540", name: "Ecopro BM. Co., Ltd.", extras: { 0: "352", 2: "247540.KQ" },
    }),
    gzN225: 'v_gzN225="N225~日经225指数~2026-12-02 14:30:01~60632.51~276.66~0.46~AP~";',
    gzKS11: 'v_gzKS11="KS11~韩国首尔综合~2026-12-02 14:32:50~5348.86~64.28~1.22~AP~";',
  };
  await page.route("https://qt.gtimg.cn/q=**", route => {
    const batch = route.request().url().split("=").at(-1).split(",");
    symbols.push(batch);
    const rows = new Map([...indexRows(indexTime).map(row => [row.match(/^v_(.+?)=/)[1], row]), ...Object.entries(stockRows)]);
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body: batch.map(code => rows.get(code)).filter(Boolean).join("\n") });
  });
  await page.goto(artifact("a-share"));
  const query = page.locator("#stock-query");
  const marketSelect = page.locator("#stock-market");
  for (const [market, input, name, currency, time] of [
    ["cn", "600519", "贵州茅台", "CNY", "2026-12-02T10:00:00+08:00"],
    ["hk", "80700", "腾讯控股-R", "CNY", "2026-12-02T16:08:19+08:00"],
    ["us", "brk-b", "伯克希尔B", "USD", "2026-12-01T16:04:44-05:00"],
    ["jp", "285A", "Kioxia Holdings Corp.", "JPY", "2026-12-02T15:30:00+09:00"],
    ["kr", "247540", "Ecopro BM. Co., Ltd.", "KRW", "2026-12-02T15:30:00+09:00"],
  ]) {
    await marketSelect.selectOption(market);
    await query.fill(input);
    await query.press("Enter");
    await expect(page.locator("#stock-name")).toHaveText(name);
    await expect(page.locator("#quote-source")).toContainText(currency);
    await expect(page.locator("#quote-time")).toHaveAttribute("datetime", time);
    if (market === "jp" || market === "kr") {
      await expect(page.locator("#quote-source")).toContainText("延迟");
      await page.locator("#watch-button").click();
    }
  }
  const first = page.locator("#index-first");
  const second = page.locator("#index-second");
  const settings = first.locator("xpath=ancestor::details").locator("summary");
  await settings.press("Enter");
  await first.selectOption("gzN225");
  await second.selectOption("gzKS11");
  await second.selectOption("gzN225");
  await expect(first).toHaveValue("gzKS11");
  await expect(second).toHaveValue("gzN225");
  await settings.press("Enter");
  const cards = page.locator("#market-indices .as-index-card");
  await expect(cards.first()).toContainText("5,348.86");
  await expect(cards.last()).toContainText("60,632.51");
  await expect(page.locator("#market-indices")).toBeInViewport({ ratio: 1 });
  await verifyScreen(page, "13-stock-quotes-global-compact", info);

  await page.reload();
  await expect(first).toHaveValue("gzKS11");
  await expect(second).toHaveValue("gzN225");
  await page.locator("#watchlist-heading").press("Enter");
  await expect(page.locator("#watchlist li")).toHaveCount(2);
  await expect.poll(() => symbols.some(batch => ["gzKS11", "gzN225", "jp285A", "kr247540"].every(symbol => batch.includes(symbol)))).toBe(true);
  await page.getByRole("button", { name: /^Kioxia Holdings Corp\./ }).press("Enter");
  await expect(page.locator("#stock-name")).toHaveText("Kioxia Holdings Corp.");
  await expect(marketSelect).toHaveValue("jp");
});

test("A-share filters by saved name and ticker locally and restores keyboard focus after removal", async ({ page }, info) => {
  const requests = [];
  await page.route("https://qt.gtimg.cn/q=**", route => {
    const symbols = route.request().url().split("=").at(-1).split(",");
    requests.push(symbols);
    const rows = indexRows(indexTime);
    for (const symbol of symbols.filter(code => !["sh000001", "sz399001"].includes(code))) {
      rows.push(quote(indexTime, "10.20", "0.20", { symbol, name: nameBySymbol[symbol] ?? "招商银行" }));
    }
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body: rows.join("\n") });
  });
  await page.addInitScript(() => {
    localStorage.setItem("tarobird.a-share.watchlist.v1", JSON.stringify([
      { symbol: "sh600519", name: "贵州茅台" }, { symbol: "sz000001", name: "平安银行" },
      { symbol: "sh600036", name: "招商银行" },
    ]));
  });
  await page.goto(artifact("a-share"));
  await page.locator("#watchlist-heading").click();
  const filter = page.locator("#watch-filter");
  const visible = page.locator("#watchlist li:visible");
  await expect(visible.first()).toContainText("10.20");
  const count = requests.length;
  await filter.fill("ＳＨ６００５");
  await expect(visible).toHaveCount(1);
  await expect(visible).toContainText("贵州茅台");
  await filter.fill("missing");
  await expect(page.locator("#watch-no-matches")).toBeVisible();
  await filter.press("Escape");
  await expect(visible).toHaveCount(3);
  await filter.fill("银行");
  await expect(visible).toHaveCount(2);
  await expect(page.locator("#watchlist-count")).toHaveText("2 / 3 只");
  await verifyScreen(page, "23-stock-filter", info);
  expect(requests).toHaveLength(count);
  await visible.first().locator(".as-watch-remove").press("Enter");
  await expect(visible).toHaveCount(1);
  await expect(visible.locator(".as-watch-remove")).toBeFocused();
  await page.locator("#watch-filter-clear").click();
  await expect(filter).toBeFocused();
  await expect(visible).toHaveCount(2);
  await expect(visible.first()).toContainText("贵州茅台");
});

test("A-share compact view fits the quote, watchlist and both indices on a short screen", async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 440 });
  await page.route("https://qt.gtimg.cn/q=sh000001,sz399001", route => route.fulfill({
    contentType: "text/plain; charset=utf-8", body: indexRows(indexTime).join("\n"),
  }));
  await page.route("https://qt.gtimg.cn/q=sh600519", route => route.fulfill({
    contentType: "text/plain; charset=utf-8", body: quote(indexTime, "1481.78", "+0.72", { name: "贵州茅台" }),
  }));
  await page.goto(artifact("a-share"));
  const search = page.getByRole("searchbox", { name: "股票代码" });
  await search.fill("600519");
  await search.press("Enter");
  const details = page.getByRole("button", { name: "明细", exact: true });
  const metrics = page.locator("#quote-metrics");
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await expect(metrics).toBeHidden();
  await expect(page.locator("#quote-price")).toHaveText("1,481.78");
  await expect(page.locator("#market-indices time").last()).toBeVisible();
  await expect(page.locator("#watchlist-heading")).toBeInViewport({ ratio: 1 });
  await expect(page.locator("#market-indices")).toBeInViewport({ ratio: 1 });
  await verifyScreen(page, "07-a-share-compact", info);

  await details.press("Enter");
  await expect(details).toBeFocused();
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(metrics.locator("dt")).toHaveText(["昨收", "今开", "最高", "最低", "成交量", "成交额"]);
  await expect(metrics.locator("#volume")).toBeVisible();
  await verifyScreen(page, "08-a-share-expanded", info);

  await details.press("Space");
  await expect(metrics).toBeHidden();
  await expect(page.locator("#market-indices")).toBeInViewport({ ratio: 1 });
});

test("A-share preserves the last valid quote when refresh fails or returns an older timestamp", async ({ page }, info) => {
  let state = "initial";
  await page.route("https://qt.gtimg.cn/q=sh000001,sz399001", route => route.fulfill({ contentType: "text/plain; charset=utf-8", body: indexRows(indexTime).join("\n") }));
  await page.route("https://qt.gtimg.cn/q=sh600519", route => {
    if (state === "failed") return route.fulfill({ status: 503 });
    const body = state === "older" ? quote("20261202100000", "9.95", "-0.05") : quote("20261202100100", "10.20", "+0.20");
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body });
  });
  await page.route("https://qt.gtimg.cn/q=sz000001", route => route.fulfill({ status: 503 }));
  await page.goto(artifact("a-share"));
  await expect(page.getByRole("link", { name: "去腾讯查代码" })).toHaveAttribute("href", "https://stockapp.finance.qq.com/mstats/");
  await page.locator("#stock-query").fill("600519.SH");
  await page.locator("#stock-query").press("Enter");
  await expect(page.locator("#quote-price")).toHaveText("10.20");
  await expect(page.locator("#change-value")).toHaveText("+0.20");
  await expect(page.locator("#quote-time")).toHaveAttribute("datetime", "2026-12-02T10:01:00+08:00");
  state = "failed";
  await page.locator("#refresh-button").click();
  await expect(page.locator("#quote-status")).toContainText("600519 的上次行情");
  state = "older";
  await page.locator("#refresh-button").click();
  await expect(page.locator("#quote-status")).toContainText("较新的行情");
  await expect(page.locator("#quote-price")).toHaveText("10.20");
  await verifyScreen(page, "05-a-share", info);
  await page.locator("#stock-query").fill("000001.SZ");
  await page.locator("#stock-query").press("Enter");
  await expect(page.locator("#quote-status")).toContainText("600519 的上次行情");
  await expect(page.locator("#stock-code")).toContainText("600519");
});

test("stock quotes keep a valid price when a newer snapshot has only the previous close", async ({ page }) => {
  const ticker = "usAAPL";
  let incomplete = false;
  const availableTime = "2026-12-01 16:00:01";
  await page.route("https://qt.gtimg.cn/q=**", route => {
    const symbols = route.request().url().split("=").at(-1).split(",");
    const rows = symbols.includes("sh000001") ? indexRows(indexTime) : [];
    if (symbols.includes(ticker)) rows.push(quote(incomplete ? "2026-12-01 16:00:02" : availableTime,
      incomplete ? "" : "351.19", "0.23", { symbol: ticker, name: "苹果", extras: { 0: "200", 2: "AAPL.OQ", 35: "USD", 56: "GP" } }));
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body: rows.join("\n") });
  });
  await page.goto(artifact("a-share"));
  await page.locator("#stock-query").fill("AAPL.US");
  await page.locator("#stock-query").press("Enter");
  await expect(page.locator("#quote-price")).toHaveText("351.19");
  await page.locator("#watch-button").click();
  await page.locator("#watchlist-heading").click();
  await expect(page.locator("#market-refresh")).not.toHaveAttribute("aria-busy", "true");
  const saved = page.locator("#watchlist .as-brief");
  incomplete = true;
  await page.locator("#market-refresh").click();
  await expect(saved).toContainText("未更新");
  await expect(saved.locator(".as-brief-price")).toHaveText("351.19 USD");
  await page.locator("#refresh-button").click();
  await expect(page.locator("#quote-status")).toContainText("未返回最新价");
  await expect(page.locator("#quote-time")).toHaveAttribute("datetime", "2026-12-01T16:00:01-05:00");
  await expect(page.locator("#quote-price")).toHaveText("351.19");
});

test("A-share watchlist survives reload, reopens a quote and removes saved stocks with the keyboard", async ({ page }, info) => {
  const requested = [];
  await page.route("https://qt.gtimg.cn/**", route => {
    const [symbol, ...otherSymbols] = route.request().url().split("=").at(-1).split(",");
    if (otherSymbols.length) return route.fulfill({ contentType: "text/plain", body: indexRows(indexTime).join("\n") });
    requested.push(symbol);
    return route.fulfill({ contentType: "text/plain; charset=utf-8",
      body: quote("20261202100100", "10.20", "+0.20", { symbol, name: nameBySymbol[symbol] }) });
  });
  await page.goto(artifact("a-share"));
  const query = page.getByRole("searchbox", { name: "股票代码" });
  const watchlistToggle = page.locator("#watchlist-heading");
  const add = page.getByRole("button", { name: "加入自选", exact: true });
  const unstar = page.getByRole("button", { name: "移出自选", exact: true });
  const list = page.getByRole("list", { name: "自选股列表" });

  await query.fill("600519.SH");
  await query.press("Enter");
  await add.press("Enter");
  await expect(unstar).toBeFocused();
  await expect(watchlistToggle).toContainText("1 只");
  await query.fill("sh600519");
  await query.press("Enter");
  await expect(page.getByRole("heading", { name: "贵州茅台" })).toBeFocused();
  await expect(unstar).toBeVisible();
  await expect(watchlistToggle).toContainText("1 只");

  await query.fill("000001");
  await query.press("Enter");
  await add.click();
  await expect(watchlistToggle).toContainText("2 只");
  await expect.poll(() => requested.length).toBe(3);
  await page.reload();
  await watchlistToggle.press("Enter");
  await expect(list.getByRole("listitem")).toHaveCount(2);
  expect(requested).toEqual(["sh600519", "sh600519", "sz000001"]);

  await list.getByRole("button", { name: /^贵州茅台.*600519/ }).press("Enter");
  await expect(page.getByRole("heading", { name: "贵州茅台" })).toBeFocused();
  expect(requested.at(-1)).toBe("sh600519");
  await verifyScreen(page, "06-a-share-watchlist", info);
  await unstar.click();
  await expect(list.getByRole("listitem")).toHaveCount(1);
  const remove = list.getByRole("button", { name: "移除 平安银行 000001" });
  await remove.press("Enter");
  await expect(watchlistToggle).toBeFocused();
  await expect(page.getByText("查到行情后，点「加入自选」。")).toBeVisible();
  await page.reload();
  await expect(watchlistToggle).toContainText("0 只");
});

test("A-share keeps a session watchlist and explains browser storage failures", async ({ page }) => {
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => { throw new DOMException("Storage denied", "QuotaExceededError"); };
  });
  await page.route(/https:\/\/qt\.gtimg\.cn\/q=.*,.+/, route => route.fulfill({ status: 503 }));
  await page.route("https://qt.gtimg.cn/q=sh600519", route => route.fulfill({
    contentType: "text/plain; charset=utf-8", body: quote("20261202100100", "10.20", "+0.20"),
  }));
  await page.goto(artifact("a-share"));
  await page.getByRole("searchbox", { name: "股票代码" }).fill("600519");
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await page.getByRole("button", { name: "加入自选", exact: true }).click();
  await expect(page.locator("#watchlist-status")).toContainText("仅保留在当前页面");
  await page.locator("#watchlist-heading").click();
  await expect(page.getByRole("list", { name: "自选股列表" }).getByRole("listitem")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("#watchlist-heading")).toContainText("0 只");
});

test("A-share saves watchlist and benchmarks in TaroBird device storage without browser storage", async ({ page }) => {
  await page.route("https://qt.gtimg.cn/**", route => {
    const [symbol, ...others] = route.request().url().split("=").at(-1).split(",");
    const body = others.length ? indexRows(indexTime).join("\n")
      : quote(indexTime, "10.20", "+0.20", { symbol, name: nameBySymbol[symbol] });
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body, headers: { "access-control-allow-origin": "*" } });
  });
  const html = readFileSync(new URL(artifact("a-share")), "utf8");
  await page.evaluate(html => {
    const watchKey = "tarobird.a-share.watchlist.v1";
    const indicesKey = "tarobird.a-share.indices.v1";
    const published = new Map([
      [watchKey, JSON.stringify([{ symbol: "sz000001", name: "平安银行" }])],
      [indicesKey, JSON.stringify(["gzN225", "gzKS11"])],
    ]);
    let frame;
    window.reopenStockPlugin = () => {
      const next = document.createElement("iframe");
      next.title = "股票插件";
      next.setAttribute("sandbox", "allow-scripts");
      next.srcdoc = html;
      if (frame) frame.replaceWith(next);
      else document.body.append(next);
      frame = next;
    };
    window.readPersistedStocks = () => Array.from(published.entries()).map(([key, value]) => [key, JSON.parse(value)]);
    window.addEventListener("message", event => {
      const request = event.data;
      if (event.source !== frame?.contentWindow || request?.protocol !== "tarobird.plugin.v1") return;
      let result;
      if (request.method === "host.hello") {
        result = { pluginId: "cloveric.a-share", locale: "zh", grantedCapabilities: ["storage.device", "network.domains"] };
      } else if (request.key === watchKey || request.key === indicesKey) {
        if (request.method === "storage.get") result = published.get(request.key) ?? null;
        if (request.method === "storage.set") {
          published.set(request.key, request.value);
          result = true;
        }
      }
      frame.contentWindow.postMessage({ protocol: request.protocol, id: request.id, ok: result !== undefined, result }, "*");
    });
    window.reopenStockPlugin();
  }, html);
  const plugin = page.frameLocator('iframe[title="股票插件"]');
  const summary = plugin.locator("#watchlist-heading");
  const first = plugin.locator("#index-first");
  const second = plugin.locator("#index-second");
  const persisted = () => page.evaluate(() => window.readPersistedStocks());
  await expect(summary).toContainText("1 只");
  await expect(first).toHaveValue("gzN225");
  await expect(second).toHaveValue("gzKS11");
  await plugin.locator("#stock-query").fill("600519");
  await plugin.locator("#query-button").click();
  await plugin.locator("#watch-button").click();
  await expect(plugin.locator("#watchlist-status")).toContainText("已将贵州茅台");

  await plugin.locator("#index-picker summary").click();
  await first.selectOption("hkHSI");
  await second.selectOption("gzN225");
  await expect.poll(persisted).toEqual([
    ["tarobird.a-share.watchlist.v1", [{ symbol: "sh600519", name: "贵州茅台" }, { symbol: "sz000001", name: "平安银行" }]],
    ["tarobird.a-share.indices.v1", ["hkHSI", "gzN225"]],
  ]);
  await page.evaluate(() => window.reopenStockPlugin());
  await expect(summary).toContainText("2 只");
  await expect(first).toHaveValue("hkHSI");
  await expect(second).toHaveValue("gzN225");
  await summary.click();
  await plugin.getByRole("button", { name: "移除 贵州茅台 600519" }).press("Enter");
  await expect(plugin.locator("#watchlist-status")).toContainText("移出自选");
  await page.evaluate(() => window.reopenStockPlugin());
  await expect(summary).toContainText("1 只");
  await summary.click();
  await expect(plugin.locator("#watchlist")).toContainText("平安银行");
});

test("A-share shows both indices on open and updates saved quotes on a timer without replacing newer data", async ({ page }) => {
  await page.clock.install();
  const url = "https://qt.gtimg.cn/q=";
  const now = "20261202100100";
  let state = "initial";
  let batches = 0;
  await page.route(`${url}**`, route => {
    const symbols = route.request().url().slice(url.length);
    if (symbols === "sh600519") return route.fulfill({ contentType: "text/plain; charset=utf-8",
      body: quote(indexTime, "10.00", "0.00", { name: nameBySymbol.sh600519 }) });
    batches++;
    if (state === "offline") return route.abort("internetdisconnected");
    const time = state === "newer" ? now : indexTime;
    const rows = indexRows(time);
    if (symbols.endsWith(",sh600519")) rows.push(quote(time, state === "newer" ? "10.25" : "10.00", "0.25", { name: nameBySymbol.sh600519 }));
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body: rows.join("\n") });
  });
  await page.goto(artifact("a-share"));
  const shanghai = page.locator(".as-index-card[data-symbol=sh000001]");
  const shenzhen = page.locator(".as-index-card[data-symbol=sz399001]");
  const tracked = page.locator("#watchlist .as-brief[data-symbol=sh600519]");
  await expect(shanghai).toContainText("上证指数");
  await expect(shanghai.locator(".as-brief-price")).toHaveText("3,500.00");
  await expect(shenzhen).toContainText("深证成指");
  await expect(shenzhen.locator(".as-brief-price")).toHaveText("11,000.00");

  const query = page.getByRole("searchbox", { name: "股票代码" });
  await query.fill("600519");
  await query.press("Enter");
  await page.getByRole("button", { name: "加入自选", exact: true }).click();
  await page.locator("#watchlist-heading").click();
  await expect(tracked.locator(".as-brief-price")).toHaveText("10.00");
  await expect.poll(() => batches).toBe(2);
  await expect(page.locator("#market-refresh")).not.toHaveAttribute("aria-busy", "true");

  state = "newer";
  await page.clock.fastForward(30_001);
  await expect(tracked.locator(".as-brief-price")).toHaveText("10.25");
  await expect(tracked.locator("time")).toHaveAttribute("datetime", "2026-12-02T10:01:00+08:00");
  await expect(page.locator("#quote-price")).toHaveText("10.25");
  state = "older";
  await page.getByRole("button", { name: "刷新指数与自选" }).click();
  await expect(tracked).toContainText("未更新");
  await expect(tracked.locator(".as-brief-price")).toHaveText("10.25");
  await expect(shanghai.locator("time")).toHaveAttribute("datetime", "2026-12-02T10:01:00+08:00");

  state = "offline";
  await page.getByRole("button", { name: "刷新指数与自选" }).click();
  await expect(shenzhen).toContainText("未更新");
  await expect(shenzhen.locator(".as-brief-price")).toHaveText("11,000.00");
});

test("A-share opens the saved quote when the detail request fails and keeps it over older data", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("tarobird.a-share.watchlist.v1", JSON.stringify([{ symbol: "sh600519", name: "贵州茅台" }]));
  });
  const snapshotTime = "20261202102800";
  let detailUnavailable = true;
  await page.route("https://qt.gtimg.cn/**", route => {
    const symbol = route.request().url().split("=").at(-1);
    if (symbol === "sh600519" && detailUnavailable) return route.abort("internetdisconnected");
    const symbolQuote = (code, time, amount) => quote(time, amount, "0.23", { symbol: code, name: nameBySymbol[code] });
    const rows = symbol.includes(",") ? indexRows(snapshotTime) : [symbolQuote(symbol, indexTime, "9.00")];
    if (symbol.endsWith(",sh600519")) rows.push(symbolQuote("sh600519", snapshotTime, "10.50"));
    return route.fulfill({ contentType: "text/plain; charset=utf-8", body: rows.join("\n") });
  });
  await page.goto(artifact("a-share"));
  const search = page.getByRole("searchbox", { name: "股票代码" });
  await search.fill("000001");
  await search.press("Enter");
  await expect(page.locator("#stock-name")).toHaveText("平安银行");
  await page.locator("#watchlist-heading").click();
  const saved = page.getByRole("button", { name: /^贵州茅台.*600519/ });
  await expect(saved).toContainText("10.50");
  await saved.press("Enter");
  await expect(page.locator("#quote-status")).toContainText("600519 的上次行情");
  await expect(page.locator("#stock-name")).toHaveText("贵州茅台");
  await expect(page.locator("#quote-price")).toHaveText("10.50");

  detailUnavailable = false;
  await page.getByRole("button", { name: "刷新当前行情" }).click();
  await expect(page.locator("#quote-status")).toContainText("已保留较新的行情");
  await expect(page.locator("#quote-time")).toHaveAttribute("datetime", "2026-12-02T10:28:00+08:00");
});

// Hold an actual browser request so input edits and provider switches race a late response.
async function holdResponse(page, pattern, response) {
  let started, release;
  const requested = new Promise(resolve => { started = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(pattern, async route => {
    started();
    await gate;
    await route.fulfill(response).catch(() => {}); // Aborted requests may already be closed.
  });
  return { requested, release };
}

test("weather editing a city cancels geocoding and discards old candidates", async ({ page }) => {
  const held = await holdResponse(page, "https://geocoding-api.open-meteo.com/**", { json: { results: places } });
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: forecast }));
  await page.goto(artifact("weather"));
  const city = page.locator("#city-query");
  await city.fill("上海");
  await city.press("Enter");
  await held.requested;
  await city.fill("深圳");
  held.release();
  await expect(page.locator("#search-status")).not.toHaveAttribute("data-state", "loading");
  await expect(page.locator("#weather-result")).toBeHidden();
  await expect(page.locator("#places")).toBeHidden();
  await page.unroute("https://geocoding-api.open-meteo.com/**");
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results: [
    ...places, { ...places[0], admin1: "浙江", latitude: 29 },
  ] } }));
  await city.fill("上海");
  await city.press("Enter");
  await expect(page.locator("#places button")).toHaveCount(2);
  await city.fill("深圳");
  await expect(page.locator("#places")).toBeHidden();
  await expect(page.locator("#choose-place")).toBeHidden();
});

test("weather reselecting the same location cannot roll its forecast backwards", async ({ page }) => {
  let older = false;
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results: [
    ...places, { ...places[0], admin1: "浙江", latitude: 29 },
  ] } }));
  await page.route("https://api.open-meteo.com/**", route => {
    const data = structuredClone(forecast);
    if (older) data.current.time = "2026-12-02T13:00";
    return route.fulfill({ json: data });
  });
  await page.goto(artifact("weather"));
  await page.locator("#city-query").fill("上海");
  await page.locator("#city-query").press("Enter");
  await page.locator("#places").getByRole("button", { name: /上海市/ }).click();
  await expect(page.locator("#weather-time")).toHaveAttribute("datetime", forecast.current.time);
  older = true;
  await page.locator("#choose-place").click();
  await page.locator("#places").getByRole("button", { name: /上海市/ }).click();
  await expect(page.locator("#detail-status")).toContainText("保留较新的天气");
  await expect(page.locator("#weather-time")).toHaveAttribute("datetime", forecast.current.time);
  // Another place can legitimately have an earlier local time (including a different timezone).
  await page.locator("#choose-place").click();
  await page.locator("#places").getByRole("button", { name: /浙江/ }).click();
  await expect(page.locator("#location-name")).toContainText("浙江");
  await expect(page.locator("#weather-time")).toHaveAttribute("datetime", "2026-12-02T13:00");
});

test("A-share clearing a pending search cancels it and allows a fresh lookup", async ({ page }) => {
  await page.route("https://qt.gtimg.cn/q=sh000001,sz399001", route => route.fulfill({ contentType: "text/plain; charset=utf-8", body: indexRows(indexTime).join("\n") }));
  const held = await holdResponse(page, "https://qt.gtimg.cn/q=sh600519", {
    contentType: "text/plain; charset=utf-8", body: quote(indexTime, "10.20", "0.20"),
  });
  await page.route("https://qt.gtimg.cn/q=sz000001", route => route.fulfill({
    contentType: "text/plain; charset=utf-8", body: quote(indexTime, "12", "0.20", { symbol: "sz000001", name: "平安银行" }),
  }));
  await page.goto(artifact("a-share"));
  const input = page.locator("#stock-query");
  await input.fill("600519");
  await input.press("Enter");
  await held.requested;
  await input.fill("");
  held.release();
  await expect(page.locator("#quote-status")).not.toHaveAttribute("data-state", "loading");
  await expect(page.locator("#quote-result")).toBeHidden();
  await expect(page.locator("#refresh-button")).not.toHaveAttribute("aria-disabled", "true");
  await input.fill("000001");
  await input.press("Enter");
  await expect(page.locator("#stock-name")).toHaveText("平安银行");
});

test("calculator recovers from boundary errors and ignores a stale clipboard completion", async ({ page }, info) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => new Promise(resolve => { window.finishCopy = resolve; }) } });
  });
  await page.goto(artifact("calculator"));
  const calc = name => part(page, "calculator", name);
  await calc("expression").fill("（１２＋８）×１５％");
  await calc("expression").press("Enter");
  await expect(calc("result")).toHaveText("3");
  await calc("copy").click();
  await calc("expression").fill("1/0");
  await calc("expression").press("Enter");
  await page.evaluate(() => window.finishCopy());
  await expect(calc("status")).toContainText("除数不能为零");
  await expect(calc("copy")).toBeDisabled();
  await calc("expression").fill("1e1001");
  await calc("expression").press("Enter");
  await expect(calc("expression")).toHaveAttribute("aria-invalid", "true");
  await calc("expression").fill("0.1 + 0.2");
  await calc("expression").press("Enter");
  await expect(calc("result")).toHaveText("0.3");
  await expect(calc("expression")).toHaveAttribute("aria-invalid", "false");
  await calc("expression").fill("9999999999999999");
  await calc("expression").press("Enter");
  await verifyScreen(page, "09-calculator-boundary", info);
});

test("currency retries a failed refresh and keeps a manual conversion during a late response", async ({ page }, info) => {
  const snapshot = JSON.parse(readFileSync(new URL("../currency-converter/reference-snapshot.json", import.meta.url), "utf8"));
  const rows = Object.entries(snapshot.rates).filter(([quote]) => quote !== "EUR")
    .map(([quote, rate]) => ({ date: snapshot.date, base: "EUR", quote, rate: Number(rate) }));
  const pattern = "https://api.frankfurter.dev/**";
  await page.route(pattern, route => route.abort("internetdisconnected"));
  await page.goto(artifact("currency-converter"));
  const fx = name => part(page, "fx", name);
  await fx("refresh").click();
  await expect(fx("status")).toContainText("刷新失败");
  await page.unroute(pattern);
  const held = await holdResponse(page, pattern, { json: rows });
  await fx("refresh").click();
  await held.requested;
  await fx("manual-mode").click();
  await fx("amount").fill("0");
  await fx("manual-rate").fill("0");
  await expect(fx("manual-rate")).toHaveAttribute("aria-invalid", "true");
  await expect(fx("result")).toHaveText("—");
  await fx("manual-rate").fill("3");
  await expect(fx("result")).toContainText("0.00");
  await fx("amount").fill("999999999999999");
  held.release();
  await expect(fx("refresh")).toHaveAttribute("aria-busy", "false");
  await expect(fx("result")).toContainText("2,999,999,999,999,997.00");
  await expect(fx("as-of")).toHaveAttribute("data-state", "manual");
  expect(await fx("result").evaluate(node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)).toBe(true);
  await verifyScreen(page, "10-currency-boundary", info);
  await fx("reference-mode").click();
  await expect(fx("as-of")).toHaveAttribute("data-state", "online");
  await fx("amount").fill("-1");
  await expect(fx("amount")).toHaveAttribute("aria-invalid", "true");
  await expect(fx("copy")).toBeDisabled();
  await fx("amount").fill("100");
  await expect(fx("amount")).toHaveAttribute("aria-invalid", "false");
  await expect(fx("result")).not.toHaveText("—");
});

test("dictionary cancels old providers, preserves separate keys and retries a malformed response", async ({ page }) => {
  const dict = name => part(page, "dictionary", name);
  const held = await holdResponse(page, "https://api.deepseek.com/chat/completions", { status: 401 });
  let malformed = true;
  const keys = [];
  await page.route("https://generativelanguage.googleapis.com/**", route => {
    keys.push(route.request().headers()["x-goog-api-key"]);
    const entry = { found: true, headword: "breeze", senses: [{ definition: "微风" }] };
    return route.fulfill({ json: malformed ? {} : { candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(entry) }] } }] } });
  });
  await page.goto(artifact("dictionary"));
  await dict("provider").selectOption("deepseek");
  await dict("term").fill("moss");
  await dict("lookup").click();
  await dict("api-key").fill("test-deepseek-isolated");
  await dict("key-save").click();
  await held.requested;
  await dict("settings").locator("summary").click();
  await dict("provider").selectOption("gemini");
  held.release();
  await expect(dict("lookup")).toHaveAttribute("aria-busy", "false");
  await expect(dict("status")).toBeEmpty();
  await dict("api-key").fill("test-gemini-isolated");
  await dict("key-save").click();
  await dict("term").fill("breeze");
  await dict("lookup").click();
  await expect(dict("status")).toContainText("词条不完整");
  malformed = false;
  await dict("lookup").click();
  await expect(dict("entry")).toContainText("微风");
  expect(keys).toEqual(["test-gemini-isolated", "test-gemini-isolated"]);
  await dict("settings").locator("summary").click();
  await dict("provider").selectOption("deepseek");
  await expect(dict("key-status")).toContainText("已为本次会话设置 DeepSeek");
  await dict("key-clear").click();
  await expect(dict("key-status")).toContainText("密钥已清除");
  await dict("provider").selectOption("gemini");
  await expect(dict("key-status")).toContainText("已为本次会话设置 Gemini");
});

async function trackRequestAborts(page) {
  await page.addInitScript(() => {
    window.abortedRequests = [];
    const send = window.fetch;
    window.fetch = (url, init) => {
      init?.signal?.addEventListener("abort", () => window.abortedRequests.push(String(url)), { once: true });
      return send(url, init);
    };
  });
}

test("weather cancels an in-flight location switch and preserves the last forecast until a new one arrives", async ({ page }) => {
  await trackRequestAborts(page);
  const shenzhen = { name: "深圳", admin1: "广东", country: "中国", latitude: 22.54, longitude: 114.06 };
  await page.route("https://geocoding-api.open-meteo.com/**", route => route.fulfill({ json: { results:
    new URL(route.request().url()).searchParams.get("name") === "深圳" ? [shenzhen] : [
      ...places, { ...places[0], admin1: "浙江", latitude: 29 },
    ],
  } }));
  await page.route("https://api.open-meteo.com/**", route => route.fulfill({ json: forecast }));
  const held = await holdResponse(page, /https:\/\/api.open-meteo.com\/.*latitude=29&/, { json: forecast });
  await page.goto(artifact("weather"));
  const city = page.locator("#city-query");
  await city.fill("上海");
  await city.press("Enter");
  await page.locator("#places").getByRole("button", { name: /上海市/ }).click();
  await expect(page.locator("#location-name")).toContainText("上海市");
  await page.locator("#choose-place").click();
  await page.locator("#places").getByRole("button", { name: /浙江/ }).click();
  await held.requested;
  await city.fill("深圳");
  await expect.poll(() => page.evaluate(() => window.abortedRequests.some(url => url.includes("latitude=29&")))).toBe(true);
  await expect(page.locator("#city-home")).toBeVisible();
  await expect(page.locator("#open-recent-place")).toContainText("上海");
  await expect(page.locator("#refresh-weather")).not.toHaveAttribute("aria-disabled", "true");
  await city.press("Enter");
  await expect(page.locator("#location-name")).toContainText("深圳");
  held.release();
  await expect(page.locator("#location-name")).toContainText("深圳");
});

test("A-share keeps the latest overlapping search and recovers unavailable indices", async ({ page }) => {
  await trackRequestAborts(page);
  let offline = true;
  await page.route("https://qt.gtimg.cn/q=sh000001,sz399001", route => offline
    ? route.abort("internetdisconnected") : route.fulfill({ contentType: "text/plain; charset=utf-8", body: indexRows(indexTime).join("\n") }));
  const held = await holdResponse(page, "https://qt.gtimg.cn/q=sh600519", {
    contentType: "text/plain; charset=utf-8", body: quote(indexTime, "10.20", "0.20"),
  });
  await page.route("https://qt.gtimg.cn/q=sz000001", route => route.fulfill({
    contentType: "text/plain; charset=utf-8", body: quote(indexTime, "12", "0.20", { symbol: "sz000001", name: "平安银行" }),
  }));
  await page.goto(artifact("a-share"));
  await expect(page.locator("#market-status")).toContainText("有行情未更新");
  offline = false;
  await page.locator("#market-refresh").click();
  await expect(page.locator("#market-indices time")).toHaveCount(2);
  await expect(page.locator("#market-status")).toBeEmpty();
  const input = page.locator("#stock-query");
  await input.fill("600519");
  await input.press("Enter");
  await held.requested;
  await input.fill("000001");
  await expect.poll(() => page.evaluate(() => window.abortedRequests.some(url => url.endsWith("q=sh600519")))).toBe(true);
  await input.press("Enter");
  await expect(page.locator("#stock-name")).toHaveText("平安银行");
  held.release();
  await expect(page.locator("#stock-code")).toContainText("000001");
  await expect(page.locator("#quote-time")).toHaveAttribute("datetime", "2026-12-02T10:00:00+08:00");
});

async function paperPixel(board, x, y) {
  return await board.evaluate((canvas, position) => {
    const [r, g, b, a] = canvas.getContext("2d").getImageData(...position, 1, 1).data;
    return [r, g, b].map(value => Math.round((value * a + 255 * (255 - a)) / 255)).concat(255);
  }, [x, y]);
}

test("drawing board paints, erases, rolls back clear, and downloads an offline PNG", async ({ page, browserName }, info) => {
  const macFirefox = browserName === "firefox" && process.platform === "darwin";
  const network = [];
  page.on("request", request => { if (/^https?:/.test(request.url())) network.push(request.url()); });
  if (!macFirefox) await page.context().setOffline(true);
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const redo = page.locator("#redo");
  const undo = page.locator("#undo");
  const clear = page.locator("#clear");
  const downloadButton = page.locator("#export");
  const status = page.locator("#status");
  const white = [255, 255, 255, 255];
  const pixel = (x, y) => paperPixel(board, x, y);
  const sameInk = sample => expect(sample.every((channel, i) => Math.abs(channel - ink[i]) <= 2)).toBe(true);
  await expect(undo).toBeDisabled();
  await expect(downloadButton).toBeDisabled();
  expect(await pixel(600, 450)).toEqual(white);
  const swatch = page.locator("button[data-color]").nth(1);
  await swatch.click();
  const hue = (await swatch.getAttribute("data-color")).slice(1);
  const ink = [...hue.match(/../g).map(part => Number.parseInt(part, 16)), 255];
  await page.locator("#size").fill("32");
  await expect(page.locator("#size-value")).toContainText("32");
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  const begin = { x: box.x + box.width * 0.25, y: box.y + box.height / 2 };
  const end = { x: box.x + box.width * 0.75, y: begin.y };
  await page.mouse.move(begin.x, begin.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 10 });
  await page.mouse.up();
  await expect(swatch).toHaveAttribute("aria-pressed", "true");
  await expect(undo).toBeEnabled();
  sameInk(await pixel(600, 450));
  await page.locator("#eraser").click();
  await board.click();
  expect(await pixel(600, 450)).toEqual(white);
  await undo.click();
  sameInk(await pixel(600, 450));
  await redo.click();
  expect(await pixel(600, 450)).toEqual(white);
  await clear.click();
  await expect(status).toContainText("已清空");
  expect(await pixel(450, 450)).toEqual(white);
  await undo.click();
  sameInk(await pixel(450, 450));

  const [download] = await Promise.all([page.waitForEvent("download"), downloadButton.click()]);
  expect(download.suggestedFilename()).toBe("绘画板.png");
  const bytes = readFileSync(await download.path());
  expect(inspectImage(Uint8Array.from(bytes).buffer)).toMatchObject({ type: "image/png", width: 1200, height: 900 });
  await verifyScreen(page, "15-drawing-board", info, { audit: !macFirefox });
  expect(network).toEqual([]);
});

test("drawing board groups a keyboard stroke and restores the latest local draft", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const cursor = page.locator("#board-cursor");
  const undo = page.locator("#undo");
  const redo = page.locator("#redo");
  const status = page.locator("#status");
  const pixel = () => paperPixel(board, 610, 450);
  await board.focus();
  await expect(board).toBeFocused();
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Shift");
  await expect(cursor).toBeVisible();
  const ink = await pixel();
  expect(ink).not.toEqual([255, 255, 255, 255]);
  await page.keyboard.press("Control+z");
  expect(await pixel()).toEqual([255, 255, 255, 255]);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await page.keyboard.press("Control+Shift+z");
  expect(await pixel()).toEqual(ink);
  await expect(undo).toBeEnabled();
  // Leaving before the debounce completes still preserves the current work.
  await page.reload();
  await expect(status).toContainText("已恢复");
  expect(await pixel()).toEqual(ink);
  await expect(undo).toBeDisabled();
  await page.locator("#clear").click();
  await expect(page.locator("#export")).toBeDisabled();
  await page.reload();
  expect(await pixel()).toEqual([255, 255, 255, 255]);
  await expect(page.locator("#export")).toBeDisabled();

  const brushSize = page.locator("#size");
  await brushSize.focus();
  await brushSize.press("ArrowRight");
  await board.click();
  await expect(board).toBeFocused();
  await expect(undo).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
});

test("drawing board accepts touch without scrolling the page", async ({ browser, browserName }, info) => {
  test.skip(browserName === "firefox", "Playwright touch emulation requires Chromium or WebKit");
  const context = await browser.newContext({
    viewport: { ...info.project.use.viewport, height: 440 },
    colorScheme: info.project.use.colorScheme,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await page.goto(artifact("drawing-board"));
    const board = page.locator("#board");
    await expect(board).toHaveCSS("touch-action", "none");
    // Test taps using the same input driver before sending a Chromium drag through CDP.
    await board.tap();
    const undo = page.locator("#undo");
    const redo = page.locator("#redo");
    await expect(undo).toBeEnabled();
    await undo.tap();
    await expect(redo).toBeEnabled();
    if (browserName === "chromium") {
      await board.scrollIntoViewIfNeeded();
      const box = await board.boundingBox();
      const x = Math.round(box.x + box.width / 2);
      const y = Math.round(box.y + box.height / 3);
      const touch = await context.newCDPSession(page);
      const startScroll = await page.evaluate(() => window.scrollY);
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x, y: y + Math.round(box.height / 3) }],
      });
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      expect(await page.evaluate(() => window.scrollY)).toBe(startScroll);
      await expect(undo).toBeEnabled();
      await expect(redo).toBeDisabled();
      expect(await board.evaluate(canvas => {
        const stroke = canvas.getContext("2d").getImageData(590, 449, 20, 1).data;
        return stroke.some((sample, i) => i % 4 === 0 && sample < 150 && stroke[i + 3] > 80);
      })).toBe(true);
    }
  } finally {
    await context.close();
  }
});

test("drawing board keeps a stationary click at its target after scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 320 });
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const undo = page.locator("#undo");
  await board.click();
  await expect(undo).toBeEnabled();
  await page.locator("#clear").click();
  await expect(page.locator("#status")).toContainText("已清空");
  await board.evaluate(canvas => {
    const box = canvas.getBoundingClientRect();
    window.scrollTo(0, window.scrollY + box.top + box.height * 0.7);
  });
  const box = await board.boundingBox();
  const x = box.x + box.width / 2;
  const y = box.y + box.height * 0.9;
  expect(y).toBeGreaterThan(0);
  expect(y).toBeLessThan(320);
  await page.mouse.click(x, y);
  await expect(undo).toBeEnabled();

  const drawnRows = await board.evaluate(canvas => {
    const width = 20;
    const pixels = canvas.getContext("2d").getImageData(canvas.width / 2 - width / 2, 0, width, canvas.height).data;
    const rows = [];
    for (let y = 0; y < canvas.height; y++) {
      const row = pixels.subarray(y * width * 4, (y + 1) * width * 4);
      if (row.some((color, channel) => channel % 4 === 0 && color < 230 && row[channel + 3] > 80)) rows.push(y);
    }
    return rows;
  });
  expect(drawnRows.length).toBeGreaterThan(0);
  expect(drawnRows.length).toBeLessThanOrEqual(8);
  expect(drawnRows[0]).toBeGreaterThan(800);
  expect(drawnRows.at(-1)).toBeLessThan(820);
});

test("drawing board brush textures and alpha survive undo and redo", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  expect(await page.locator("button[data-color]").count()).toBeGreaterThanOrEqual(24);
  const mark = async (tool, y) => {
    await page.locator('button[data-tool="' + tool + '"]').click();
    await page.locator("#size").fill("38");
    await board.scrollIntoViewIfNeeded();
    const box = await board.boundingBox();
    const cy = box.y + y * box.height;
    await page.mouse.move(box.x + box.width * .2, cy);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .8, cy, { steps: 30 });
    await page.mouse.up();
  };
  await mark("pen", .2);
  await mark("pencil", .4);
  await mark("marker", .6);
  await mark("watercolor", .8);

  const ink = await board.evaluate(canvas => {
    const context = canvas.getContext("2d");
    return [.2, .4, .6, .8].map(y => {
      const alpha = Array.from(context.getImageData(450, y * 900 - 10, 150, 20).data).filter((_, index) => index % 4 === 3);
      return { max: Math.max(...alpha), levels: new Set(alpha).size };
    });
  });
  expect(ink[0]).toEqual({ max: 255, levels: 1 });
  expect(ink[1].levels).toBeGreaterThan(12);
  expect(ink[2].max).toBeGreaterThan(75);
  expect(ink[2].max).toBeLessThan(100);
  expect(ink[3].levels).toBeGreaterThan(12);
  expect(ink[3].max).toBeLessThan(190);
  const before = await board.evaluate(canvas => Array.from(canvas.getContext("2d").getImageData(600, 710, 1, 20).data));
  await page.locator("#undo").click();
  expect(await paperPixel(board, 600, 720)).toEqual([255, 255, 255, 255]);
  await page.locator("#redo").click();
  const after = await board.evaluate(canvas => Array.from(canvas.getContext("2d").getImageData(600, 710, 1, 20).data));
  expect(after).toEqual(before);
  await expect(page.locator("#recent-colors button")).toHaveCount(1);
});

test("drawing board duplicates a layer independently and keeps its thumbnail and undo history", async ({ page }, info) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const layers = page.locator("#layers li");
  const duplicate = page.locator("#layer-duplicate");
  const preview = layers.first().locator("canvas");
  await page.locator("#image-file").setInputFiles({
    name: "底图.png", mimeType: "image/png", buffer: Buffer.from(await transparentImage(page), "base64"),
  });
  await expect(layers).toHaveCount(2);
  await board.press("Space");
  await duplicate.click();
  await expect(layers).toHaveCount(3);
  await expect(layers.first()).toContainText("底图 副本");
  await expect(page.locator("#layer-count")).toHaveText("3 / 6");
  expect(await paperPixel(preview, 16, 12)).toEqual([9, 102, 106, 255]);
  await page.locator("#clear").click();
  expect(await preview.evaluate(el => el.getContext("2d").getImageData(16, 12, 1, 1).data[3])).toBe(0);
  expect(await paperPixel(board, 240, 180)).toEqual([9, 102, 106, 255]);
  await page.locator("#undo").click();
  expect(await paperPixel(preview, 16, 12)).toEqual([9, 102, 106, 255]);
  await verifyScreen(page, "24-drawing-layers", info);
  await page.locator("#undo").click();
  await expect(layers).toHaveCount(2);
  await page.locator("#redo").click();
  await page.reload();
  await expect(layers).toHaveCount(3);
  await expect(layers.first()).toContainText("底图 副本");
  await page.locator("#clear").click();
  expect(await paperPixel(board, 240, 180)).toEqual([9, 102, 106, 255]);
  for (let i = 0; i < 3; i++) await duplicate.click();
  await expect(duplicate).toBeDisabled();
  await expect(page.locator("#layer-add")).toBeDisabled();
});

test("drawing board keeps editable layers when reopening a saved project", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const image = { name: "示例图.png", mimeType: "image/png", buffer: Buffer.from(await transparentImage(page), "base64") };
  await page.locator("#image-file").setInputFiles(image);
  await expect(page.locator("#status")).toContainText("已导入");
  expect(await paperPixel(board, 500, 300)).toEqual([9, 102, 106, 255]);

  await page.locator("#layer-add").click();
  await page.locator("#layer-name").fill("标签");
  await page.locator("#layer-name").press("Enter");
  const top = page.locator("#layers li").first();
  await expect(top).toContainText("标签");

  const rectangle = page.locator('button[data-tool="rectangle"]');
  await rectangle.click();
  await page.locator("#fill").check();
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  await page.mouse.move(box.x + box.width * .35, box.y + box.height * .23);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .58, box.y + box.height * .4, { steps: 6 });
  await page.mouse.up();
  const shapePixel = await paperPixel(board, 500, 300);
  expect(shapePixel).not.toEqual([9, 102, 106, 255]);

  await top.locator("[data-action=visibility]").click();
  expect(await paperPixel(board, 500, 300)).toEqual([9, 102, 106, 255]);
  await top.locator("[data-action=visibility]").click();
  expect(await paperPixel(board, 500, 300)).toEqual(shapePixel);
  await page.locator("#layer-lower").click();
  expect(await paperPixel(board, 500, 300)).toEqual([9, 102, 106, 255]);
  await page.locator("#layer-raise").click();
  expect(await paperPixel(board, 500, 300)).toEqual(shapePixel);

  const [projectFile] = await Promise.all([
    page.waitForEvent("download", { timeout: 8000 }),
    page.locator("#save-project").click(),
  ]);
  expect(projectFile.suggestedFilename()).toBe("绘画板.tarodraw");
  const data = readFileSync(await projectFile.path());
  const saved = JSON.parse(data);
  expect(saved.layers[2]).toMatchObject({ name: "标签", actions: [{ tool: "rectangle", fill: true }] });
  await page.locator("#transparent").check();
  await page.locator("#layer-remove").click();
  expect(await paperPixel(board, 500, 300)).toEqual([9, 102, 106, 255]);
  await page.locator("#project-file").setInputFiles({ name: "saved.tarodraw", mimeType: "application/octet-stream", buffer: data });
  await expect(page.locator("#status")).toContainText("已打开工程");
  await expect(top).toContainText("标签");
  expect(await paperPixel(board, 500, 300)).toEqual(shapePixel);
  await expect(page.locator("#transparent")).not.toBeChecked();
  await page.locator("#undo").click();
  expect(await paperPixel(board, 500, 300)).toEqual([9, 102, 106, 255]);
  await expect(page.locator("#transparent")).toBeChecked();
  await page.locator("#redo").click();
  expect(await paperPixel(board, 500, 300)).toEqual(shapePixel);
  await expect(page.locator("#transparent")).not.toBeChecked();
  await page.locator("#project-file").setInputFiles({
    name: "invalid.tarodraw", mimeType: "application/octet-stream", buffer: Buffer.from('{"format":"tarobird-drawing"}'),
  });
  await expect(page.locator("#status")).toContainText("无法打开");
  expect(await paperPixel(board, 500, 300)).toEqual(shapePixel);

  await page.locator('button[data-tool="text"]').click();
  await page.locator("#text-value").fill("山水");
  await board.click({ position: { x: 14, y: 14 } });
  await page.locator("#transparent").check();
  const [png] = await Promise.all([page.waitForEvent("download"), page.locator("#export").click()]);
  const pngData = Uint8Array.from(readFileSync(await png.path()));
  expect(inspectImage(pngData.buffer)).toMatchObject({ type: "image/png", width: 1200, height: 900 });
  expect(await board.evaluate(async (canvas, bytes) => {
    const decoded = await createImageBitmap(new Blob([Uint8Array.from(bytes)], { type: "image/png" }));
    const probe = document.createElement("canvas");
    probe.width = canvas.width;
    probe.height = canvas.height;
    const context = probe.getContext("2d");
    context.drawImage(decoded, 0, 0);
    decoded.close();
    return context.getImageData(1199, 899, 1, 1).data[3];
  }, Array.from(pngData))).toBe(0);
});

test("drawing board preserves fresh ink if a pending file read is interrupted", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const undo = page.locator("#undo");
  await page.evaluate(() => {
    const read = Blob.prototype.text;
    Blob.prototype.text = function () {
      return this instanceof File ? new Promise(() => {}) : read.call(this);
    };
  });

  await board.focus();
  await page.keyboard.press("Space");
  await expect(undo).toBeEnabled();
  const ink = await paperPixel(board, 600, 450);
  expect(ink).not.toEqual([255, 255, 255, 255]);
  await page.locator("#project-file").setInputFiles({
    name: "delayed.tarodraw", mimeType: "application/octet-stream", buffer: Buffer.from("{}"),
  });
  await expect(page.locator("#status")).toContainText("正在打开工程");
  await page.reload();
  await expect(page.locator("#status")).toContainText("已恢复");
  expect(await paperPixel(board, 600, 450)).toEqual(ink);
});

test("drawing board shows when automatic draft saving fails until it works again", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  const board = page.locator("#board");
  const warning = page.locator("#draft-status");
  await page.evaluate(() => {
    const store = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, data) {
      if (key === "tarobird.drawing-board.project.v1") throw new DOMException("Draft storage is full", "QuotaExceededError");
      store.call(this, key, data);
    };
    window.addEventListener("restore-test-storage", () => { Storage.prototype.setItem = store; }, { once: true });
  });

  await board.click();
  await expect(warning).toHaveText("本机草稿未更新，请保存工程。");
  await board.click();
  await expect(warning).toHaveText("本机草稿未更新，请保存工程。");
  await page.evaluate(() => window.dispatchEvent(new Event("restore-test-storage")));
  await board.click();
  await expect(warning).toBeEmpty();
  await page.reload();
  await expect(page.locator("#status")).toContainText("已恢复");
});

test("drawing board keeps a Shift-constrained line at 45 degrees against the paper edge", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  await page.locator('[data-tool="line"]').click();
  const board = page.locator("#board");
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  const x = paperX => box.x + box.width * paperX / 1200;
  const y = paperY => box.y + box.height * paperY / 900;
  await page.mouse.move(x(1100), y(400));
  await page.keyboard.down("Shift");
  await page.mouse.down();
  await page.mouse.move(x(1190), y(550), { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up("Shift");
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator("#save-project").click()]);
  const { layers: [{ actions: [{ points: [start, end] }] }] } = JSON.parse(readFileSync(await file.path()));
  expect(end.x).toBe(1200);
  expect(end.x - start.x).toBeCloseTo(end.y - start.y, 5);
});

test("drawing board keeps the shortcuts toggle compact with help expanded", async ({ page }, info) => {
  await page.setViewportSize({ width: 280, height: 440 });
  await page.goto(artifact("drawing-board"));
  const summary = page.locator(".help-toggle");
  await summary.click();
  await expect(page.locator(".shortcut-list")).toBeVisible();
  expect((await summary.boundingBox()).height).toBeLessThanOrEqual(44);
  await verifyScreen(page, "26-drawing-shortcuts", info);
});

test("drawing board keeps long layer names and visibility controls inside a narrow view", async ({ page }) => {
  await page.setViewportSize({ width: 280, height: 440 });
  await page.goto(artifact("drawing-board"));
  await page.locator("#layer-add").click();
  const name = "ABCDEFGHIJKLMNOPQRSTUVWX";
  await page.locator("#layer-name").fill(name);
  await page.locator("#layer-name").press("Enter");
  const visibility = page.getByRole("button", { name: "隐藏 " + name });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(280);
  const box = await visibility.boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(280);
  await visibility.click();
  await expect(page.getByRole("button", { name: "显示 " + name })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(280);
});

test("drawing board keeps a previous PNG draft as an editable background layer", async ({ page }) => {
  await page.goto(artifact("drawing-board"));
  await page.evaluate(() => {
    const source = document.createElement("canvas");
    source.width = 1200;
    source.height = 900;
    const context = source.getContext("2d");
    context.fillStyle = "#085e65";
    context.fillRect(0, 0, 1200, 900);
    localStorage.setItem("tarobird.drawing-board.draft.v1", source.toDataURL());
  });
  await page.reload();
  await expect(page.locator("#status")).toContainText("已恢复");
  await expect(page.locator("#layers li")).toHaveCount(2);
  await expect(page.locator("#layers li").last()).toContainText("原草稿");
  await expect(page.locator("#clear")).toBeDisabled();
  expect(await paperPixel(page.locator("#board"), 600, 450)).toEqual([8, 94, 101, 255]);
});
