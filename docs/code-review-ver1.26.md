# Archer_Diagram Ver1.26 代码审查与优化建议

> 审查日期：2026-11-22 ｜ 范围：全量源码（约 2.35 万行）+ 打包产物
> 方法：三个维度专项审查（性能/数据、安全/稳定性、体验/完整性）+ CDP 真实渲染实测复核。
> 性质：只读审查，未改动任何业务源码。实测探针见 `rea-evidence/w75-*.cjs`。

## 结论速览

代码整体结构清晰、模块化到位，i18n 三语 key 集合完整，路由算法已有两层缓存，导出前清空选中态等设计都是正面的。最值得优先处理的不是"新功能"，而是**几处会真正导致用户数据丢失或误操作的缺陷**——它们隐藏在成熟的交互路径里，常规功能测试覆盖不到。

按优先级分为四档，建议从 P0 开始。

---

## P0 — 建议尽快修（数据丢失 / 可被利用）

### 1. 撤销栈"先改后入栈"，6 处操作实际无法撤销 【实测确认】
`pushHistory()` 必须在修改前调用，但以下函数先改数据后入栈，撤销时弹出的快照已是修改后的状态，Ctrl+Z 等于没点：

| 位置 | 操作 |
| --- | --- |
| `js/store.js:1116` | `addCustomCol` |
| `js/store.js:1126` | `removeCustomCol`（连已填数据一起删） |
| `js/store.js:1176` | `addListCol` |
| `js/store.js:1189` | `removeListCol` |
| `js/store.js:1356` | `applyColumnPreset` |
| `js/store.js:1497` | `removeUnderlay`（删底图） |

**实测**：`addCustomCol('租价')` 后撤销，栏位仍在 `["A","B","租价"]`；`removeUnderlay` 后撤销，底图数量仍为 0。
**对比正确写法**：`removeSelection`(`store.js:845`)、`deleteCable`(`store.js:858`) 都是先 `pushHistory()` 再改数据。
**建议**：将上述 6 处 `pushHistory()` 前移到任何 `push/splice/delete/filter` 赋值之前；更稳妥是让 `pushHistory(beforeSnapshot)` 接受显式快照参数，消除顺序依赖。补 CDP 断言：操作后 Ctrl+Z 必须恢复原状态。

### 2. 套用「计划预设」整体覆盖当前计划，无确认、无撤销
`applyPlanPreset`(`store.js:1361-1370`) 直接 `state.plan = normalize(copy)`，不 `pushHistory()`，UI(`ui.js:2347-2364`) 也无 `confirm`。一次误点丢失画布全部设备、连线、底图，且 Ctrl+Z 无法恢复。删除预设同样无确认(`ui.js:2338-2345`)，而预设不在撤销栈中，属于永久丢失。
**建议**：套用前 `pushHistory()` + 二次确认（区分"套用栏位预设"可叠加 vs "套用计划预设"覆盖式）；删除预设加确认。

### 3. 保存失败"假成功"：写失败静默，UI 仍提示已保存
`writePresets()`(`store.js:1310-1313`) 失败时 `return false`，但三个调用点(`:1329,1343,1377`)全部忽略返回值，`saveColumnPreset/savePlanPreset` 无论如何都返回 `{ok:true}`，UI(`ui.js:2371-2374`) 据此 toast"已保存"。计划自动保存的 `setItem` 失败也是空 catch(`store.js:220`)、授权写入失败同样静默(`license.js:72`)。配额满/隐私模式下用户毫无察觉，重启后数据丢失。
**建议**：失败状态向上传递，UI 明确提示并建议导出备份；写入后回读校验；localStorage 不可用时降级到项目已有的 `archerFS` 文件通道。

### 4. 导入的 JSON 字段未净化 → SVG 属性注入 【实测确认】
`esc()`(`render.js:13-15`) 只转义 `& < > "`，不区分属性/文本上下文；`normalize()`(`store.js:336-432`) 不校验 `color`/`id`/`url`。实测：导入 `color='red" onmouseenter="…'`、`id='n1" onmouseenter="…"'` 后，渲染出的 `<g>`/`<rect>`/`<clipPath>` **确实带上了 `onmouseenter` 事件属性**（`pwnColor/pwnId=false` 仅因无头浏览器未触发悬停）。渲染脚本可读 localStorage（授权状态、全部计划）并调用 `archerFS` 写文件——这是"分享计划 JSON"即可触发的攻击面。
**建议**：`escAttr()` 追加 `'`→`&#39;`、反引号、换行；颜色用 `/^#[0-9a-fA-F]{6}$/` 白名单，不合法回退默认色；id 用 `/^[A-Za-z0-9_-]+$/` 校验；`powerSource.url` 仅允许 https 且 `rel="noopener noreferrer"`。长远方案改用 DOM API 替代 `innerHTML` 拼接。

