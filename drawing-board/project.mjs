import { inspectImage, supportedDimensions, MAX_IMAGE_BYTES } from "../image-compressor/image-compression.mjs";
import { boardWidth, boardHeight, layerLimit, brushes, shapes, paperCanvas } from "./drawing.mjs";

export const projectBytes = 36 * 1024 ** 2;
const colorPattern = /^#[a-f0-9]{6}$/i;
const pngData = "data:image/png;base64,";
const bounded = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const check = condition => { if (!condition) throw new Error("Invalid drawing file"); };

async function imageFromData(data) {
  check(typeof data === "string" && data.startsWith(pngData) && data.length <= 6_500_000);
  const bytes = Uint8Array.from(atob(data.slice(pngData.length)), char => char.charCodeAt(0));
  const info = inspectImage(bytes.buffer);
  check(info?.type === "image/png" && info.width === boardWidth && info.height === boardHeight && !info.animated);
  const bitmap = await createImageBitmap(new Blob([bytes], { type: info.type }));
  return { bitmap, data };
}

export async function normalizeImage(file) {
  check(file.size <= MAX_IMAGE_BYTES);
  const data = await file.arrayBuffer();
  const info = inspectImage(data);
  check(info && !info.animated && supportedDimensions(info.width, info.height));
  const bitmap = await createImageBitmap(new Blob([data], { type: info.type }));
  try {
    const canvas = paperCanvas();
    const context = canvas.getContext("2d");
    const scale = Math.min(boardWidth / bitmap.width, boardHeight / bitmap.height);
    const width = bitmap.width * scale;
    const height = bitmap.height * scale;
    context.imageSmoothingQuality = "high";
    context.drawImage(bitmap, (boardWidth - width) / 2, (boardHeight - height) / 2, width, height);
    return { bitmap: canvas, data: canvas.toDataURL("image/png") };
  } finally {
    bitmap.close();
  }
}

function readAction(action) {
  const { tool, color, size, opacity, points } = action;
  const brush = brushes.includes(tool);
  const shape = shapes.includes(tool);
  check(brush || shape || tool === "text");
  check(typeof color === "string" && colorPattern.test(color) && bounded(size, 2, 64) && bounded(opacity, .1, 1));
  check(Array.isArray(points) && points.length >= 1
    && (shape ? points.length === 2 : brush ? points.length <= 40_000 : points.length === 1));
  const clean = points.map(({ x, y, p }) => {
    check(bounded(x, brush ? -boardWidth : 0, brush ? boardWidth * 2 : boardWidth)
      && bounded(y, brush ? -boardHeight : 0, brush ? boardHeight * 2 : boardHeight)
      && bounded(p, .2, 1));
    return { x, y, p };
  });
  const text = tool === "text" ? action.text : "";
  check(typeof text === "string" && text.length <= 200);
  return { tool, color, size, opacity, points: clean, fill: action.fill === true, text };
}

export function packProject(state, transparent) {
  return JSON.stringify({
    format: "tarobird-drawing",
    version: 1,
    width: boardWidth,
    height: boardHeight,
    active: state.active,
    transparent,
    layers: state.layers.map(layer => ({ ...layer, image: layer.image?.data ?? null })),
  });
}

export async function unpackProject(text) {
  check(typeof text === "string" && text.length <= projectBytes);
  const data = JSON.parse(text);
  check(data?.format === "tarobird-drawing" && data.version === 1
    && data.width === boardWidth && data.height === boardHeight
    && Array.isArray(data.layers) && data.layers.length >= 1 && data.layers.length <= layerLimit);
  const ids = new Set();
  let pointCount = 0;
  const layers = [];
  for (const layer of data.layers) {
    const { id, name, visible, image, actions } = layer;
    check(typeof id === "string" && /^layer-\d{1,10}$/.test(id) && !ids.has(id));
    check(typeof name === "string" && name.trim() && name.length <= 24 && typeof visible === "boolean");
    check(Array.isArray(actions));
    const clean = actions.map(action => {
      const converted = readAction(action);
      pointCount += converted.points.length;
      check(pointCount <= 300_000);
      return converted;
    });
    ids.add(id);
    layers.push({ id, name, visible, actions: clean, image: image === null ? null : await imageFromData(image) });
  }
  check(ids.has(data.active));
  return { state: { active: data.active, layers }, transparent: data.transparent === true };
}

export async function migrateDraft(data) {
  const image = await imageFromData(data);
  return {
    state: {
      active: "layer-2",
      layers: [
        { id: "layer-1", name: "原草稿", visible: true, image, actions: [] },
        { id: "layer-2", name: "图层 2", visible: true, image: null, actions: [] },
      ],
    },
    transparent: false,
  };
}
