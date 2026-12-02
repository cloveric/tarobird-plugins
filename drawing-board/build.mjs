import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "drawing-board",
  version: "1.0.2",
  title: "Drawing Board",
  titleZh: "绘画板",
  description: "Sketch offline with a pen and eraser, undo edits, and export a PNG.",
  descriptionZh: "离线手绘，支持画笔、橡皮擦、撤销重做和 PNG 导出。",
  modules: ["drawing.mjs", "app.mjs"],
  capabilities: ["storage.device", "files.export"],
});
