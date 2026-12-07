import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "image-compressor",
  version: "2.1.0",
  icon: "image",
  title: "Image Compressor",
  titleZh: "图片压缩与转换",
  description: "Resize images by percentage, exact dimensions or longest edge, and convert to JPEG, PNG, WebP or BMP offline.",
  descriptionZh: "离线按百分比、宽高或最长边调整尺寸，可转换为 JPEG、PNG、WebP、BMP 并对比原图。",
  modules: ["image-compression.mjs", "conversion.mjs", "messages.mjs", "app.mjs"],
  capabilities: ["files.export"],
  blobImages: true,
});
