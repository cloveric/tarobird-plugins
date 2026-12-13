import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, IMAGE_FORMATS, supportedDimensions, outputFilename } from "./image-compression.mjs";
import { bmpFileSize, encodeConversion, inspectConversionImage, resizeImage } from "./conversion.mjs";
import { createPluginCopy, observePluginLanguage } from "../scripts/plugin-locale.mjs";
import { exportPluginFile, pluginExportLimit } from "../scripts/plugin-host.mjs";
import { imageCopy } from "./messages.mjs";

const imageLanguage = createPluginCopy(imageCopy);
const imageText = imageLanguage.text;
const element = id => document.getElementById(id);
const input = element("image-file");
const picker = element("choose-image");
const dropZone = element("drop-zone");
const workspace = element("image-workspace");
const preview = element("image-preview");
const previewBox = element("preview-image");
const previewTitle = element("preview-title");
const viewSource = element("view-source");
const viewOutput = element("view-output");
const viewCompare = element("view-compare");
const comparison = element("comparison");
const originalPreview = element("comparison-original");
const split = element("comparison-split");
const formats = [...document.querySelectorAll('input[name="output-format"]')];
const modes = [...document.querySelectorAll('input[name="resize-mode"]')];
const presets = [...document.querySelectorAll("[data-edge]")];
const percent = element("percent");
const edge = element("edge-limit");
const targetWidth = element("target-width");
const targetHeight = element("target-height");
const lock = element("lock-aspect");
const quality = element("image-quality");
const qualityGroup = element("quality-group");
const qualityValue = element("quality-value");
const formatNote = element("format-note");
const resizeError = element("resize-error");
const resultMeta = element("result-meta");
const status = element("image-status");
const fileStatus = element("file-status");
const filename = element("file-name");
const download = element("download-image");
const exportStatus = element("export-status");
const embedded = window.parent !== window;
let saving = false;
const formatNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
let source;
let output;
let previewMode = "output";
let dimensionAxis = targetWidth;
let selection = 0;
let revision = 0;
let encoding = false;
let queued;
let timer;

function byteLabel(bytes) {
  if (bytes < 1024) return bytes + " B";
  const units = bytes < 1024 ** 2 ? [1024, " KB"] : [1024 ** 2, " MB"];
  return formatNumber.format(bytes / units[0]) + units[1];
}

function showDimensions(node, width, height, bytes) {
  const size = document.createElement("span");
  size.textContent = byteLabel(bytes);
  node.replaceChildren(width + " × " + height + " ", size);
}

function updateComparison() {
  comparison.style.setProperty("--split", split.value + "%");
  split.setAttribute("aria-valuetext", imageText("原图 {0}%，输出 {1}%", split.value, 100 - split.valueAsNumber));
}

function showStatus(node, message, state = "", ...values) {
  imageLanguage.bind(node, message, ...values);
  node.dataset.state = state;
}

function showResizeError(message) {
  showStatus(status, "");
  showStatus(resizeError, message, "error");
}

function renderPreview() {
  const selected = previewMode !== "source" && output ? output : source;
  if (!selected) return;
  const isOutput = selected === output;
  const comparing = isOutput && previewMode === "compare";
  comparison.hidden = !comparing;
  if (comparing) {
    if (originalPreview.getAttribute("src") !== source.url) originalPreview.src = source.url;
    updateComparison();
  } else {
    originalPreview.removeAttribute("src");
  }
  if (preview.getAttribute("src") !== selected.url) preview.src = selected.url;
  previewBox.style.setProperty("--ratio", String(selected.width / selected.height));
  preview.alt = imageText(isOutput ? "转换后图片预览" : "原图预览");
  imageLanguage.bind(previewTitle, isOutput && output.revision !== revision ? "上次输出预览"
    : comparing ? "拖动对比，左侧原图，右侧输出" : isOutput ? "输出预览" : "原图预览");
  viewSource.setAttribute("aria-pressed", String(!isOutput));
  viewOutput.setAttribute("aria-pressed", String(isOutput && !comparing));
  viewCompare.setAttribute("aria-pressed", String(comparing));
  viewCompare.disabled = viewOutput.disabled = !output;
}

