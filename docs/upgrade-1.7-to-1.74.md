# 升级内容清单：1.7 → 1.74

> 基线：`archer-digram-v17-backup/`（1.7备份版，V1.7 功能集重建）
> 目标：`archer-digram/`（V1.74，版本 1.74.0）
> 生成时间：2026-11-16
> 依据：`CHANGELOG.md` V1.71–V1.74 条目、`README.md`、两份源码的实际文件/API/IPC/CSV 差异、`rea-evidence/` 回归探针
> 配套机器可读版：`docs/upgrade-1.7-to-1.74.json`

---

## 0. 总览

| 批次 | 版本 | 主题 | 新增模块 | 主要风险 |
|---|---|---|---|---|
| 1 | 1.7.0 → 1.71.0 | 功耗溯源 / 框选总功耗 / 图纸叠底 / 本地设备库 | `power-data.js`、`asset.js`、`gearlib.js` | 新增 Electron IPC 桥与 localStorage 数据迁移，必须最先落地 |
| 2 | 1.71.0 → 1.72.0 | 功耗可预估 / 可编辑清单 / 多图导入 / 三按钮 | — | 功耗口径反转（未知 → 参考估算），自定义栏位 API 换层 |
| 3 | 1.72.0 → 1.73.0 | Excel 设备表 / 检查器联动 / NOTES / 预设 / 界面合并 | `xlsx.js`、`gearbook.js` | 依赖批次 2 的 `listCols` 体系；大量 UI 结构重写 |
| 4 | 1.73.0 → 1.74.0 | 设备与线材合并清单 CSV | — | 依赖批次 3 的 `export.js` 区块结构 |

**共 5 个新增 JS 模块、4 个新增文档、9 个 Electron IPC handler、约 110 行新增 CSS、约 109 行新增 i18n。**
批次不可跳步：V1.73 依赖 V1.72 的 `listCols/listVals`，V1.74 依赖 V1.73 的 `csvBlock`/栏位体系。

---

## 1. 批次 1 — V1.71（底座）

### 1.1 新增模块
| 文件 | 作用 |
|---|---|
| `js/power-data.js` | 官方功耗规格表 `RDPower.VERIFIED`，每条带官方 URL 与 `exact` 精确型号保护，`lookup(name, maker)` |
| `js/asset.js` | `RDAssets`：底图资产模块，内存缓存 + DXF→SVG 解析（LINE / LWPOLYLINE / CIRCLE / ARC / TEXT，Y 轴翻转），DWG 提示另存 DXF |
| `js/gearlib.js` | `RDGearLib`：本地设备库 schema v2，字段规范化、导入导出去重、磁盘持久化 |

### 1.2 主进程 / 预加载（新增 9 个 IPC handler）
`main.js` 注册 `fs:pick-image`、`fs:pick-library`、`fs:choose-folder`、`fs:read-asset`、`fs:write-asset`、`fs:read-library`、`fs:write-library`、`fs:get-library-path`、`fs:set-library-path`。
`preload.js` 在原有 `activation.json` 桥之外新增 `contextBridge.exposeInMainWorld('archerFS', {...})`；**`contextIsolation` 保持开启**。渲染进程检测 `archerFS.has`，纯浏览器 / CDP 探针下回退 localStorage + `<input type=file>`。

### 1.3 数据模型与迁移（`js/store.js`）
- `plan.underlays = []`：底图以 `assetId` 引用，**大图不内嵌进 plan JSON**（绕开 localStorage 约 5MB 限制），导出时内嵌 `data:` URL。
- `watts === null` 表示「未知但可编辑」；旧计划里 `watts: 0` 一律迁移为 unknown，避免把「没有数据」误当 0 W。
- `it.powerSource = { kind, url, note, model }`，kind 取值 `datasheet` / `user` / `unknown`（批次 2 增加 `category_estimate`）。
- `bounds()` 计入底图，保证 FitView / PNG / PDF 的 viewBox 覆盖叠底。
- 新增 API：`selectionPower()`、`addBlankItem()`、`addPortsBulk()`、`addUnderlay/updateUnderlay/removeUnderlay/underlays()`、`move()`。
- `js/data.js` 把 `RDPower.lookup()` 结果注入 10401 条库条目的 `watts` / `powerSource`。