---

## P1 — 稳定性 / 安全加固

### 5. IPC 无 sender 校验，库路径可由渲染层任意指定
`main.js:95-164` 的 7 个 `ipcMain.handle` 均不检查 `event.sender`；`fs:set-library-path`(`main.js:135-141`) 接受任意目录并写入配置，后续 `fs:write-library` 写到该目录。结合第 4 条可升级为任意文件写入。
**建议**：每个 handler 首行校验 `event.senderFrame.url`；库路径强制解析到 `app.getPath('userData')` 子目录并校验前缀；preload 暴露面按最小权限收敛。

### 6. 授权是纯前端布尔标志，VIP 码明文内置（正向加固视角）
`isPro()`(`license.js:120-122`) 只读 localStorage 明文 JSON 的 `tier==='pro'`；`VIP_CODES=['ARCHERQIN']` 明文(`:32`)；`hwid()` 是存 localStorage 的随机 UUID(`:76-85`)，清缓存即新设备；`verifyOnLaunch()` 对 `onlineVerified:false` 直接跳过(`:179-190`)。全部 Pro 功能可零成本解锁，服务端"设备数上限"被前端标志架空。
**建议**：授权票据改服务端签发 + HMAC/非对称签名 + 过期时间，主进程校验后经 contextBridge 只读暴露；关键门禁移到主进程；时间取服务端；从客户端删除 `issue()`(`:220-230`)；正式版移除 `?act=`/`__ACTIVATION_URL__` 覆盖(`:88-104`)。

### 7. 弹窗打开时全局快捷键仍生效，可后台修改画布
全局 keydown 只守卫输入框(`ui.js:3151-3159`)，无"弹窗打开"守卫。弹窗中按 Delete/Ctrl+Z/方向键会改动后台画布，用户关闭弹窗才发现问题。paste 处理器反而有 `.overlay.open` 检查(`:3128`)，形成不一致。
**建议**：typing 检查后加 `if (document.querySelector('.overlay.open')) { Escape 分支; return; }`，把 Escape 关闭逻辑提前统一处理。

### 8. 导入 JSON 无大小/数量上限，原型键未过滤
`importJson`(`export.js:403-422`) 无 `file.size` 检查，items/cables 无数量上限；`normalize()` 接受 `__proto__`/`constructor` 键(`store.js:336-345`)，迁移循环 `it.listVals[c]=legacy[c]`(`:404-409`) 键完全来自导入数据。恶意文件可卡死渲染进程或造成原型污染。
**建议**：限制 file.size（≤10MB）与各类实体数量；`JSON.parse` 带 reviver 拒绝原型键；超大计划分批/Worker 渲染。

### 9. sandbox 关闭、空 catch 掩盖错误、导出兜底不足
- `sandbox:false`(`main.js:20`) 使 preload 保留完整 Node 权限；建议改 `sandbox:true`，把 `activation.json` 读取移到主进程，并显式 `webSecurity:true`。
- 20+ 处空 catch 覆盖 IO/授权/网络/指针捕获，网络请求 `postJSON` 无超时；建议统一 `console.warn`，网络加 5-10s 超时。
- 导出兜底只 strip `font-family`(`export.js:59-71`)，内嵌图片失败即整次导出失败且无降级；建议 Blob 替代超大 data URL、失败时降级导出 SVG 源文件、对 `blob` 判空。

---

## P2 — 性能

### 10. renderCanvas 每帧全量重建，滚轮缩放未走 rAF 【改动小、收益直观】
`renderCanvas()`(`render.js:200-592`) 每帧全量拼字符串 + `innerHTML` 重建(`:588`)，帧首 `buildRoutes` 遍历全部线缆。拖拽经 `requestRender()` rAF 合并，但**滚轮缩放**的 `zoomAt()`(`ui.js:55-64`) 直接同步调 `renderCanvas()`，连续滚动一帧内多次重建。
**建议**：先做最小改动——`zoomAt` 改用 `requestRender()`；中期做静态层/动态层分离、按 id DOM 复用；平移缩放只改 `<g id="world" transform>`。

