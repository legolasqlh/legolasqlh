# 升级说明：Ver1.25c → Ver1.26（颜色条贴合 · 选中呼吸灯）

> 本版从 **Ver1.25c 源码**派生，独立目录 `Archer_Diagram_Ver1.26/`。Ver1.25c 及更早版本的源码与 exe 均未改动。
> package.json version `1.26.0`，显示名与产物名 `Ver1.26`。

## 本次改动

### 1. 颜色条贴合设备框圆角

此前颜色条是一个普通 `<rect>`：横向布局贴在卡片顶边、纵向布局贴在左边，但它是直角/小圆角矩形，而卡片本身是 `rx=9` 的圆角框——颜色条两端会越出圆角，视觉上像浮在框外。

Ver1.26 改为：

- `renderCanvas()` 在 `<defs>` 中为每个设备生成 `<clipPath id="na-<设备ID>">`，其中矩形与卡片**内缘**一致（四边内缩 `1.2px`，圆角 `7.8px = 9 - 1.2`），因此裁剪边界与卡片圆角弧线重合。
- 颜色条绘制时带 `clip-path="url(#na-<设备ID>)"`，并内缩 1.2px 绘制，最终形状严格沿卡片圆角走，卡片描边完整可见。
- 横向（lr）：顶边色带，高 5px；纵向（tb）：左边色带，宽 5px。两种方向的色带都完整贴合圆角。
- 颜色条不参与命中测试（`pointer-events: none`），不影响端口拖拽、框选与设备点击。

### 2. 选中状态下的呼吸灯

- 选中的颜色条追加 `is-selected` 类。
- `css/app.css` 新增：

```css
@keyframes rd-accent-breathe {
  0%, 100% { opacity: .38; }
  50%      { opacity: 1; }
}
.node-accent.is-selected {
  animation: rd-accent-breathe 2.8s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  .node-accent.is-selected { animation: none; opacity: 1; }
}
```

- 周期 2.8 秒，明暗来回渐变（类似呼吸灯），取消选中立即恢复常亮。
- 系统开启「减少动态效果」时不播放动画。

### 3. 导出不受影响

`exportSvgString()` 在导出前 `R.sel.clear()` 并重绘，因此导出图中颜色条不带 `is-selected`、不含动画关键帧名；`clipPath` 与色带本身保留，PNG / PDF 显示正常。导出后自动恢复原选中集合。

## 变更文件

| 文件 | 说明 |
| --- | --- |
| `js/render.js` | 生成逐设备 clipPath；颜色条几何、class、clip 引用 |
| `css/app.css` | `.node-accent` 与 `@keyframes rd-accent-breathe` |
| `VERSION` / `package.json` / `main.js` / `index.html` | 版本号 1.26.0 / 显示名 Ver1.26 / 产物名 |
| `CHANGELOG.md` | 新增 Ver1.26 条目 |
| `rea-evidence/cdp-lib-v126.cjs` | 指向 Ver1.26 的 CDP 探针库 |
| `rea-evidence/w72-v126.cjs` | 24 项真实渲染验证探针 |
| `rea-evidence/w72-shot.cjs` + `v126-*.png` | 呼吸两相位与 tb 布局截图 |

## 验证结果

`w72-v126.cjs`：**24/24 全绿**

- 版本标识、每个设备一条裁剪路径、裁剪矩形与卡片内缘数值一致、裁剪区不越界
- 颜色条几何/颜色/clip 引用/非命中；选中类存在与否
- 动画名称 `rd-accent-breathe`、时长 `2.8s`、无限循环、实际处于 running、透明度随时间变化
- 取消选中后动画停止；tb 布局竖条贴合且动画正常
- 导出保留色带与裁剪、无 `is-selected` / 动画残留、导出后选中恢复
- 真实鼠标双击改标签、No.N 复制编号、简/繁/英三语回归，页面无报错

`w73-asar-v126.cjs`：**18/18 全绿**（asar 内版本号/标题/产物/模块齐全，新裁剪与呼吸代码、导出清空选中、以及双击与编号等回归）。

`w74-exe-v126.cjs`：**3/3 全绿**（打包后的免安装 exe 正常启动、持续运行、无启动错误输出）。

截图：`v126-phase1.png`（呼吸暗相位）、`v126-phase2.png`（呼吸亮相位）、`v126-tb.png`（纵向布局竖条贴合），亮度实测约 0.54 → 0.77。

## 产物

- `Archer_Diagram Ver1.26.exe`（免安装版）
- `Archer_Diagram Ver1.26 Setup.exe`（安装版）
