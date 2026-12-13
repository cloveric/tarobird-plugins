import { Drawing, boardWidth, boardHeight, layerLimit, brushes, shapes } from "./drawing.mjs";
import { packProject, unpackProject, normalizeImage, migrateDraft, projectBytes } from "./project.mjs";
import { createPluginCopy, observePluginLanguage } from "../scripts/plugin-locale.mjs";
import { openPluginStorage, exportPluginFile, pluginExportLimit } from "../scripts/plugin-host.mjs";
import { drawingCopy } from "./messages.mjs";

const drawingLanguage = createPluginCopy(drawingCopy);
const drawingText = drawingLanguage.text;
const element = id => document.getElementById(id);
const board = element("board");
const color = element("color");
const size = element("size");
const opacity = element("opacity");
const fill = element("fill");
const textValue = element("text-value");
const transparent = element("transparent");
const status = element("status");
const draftStatus = element("draft-status");
const saveStatus = element("save-status");
const embedded = window.parent !== window;
const cursor = element("board-cursor");
const undo = element("undo");
const redo = element("redo");
const clear = element("clear");
const exportImage = element("export");
const saveProject = element("save-project");
const openProject = element("open-project");
const importImage = element("import-image");
const imageFile = element("image-file");
const projectFile = element("project-file");
const layersList = element("layers");
const layerName = element("layer-name");
const addLayer = element("layer-add");
const duplicateLayer = element("layer-duplicate");
const layerCount = element("layer-count");
const removeLayer = element("layer-remove");
const raiseLayer = element("layer-raise");
const lowerLayer = element("layer-lower");
const recentColors = element("recent-colors");
const tools = [...document.querySelectorAll("button[data-tool]")];

const draftKey = "tarobird.drawing-board.project.v1";
const oldDraftKey = "tarobird.drawing-board.draft.v1";
const recentKey = "tarobird.drawing-board.colors";
const inkOptions = {
  pen: [5, 100], pencil: [6, 82], marker: [26, 34], watercolor: [40, 74], eraser: [20, 100],
  line: [5, 100], arrow: [5, 100], rectangle: [5, 100], ellipse: [5, 100], text: [32, 100],
};
const keyboardStep = 10;
const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
let drawing;
let tool = "pen";
let lastBrush = "pen";
let activePointer = null;
let keyboardPoint = { x: boardWidth / 2, y: boardHeight / 2, p: 1 };
let busy = true;
let frame;
let storage;
let savingFile = false;
let writingDraft = false;
let draftDirty = false;
let draftTimer;
let recent = [];
let recentDirty = false;
let nextLayer = 1;

function say(message, state = "notice") {
  status.dataset.state = state;
  drawingLanguage.bind(status, message);
}

function displayedLayerName(name) {
  const number = /^图层 (\d+)$/.exec(name)?.[1];
  if (number) return drawingText("图层 {0}", number);
  return name === "原草稿" ? drawingText(name) : name;
}

function updateSaveButtons() {
  exportImage.disabled = busy || savingFile || !drawing.hasInk;
  saveProject.disabled = busy || savingFile;
}

function refreshControls() {
  const layer = drawing.layer;
  const all = drawing.state.layers;
  const index = all.indexOf(layer);
  undo.disabled = busy || !drawing.past.length;
  redo.disabled = busy || !drawing.future.length;
  clear.disabled = busy || !(layer.image || layer.actions.length);
  updateSaveButtons();
  openProject.disabled = busy;
  importImage.disabled = busy || all.length >= layerLimit;
  addLayer.disabled = duplicateLayer.disabled = busy || all.length >= layerLimit;
  layerCount.textContent = all.length + " / " + layerLimit;
  removeLayer.disabled = busy || all.length === 1;
  raiseLayer.disabled = busy || index === all.length - 1;
  lowerLayer.disabled = busy || index === 0;
  layerName.value = displayedLayerName(layer.name);
  layerName.dataset.displayName = layerName.value;
  layerName.disabled = busy;
  transparent.checked = drawing.state.transparent;
  transparent.disabled = busy;
}

function renderThumbnail(row, layer) {
  const preview = row.querySelector(".layer-preview");
  const context = preview.getContext("2d");
  context.clearRect(0, 0, preview.width, preview.height);
  if (layer.actions.length || layer.image) {
    context.imageSmoothingQuality = "high";
    context.drawImage(drawing.layerContext(layer).canvas, 0, 0, preview.width, preview.height);
  }
}