### 11. save 双序列化无防抖；metrics 无缓存；route cache 超限全清
- `pushHistory()` 先 `snapshot()` 再 `save()`，一次操作 2 次全量序列化；多处 `pushHistory(); save();` 连写导致 4 次。建议合并写 + 尾部防抖 150-250ms。
- `metrics()`(`store.js:65-83`) 无缓存，一帧内对同一设备重复计算；建议 `WeakMap` 或帧内共享 Map。
- 路由缓存已有两层记忆化（正面），但 `cache.size>2000` 直接 `clear()`(`route.js:493`) 在大图纸下反复"清空→重算"抖动；建议 LRU 或按受影响矩形精准失效。

### 12. 启动阻塞：16 个脚本全同步，1.68MB 数据主线程解析
`index.html:434-449` 全部 `<script>` 无 `defer`/`async`。启动还会对 10,401 条设备逐条 `RDPower.lookup()`(`data.js:182`)。建议非首屏依赖改 `defer`/动态 import；eq-power 78KB 中 834/850 条 note 完全相同，可枚举压缩约 25%。

---

## P3 — 体验 / 一致性

### 13. Ver1.26 呼吸灯浅色主题对比度不足，选中描边色值不一致 【实测确认】
浅色卡片 `nodeFill=#ffffff`(`data.js:94`)，呼吸最低 `opacity:.38`(`app.css:341`) 时蓝色 `#4c8dff` 变极淡、黄色系几乎消失。选中描边硬编码 `#35d0ba`(`render.js:397`)，而浅色主题 `--accent=#0f9c8c`(`app.css:34`)——实测两者确实不一致。
**建议**：浅色主题用独立 keyframes 把最低不透明度提到 0.6-0.7，或给色加深色描边；选中描边改用 `var(--accent)` / `PAL().accent`。

### 14. 繁体表残留简体字与大陆用词
`两個` 应在台湾用 `兩個`（`i18n.js:712,867,895,896,898`）；「已恢複自動走線」应为「已恢復」(`:981`)；「PDF 文檔」应为「檔案」(`:649`，同文件 `:909` 已用「檔案」)。自检脚本 `_gen-zhtw-v123.py` 只查自建映射表，`两` 不在其中故漏检——与 CHANGELOG"简字残留 0"的承诺矛盾。
**建议**：补映射并把自检改为"任何 CJK 字符若与简体字表重合即报警"。

### 15. 文档与代码出入
`README.md:1` 标题仍为 `Archer Digram V1.79`（实际 Ver1.26）；`:137` 写「Delete/Backspace 删除选中」，但 Ver1.24 起 Backspace 仅删字(`ui.js:3194-3201`)；「已知限制」中"无多线分道""无手工拖动线缆拐点"与正文实现自相矛盾；「导出文件名跟随语言」不成立（后缀固定英文）。
**建议**：以 Ver1.26 重写 README 头部与限制章节。

### 16. 其他体验项
- 导出 PNG/PDF 无进度反馈，失败 toast 不可操作(`export.js:125-155`)；建议按钮 busy 态 + 失败原因 + 重试入口，toast 加 `role="status"`。
- 关闭端口吸附时拖线失败得不到"为何连不上"的解释(`ui.js:93-94`)：`evaluateSnap` 在 `snapPorts` 关闭时连拒绝原因都不算；建议几何判定与吸附开关解耦。
- 原生文件对话框标题/filter 硬编码中文(`main.js:98,117,128`)，不随三语切换；建议 IPC 传当前语言。

---

## P4 — 清理

### 17. 根目录 library-data.js 是冗余副本
与 `js/library-data.js` MD5 完全相同（1,679,247 字节）。`index.html:438` 只加载 `js/` 那份，`package.json` 打包也只含 `js/**/*`——**运行时没有重复加载**，仅源码树冗余且改数据需两份同步。建议删除根目录副本。

---

## 建议的下一步（我的推荐）

如果只挑一批做，建议按这个顺序：

1. **先修 P0 的 1/2/3**——都是"用户以为成功了其实数据没了/操作没生效"，属于信任问题，且改动集中在 `store.js` + 少量 `ui.js`，风险低、收益高。
2. **再修 P0 的 4 + P1 的 5**——属性注入与 IPC 路径校验是同一条攻击链，一起处理最划算；如果计划做授权加固（P1-6），可以同期规划。
3. **P2-10 的缩放 rAF 一行改动**顺手带上；其余性能项等有实际卡顿反馈再投入。
4. **P3-13 的浅色主题呼吸灯**是我这次交付的功能，建议一并修正（改动很小）。

请告诉我你想先做哪几项，我按你选的范围派生新版本（默认 Ver1.27）并逐项验证。也可以直接说"P0 全做"或"按你推荐来"。