### 1.4 UI 与交互
- 右下角四按钮：框选 / 添加图 / 删除 / 添加器材；「选项 ▾」迁至顶栏。
- 框选（`M`）：矩形多选 + HUD `#selPower`「已选 N 台 · 总功耗 X W · 未知 N 台」；**未知不计入求和**。
- 检查器新增功耗、功耗来源、未知台数、价格；可手填功耗（填后 `kind = 'user'`）。
- 顶栏「＋ 设备 ▾」为本地库入口；左栏「+ 新建」打开自建器材面板（品牌 / 类型 / 名称 / 输入·输出接口型号种类数与接口数量 / 功耗 / 租赁价 / 采购价 / 官网主页）。
- `index.html` 新增 `underlayFile`、`libraryFile`、`newGearBtn/newGearMenu`、`bStats`、`bRental`、`bPurchase`、`bBulkIn/bBulkOut/bBulkAddIn/bBulkAddOut`、`selPower`。

### 1.5 导出
设备清单 / 集成清单 CSV 新增 `watts_per_unit`、`watts_total`、`power_source` + 价格、官网、接口统计列；清单预览新增「功耗/台」「功耗来源」列。

### 1.6 口径（用户确认）
> 「如果没有明确给出的，可以在功耗栏标注未知，且可编辑的状态」／「计入并标注（推荐）」

即：不编造数值、不做类别估算；只有官方依据才填值；手填值计入求和但界面 / CSV 显式标注来源。

### 1.7 文档与验证
`docs/power-audit.md`（含 ATEM 宽松正则误配 34 条 → 收紧精确匹配、覆盖 19/10401 的记录）；
`rea-evidence/w44-v171.cjs`（40 项）、`w44-asar-v171.cjs`（19 项）。

---

## 2. 批次 2 — V1.72（功耗口径反转 + 可编辑清单）

### 2.1 功耗：官方核对 + 参考估算
> 用户口径：「设备的功耗数值可以预估并呈现，状态依旧时可编辑，Black magic 的设备在 BMD 等官网中可以查询，请自行搜索并查询。」

- `power-data.js` 新增 `ESTIMATES`（同系列官方功耗区间的参考估算，note 明确「非官方标称值」）与 `PASSIVE` 无源排除表（线材、镜头、三脚架等不猜测）。
- 联网核对 **Blackmagic Design 官方 Tech Specs**，新增约 20 条带 URL 的官方规格：ATEM Mini Pro ISO / Extreme / Extreme ISO G2、ATEM SDI 系列、Television Studio HD8 / 4K8、Constellation、HyperDeck Studio、Studio Camera、Studio Converter、Streaming Bridge 等。
- 覆盖率：官方 **72** 条、参考估算 **2476** 条、未知·可编辑 **7853** 条（全库 10401）。
- 优先级：`user` > `datasheet` > `category_estimate` > `unknown`；清单 / HUD / CSV 均标注来源。
- `js/data.js` 新增 `powerStats()`（verified / estimated / unknown）。

### 2.2 可编辑清单与 Pro 导出
- 清单预览四个页签（设备 / 线材 / 接口 / 接线明细）**全部可编辑**；设备清单的品牌 / 功耗/台 / 用途标签单元格可直接编辑并写回画布实例。
- 新增 API：`listCols` / `listVals` / `addListCol` / `removeListCol` / `setListVal` / `listVal` / `setBomField`（`gear` 兼容 V1.6 的 `customCols/customVals`）；`BOM_EDIT_FIELDS` 定义可写字段。
- 四类 CSV 全部带出用户加入的信息（设备 / 集成 / 线材 / EFP 使用），价格、官网、接口统计 + 各页签自定义列；免费版仍只读且不含自定义列。
- 新增渲染助手 `customBar()` / `editCell()` / `listCell()` / `proCols()` / `KNOWN_COLS`。

### 2.3 画布与本地图片
- 「删除」按钮**移除**，右下角改三按钮；删除仍用 Del 键与右键菜单。
- 「添加器材」一键新建空白可自定义接口的设备框（不再弹菜单）。
- `RDAssets.pickMany()` + `main.js` 的 `properties: ['openFile','multiSelections']` + 显式 `IMAGE_MIME` 映射：一次多选 JPG / PNG / GIF / WebP / BMP / TIFF / SVG / AVIF + DXF，自动叠底。

### 2.4 验证
`w45-v172.cjs`（32 项）、`w45-asar-v172.cjs`（26 项）；`docs/power-audit.md` 追记 V1.72 口径与 BMD 官方规格表。

---

## 3. 批次 3 — V1.73（Excel / 联动 / 预设 / 界面合并）

