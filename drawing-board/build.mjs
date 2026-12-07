import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "drawing-board",
  version: "2.2.0",
  icon: "drawing",
  title: "Drawing Board",
  titleZh: "绘画板",
  description: "Paint offline with textured brushes, shapes, text, images, and layers. Save editable projects or export PNG.",
  descriptionZh: "离线画板，支持多种笔触、图形和文字、图片与图层。可保存工程或导出 PNG。",
  modules: ["../image-compressor/image-compression.mjs", "drawing.mjs", "project.mjs", "messages.mjs", "app.mjs"],
  capabilities: ["storage.device", "files.export"],
});
