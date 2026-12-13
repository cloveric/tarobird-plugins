export const MAX_IMAGE_BYTES = 32 * 1024 ** 2;
export const MAX_IMAGE_EDGE = 8192;
export const MAX_IMAGE_PIXELS = 32_000_000;
export const IMAGE_FORMATS = {
  "image/webp": { label: "WebP", extension: "webp", lossy: true },
  "image/jpeg": { label: "JPEG", extension: "jpg", lossy: true },
  "image/png": { label: "PNG", extension: "png", lossy: false },
  "image/bmp": { label: "BMP", extension: "bmp", lossy: false },
};

function pngInfo(view) {
  if (view.byteLength < 33 || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) return null;
  const info = { type: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  for (let at = 8; at + 12 <= view.byteLength;) {
    const end = at + view.getUint32(at) + 12;
    if (end > view.byteLength) return null;
    const chunk = view.getUint32(at + 4);
    if (chunk === 0x6163544c) return { ...info, animated: true }; // acTL
    if (chunk === 0x49444154) return info; // IDAT
    at = end;
  }
  return null;
}

function jpegInfo(view) {
  for (let at = 2; at + 4 < view.byteLength;) {
    if (view.getUint8(at++) !== 0xff) return null;
    while (at < view.byteLength && view.getUint8(at) === 0xff) at++;
    if (at + 3 > view.byteLength) return null;
    const marker = view.getUint8(at++);
    if (marker === 0xda || marker === 0xd9) return null;
    const length = view.getUint16(at);
    if (length < 2 || at + length > view.byteLength) return null;
    const frame = marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
    if (frame && length >= 8) {
      return { type: "image/jpeg", width: view.getUint16(at + 5), height: view.getUint16(at + 3) };
    }
    at += length;
  }
  return null;
}

function webpInfo(view) {
  if (view.byteLength < 25) return null;
  const chunk = view.getUint32(12);
  const size = view.getUint32(16, true);
  if (20 + size > view.byteLength) return null;
  const type = "image/webp";
  if (chunk === 0x56503858 && size >= 10) { // VP8X
    const dimension = offset => 1 + view.getUint16(offset, true) + (view.getUint8(offset + 2) << 16);
    return { type, width: dimension(24), height: dimension(27), animated: Boolean(view.getUint8(20) & 2) };
  }
  if (chunk === 0x5650384c && size >= 5 && view.getUint8(20) === 0x2f) { // VP8L
    const dimensions = view.getUint32(21, true);
    return { type, width: (dimensions & 0x3fff) + 1, height: ((dimensions >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 0x56503820 && size >= 10 && view.getUint8(23) === 0x9d && view.getUint16(24) === 0x012a) { // VP8
    return { type, width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  }
  return null;
}

export function inspectImage(buffer) {
  const view = new DataView(buffer);
  if (view.byteLength >= 8 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) return pngInfo(view);
  if (view.byteLength >= 2 && view.getUint16(0) === 0xffd8) return jpegInfo(view);
  if (view.byteLength >= 12 && view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) return webpInfo(view);
  return null;
}

export function supportedDimensions(width, height) {
  return Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0
    && Math.max(width, height) <= MAX_IMAGE_EDGE && width * height <= MAX_IMAGE_PIXELS;
}

export function fitDimensions(width, height, edge) {
  const scale = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function outputFilename(name, type) {
  const base = name.replace(/\.[^.]+$/, "").replace(/[\p{Cc}\p{Bidi_Control}<>:"/\\|?*]/gu, "_").trim().replace(/^[. ]+|[. ]+$/g, "");
  const suffix = "-compressed." + IMAGE_FORMATS[type].extension;
  // The host counts UTF-16 units. Keep whole characters and the extension.
  let stem = "";
  for (const char of Array.from(base).slice(0, 100)) {
    if (stem.length + char.length + suffix.length > 200) break;
    stem += char;
  }
  return (stem || "image") + suffix;
}

export async function encodeImage(image, { width, height, type, quality }) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) return null;
    if (type === "image/jpeg") {
      context.fillStyle = "#fff";
      context.fillRect(0, 0, width, height);
    }
    context.imageSmoothingQuality = "high";
    context.drawImage(image, 0, 0, width, height);
    return await new Promise(resolve => canvas.toBlob(resolve, type, quality / 100));
  } finally {
    canvas.width = 1;
    canvas.height = 1;
  }
}