function invalidateOutput() {
  revision++;
  clearTimeout(timer);
  queued = undefined;
  download.removeAttribute("href");
  download.removeAttribute("download");
  download.setAttribute("aria-disabled", "true");
  showStatus(exportStatus, "");
  imageLanguage.bind(element("result-label"), "输出");
  resultMeta.textContent = "—";
  renderPreview();
}

function readInteger(field) {
  const value = field.value.normalize("NFKC").trim();
  return /^\d+$/.test(value) ? Number(value) : NaN;
}

function synchronizeDimension() {
  if (!source || !lock.checked) return;
  const value = readInteger(dimensionAxis);
  if (!(value >= 1 && value <= MAX_IMAGE_EDGE)) return;
  const editingWidth = dimensionAxis === targetWidth;
  const field = editingWidth ? targetHeight : targetWidth;
  const ratio = source.width / source.height;
  field.value = Math.max(1, Math.round(editingWidth ? value / ratio : value * ratio));
}

function renderSettings(mode, type) {
  for (const name of ["percent", "exact", "edge"]) element(name + "-fields").hidden = name !== mode;
  for (const button of presets) {
    button.setAttribute("aria-pressed", String(mode === "edge" && Number(button.dataset.edge) === readInteger(edge)));
  }
  qualityGroup.hidden = !IMAGE_FORMATS[type].lossy;
  qualityValue.textContent = quality.value + "%";
  quality.setAttribute("aria-valuetext", quality.value + "%");
  const notes = {
    "image/jpeg": "透明区域会填白。",
    "image/png": "无损输出，保留透明区域。",
    "image/webp": "支持透明，适合缩小文件体积。",
    "image/bmp": "无压缩位图，透明区域会填白。",
  };
  imageLanguage.bind(formatNote, notes[type]);
  formatNote.hidden = false;
}

function outputDimensions(mode) {
  const value = mode === "percent" ? readInteger(percent) : readInteger(edge);
  const width = readInteger(targetWidth);
  const height = readInteger(targetHeight);
  const dimensions = resizeImage(source.width, source.height, { mode, value, targetWidth: width, targetHeight: height });
  const badPercent = mode === "percent" && !(value >= 1 && value <= 200);
  const badEdge = mode === "edge" && !dimensions;
  const badWidth = mode === "exact" && !(width >= 1 && width <= MAX_IMAGE_EDGE);
  const badHeight = mode === "exact" && !(height >= 1 && height <= MAX_IMAGE_EDGE);
  const invalidPair = mode === "exact" && !dimensions && !badWidth && !badHeight;
  percent.setAttribute("aria-invalid", String(mode === "percent" && !dimensions));
  edge.setAttribute("aria-invalid", String(badEdge));
  targetWidth.setAttribute("aria-invalid", String(badWidth || invalidPair));
  targetHeight.setAttribute("aria-invalid", String(badHeight || invalidPair));
  if (dimensions) return dimensions;
  const message = badPercent ? "缩放比例请输入 1–200 的整数。"
    : badEdge ? "最长边请输入 1–8192 像素的整数。"
      : badWidth || badHeight ? "宽度和高度请输入 1–8192 像素的整数。"
        : "输出最长边不能超过 8192 像素，总像素不能超过 3200 万。";
  showResizeError(message);
  return null;
}

function requestOutput(immediate = false) {
  const type = formats.find(format => format.checked).value;
  const mode = modes.find(option => option.checked).value;
  renderSettings(mode, type);
  invalidateOutput();
  if (!source) return;
  const dimensions = outputDimensions(mode);
  if (!dimensions) return;
  if (type === "image/bmp" && bmpFileSize(dimensions.width, dimensions.height) > MAX_IMAGE_BYTES) {
    showResizeError("BMP 输出超过 32 MB，请缩小尺寸或选择其他格式。");
    return;
  }
  showStatus(resizeError, "");
  const task = { revision, image: source.image, type, quality: Number(quality.value), ...dimensions };
  showStatus(status, "正在生成图片…", "busy");
  const start = () => {
    queued = task;
    void processOutput();
  };
  if (immediate) start();
  else timer = setTimeout(start, 150);
}

