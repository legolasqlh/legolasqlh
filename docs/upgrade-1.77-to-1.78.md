# 升级内容清单：V1.77 → V1.78

> 目标：`archer-digram-v1.78/`（版本 **1.78.0**）
> 基线：`archer-digram-v1.77/`（V1.77，1.77.0）

## 用户本轮需求与落地

| # | 需求 | 落地结果 | 来源 |
| --- | --- | --- | --- |
| 1 | 设备单第一页的功率与设备匹配、填充到对应设备 | `Archer_EQ.xlsx` 第一页 1,693 条功率值 100% 匹配入库；1,005 台标记「设备表实测」，导出 CSV 注明来源 | **V1.78 新增** |
| 2 | 画布上的画框画好后可直接拖拉放大缩小 | 选中 zone 后显示 8 个缩放手柄，拖角/拖边改尺寸，检查器联动，40px 最小尺寸 | **V1.78 新增** |
| 3 | 升级为 1.78 版本 | 1.77.0 → 1.78.0，全套标识与产物名同步 | V1.78 |

## 一、设备表功率填充

### 提取（tools/gen-eq-power.cjs）
- 源：`C:/Users/legol/Desktop/Archer_EQ.xlsx`，第一页「设备目录(去重)」，12,078 条。
- 列：C=名称 / D=品牌 / J=功率(W)；1,693 条有值，10,385 条空；另有「功率查询明细」46 条官网说明。
- 关键修复：项目自带 `RDXlsx.read()` 对缺列行有**列错位 bug**（表头「序号」串进功率列），故生成器改用 ZIP central-directory 直读 + sharedStrings + 单元格坐标解析。
- 提取的原始映射落盘于 `docs/eq-power-from-excel.json`（12,078 条），来源说明落盘于 `docs/eq-power-source-detail.json`（46 条）。

### 索引与匹配（js/eq-power.js，55 KB）
- 850 个**归一化名称**键：小写、仅保留 `[a-z0-9\u4e00-\u9fa5]`，统一 `Blackmagic` / `Black Magic Design` / `BMD` 等写法。
- 1,693 条 100% 命中库，0 落空；12 个同名字号多值按**众数优先、平局取大**消歧，原始出现次数保留审计。
- 官网说明按型号并入 note，其余标注「设备表实测功耗（Archer_EQ.xlsx · 官网核对）」。

### 接入与优先级
- `RDPower.lookup()` 最前面查 `RDEqPower.lookup(nm)`，命中即返回 `kind:'equipment_sheet'`。
- 优先级：`user`（手填）> `equipment_sheet`（设备表）> `datasheet`（官方）> `category_estimate`（估算）> `unknown`。
- `powerStats()` 新增 `sheet` 桶；`sourceLabel('equipment_sheet')` → 「设备表实测」。
- 覆盖率：官方 17 / 设备表 1005 / 估算 8090 / 未知 1289 = **87.6%**（全库 10401）。

### 导出
- 设备清单 CSV 末尾 `power_source_label` 新增「设备表实测」，`power_note` 写明来源说明或官网原文。
- 既有列顺序与线材统计三区块不变。

## 二、画框拖拉缩放

- `js/render.js`：选中 zone 渲染 8 个 `.zone-handle`（nw/n/ne/e/se/s/sw/w），方向光标 `nwse/nesw/ns/ew-resize`。
- `js/ui.js`：`pointerdown` 优先识别手柄 → `zone-resize` 模式；`pointermove` 四角改 x/y/w/h、四边改单轴，`R.snap` 网格吸附 + 40px 最小尺寸；`pointerup` 经 `endEdit()` 提交撤销历史。
- `css/app.css`：`.zone-handle` hover 高亮。
- 工具提示与 i18n 更新为「画好后拖动边框上的手柄可放大缩小」。
- 检查器 Width/Height 与手柄双向联动。

## 三、变更文件清单

| 文件 | 变更 |
| --- | --- |
| `js/eq-power.js` | **新增**：1,693 条设备表功率索引（850 键） |
| `tools/gen-eq-power.cjs` | **新增**：Excel → eq-power.js 生成器（坐标级解析） |
| `js/power-data.js` | lookup 最高优先级接入 equipment_sheet；sourceLabel 新增 |
| `js/data.js` | powerStats 新增 sheet 桶 |
| `js/render.js` | 选中 zone 渲染 8 个缩放手柄 |
| `js/ui.js` | zone-resize 指针交互 + 工具提示 |
| `js/i18n.js` | 新提示英文键 |
| `css/app.css` | 手柄 hover 样式 |
| `index.html` | V1.78 标识；eq-power.js 在 power-data.js 之前加载 |
| `package.json` / `VERSION` / `main.js` | 1.78.0 / V1.78 产物名 / 窗口标题 |
| `README.md` / `CHANGELOG.md` / `docs/power-audit.md` | 功能与数据说明 |
| `docs/eq-power-from-excel.json` / `docs/eq-power-source-detail.json` | 提取原始数据（审计证据） |
| `rea-evidence/_v178-sync.cjs` | 探针路径/版本同步到 V1.78 |
| `rea-evidence/w51-v178.cjs` | **新增**：V1.78 专属 15 项探针 |

## 四、验证

| 项 | 结果 |
| --- | --- |
| 语法检查 | 18 个运行时 JS 全通过 |
| `w51-v178.cjs`（V1.78 专属） | **15 / 15 PASS**，0 console error |
| `w50`（V1.77 全量，V1.78 适配） | **34 / 34 PASS** |
| 历史回归（w31/w35/w38/w40/w42–w47） | w31 25 / w35 16 / w38 10 / w40 10 / w42 41 / w43 29 / w44 39 / w45 32 / w46 31 / w47 43 = **276 / 276 PASS** |
| 包内 asar 校验 | w50-asar（V1.78 扩展）26 / 26 + w44/w45/w46/w47-asar 19+26+29+33 = **107 / 107 PASS** |
| 合计断言 | **458 / 458 PASS**，0 console error |
| 产物 | `dist/Archer-Diagram V1.78.exe`（81,981,814 B，sha256 `e3a38d7a…`）与 `dist/Archer-Diagram V1.78 Setup.exe`（82,209,643 B，sha256 `f0f246c6…`） |
| 旧版完整性 | V1.77 与 1.7备份版 / V1.71fang / V1.74 的 exe 哈希打包前后完全一致 |

## 五、注意事项

- 设备表功率是**用户设备的实测/官网核对值**，按名称归一化匹配；若同名设备在库里有多种型号（12 个字号），采用众数，请以检查器手填值或官方文档为准。
- 设备表未覆盖的设备仍走 V1.77 的官方规格 / 分类估算 / 未知路径，所有数值可手填。
- 画框缩放探针使用 CDP 合成指针事件，建议装好后实机拖一次四角与四边手柄确认手感。
