# Image Compressor

Download the versioned HTML file from the release and open it in a browser.
Drop or select a static PNG, JPEG or WebP image. Choose the output format,
optionally set the longest edge in pixels, and adjust quality for JPEG or
WebP. The preview and the two size readouts update before downloading.

Resize keeps the aspect ratio and only shrinks the image. PNG and WebP
preserve transparency. JPEG uses a white background. An image re-encoded
to a different format may be larger than the source, and the size readouts
show the actual result.

All processing happens in the open page. The app accepts one image up to
32 MiB, 8192 pixels on its longest edge, and 32 million pixels in total.
Chromium and Firefox can export all three formats. Browsers with no native
WebP encoder, such as the tested WebKit build, can export JPEG and PNG.

## Build and test

From the repository root, use Node.js 22 or later and run

```sh
node image-compressor/build.mjs
node --test image-compressor/image-compression.test.mjs
npm run test:browser -- --grep 'image compressor'
```

The build puts the HTML, manifest and license in `image-compressor/dist/`.