async function processOutput() {
  if (encoding || !queued) return;
  const task = queued;
  queued = undefined;
  encoding = true;
  try {
    const blob = await encodeConversion(task.image, task);
    if (task.revision !== revision) return;
    if (!blob?.size || blob.type !== task.type) {
      showStatus(status, "浏览器无法生成这种格式，请选择其他格式。", "error");
      return;
    }
    const oldUrl = output?.url;
    output = {
      url: URL.createObjectURL(blob), blob, name: outputFilename(source.file.name, task.type),
      width: task.width, height: task.height, revision: task.revision,
    };
    renderPreview();
    if (oldUrl) URL.revokeObjectURL(oldUrl);
    imageLanguage.bind(element("result-label"), "输出 · {0}", IMAGE_FORMATS[task.type].label);
    showDimensions(resultMeta, task.width, task.height, blob.size);
    if (!embedded) {
      download.href = output.url;
      download.download = output.name;
    }
    if (embedded && blob.size > pluginExportLimit) {
      showStatus(exportStatus, "输出超过 32 MB，请缩小尺寸或降低画质。", "error");
    } else if (!saving) {
      download.removeAttribute("aria-disabled");
    }
    const difference = 100 * (source.file.size - blob.size) / source.file.size;
    const change = formatNumber.format(Math.abs(difference));
    showStatus(status, Number(change) === 0 ? "输出体积与原图接近。"
      : difference > 0 ? "体积减少 {0}%。" : "体积增加 {0}%。", difference >= 0 ? "success" : "notice", change);
  } catch {
    if (task.revision === revision) showStatus(status, "生成失败。可试试缩小尺寸或换一种格式。", "error");
  } finally {
    encoding = false;
    void processOutput();
  }
}

async function chooseFile(files) {
  if (!files.length) return;
  const chosen = ++selection;
  if (files.length > 1) {
    showStatus(fileStatus, "一次处理一张图片，请选一张。", "error");
    return;
  }
  const [file] = files;
  if (file.size > MAX_IMAGE_BYTES) {
    showStatus(fileStatus, "请选择 32 MB 以内的图片。", "error");
    return;
  }
  showStatus(fileStatus, "正在读取图片…", "busy");
  let url;
  let image;
  let info;
  try {
    info = inspectConversionImage(await file.arrayBuffer());
    if (chosen !== selection) return;
    if (info?.animated) {
      showStatus(fileStatus, "请选择单帧图片。动画文件需要先导出静态帧。", "error");
      return;
    }
    if (!info) {
      showStatus(fileStatus, "请选择有效的静态 JPEG、PNG、WebP、BMP 或 GIF 图片。", "error");
      return;
    }
    if (!supportedDimensions(info.width, info.height)) {
      showStatus(fileStatus, "图片过大。最长边需在 8192 像素以内，总像素不超过 3200 万。", "error");
      return;
    }
    url = URL.createObjectURL(new Blob([file], { type: info.type }));
    image = new Image();
    image.src = url;
    await image.decode();
    if (!supportedDimensions(image.naturalWidth, image.naturalHeight)) throw new Error("Invalid decoded dimensions");
    if (chosen !== selection) {
      URL.revokeObjectURL(url);
      return;
    }
  } catch {
    if (url) URL.revokeObjectURL(url);
    if (chosen === selection) showStatus(fileStatus, "无法打开这张图片，请试试另一张。", "error");
    return;
  }

  const oldSource = source?.url;
  const oldOutput = output?.url;
  source = { file, image, url, width: image.naturalWidth, height: image.naturalHeight };
  output = undefined;
  previewMode = "output";
  split.value = "50";
  modes[0].checked = true;
  percent.value = "100";
  edge.value = Math.max(source.width, source.height);
  targetWidth.value = source.width;
  targetHeight.value = source.height;
  dimensionAxis = targetWidth;
  lock.checked = true;
  const label = IMAGE_FORMATS[info.type]?.label ?? "GIF";
  element("file-kind").textContent = label;
  imageLanguage.bind(element("source-label"), "原图 · {0}", label);
  showDimensions(element("source-meta"), source.width, source.height, file.size);
  filename.textContent = file.name;
  filename.title = file.name;
  dropZone.dataset.loaded = "true";
  imageLanguage.bind(picker, "换一张");
  picker.className = "secondary";
  workspace.hidden = false;
  showStatus(fileStatus, "");
  requestOutput(true);
  if (oldSource) URL.revokeObjectURL(oldSource);
  if (oldOutput) URL.revokeObjectURL(oldOutput);
}