### 3.1 新增模块与参考表
| 文件 | 作用 |
|---|---|
| `js/xlsx.js` | 零依赖 OOXML 编解码：写出 `[Content_Types].xml` / workbook / rels / styles / worksheets（inlineStr、冻结表头、STORED ZIP + 自写 CRC32）；读取支持 STORED 与 DEFLATE（`DecompressionStream('deflate-raw')`）、sharedStrings、workbook rels |
| `js/gearbook.js` | `RDGearBook`：13 列设备表、字段说明、中英表头别名、`portSpec/parsePortSpec`、`importRows()`、`referenceSheets()`、`exportLibrary()`、`downloadReference()` |
| `docs/Archer-设备表参考表.xlsx` | 4 sheet：设备表模板 / 字段说明 / 接口型号对照 / 使用说明（25,943 B） |

13 列：品牌、类型、设备名称、输入接口、输入型号种类数、输入接口总数、输出接口、输出型号种类数、输出接口总数、功耗(W)、租赁价、采购价、备注。**接口明细列为唯一事实来源，四个计数列导出时派生、导入时忽略。**

### 3.2 数据结构与联动
- 自定义栏位值落到**设备实例** `it.listVals`；`normalize()` 迁移 V1.72 的 `plan.customVals`（按 `category+name` 行键）到匹配 item，双向兼容。
- 每个 item 补 `notes` 与 `listVals`；新增 `setItemCol()` / `renameListCol()` / `nextNotesName()` / `columnSchema()`。
- 检查器新增 `data-itemcol` 输入区，显示 `R.listCols('gear')` 全部栏位；清单预览新增栏位立即出现在检查器，反之亦然。
- `＋NOTES` 自动命名 `NOTES1/2/3…`；栏位名用 `<input class="bom-col-name">` 直接重命名，`renameListCol()` 同步迁移 `customVals/listVals` 与所有 `it.listVals`。
- 新增栏位**恒追加最后一列**；`fitBom()` 动态生成 `<colgroup>` + `table-layout: fixed` + `--bom-fs/--bom-pad` 自适应，任意多列压在一个页宽内（`@media print` 同样生效）。
- 检查器 / 自建面板 / CSV **移除「官网主页」与「Job / asset ID」**（旧数据兼容保留）；`js/export.js` 的 `homepage` CSV 列改为 `notes`。

### 3.3 预设（两种）
`PRESET_KEY = 'archer.presets.v1'`，存 localStorage：
- `saveColumnPreset()` / `applyColumnPreset()`：提取检查器内全部新增栏位与 NOTES 命名，跨计划复用；
- `savePlanPreset()` / `applyPlanPreset()`：保存整套设备 / 连线 / 底图 / 栏位；
- 另有 `presets()` / `deletePreset()`；「预设 ▾」新增「保存为预设」区，可命名、套用、删除。

### 3.4 UI 合并
- 顶栏移除「选项 ▾」下拉（`optsBtn` / `optionsMenu`）；网格吸附、端口吸附、布局方向保留专用按钮，线缆显示改为独立 `#toggleCables`。
- 「清单预览」并入「导出 ▾」首项 `data-act="preview"`；独立 `#bomBtn` 隐藏但保留（`B` 快捷键与自动化仍可用）；预览弹窗内重复的设备 CSV / 线材 CSV / 打印按钮隐藏保留兼容入口。
- 右下三按钮统一 `.act.tile`（SVG 图标 + 文字）：**框选功率 / 添加图 / + 添加器材**。
- `builderStats()` 修正：给端口补 `d:'in'/'out'`，解决输入/输出读数恒为 0；`collectBuilder()` 不再读 `bHomepage`。
- `index.html` 新增 `gearXlsxFile`、`toggleCables`，`＋ 设备 ▾` 加入「导入 Excel 设备表…／导出 Excel 设备表／生成参考表 (Excel)」；脚本加载追加 `js/xlsx.js`、`js/gearbook.js`。
- `js/i18n.js` 新增约 90 个中文键（Excel、预设、NOTES、重命名、参考表、功耗来源等）。注意：**带 `▾` 的文案必须把箭头写进 i18n key**，否则中文模式会丢箭头。

### 3.5 验证
`w46-v173.cjs`（31 项）、`w46-asar-v173.cjs`（29 项）。

---

## 4. 批次 4 — V1.74（导出清单合并）

