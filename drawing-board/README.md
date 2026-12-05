# 绘画板

在[发布页](https://github.com/cloveric/tarobird-plugins/releases/tag/drawing-board-v2.1.2)下载 `drawing-board-2.1.2.html`，用浏览器离线打开。

- 钢笔、颗粒铅笔、平头马克笔和水彩各有独立笔触。提供 32 个预设色、自选色和最近 6 个用色，可调线宽及不透明度，橡皮只影响当前图层。
- 支持线条、箭头、矩形、椭圆和多行文字。拖出图形时按住 Shift 可约束角度或比例。
- 支持导入 PNG、JPEG 和静态 WebP，在最多 6 个图层内绘制，图层可改名、隐藏及调整顺序。
- 「保存工程」生成可再次打开的 `.tarodraw` 文件。「导出 PNG」生成 1200 × 900 的图像，可保留透明背景。
- 可撤销、重做最近 50 步。打开工程后可撤销并恢复原画与其背景设置。浏览器允许本地存储时，同一地址可恢复草稿。自动保存失败时，工具栏下方会提示保存工程。
- 按 Tab 聚焦画布。方向键移动、空格落笔、Shift 加方向键连续绘制。图形用两次空格确认起点和终点。Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Shift+Z 重做。

## 构建

在仓库根目录用 Node.js 22 或以上版本运行 `node drawing-board/build.mjs`。输出位于 `drawing-board/dist/`。
