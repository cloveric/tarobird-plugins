import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, encodeImage, fitDimensions, inspectImage, supportedDimensions } from "./image-compression.mjs";

const bmpHeaderSize = 54;

function bmpInfo(view) {
  if (view.byteLength < 26) return null;
  const dibSize = view.getUint32(14, true);
  const start = view.getUint32(10, true);
  if (start < 14 + dibSize || start >= view.byteLength) return null;
  // BITMAPCOREHEADER stores 16-bit dimensions and places planes at byte 22.
  if (dibSize === 12) {
    if (view.getUint16(22, true) !== 1) return null;
    return { type: "image/bmp", width: view.getUint16(18, true), height: view.getUint16(20, true) };
  }
  if (dibSize < 40 || view.getUint16(26, true) !== 1) return null;
  return { type: "image/bmp", width: view.getInt32(18, true), height: Math.abs(view.getInt32(22, true)) };
}

function skipGifBlocks(view, at) {
  while (at < view.byteLength) {
    const size = view.getUint8(at++);
    if (!size) return at;
    at += size;
  }
  return view.byteLength;
}

function gifTableSize(flags) {
  return flags & 128 ? 3 * (2 << (flags & 7)) : 0;
}

function gifInfo(view) {
  if (view.byteLength < 13 || ![0x3761, 0x3961].includes(view.getUint16(4))) return null;
  const width = view.getUint16(6, true);
  const height = view.getUint16(8, true);
  const info = { type: "image/gif", width, height };
  let frames = 0;
  for (let at = 13 + gifTableSize(view.getUint8(10)); at < view.byteLength;) {
    const marker = view.getUint8(at++);
    if (marker === 0x3b) return frames === 1 ? info : null;
    if (marker === 0x21) {
      at = skipGifBlocks(view, at + 1);
      continue;
    }
    if (marker !== 0x2c || at + 9 >= view.byteLength) return null;
    const frameWidth = view.getUint16(at + 4, true);
    const frameHeight = view.getUint16(at + 6, true);
    if (!frameWidth || !frameHeight || view.getUint16(at, true) + frameWidth > width
      || view.getUint16(at + 2, true) + frameHeight > height) return null;
    if (++frames > 1) return { ...info, animated: true };
    at = skipGifBlocks(view, at + 10 + gifTableSize(view.getUint8(at + 8)));
  }
  return null;
}

export function inspectConversionImage(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength >= 2 && view.getUint16(0) === 0x424d) return bmpInfo(view);
  if (view.byteLength >= 4 && view.getUint32(0) === 0x47494638) return gifInfo(view);
  return inspectImage(buffer);
}

export function resizeImage(width, height, { mode, value, targetWidth, targetHeight }) {
  if (mode === "original") return { width, height };
  if (mode === "edge") {
    return Number.isInteger(value) && value >= 1 && value <= MAX_IMAGE_EDGE ? fitDimensions(width, height, value) : null;
  }
  if (mode === "percent") {
    if (!Number.isInteger(value) || value < 1 || value > 200) return null;
    targetWidth = Math.max(1, Math.round(width * value / 100));
    targetHeight = Math.max(1, Math.round(height * value / 100));
  }
  return supportedDimensions(targetWidth, targetHeight) ? { width: targetWidth, height: targetHeight } : null;
}

function bmpStride(width) {
  return Math.ceil(width * 3 / 4) * 4;
}

export function bmpFileSize(width, height) {
  return bmpHeaderSize + bmpStride(width) * height;
}

export function packBMP(width, height, rgba) {
  const stride = bmpStride(width);
  const size = bmpFileSize(width, height);
  if (!supportedDimensions(width, height) || size > MAX_IMAGE_BYTES || rgba.length !== 4 * width * height) {
    throw new RangeError("Unsupported BMP size");
  }
  const bytes = new Uint8Array(size);
  const header = new DataView(bytes.buffer);
  header.setUint16(0, 0x424d);
  header.setUint32(2, size, true);
  header.setUint32(10, bmpHeaderSize, true);
  header.setUint32(14, 40, true);
  header.setInt32(18, width, true);
  header.setInt32(22, height, true);
  header.setUint16(26, 1, true);
  header.setUint16(28, 24, true);
  header.setUint32(34, stride * height, true);
  for (let row = 0; row < height; row++) {
    let from = row * width * 4;
    let to = bmpHeaderSize + (height - 1 - row) * stride;
    for (let column = 0; column < width; column++) {
      bytes[to++] = rgba[from + 2];
      bytes[to++] = rgba[from + 1];
      bytes[to++] = rgba[from];
      from += 4;
    }
  }
  return bytes;
}

export function encodeConversion(image, task) {
  if (task.type !== "image/bmp") return encodeImage(image, task);
  const { width, height } = task;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
    const bytes = packBMP(width, height, context.getImageData(0, 0, width, height).data);
    return new Blob([bytes], { type: task.type });
  } finally {
    canvas.width = canvas.height = 1;
  }
}
