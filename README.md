<p align="center">
  <img src="./doc/img/CR-TV.png" alt="LOGO" width="200">
</p>


# CR-TV 图片滤镜工作台

在 Windows x64 上双击 `CR-TV-1.1.0-Windows-x64.exe` 启动桌面版。应用和图片处理都在本地运行，可以离线操作。也可以用 Chrome 或 Edge 打开 [index.html](index.html) 使用网页版。

1. 选择一张静态 PNG、JPEG 或 WebP，也可直接拖到画布。支持最长边 16,384 像素、总像素 3,200 万以内的图片。
2. 选择滤镜预设。CRT 滤镜可在「常用」和「高级」里调节参数。「灰绿点阵 LCD」模拟早期功能机单色屏，可调长边像素数、明暗阈值、抖动强度和像素间隙。拖动分屏线比较原图和效果。切到「100%」可按原图像素查看，用滚动条移动画面。
3. 点击「导出…」并选择格式。保存的成品采用原图尺寸，PNG 保留透明区域，JPEG 将透明区域填黑并提供质量设置。

拖动一次滑杆记为一次历史操作。可用撤销、重做或 `Ctrl+Z`、`Ctrl+Shift+Z` 切换历史。换图会保留滤镜参数并开启新图的历史。

## 开发

页面使用原生 HTML、CSS 和 JavaScript。`src/settings.js` 定义参数与预设，`src/renderer.js` 在 Web Worker 中渲染预览和成品，`src/workbench.js` 管理导入、交互和下载。

首次开发时在项目目录运行 `npm ci`。运行 `npm start` 启动桌面版，运行 `npm run package:win` 将单个免安装 EXE 输出到 `dist/`。桌面版的窗口和系统保存对话框由 `desktop/main.cjs` 管理。

[查看原型评审稿](doc/CRT滤镜工作台-产品设计.md)