function syncLayers() {
  // Preserve the focused row button when it survives a visibility or order edit.
  const focused = document.activeElement;
  const id = focused.closest?.("[data-layer-id]")?.dataset.layerId;
  const action = focused.dataset?.action;
  const rows = drawing.state.layers.toReversed().map(layer => {
    const row = element("layer-row").content.firstElementChild.cloneNode(true);
    row.dataset.layerId = layer.id;
    const select = row.querySelector("[data-action=select]");
    const toggle = row.querySelector("[data-action=visibility]");
    const name = displayedLayerName(layer.name);
    select.querySelector("[data-layer-name]").textContent = name;
    select.title = name;
    renderThumbnail(row, layer);
    select.setAttribute("aria-pressed", String(layer.id === drawing.state.active));
    select.disabled = busy;
    toggle.setAttribute("aria-pressed", String(layer.visible));
    toggle.setAttribute("aria-label", drawingText(layer.visible ? "隐藏 {0}" : "显示 {0}", name));
    toggle.querySelector("[data-layer-visibility]").textContent = drawingText(layer.visible ? "隐藏" : "显示");
    toggle.disabled = busy;
    return row;
  });
  layersList.replaceChildren(...rows);
  refreshControls();
  if (id && action) {
    const row = rows.find(item => item.dataset.layerId === id);
    row?.querySelector('[data-action="' + action + '"]')?.focus({ preventScroll: true });
  }
}

function updatePaintControls() {
  size.value = inkOptions[tool][0];
  opacity.value = inkOptions[tool][1];
  updateSize();
  updateOpacity();
  for (const button of tools) button.setAttribute("aria-pressed", String(button.dataset.tool === tool));
  element("fill-options").hidden = tool !== "rectangle" && tool !== "ellipse";
  element("text-options").hidden = tool !== "text";
  board.dataset.tool = tool;
}

function updateSize() {
  element("size-value").textContent = size.value + " px";
  size.setAttribute("aria-valuetext", drawingText("{0} 像素", size.value));
}

function updateOpacity() {
  element("opacity-value").textContent = opacity.value + "%";
  opacity.setAttribute("aria-valuetext", opacity.value + " %");
}

function pickTool(value) {
  if (activePointer !== null) return;
  finishKeyboard();
  tool = value;
  if (brushes.includes(value) && value !== "eraser") lastBrush = value;
  updatePaintControls();
}

function updateColors() {
  for (const swatch of document.querySelectorAll("button[data-color]")) {
    swatch.setAttribute("aria-pressed", String(swatch.dataset.color === color.value));
  }
  const preset = [...document.querySelectorAll("button[data-color]")]
    .some(swatch => !recentColors.contains(swatch) && swatch.dataset.color === color.value);
  color.closest("label").dataset.active = String(!preset);
}

function renderRecent() {
  recentDirty = false;
  const labels = recent.map(hex => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "swatch";
    button.dataset.color = hex;
    button.style.setProperty("--swatch", hex);
    button.style.setProperty("--ink-swatch", hex);
    button.style.backgroundColor = hex;
    button.setAttribute("aria-label", drawingText("最近用色 {0}", hex));
    button.title = hex;
    return button;
  });
  recentColors.replaceChildren(...labels);
  const panel = recentColors.closest("[data-recent-panel]");
  if (panel) panel.hidden = labels.length === 0;
  updateColors();
}

