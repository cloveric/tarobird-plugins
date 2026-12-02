# 绘画板

在[发布页](https://github.com/cloveric/tarobird-plugins/releases/tag/drawing-board-v1.0.0)下载 `drawing-board-1.0.0.html`，用浏览器打开。

- 用鼠标、触控或触控笔绘画，选择颜色和线宽，切换橡皮擦。
- 撤销、重做保留最近 50 步，清空也可以撤销。
- 按 Tab 聚焦画布，用方向键移动，空格落点，Shift 加方向键连线。Ctrl/Cmd+Z 撤销，Ctrl/Cmd+Shift+Z 重做。
- 浏览器允许本地存储时，同一地址可恢复最近一份草稿。刷新后可以继续画，撤销历史从本次打开重新记录。导出得到 1200 × 900 的白底 PNG。
- 全程可离线运行，绘画和草稿保存在本机浏览器。

## 构建

在仓库根目录用 Node.js 22 或以上版本运行 `node drawing-board/build.mjs`。输出位于 `drawing-board/dist/`。
