import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, IMAGE_FORMATS, inspectImage, supportedDimensions, fitDimensions, outputFilename, encodeImage } from "./image-compression.mjs";

const element = id => document.getElementById(id);
const input = element("image-file");
const picker = element("choose-image");
const dropZone = element("drop-zone");
const workspace = element("image-workspace");
const preview = element("image-preview");
const previewTitle = element("preview-title");
const format = element("output-format");
const limit = element("edge-limit");
const quality = element("image-quality");
const qualityGroup = element("quality-group");
const qualityValue = element("quality-value");
const formatNote = element("format-note");
const sourceMeta = element("source-meta");
const resultMeta = element("result-meta");
const status = element("image-status");
const filename = element("file-name");
const download = element("download-image");
const formatNumber = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });
let source;
let output;
let selection = 0;
let revision = 0;
let encoding = false;
let queued;
let timer;

function byteLabel(bytes) {
  if (bytes < 1024) return bytes + " B";
  return bytes < 1024 ** 2
    ? formatNumber.format(bytes / 1024) + " KB"
    : formatNumber.format(bytes / 1024 ** 2) + " MB";
}

function showStatus(message, state = "") {
  status.textContent = message;
  status.dataset.state = state;
}

function showPreview() {
  if (source) preview.src = output?.url ?? source.url;
  else preview.removeAttribute("src");
  preview.alt = output ? "转换后图片预览" : "原图预览";
  previewTitle.textContent = output ? "输出预览" : "原图预览";
}

function invalidateOutput(clearPreview = false) {
  revision++;
  clearTimeout(timer);
  queued = undefined;
  if (clearPreview) {
    const oldUrl = output?.url;
    output = undefined;
    showPreview();
    if (oldUrl) URL.revokeObjectURL(oldUrl);
  } else if (output) {
    previewTitle.textContent = "上次输出预览";
  }
  download.removeAttribute("href");
  download.removeAttribute("download");
  download.setAttribute("aria-disabled", "true");
  resultMeta.textContent = "—";
}

function imageDescription(width, height, bytes) {
  return width + " × " + height + " · " + byteLabel(bytes);
}

function renderSettings() {
  const type = format.value;
  qualityGroup.hidden = !IMAGE_FORMATS[type]?.lossy;
  qualityValue.textContent = quality.value + "%";
  formatNote.textContent = type === "image/jpeg" ? "透明区域会填白。"
    : type === "image/png" ? "PNG 为无损格式，可通过缩小尺寸减小体积。" : "";
  formatNote.hidden = !formatNote.textContent;
}

function requestOutput(immediate = false) {
  renderSettings();
  invalidateOutput();
  if (!source) return;
  const value = limit.value.normalize("NFKC").trim();
  const edge = value === "" ? MAX_IMAGE_EDGE : Number(value);
  const valid = (value === "" || /^\d+$/.test(value)) && edge >= 1 && edge <= MAX_IMAGE_EDGE;
  limit.setAttribute("aria-invalid", String(!valid));
  if (!valid) {
    showStatus("最长边请输入 1–8192 像素的整数。", "error");
    return;
  }
  const task = {
    revision, image: source.image, type: format.value, quality: Number(quality.value),
    ...fitDimensions(source.image.naturalWidth, source.image.naturalHeight, edge),
  };
  showStatus("正在生成图片…", "busy");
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
    const blob = await encodeImage(task.image, task);
    if (task.revision !== revision) return;
    if (!blob?.size || blob.type !== task.type) {
      showStatus("浏览器无法生成这种格式，请试试其他格式。", "error");
      return;
    }
    const oldUrl = output?.url;
    output = { url: URL.createObjectURL(blob) };
    showPreview();
    if (oldUrl) void preview.decode().catch(() => {}).finally(() => URL.revokeObjectURL(oldUrl));
    resultMeta.textContent = imageDescription(task.width, task.height, blob.size);
    download.href = output.url;
    download.download = outputFilename(source.file.name, task.type);
    download.removeAttribute("aria-disabled");
    const difference = 100 * (source.file.size - blob.size) / source.file.size;
    const change = formatNumber.format(Math.abs(difference));
    showStatus(change === "0" ? "输出体积与原图接近。"
      : "体积" + (difference > 0 ? "减少 " : "增加 ") + change + "%。", difference >= 0 ? "success" : "notice");
  } catch {
    if (task.revision === revision) showStatus("生成失败。可试试缩小尺寸或换一种格式。", "error");
  } finally {
    encoding = false;
    void processOutput();
  }
}

async function chooseFile(files) {
  if (!files.length) return;
  const chosen = ++selection;
  if (source) URL.revokeObjectURL(source.url);
  source = undefined;
  invalidateOutput(true);
  limit.value = "";
  limit.removeAttribute("aria-invalid");
  dropZone.dataset.loaded = "false";
  filename.textContent = "";
  filename.removeAttribute("title");
  workspace.hidden = true;
  picker.textContent = "选择图片";
  if (files.length > 1) {
    showStatus("一次处理一张图片，请选一张。", "error");
    return;
  }
  const [file] = files;
  if (file.size > MAX_IMAGE_BYTES) {
    showStatus("请选择 32 MB 以内的图片。", "error");
    return;
  }
  showStatus("正在读取图片…", "busy");
  let url;
  let image;
  try {
    const info = inspectImage(await file.arrayBuffer());
    if (chosen !== selection) return;
    if (!info || info.animated) {
      showStatus("请选择有效的静态 PNG、JPEG 或 WebP 图片。", "error");
      return;
    }
    if (!supportedDimensions(info.width, info.height)) {
      showStatus("图片过大。最长边需在 8192 像素以内，总像素不超过 3200 万。", "error");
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
    if (chosen === selection) showStatus("无法打开这张图片，请试试另一张。", "error");
    return;
  }
  source = { file, image, url };
  filename.textContent = file.name;
  filename.title = file.name;
  dropZone.dataset.loaded = "true";
  picker.textContent = "换一张";
  sourceMeta.textContent = imageDescription(image.naturalWidth, image.naturalHeight, file.size);
  workspace.hidden = false;
  showPreview();
  requestOutput(true);
}

function hasFiles(event) {
  return Array.from(event.dataTransfer?.types ?? []).includes("Files");
}

picker.addEventListener("click", () => input.click());
input.addEventListener("change", () => {
  void chooseFile(Array.from(input.files));
  input.value = "";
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
format.addEventListener("change", () => requestOutput(true));
limit.addEventListener("input", () => requestOutput());
quality.addEventListener("input", () => requestOutput());
const testCanvas = document.createElement("canvas");
testCanvas.width = testCanvas.height = 1;
for (const option of format.options) {
  option.disabled = !testCanvas.toDataURL(option.value).startsWith("data:" + option.value + ";");
  if (option.disabled) option.textContent += "（浏览器不支持）";
}
if (format.selectedOptions[0]?.disabled) {
  format.value = Array.from(format.options).find(option => !option.disabled)?.value ?? "image/png";
}
renderSettings();
