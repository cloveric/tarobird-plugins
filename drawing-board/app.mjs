import { Drawing, boardWidth, boardHeight } from "./drawing.mjs";

const board = document.querySelector("#board");
const pen = document.querySelector("#pen");
const eraser = document.querySelector("#eraser");
const color = document.querySelector("#color");
const customColor = color.closest("label");
const size = document.querySelector("#size");
const sizeValue = document.querySelector("#size-value");
const undo = document.querySelector("#undo");
const redo = document.querySelector("#redo");
const clear = document.querySelector("#clear");
const exportImage = document.querySelector("#export");
const status = document.querySelector("#status");
const cursor = document.querySelector("#board-cursor");
const swatches = [...document.querySelectorAll("button[data-color]")];
const localDraft = "tarobird.drawing-board.draft.v1";
const pngPrefix = "data:image/png;base64,";
const draftSizeLimit = 4_000_000;
const keyboardStep = 10;
const moves = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
};

let drawing;
let tool = "pen";
const toolSizes = { pen: size.value, eraser: "20" };
let ready = false;
let activePointer = null;
let stroke = null;
let keyboardPoint = { x: boardWidth / 2, y: boardHeight / 2 };
let draftDirty = false;
let draftTimer;

function say(message, state = "notice") {
  status.dataset.state = state;
  status.textContent = message;
}

function updateButtons() {
  undo.disabled = !ready || !drawing.past.length;
  redo.disabled = !ready || !drawing.future.length;
  clear.disabled = !ready || !drawing.hasInk;
  exportImage.disabled = !ready || !drawing.hasInk;
}

function selectTool(value) {
  tool = value;
  size.value = toolSizes[tool];
  updateSize();
  pen.setAttribute("aria-pressed", String(tool === "pen"));
  eraser.setAttribute("aria-pressed", String(tool === "eraser"));
}

function updateColor() {
  let preset = false;
  for (const swatch of swatches) {
    const selected = swatch.dataset.color === color.value;
    swatch.setAttribute("aria-pressed", String(selected));
    preset ||= selected;
  }
  customColor.dataset.active = String(!preset);
}

function updateSize() {
  sizeValue.textContent = size.value + " px";
  size.setAttribute("aria-valuetext", size.value + " 像素");
}

function beginStroke(point) {
  stroke = {
    kind: "stroke",
    color: tool === "pen" ? color.value : "#ffffff",
    size: size.valueAsNumber,
    points: [],
    hasInk: tool === "pen" || drawing.hasInk,
  };
  drawing.extend(stroke, point);
}

function finishStroke(clearStatus = true) {
  if (!stroke) return;
  if (stroke.hasInk) {
    drawing.record(stroke);
    draftDirty = true;
  }
  stroke = null;
  if (draftDirty) queueDraft();
  updateButtons();
  if (clearStatus) say("");
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pointerPoint(event, box) {
  return {
    x: clamp((event.clientX - box.left) * boardWidth / box.width, -boardWidth, 2 * boardWidth),
    y: clamp((event.clientY - box.top) * boardHeight / box.height, -boardHeight, 2 * boardHeight),
  };
}

function startPointer(event) {
  if (!ready || event.button !== 0 || activePointer !== null) return;
  event.preventDefault();
  // A moving layout would shift the pointer coordinates before the gesture ends.
  finishStroke(false);
  board.focus({ preventScroll: true });
  cursor.hidden = true;
  activePointer = event.pointerId;
  board.setPointerCapture(event.pointerId);
  beginStroke(pointerPoint(event, board.getBoundingClientRect()));
}

function continuePointer(event) {
  if (event.pointerId !== activePointer) return;
  const box = board.getBoundingClientRect();
  const samples = event.getCoalescedEvents?.() ?? [];
  for (const sample of samples) drawing.extend(stroke, pointerPoint(sample, box));
  drawing.extend(stroke, pointerPoint(event, box));
}

function finishPointer(event) {
  if (event.pointerId !== activePointer) return;
  if (event.type === "pointerup") continuePointer(event);
  activePointer = null;
  finishStroke();
}

function showCursor() {
  cursor.style.left = (keyboardPoint.x / boardWidth * 100) + "%";
  cursor.style.top = (keyboardPoint.y / boardHeight * 100) + "%";
  cursor.hidden = false;
}

function drawWithKeyboard(event) {
  if (!ready || activePointer !== null || event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === " ") {
    event.preventDefault();
    if (!event.repeat) {
      finishStroke();
      showCursor();
      beginStroke(keyboardPoint);
      finishStroke();
    }
    return;
  }
  if (!Object.hasOwn(moves, event.key)) return;
  event.preventDefault();
  const [dx, dy] = moves[event.key];
  const oldPoint = keyboardPoint;
  keyboardPoint = {
    x: clamp(oldPoint.x + dx * keyboardStep, 1, boardWidth - 1),
    y: clamp(oldPoint.y + dy * keyboardStep, 1, boardHeight - 1),
  };
  showCursor();
  if (event.shiftKey) {
    if (!stroke) beginStroke(oldPoint);
    drawing.extend(stroke, keyboardPoint);
  } else {
    finishStroke();
  }
}

function stepHistory(direction) {
  if (!ready || activePointer !== null) return false;
  finishStroke();
  const changed = direction === "undo" ? drawing.undo() : drawing.redo();
  if (!changed) return false;
  updateButtons();
  queueDraft();
  say(direction === "undo" ? "已撤销一步" : "已重做一步");
  return true;
}

function queueDraft() {
  draftDirty = true;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 450);
}