async function saveOutput() {
  if (saving || output?.revision !== revision || output.blob.size > pluginExportLimit) return;
  const current = output;
  saving = true;
  download.setAttribute("aria-disabled", "true");
  showStatus(exportStatus, "请选择保存位置…", "busy");
  try {
    const saved = await exportPluginFile("tarobird.image-compressor", current.name, current.blob);
    if (current.revision === revision) {
      showStatus(exportStatus, saved ? "图片已保存。" : "已取消保存。", saved ? "success" : "");
    }
  } catch {
    if (current.revision === revision) showStatus(exportStatus, "无法保存图片，请检查导出权限后重试。", "error");
  } finally {
    saving = false;
    if (output?.revision === revision && output.blob.size <= pluginExportLimit) download.removeAttribute("aria-disabled");
  }
}

if (embedded) {
  download.role = "button";
  download.tabIndex = 0;
  imageLanguage.bind(download, "保存图片");
  download.addEventListener("click", () => void saveOutput());
  download.addEventListener("keydown", event => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    if (!event.repeat) void saveOutput();
  });
}

function hasFiles(event) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

picker.addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  void chooseFile(Array.from(input.files));
  input.value = "";
});
document.addEventListener("paste", event => {
  if (event.defaultPrevented) return;
  if (event.target.closest?.("input:not([type=radio], [type=checkbox], [type=range]), textarea, [contenteditable]")) return;
  const files = Array.from(event.clipboardData?.files ?? []);
  if (!files.some(file => file.type.startsWith("image/"))) return;
  event.preventDefault();
  void chooseFile(files);
});
document.addEventListener("dragover", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "copy";
  dropZone.dataset.dragging = "true";
});
document.addEventListener("dragleave", event => {
  if (!event.relatedTarget) dropZone.dataset.dragging = "false";
});
document.addEventListener("drop", event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dropZone.dataset.dragging = "false";
  void chooseFile(Array.from(event.dataTransfer.files));
});
for (const [button, mode] of [[viewSource, "source"], [viewOutput, "output"], [viewCompare, "compare"]]) {
  button.addEventListener("click", () => {
    previewMode = mode;
    renderPreview();
    if (mode === "compare") split.focus({ preventScroll: true });
  });
}
split.addEventListener("input", updateComparison);
for (const option of [...formats, ...modes]) option.addEventListener("change", () => requestOutput(true));
for (const field of [edge, percent, quality]) field.addEventListener("input", () => requestOutput());
for (const field of [targetWidth, targetHeight]) field.addEventListener("input", () => {
  dimensionAxis = field;
  synchronizeDimension();
  requestOutput();
});
lock.addEventListener("change", () => {
  synchronizeDimension();
  requestOutput(true);
});
for (const preset of presets) preset.addEventListener("click", () => {
  modes.find(option => option.value === "edge").checked = true;
  edge.value = preset.dataset.edge;
  requestOutput(true);
});

const probe = document.createElement("canvas");
probe.width = probe.height = 1;
for (const format of formats) {
  if (format.value === "image/bmp") continue;
  format.disabled = !probe.toDataURL(format.value).startsWith("data:" + format.value + ";");
  if (format.disabled) imageLanguage.bind(format.nextElementSibling.querySelector("small"), "当前不支持");
}
if (formats.some(format => format.checked && format.disabled)) formats.find(format => !format.disabled).checked = true;
observePluginLanguage("tarobird.image-compressor", language => {
  imageLanguage.setLanguage(language);
  renderPreview();
});
