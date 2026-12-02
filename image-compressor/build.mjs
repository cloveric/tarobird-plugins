import { buildStandalone } from "../scripts/build-standalone.mjs";

await buildStandalone({
  directory: import.meta.url,
  slug: "image-compressor",
  version: "1.0.0",
  title: "Image Compressor",
  titleZh: "图片压缩与转换",
  description: "Resize and convert PNG, JPEG, and WebP locally with a preview and a file size comparison.",
  descriptionZh: "本机压缩、缩放和转换 PNG、JPEG、WebP，支持预览和体积对比。",
  modules: ["image-compression.mjs", "app.mjs"],
  capabilities: ["files.export"],
  blobImages: true,
});