function rememberColor(hex) {
  if (recent[0] === hex) return;
  recent = [hex, ...recent.filter(value => value !== hex)].slice(0, 6);
  storage?.write(recentKey, JSON.stringify(recent)).catch(() => { /* Keep the in-memory palette. */ });
  recentDirty = true;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pointerPoint(event, box) {
  const previousPressure = drawing.live?.action.points.at(-1).p;
  const tipPressure = event.pressure > 0 ? .2 + .8 * event.pressure : previousPressure ?? .2;
  return {
    x: clamp((event.clientX - box.left) * boardWidth / box.width, -boardWidth, 2 * boardWidth),
    y: clamp((event.clientY - box.top) * boardHeight / box.height, -boardHeight, 2 * boardHeight),
    p: event.pointerType === "pen" ? tipPressure : 1,
  };
}

function insidePaper(point) {
  return { ...point, x: clamp(point.x, 0, boardWidth), y: clamp(point.y, 0, boardHeight) };
}

function constrained(point, action) {
  const [a] = action.points;
  const dx = point.x - a.x;
  const dy = point.y - a.y;
  if (action.tool === "rectangle" || action.tool === "ellipse") {
    const side = Math.min(Math.max(Math.abs(dx), Math.abs(dy)),
      dx < 0 ? a.x : boardWidth - a.x, dy < 0 ? a.y : boardHeight - a.y);
    return { ...point, x: a.x + side * (dx < 0 ? -1 : 1), y: a.y + side * (dy < 0 ? -1 : 1) };
  }
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const xDirection = Math.round(Math.cos(angle));
  const yDirection = Math.round(Math.sin(angle));
  const length = Math.min(Math.hypot(dx, dy) / Math.hypot(xDirection, yDirection),
    xDirection === 0 ? Infinity : xDirection < 0 ? a.x : boardWidth - a.x,
    yDirection === 0 ? Infinity : yDirection < 0 ? a.y : boardHeight - a.y);
  return { ...point, x: a.x + xDirection * length, y: a.y + yDirection * length };
}

function startMark(point) {
  if (busy) return false;
  if (!drawing.layer.visible) {
    say("当前图层已隐藏，请先显示图层。");
    return false;
  }
  const text = tool === "text" ? textValue.value.trim() : "";
  if (tool === "text" && !text) {
    say("先输入文字，再在画布上放置。");
    textValue.focus();
    return false;
  }
  const action = {
    tool, size: size.valueAsNumber, opacity: opacity.valueAsNumber / 100,
    color: color.value, points: shapes.includes(tool) ? [point, point] : [point], fill: fill.checked, text,
  };
  drawing.begin(action);
  return true;
}

function extendMark(point, shift = false) {
  const { action } = drawing.live;
  if (action.tool === "text") return;
  drawing.extend(shift && shapes.includes(action.tool) ? constrained(point, action) : point);
  if (!frame) {
    frame = requestAnimationFrame(() => {
      frame = undefined;
      drawing.redraw();
    });
  }
}

function finishMark(commit = true, clearStatus = true) {
  if (!drawing.live) return;
  const { action } = drawing.live;
  if (shapes.includes(action.tool)) {
    const [a, b] = action.points;
    const area = action.tool === "ellipse" || action.tool === "rectangle";
    commit &&= area ? Math.abs(a.x - b.x) >= 1 && Math.abs(a.y - b.y) >= 1 : Math.hypot(a.x - b.x, a.y - b.y) >= 1;
  }
  if (frame) cancelAnimationFrame(frame);
  frame = undefined;
  if (drawing.end(commit)) {
    if (action.tool !== "eraser") rememberColor(action.color);
    const row = layersList.querySelector('[data-layer-id="' + drawing.layer.id + '"]');
    if (row) renderThumbnail(row, drawing.layer);
    queueDraft();
    refreshControls();
  }
  if (clearStatus) {
    if (recentDirty) renderRecent();
    say("");
  }
}

function finishKeyboard(clearStatus = true) {
  if (activePointer === null && drawing.live) {
    finishMark(!shapes.includes(drawing.live.action.tool), clearStatus);
  }
}

function startPointer(event) {
  if (busy || event.button !== 0 || activePointer !== null) return;
  event.preventDefault();
  // Keep the feedback region stable until the pointer is released.
  finishKeyboard(false);
  board.focus({ preventScroll: true });
  cursor.hidden = true;
  const point = insidePaper(pointerPoint(event, board.getBoundingClientRect()));
  if (!startMark(point)) return;
  keyboardPoint = { ...point, p: 1 };
  if (tool === "text") {
    finishMark();
    return;
  }
  activePointer = event.pointerId;
  board.setPointerCapture(event.pointerId);
}

function movePointer(event) {
  if (event.pointerId !== activePointer) return;
  const box = board.getBoundingClientRect();
  const shape = shapes.includes(drawing.live.action.tool);
  for (const sample of [...(event.getCoalescedEvents?.() ?? []), event]) {
    const point = pointerPoint(sample, box);
    const inside = insidePaper(point);
    extendMark(shape ? inside : point, sample.shiftKey);
    if (sample === event) keyboardPoint = { ...inside, p: 1 };
  }
}

function endPointer(event) {
  if (event.pointerId !== activePointer) return;
  const ended = event.type === "pointerup";
  if (ended) movePointer(event);
  activePointer = null;
  finishMark(ended || brushes.includes(drawing.live.action.tool));
}

function showCursor() {
  cursor.style.left = keyboardPoint.x / boardWidth * 100 + "%";
  cursor.style.top = keyboardPoint.y / boardHeight * 100 + "%";
  cursor.hidden = false;
}

function drawWithKeyboard(event) {
  if (busy || activePointer !== null || event.ctrlKey || event.metaKey || event.altKey) return;
  const shape = shapes.includes(tool);
  if (event.key === "Escape" && drawing.live) {
    event.preventDefault();
    finishMark(false);
    return;
  }
  if (event.key === " ") {
    event.preventDefault();
    if (event.repeat) return;
    showCursor();
    if (shape) {
      if (drawing.live) finishMark();
      else startMark(keyboardPoint);
    } else {
      finishMark();
      if (startMark(keyboardPoint)) finishMark();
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
    p: 1,
  };
  showCursor();
  if (shape && drawing.live) {
    extendMark(keyboardPoint, event.shiftKey);
  } else if (event.shiftKey && brushes.includes(tool)) {
    if (drawing.live || startMark(oldPoint)) extendMark(keyboardPoint);
  } else if (drawing.live) {
    finishMark();
  }
}

function stepHistory(direction) {
  if (busy || activePointer !== null) return false;
  finishKeyboard();
  const changed = direction === "undo" ? drawing.undo() : drawing.redo();
  if (!changed) return false;
  syncLayers();
  queueDraft();
  say(direction === "undo" ? "已撤销一步" : "已重做一步");
  return true;
}

function changeLayer(id, patch, message) {
  finishKeyboard();
  drawing.changeLayer(id, patch);
  syncLayers();
  queueDraft();
  if (message) say(message);
}

function copyName(name) {
  const suffix = drawingText(" 副本");
  // The project format limits names to 24 UTF-16 units.
  return name.slice(0, 24 - suffix.length).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + suffix;
}

function appendLayer(image = null, label, original = null) {
  if (drawing.state.layers.length >= layerLimit) return;
  const ids = new Set(drawing.state.layers.map(layer => layer.id));
  do { nextLayer = nextLayer % 9_999_999_999 + 1; } while (ids.has("layer-" + nextLayer));
  const id = "layer-" + nextLayer;
  // Finished strokes and decoded images are immutable. A copy starts with
  // its own action list and a new layer ID, so history and caches stay separate.
  const layer = { id, name: label || "图层 " + nextLayer, visible: true, image, actions: original ? [...original.actions] : [] };
  const layers = [...drawing.state.layers];
  const at = original ? layers.indexOf(original) + 1 : layers.length;
  layers.splice(at, 0, layer);
  drawing.change({ ...drawing.state, active: id, layers });
  syncLayers();
  queueDraft();
}

function reorderLayer(offset) {
  if (busy || activePointer !== null) return;
  finishKeyboard();
  const layers = [...drawing.state.layers];
  const from = layers.indexOf(drawing.layer);
  const to = from + offset;
  if (to < 0 || to >= layers.length) return;
  [layers[from], layers[to]] = [layers[to], layers[from]];
  drawing.change({ ...drawing.state, layers });
  syncLayers();
  queueDraft();
}

function queueDraft() {
  if (!savingFile) drawingLanguage.bind(saveStatus, "");
  draftDirty = true;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(saveDraft, 550);
}

async function saveDraft() {
  if (!draftDirty || writingDraft || drawing.live || busy) return;
  draftDirty = false;
  writingDraft = true;
  try {
    const data = packProject(drawing.state);
    if (data.length > projectBytes) throw new Error("Draft is too large");
    if (!storage) throw new Error("Storage unavailable");
    await storage.write(draftKey, data);
    drawingLanguage.bind(draftStatus, "");
  } catch {
    drawingLanguage.bind(draftStatus, "本机草稿未更新，请保存工程。");
  } finally {
    // Don't allow a slow write to overwrite a newer edit.
    writingDraft = false;
    if (draftDirty) void saveDraft();
  }
}

function downloadURL(href, name) {
  const link = document.createElement("a");
  link.href = href;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
}

async function saveInHost(kind) {
  const png = kind === "png";
  const snapshot = drawing.state;
  savingFile = true;
  updateSaveButtons();
  drawingLanguage.bind(saveStatus, "请选择保存位置…");
  try {
    const blob = png
      ? await new Promise(resolve => drawing.png(snapshot.transparent).toBlob(resolve, "image/png"))
      : new Blob([packProject(snapshot)], { type: "application/octet-stream" });
    if (blob?.size > pluginExportLimit) {
      drawingLanguage.bind(saveStatus, "文件超过 32 MB，请精简图层后重试。");
      return;
    }
    const name = drawingText("绘画板") + (png ? ".png" : ".tarodraw");
    const saved = await exportPluginFile("tarobird.drawing-board", name, blob);
    const message = snapshot !== drawing.state ? "已保存之前的版本，当前更改尚未导出。"
      : png ? "PNG 已保存。" : "可编辑工程已保存。";
    drawingLanguage.bind(saveStatus, saved ? message : "已取消保存。");
  } catch {
    drawingLanguage.bind(saveStatus, "保存失败，请检查导出权限后重试。");
  } finally {
    savingFile = false;
    updateSaveButtons();
  }
}

function savePNG() {
  if (busy || savingFile || activePointer !== null) return;
  finishKeyboard();
  if (!drawing.hasInk) return;
  if (embedded) return saveInHost("png");
  try {
    const data = drawing.png(drawing.state.transparent).toDataURL("image/png");
    if (!data.startsWith("data:image/png;base64,")) throw new Error("PNG encode failed");
    downloadURL(data, drawingText("绘画板") + ".png");
    say("已生成 PNG", "success");
  } catch {
    say("无法导出 PNG，请重试。", "error");
  }
}

function saveDrawingFile() {
  if (busy || savingFile || activePointer !== null) return;
  finishKeyboard();
  if (embedded) return saveInHost("project");
  try {
    const blob = new Blob([packProject(drawing.state)], { type: "application/octet-stream" });
    if (blob.size > projectBytes) throw new Error("Project is too large");
    const url = URL.createObjectURL(blob);
    downloadURL(url, drawingText("绘画板") + ".tarodraw");
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    say("已生成可编辑工程", "success");
  } catch {
    say("无法保存工程。可精简图层内容后重试，或导出 PNG。", "error");
  }
}

function installProject(state, keepHistory) {
  if (keepHistory) drawing.change(state);
  else drawing.replace(state);
  for (const layer of state.layers) nextLayer = Math.max(nextLayer, Number(layer.id.slice(6)));
}

async function loadFile(input, isProject) {
  const file = input.files[0];
  input.value = "";
  if (!file || busy || activePointer !== null) return;
  finishKeyboard();
  if (!isProject && drawing.state.layers.length >= layerLimit) return;
  // Persist the current canvas before a file read can keep autosave waiting.
  saveDraft();
  busy = true;
  syncLayers();
  say(isProject ? "正在打开工程…" : "正在导入图片…");
  try {
    if (isProject) {
      if (file.size > projectBytes) throw new Error("Project is too large");
      installProject(await unpackProject(await file.text()), true);
      queueDraft();
      say("已打开工程，可撤销并返回原画", "success");
    } else {
      const image = await normalizeImage(file);
      const name = Array.from(file.name.replace(/\.[^.]+$/, "")).slice(0, 12).join("").slice(0, 24);
      appendLayer(image, name.trim() || drawingText("导入图片"));
      say("已导入图片图层", "success");
    }
  } catch {
    say(isProject ? "无法打开此工程，请选择有效的 .tarodraw 文件。" : "无法导入此图，请选择有效的静态 PNG、JPEG 或 WebP。", "error");
  } finally {
    busy = false;
    syncLayers();
    if (draftDirty) queueDraft();
  }
}

async function setup() {
  try {
    drawing = new Drawing(board);
    drawing.redraw();
  } catch {
    say("此浏览器无法打开画布。", "error");
    return;
  }
  syncLayers();
  updatePaintControls();
  try {
    storage = await openPluginStorage("tarobird.drawing-board");
    const stored = JSON.parse(await storage.read(recentKey) ?? "[]");
    if (Array.isArray(stored)) recent = stored.filter(value => typeof value === "string" && /^#[a-f0-9]{6}$/.test(value)).slice(0, 6);
  } catch { /* Start with the preset palette. */ }
  renderRecent();

  for (const button of tools) button.addEventListener("click", () => pickTool(button.dataset.tool));
  document.addEventListener("click", event => {
    const swatch = event.target.closest("button[data-color]");
    if (!swatch || activePointer !== null) return;
    color.value = swatch.dataset.color;
    if (tool === "eraser") pickTool(lastBrush);
    updateColors();
  });
  color.addEventListener("input", () => {
    if (tool === "eraser") pickTool(lastBrush);
    updateColors();
  });
  size.addEventListener("input", () => {
    inkOptions[tool][0] = size.valueAsNumber;
    updateSize();
  });
  opacity.addEventListener("input", () => {
    inkOptions[tool][1] = opacity.valueAsNumber;
    updateOpacity();
  });
  transparent.addEventListener("change", () => {
    if (busy || activePointer !== null) {
      transparent.checked = drawing.state.transparent;
      return;
    }
    finishKeyboard();
    drawing.change({ ...drawing.state, transparent: transparent.checked });
    refreshControls();
    queueDraft();
  });
  layersList.addEventListener("click", event => {
    const button = event.target.closest("button[data-action]");
    if (!button || busy || activePointer !== null) return;
    const { layerId } = button.closest("[data-layer-id]").dataset;
    if (button.dataset.action === "select") {
      finishKeyboard();
      drawing.select(layerId);
      syncLayers();
      queueDraft();
    } else {
      const layer = drawing.state.layers.find(item => item.id === layerId);
      changeLayer(layer.id, { visible: !layer.visible }, layer.visible ? "已隐藏图层" : "已显示图层");
    }
  });
  layerName.addEventListener("change", () => {
    const name = layerName.value.trim();
    if (!busy && activePointer === null && name && name !== displayedLayerName(drawing.layer.name)) changeLayer(drawing.layer.id, { name });
    else layerName.value = displayedLayerName(drawing.layer.name);
  });
  layerName.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) layerName.blur();
  });
  addLayer.addEventListener("click", () => {
    if (busy || activePointer !== null) return;
    finishKeyboard();
    appendLayer();
    say("已新建图层", "success");
  });
  duplicateLayer.addEventListener("click", () => {
    if (busy || activePointer !== null || drawing.state.layers.length >= layerLimit) return;
    finishKeyboard();
    const original = drawing.layer;
    appendLayer(original.image, copyName(displayedLayerName(original.name)), original);
    say("已复制图层，可撤销", "success");
  });
  removeLayer.addEventListener("click", () => {
    if (busy || activePointer !== null || drawing.state.layers.length < 2) return;
    finishKeyboard();
    const index = drawing.state.layers.indexOf(drawing.layer);
    const layers = drawing.state.layers.filter(layer => layer !== drawing.layer);
    drawing.change({ ...drawing.state, active: layers[Math.min(index, layers.length - 1)].id, layers });
    syncLayers();
    queueDraft();
    say("已删除图层，可撤销");
  });
  raiseLayer.addEventListener("click", () => reorderLayer(1));
  lowerLayer.addEventListener("click", () => reorderLayer(-1));
  undo.addEventListener("click", () => stepHistory("undo"));
  redo.addEventListener("click", () => stepHistory("redo"));
  clear.addEventListener("click", () => {
    if (busy || activePointer !== null) return;
    changeLayer(drawing.layer.id, { image: null, actions: [] }, "已清空当前图层，可撤销");
  });
  exportImage.addEventListener("click", savePNG);
  saveProject.addEventListener("click", saveDrawingFile);
  openProject.addEventListener("click", () => projectFile.click());
  importImage.addEventListener("click", () => imageFile.click());
  projectFile.addEventListener("change", () => void loadFile(projectFile, true));
  imageFile.addEventListener("change", () => void loadFile(imageFile, false));
  board.addEventListener("pointerdown", startPointer);
  board.addEventListener("pointermove", movePointer);
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) board.addEventListener(name, endPointer);
  board.addEventListener("keydown", drawWithKeyboard);
  board.addEventListener("blur", () => {
    cursor.hidden = true;
    finishKeyboard();
  });
  document.addEventListener("keyup", event => {
    if (event.key === "Shift" && activePointer === null && drawing.live && brushes.includes(tool)) finishMark();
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
    if (drawing.live) finishMark(!shapes.includes(drawing.live.action.tool));
    activePointer = null;
    saveDraft();
  };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", flush);

  try {
    if (!storage) throw new Error("Storage unavailable");
    const draft = await storage.read(draftKey);
    const legacy = draft ? null : await storage.read(oldDraftKey);
    if (draft || legacy) {
      installProject(await (draft ? unpackProject(draft) : migrateDraft(legacy)), false);
      if (drawing.hasInk) say("已恢复上次的画", "success");
    }
  } catch {
    say("无法读取本机草稿，可以继续绘画。");
  }
  busy = false;
  syncLayers();
}

observePluginLanguage("tarobird.drawing-board", language => {
  drawingLanguage.setLanguage(language);
  updateSize();
  if (!drawing) return;
  const editingName = document.activeElement === layerName && layerName.value !== layerName.dataset.displayName;
  const draftName = editingName ? layerName.value : undefined;
  syncLayers();
  if (draftName !== undefined) layerName.value = draftName;
  renderRecent();
});
await setup();
