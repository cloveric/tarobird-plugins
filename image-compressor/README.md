# Image Compressor

Download the versioned HTML file from the [release](https://github.com/cloveric/tarobird-plugins/releases/tag/image-compressor-v2.1.0) and open it in a browser. Drop, paste or select one static JPEG, PNG, WebP, BMP, or single-frame GIF.

- Select JPEG, PNG, WebP, or BMP in **转换格式**. JPEG and BMP composite transparency onto white. PNG and WebP preserve transparency. The JPEG and WebP quality slider changes file size and visual quality.
- Keep the original size, scale by 1–200%, enter both dimensions, or set a maximum edge. Locked dimensions preserve the original aspect ratio. Longest-edge presets of 512, 1080, 1920, and 2560 pixels only shrink.
- Use **对比** to compare the original on the left with the output on the right. Drag the divider or move it with the arrow keys. Both sets of dimensions and file sizes appear next to the preview.
- Use **保存图片** in TaroBird to choose a destination for a file up to 32 MiB. The standalone page uses your browser's download action. Canceling leaves the conversion ready to save again.

Processing is local and works offline. The image must be at most 32 MiB, 8192 pixels along either edge, and 32 million pixels in total. The dimension limits also apply to outputs, and BMP output has a 32 MiB cap. A browser without a native WebP encoder dims that output option.

## Build and test

From the repository root, use Node.js 22 or later and run

```sh
node image-compressor/build.mjs
node --test image-compressor/image-compression.test.mjs
npm run test:browser -- --grep 'image compressor'
```

The build puts the HTML, manifest and license in `image-compressor/dist/`.