function saveDraft() {
  if (!draftDirty || activePointer !== null || stroke) return;
  draftDirty = false;
  try {
    if (!drawing.hasInk) {
      localStorage.removeItem(localDraft);
      return;
    }
    const png = board.toDataURL("image/png");
    if (!png.startsWith(pngPrefix) || png.length > draftSizeLimit) throw new Error("Draft exceeds storage limit");
    localStorage.setItem(localDraft, png);
  } catch {
    say("草稿未能更新，可导出 PNG 保留这张画。");
  }
}

async function restoreDraft() {
  const png = localStorage.getItem(localDraft);
  if (!png) return false;
  if (!png.startsWith(pngPrefix) || png.length > draftSizeLimit) throw new Error("Invalid draft");
  const bytes = Uint8Array.from(atob(png.slice(pngPrefix.length)), char => char.charCodeAt(0));
  const header = new DataView(bytes.buffer);
  if (header.getUint32(0) !== 0x89504e47 || header.getUint32(4) !== 0x0d0a1a0a
    || header.getUint32(16) !== boardWidth || header.getUint32(20) !== boardHeight) {
    throw new Error("Invalid draft dimensions");
  }
  const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
  try {
    drawing.restore(bitmap);
  } finally {
    bitmap.close();
  }
  return true;
}

function saveImage() {
  if (!drawing.hasInk || activePointer !== null) return;
  try {
    const image = board.toDataURL("image/png");
    if (!image.startsWith(pngPrefix)) throw new Error("PNG encode failed");
    const link = document.createElement("a");
    link.href = image;
    link.download = "绘画板.png";
    document.body.append(link);
    link.click();
    link.remove();
    say("已生成 PNG", "success");
  } catch {
    say("无法导出 PNG，请重试。", "error");
  }
}

async function setup() {
  try {
    drawing = new Drawing(board);
  } catch {
    say("此浏览器无法打开画布。", "error");
    return;
  }

  selectTool("pen");
  updateColor();
  pen.addEventListener("click", () => selectTool("pen"));
  eraser.addEventListener("click", () => selectTool("eraser"));
  color.addEventListener("input", () => {
    selectTool("pen");
    updateColor();
  });
  for (const swatch of swatches) {
    swatch.addEventListener("click", () => {
      color.value = swatch.dataset.color;
      selectTool("pen");
      updateColor();
    });
  }
  size.addEventListener("input", () => {
    toolSizes[tool] = size.value;
    updateSize();
  });
  undo.addEventListener("click", () => stepHistory("undo"));
  redo.addEventListener("click", () => stepHistory("redo"));
  clear.addEventListener("click", () => {
    if (activePointer !== null || !drawing.hasInk) return;
    drawing.clear();
    updateButtons();
    queueDraft();
    say("已清空画布，可撤销");
  });
  exportImage.addEventListener("click", saveImage);
  board.addEventListener("pointerdown", startPointer);
  board.addEventListener("pointermove", continuePointer);
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) {
    board.addEventListener(event, finishPointer);
  }
  board.addEventListener("keydown", drawWithKeyboard);
  board.addEventListener("blur", () => {
    cursor.hidden = true;
    if (activePointer === null) finishStroke();
  });
  document.addEventListener("keyup", event => {
    if (event.key === "Shift" && activePointer === null) finishStroke();
  });
  document.addEventListener("keydown", event => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.defaultPrevented
      || (event.target instanceof Element && event.target.closest("input, textarea, [contenteditable]"))) return;
    const key = event.key.toLowerCase();
    if (key === "z" || (key === "y" && !event.shiftKey)) {
      if (stepHistory(key === "y" || event.shiftKey ? "redo" : "undo")) event.preventDefault();
    }
  });
  const flush = () => {
    activePointer = null;
    finishStroke();
    saveDraft();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);
  try {
    if (await restoreDraft()) say("已恢复上次的画", "success");
  } catch {
    say("无法读取本机草稿，可以继续绘画。");
  }
  ready = true;
  updateButtons();
}

await setup();
