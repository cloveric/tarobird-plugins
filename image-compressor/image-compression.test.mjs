import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fitDimensions, inspectImage, outputFilename, supportedDimensions } from "./image-compression.mjs";
import { bmpFileSize, inspectConversionImage, packBMP, resizeImage } from "./conversion.mjs";

test("fits the longest edge, preserves orientation, and never upscales", () => {
  assert.deepEqual(fitDimensions(4032, 3024, 1280), { width: 1280, height: 960 });
  assert.deepEqual(fitDimensions(3024, 4032, 1280), { width: 960, height: 1280 });
  assert.deepEqual(fitDimensions(24, 45, 120), { width: 24, height: 45 });
  assert.deepEqual(fitDimensions(1, 8192, 1), { width: 1, height: 1 });
  assert.equal(supportedDimensions(8192, 8192), false);
  assert.equal(supportedDimensions(320, 9000), false);
});

test("rejects truncated headers and identifies animation before decoding", () => {
  assert.equal(inspectImage(new Uint8Array([0xff, 0xd8, 0xff]).buffer), null);
  const png = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 64, 0, 0, 0, 32, 8, 6, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 8, 97, 99, 84, 76, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
  assert.deepEqual(inspectImage(png.buffer), { type: "image/png", width: 64, height: 32, animated: true });
  const webp = new Uint8Array([
    82, 73, 70, 70, 22, 0, 0, 0, 87, 69, 66, 80,
    86, 80, 56, 88, 10, 0, 0, 0, 2, 0, 0, 0, 63, 0, 0, 31, 0, 0,
  ]);
  assert.deepEqual(inspectImage(webp.buffer), { type: "image/webp", width: 64, height: 32, animated: true });
});

test("names downloads with the actual output extension", () => {
  assert.equal(outputFilename("截图 12.02.png", "image/jpeg"), "截图 12.02-compressed.jpg");
  assert.equal(outputFilename("bad:angle?.jpg", "image/webp"), "bad_angle_-compressed.webp");
  assert.equal(outputFilename(".jpg", "image/png"), "image-compressed.png");
  const longName = outputFilename("🌲".repeat(100) + ".png", "image/webp");
  assert.equal(longName.length <= 200, true);
  assert.match(longName, /^(?:🌲)+-compressed\.webp$/u);
  assert.equal(outputFilename("图像.gif", "image/bmp"), "图像-compressed.bmp");
});

test("resizes by percentage or explicit dimensions within the output limits", () => {
  assert.deepEqual(resizeImage(1200, 800, { mode: "percent", value: 125 }), { width: 1500, height: 1000 });
  assert.deepEqual(resizeImage(77, 1, { mode: "percent", value: 1 }), { width: 1, height: 1 });
  assert.equal(resizeImage(4000, 4000, { mode: "percent", value: 200 }), null);
  assert.equal(resizeImage(100, 100, { mode: "percent", value: 12.5 }), null);
  assert.deepEqual(resizeImage(1200, 800, { mode: "exact", targetWidth: 96, targetHeight: 96 }), { width: 96, height: 96 });
});

test("recognizes single-frame GIFs and rejects truncated or multi-frame files", () => {
  const gif = Uint8Array.from(Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64"));
  assert.deepEqual(inspectConversionImage(gif.buffer), { type: "image/gif", width: 1, height: 1 });
  const secondFrame = gif.slice(gif.indexOf(44), -1);
  const animated = new Uint8Array([...gif.slice(0, -1), ...secondFrame, 59]);
  assert.equal(inspectConversionImage(animated.buffer).animated, true);
  assert.equal(inspectConversionImage(gif.slice(0, -2).buffer), null);
});

test("packs 24-bit BMP in bottom-up BGR rows with alignment padding", () => {
  const bytes = packBMP(1, 2, Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 255));
  assert.equal(bytes.length, bmpFileSize(1, 2));
  assert.deepEqual(inspectConversionImage(bytes.buffer), { type: "image/bmp", width: 1, height: 2 });
  assert.deepEqual([...bytes.slice(54)], [255, 0, 0, 0, 0, 0, 255, 0]);
  assert.throws(() => packBMP(8192, 8192, new Uint8Array(0)), RangeError);
});

test("recognizes core-header BMPs without reading past truncated headers", () => {
  for (const name of ["core-rgb.bmp", "core-palette.bmp"]) {
    const bytes = Uint8Array.from(readFileSync(new URL("../tests/fixtures/" + name, import.meta.url)));
    assert.deepEqual(inspectConversionImage(bytes.buffer), { type: "image/bmp", width: 3, height: 2 });
    for (let length = 0; length <= 26; length++) {
      assert.equal(inspectConversionImage(bytes.slice(0, length).buffer), null);
    }
    const invalid = bytes.slice();
    new DataView(invalid.buffer).setUint16(22, 2, true);
    assert.equal(inspectConversionImage(invalid.buffer), null);
    invalid.set(bytes);
    new DataView(invalid.buffer).setUint32(10, 25, true);
    assert.equal(inspectConversionImage(invalid.buffer), null);
  }
});
