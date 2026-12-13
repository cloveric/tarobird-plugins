import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "drawing-board",
  version: "2.3.0",
  icon: "drawing",
  title: "Drawing Board",
  titleZh: "绘画板",
  description: "Paint offline with textured brushes, shapes and text. Preview and duplicate layers, save projects or export PNG.",
  descriptionZh: "离线绘画，支持多种笔触、图形和文字，可预览和复制图层、保存工程或导出 PNG。",
  modules: ["../image-compressor/image-compression.mjs", "drawing.mjs", "project.mjs", "messages.mjs", "app.mjs"],
  capabilities: ["storage.device", "files.export"],
});