### 4.1 导出结构
`js/export.js`：
- `toCsv()` → `csvBlock()`，新增 `cableSummaryBlock()` / `cableMergedBlock()`。
- `exportBomCsv()` 改为**单文件三区块**：
  1. 设备明细 + TOTAL（表头 `category,gear,maker,qty,unit_weight_kg,total_weight_kg,rack_u,watts_per_unit,watts_total,power_source,labels,rental_price_cny,purchase_price_cny,notes,in_types,in_ports,out_types,out_ports` + `gear` 自定义列）；
  2. `# 线材统计 · 按类型汇总`（cable_type / qty / total_m / avg_m / max_m / min_m / direction + 合计）；
  3. `# 线材统计 · 合并同类项（类型 + 长度）`（no / cable_type / length_m / qty / total_m / direction / cable_labels + `cables` 自定义列 + 合计）。
- 区块间空行 + `#` 标题行；文件名 `-equipment-list.csv` → **`<计划名>-equipment-and-cable-list.csv`**；Toast 汇报设备件数、线材根数 / 总长、总功耗。
- 菜单「设备清单 CSV」改名 **设备与线材清单 CSV**；可见「线材清单 CSV」移除，`RDExport.exportCableCsv()` 与隐藏按钮保留（输出与旧版逐字一致，自动化不受影响）。
- 边界：无线材仍输出两个表头与合计 0；只有线材没有设备的旧计划也能导出；完全空计划才提示「计划里还没有器材」。

### 4.2 版本同步
`1.73.0 → 1.74.0`：`package.json`（version + NSIS/portable artifactName）、`VERSION`、`index.html` 标题与角标、`main.js` 窗口标题、`README.md`、`CHANGELOG.md`、历史探针版本断言。

### 4.3 验证
`w47-v174.cjs`（44 项）、`w47-asar-v174.cjs`（33 项）。

---

## 5. 全局约束（升级时必须遵守）

1. **无 bundler**：`index.html` 的 `<script src>` 顺序即依赖关系；`js/power-data.js` 必须在 `js/data.js` 之前，`js/xlsx.js` 必须在 `js/gearbook.js` 之前。运行时脚本由 9 个（V1.7）增至 14 个（V1.74）。
2. **contextIsolation 开启**：一切文件能力走 `preload.js` 的 `archerFS` 桥，不要在渲染进程直接 `require('fs')`；必须保留浏览器回退路径（CDP 探针依赖它）。
3. **localStorage 约 5MB**：底图只存 `assetId`，导出时才内嵌 data URL；预设与本地库同样注意体积。
4. **Pro 门禁在 UI 按钮层**，不是导出函数内部；探针须点击真实按钮而非直接调 `RDExport.*`（历史 w42 曾踩坑）。
5. **i18n 以中文为 key**：`js/i18n.js` 的 `apply()` 会整体替换 `textContent`，带 `▾` 的文案必须把箭头写进 key。
6. **SVG 导出必须合法 XML**：`FONT` 字体串用单引号；`exportSvgString()` 保留 DOMParser 预检 + 剥 `font-family` 重试（V1.6 修复，不要回退）。
7. **端口方向完整性**：`connect()` 恒把 output 侧存为 `c.from`，拖动只改 x/y；`route.js` 的 `combPts()` / `route()` / `manRoute()` 修复不要被覆盖（w38 守卫）。
8. **CSV 兼容底线**：`exportCableCsv()`、四类 CSV 表头中的 V1.7 字段、`cableGroups()` 的 `signal|length` 合并键，是 w43 等历史探针的断言基础，只能追加不能破坏。

---

## 6. 建议执行顺序

1. 备份基线：`archer-digram-v17-backup/` 与 `dist/Archer-Diagram 1.7备份版*.exe` 保持只读，作为回退点。
2. 按批次 1→4 依次落地；每批次结束跑对应探针 + 全套历史回归，全绿再进下一批。
3. 数据迁移在 `normalize()` 里做，保证 V1.7 保存的旧计划能被 V1.74 直接打开（V1.71 的 `watts:0→unknown`、V1.72 的 `customVals→listVals`、V1.73 的 `notes/listVals` 补齐）。
4. 全部完成后 `npx electron-builder --win --x64` 生成 portable + NSIS，用 `@electron/asar` 校验包内 `js/*.js` / `index.html` / `package.json`，确认不是旧包改名。
5. **更省事的替代路径**：不必在 1.7 源码上逐补丁升级——直接以 `archer-digram/`（V1.74）源码与产物为目标，1.7备份版仅作回退副本。两者已在 `archer-digram/dist/` 并存，V1.74 两个 exe 的 sha256 未变。

