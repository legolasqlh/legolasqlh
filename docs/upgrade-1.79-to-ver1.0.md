# Archer_Diagram Ver1.0 — 从 V1.79 升级说明

新版本正式定名 **Archer_Diagram Ver1.0**。它在 V1.79 的完整功能集之上，新增三项能力，并修正了一处历史遗留的标签本地化问题。目录名 `Archer_Diagram_Ver1.0`，产物名 `Archer_Diagram Ver1.0.exe` / `Archer_Diagram Ver1.0 Setup.exe`。

## 1. 添加的图可调整大小 / 亮度 / 对比度

此前「添加图」导入的底图（JPG / PNG / DXF 等）只能移动并设置透明度。Ver1.0 起：

- 左侧工具栏新增 **▧ 图片工具（快捷键 I）**。点击该工具后，图片/图纸变为可选中对象。
- 选中后画布上出现 **8 个缩放手柄**（四角 + 四边），可直接拖拉放大缩小（DXF 按 scale 缩放，位图按宽高缩放）。拖动图片本体可移动。
- 右侧检查器新增：宽度、高度、宽高比、亮度（0–200%）、对比度（0–200%）、透明度（5–100%）、重置调节、删除图片。
- 亮度/对比度通过每张图独立的 SVG `<filter>`（`feComponentTransfer`）实现，因此 **PNG / PDF / SVG 导出会保留调节效果**，不是只在屏幕上看得到。
- 数据模型新增 `brightness` / `contrast` 字段，默认 100；旧计划载入时自动补默认值，渲染与以往完全一致。`removeSelection()`（Del 键）也能删除选中的底图。

相关改动：`js/store.js`（字段 + `underlayBox()` + 删除）、`js/render.js`（过滤镜、手柄、检查器面板）、`js/ui.js`（工具、指针手势、检查器绑定）、`css/app.css`、`index.html`。

## 2. 中英文界面自动检测 + 全量双语

- 首次启动时按 `navigator.language` / `navigator.languages` **自动选择中文或英文界面**（`zh-*` → 中文，其余 → 英文）。用户通过语言按钮手动切换过的选择写入 localStorage，之后始终优先，不会被自动检测覆盖。
- 审计并补齐了 i18n 映射表（新增约 50 个键），中文界面不再残留硬编码英文标签：
  - 检查器字段（项目 / 计划名称 / 项目编号 / 状态 / 客户 / 场地 / 日期 / 备注 / 快捷键 / 标签 / 器材 / 品牌 / 重量 / 机柜 U / 颜色 / 线材类型 / 长度 / 区域标签 / 文字 / 字号 等）全部走 `t()`。
  - 「添加器材」自建弹窗的 Name / Manufacturer / Category / Inputs / Outputs / Preview，底部状态栏 items / cables / selection / tool，以及 Fit / Totals 等静态标签，全部改为 `data-i18n`。
  - 状态栏的动态文案（选中数量、工具名）也随语言切换。
- 审计结果：`missing translations: 0`。

相关改动：`js/i18n.js`、`js/render.js`、`js/ui.js`、`index.html`。

## 3. 版本与品牌

- 产品名统一为 **Archer_Diagram**（下划线），版本标识 **Ver1.0**。
- 更新位置：`VERSION`、`package.json`（version / productName / 两个 artifactName）、`main.js`（窗口标题）、`index.html`（title / 品牌栏）、PDF Producer 字段。

## 兼容与验证

- V1.77 / V1.78 / V1.79 的功能全部保留：右下四按钮与「选项」弹窗、中键平移、功耗来源分级、设备表功率匹配、Teranex AV 智能联想、画框 8 手柄缩放等。
- 回归探针：`rea-evidence/w55-regress.cjs`（全绿）、`w53-v100.cjs`（图片功能，全绿）、`w54-lang.cjs`（双语，全绿）。
- 旧版本（1.7 / 1.74 / 1.77 / 1.78 / 1.79）源码与 exe 哈希保持不变，未做任何修改。