---

## 7. 验证清单（升级后逐项过）

| 项 | 命令 / 探针 | 期望 |
|---|---|---|
| 语法 | `for f in *.js js/*.js; do node --check "$f"; done` | 全部通过 |
| V1.71 底座 | `node rea-evidence/w44-v171.cjs` | ALL PASS |
| V1.72 功耗/清单 | `node rea-evidence/w45-v172.cjs` | ALL PASS |
| V1.73 Excel/联动 | `node rea-evidence/w46-v173.cjs` | ALL PASS |
| V1.74 合并清单 | `node rea-evidence/w47-v174.cjs` | ALL PASS |
| 1.7 基线纯度 | `node rea-evidence/w48-v17-backup.cjs` | ALL PASS |
| 历史回归 | `w31 / w35 / w38 / w40 / w42 / w43` | 全绿，0 console error |
| 打包内容 | `w44..w47-asar-*.cjs` | 全绿（版本、新模块、IPC、CSV 结构命中） |
| 产物 | `dist/*.exe` + `sha256sum` | portable + NSIS 生成，哈希记录 |

---

## 8. 证据清单

| 证据 | 位置 |
|---|---|
| 逐版本变更原始记录 | `archer-digram/CHANGELOG.md` 第 3–90 行 |
| 功能说明 | `archer-digram/README.md`（第 70–97 行：设备与线材清单 CSV / Excel 设备表 / 预设 / 三按钮） |
| 新增模块 | `archer-digram/js/{power-data,asset,gearlib,xlsx,gearbook}.js` |
| 核心改动 | `js/store.js`（normalize / listCols / presets / selectionPower / underlays）、`js/render.js`（fitBom / customBar / 检查器 extraHtml）、`js/ui.js`、`js/export.js`、`js/data.js`、`js/i18n.js`、`index.html`、`css/app.css` |
| IPC 桥 | `archer-digram/preload.js` 第 26–45 行；`main.js` 的 9 个 `ipcMain.handle('fs:*')` |
| 参考表成品 | `archer-digram/docs/Archer-设备表参考表.xlsx`（25,943 B，4 sheet） |
| 功耗查证 | `archer-digram/docs/power-audit.md` |
| 规格与口径 | `archer-digram/docs/spec-v1.8.json`（状态 `CONFIRMED_AND_EXECUTED`）、`docs/spec-v1.8-确认清单.md` |
| 探针 | `rea-evidence/w44..w48*.cjs`（含 asar 校验） |
| 产物 | `archer-digram/dist/`：V1.74 portable `16786991…` / Setup `b33b3a4a…`；1.7备份版 portable `6c943ea9…` / Setup `ba36ef39…` |

---

## 9. 局限与未知

- **1.7备份版是按 V1.7 功能集重建**，不是原始 V1.7 二进制的逐字节复原（无 git、原始 exe / asar / 源码快照均已被清理）。因此本清单描述的是「功能与行为差异」，不是二进制补丁。
- 本清单基于 CHANGELOG、源码静态差异核对与探针结果整理，**未逐行 diff 全部代码**；个别实现细节以目标版本源码为准。
- 功耗数值来自 V1.72 联网核对的 BMD 官方 Tech Specs 与同系列参考估算；若重新执行升级或换数据源，需复核 URL 与估算口径。
- **反向兼容未验证**：V1.74 可读 V1.7 旧计划（`normalize()` 有迁移），但「V1.74 保存的计划能否被 1.7备份版完整读回」未测试；回退前请导出 JSON 备份。
- 参考表与 Excel 导入导出依赖 `DecompressionStream('deflate-raw')`，旧版 Chromium / 浏览器环境不支持时需另存 CSV。

---

## 10. 一句话结论

**从 1.7 升到 1.74，需要依次落地四个批次：功耗底座 + 本地文件 IPC（V1.71）→ 功耗估算与可编辑清单（V1.72）→ Excel 设备表 / NOTES / 预设 / 界面合并（V1.73）→ 设备与线材合并清单 CSV（V1.74）；共 5 个新模块、9 个 IPC、3 处数据迁移、一次 UI 重构，配套 11 套探针验证。若只是要使用最新版本，直接取 `dist/Archer-Diagram V1.74*.exe` 即可，1.7备份版保留作回退。**
