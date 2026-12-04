# 升级内容清单：V1.71fang → V1.77

> 基线：`archer-digram-v1.71fang/`（1.7备份版 + V1.71 批次 + 鼠标中键平移，版本 1.71.0）
> 目标：`archer-digram-v1.77/`（版本 **1.77.0**）
> 生成时间：2026-11-18
> 用户确认口径：以 V1.71fang 分支升级；功耗「扩大官方核对 + 分类估算」；第三个按钮全收纳 6 项 + 布局方向；CAD 沿用现有格式
> 保留：1.7备份版 / V1.71fang / V1.74 三套源码与 dist 产物**原样不动**

---

## 0. 升级路径说明

三套源码均与 `archer-digram-v17-backup/`（1.7 功能集重建）同源。V1.71fang = 1.7 + V1.71 批次 + 中键；V1.74 = 1.7 + V1.71 + V1.72 + V1.73 + V1.74。`preload.js` / `route.js` / `library-data.js` / `license.js` 在两者之间逐字节一致。

因此采用**等价且零回归风险的落地方式**：以 V1.74 全功能骨架为底 → 回填 V1.71fang 独有的中键平移 → 叠加 V1.77 增量（四按钮 / 选项收纳 / 功耗覆盖 / 版本）。产物是 V1.71fang 的**严格超集**，不需要在 1.7 源码上重放 133+ 处补丁，也避免了 CRLF / 版本串批量替换的历史坑。

---

## 1. 需求逐条对照

| # | V1.77 需求 | 落地结果 | 来源 |
| --- | --- | --- | --- |
| 1 | 全库设备联网查功耗并加入库中，导出体现 | 覆盖率 **24.5% → 87.5%**（官方 82 / 估算 9020 / 未知 1299）；CSV 追加来源标签与官方 URL | V1.77 新增 |
| 2 | 右下角四个按钮 | **框选功率 / 添加图 / 选项 / + 添加器材**，四款同式图标 | V1.77 新增第三按钮 |
| 2a | 第一按钮框选自动统计总功耗 | 已有，`RD.selectionPower()` + `#selPower` HUD | V1.71 |
| 2b | 第二按钮本地图纸 jpg/png/cad 自动叠底 | 已有，`RDAssets.pickMany()`，含 DXF 解析；DWG 提示另存 DXF | V1.71 / V1.72 |
| 2c | 第三按钮收纳网格吸附 / 布局 / 端口吸附 / 布局左右上下 / 暗色亮色 | `#optionsMenu` 收纳 6 项（含线缆显示），`data-opt` 转发到隐藏的顶栏按钮 | **V1.77 新增** |
| 2d | 第四按钮新建空白设备框自定义接口 | 已有，`RD.addBlankItem()` 一键新建 | V1.72 |
| 3 | 左栏新建入库、自定义存储位置、打开 / 导入本地库 | 已有：`+ 新建`、`＋ 设备 ▾`（打开 / 导入 / 导出 / 自定义位置）+ 9 个 `fs:*` IPC | V1.71 / V1.73 |
| 4 | 检查器信息自动匹配导出清单；NOTES1/2 命名；去除 JOB/asset ID | 已有：`setItemCol` / `nextNotesName` / `renameListCol`；`homepage` 与 asset ID 已移除 | V1.73 |
| 5 | 库字段含品牌 / 类型 / 名称 / 输入输出接口型号种类与数量 / 功耗 / 租赁价 / 采购价 | 已有 13 列 Excel 设备表（接口明细为唯一事实来源，4 个计数列派生） | V1.73 |
| 6 | 清单预览并入导出、栏位联动、NOTES 按命名、栏位追加末列、任意多列压一个页宽、保存为预设 | 已有：`exportMenu [data-act=preview]`、`fitBom()` 动态 colgroup、两种预设 | V1.73 |
| 7 | 框选改为「框选功率」并统一图标样式 | 已有 `.act.tile` | V1.73 |
| 8 | 增加「添加图」同款图标按钮 | 已有 `.act.tile` | V1.73 |
| 9 | 导出设备清单 + 线材按相同长度合并同类项并显示数量 | 已有三区块 CSV（设备明细 / 类型汇总 / 类型+长度合并） | V1.74 / V1.7 |
| 10 | 鼠标中间键拖动画布 | **回填 V1.71fang 实现**，并给所有指针捕获加保护 | V1.71fang → V1.77 |
| — | 版本 V1.77 | 1.71.0 → **1.77.0**，全量标识同步 | V1.77 |

---

## 2. 变更文件清单

| 文件 | 变更 |
| --- | --- |
| `js/power-data.js` | 新增 4 条官方规格（含 URL 常量 `ATEM_8K` / `ATEM_PANEL` / `SHURE_ULXD` / `PANASONIC_PTZ`）、24 条类别估算、`CATEGORY_FALLBACK`（20 类）、`lookup()` 第三参数与兜底分支、导出 `CATEGORY_FALLBACK` |
| `js/data.js` | `RDPower.lookup(r[0], r[1], cat)` 传入库类别 |
| `index.html` | 版本 V1.77；顶栏 6 个按钮隐藏保留；右下角改四按钮 + `#optionsMenu` 弹出层；添加图 title 标注 CAD-DXF |
| `css/app.css` | `#optionsMenu` 定位、`.opt-state` 状态样式、`.act.tile.on` 高亮 |
| `js/ui.js` | 中键平移（pointerdown / mousedown / auxclick）、`capturePointer()` 保护、四按钮 `options` 分支、`refreshOptionsMenu()` / `toggleOptionsMenu()`、点击外部关闭、按钮点击不触发框选、pan 提示语 |
| `js/i18n.js` | 12 个 V1.77 英文键 |
| `js/export.js` | 设备清单 CSV 末尾追加 `power_source_label` / `power_note`，同步 rows 与 TOTAL 行 |
| `package.json` / `VERSION` / `main.js` | 1.77.0 / V1.77 产物名 / 窗口标题 |
| `README.md` / `CHANGELOG.md` / `docs/power-audit.md` | 版本、功能、功耗审计与口径记录 |
| `rea-evidence/_v177-sync.cjs` | 探针副本的路径 / 版本 / 按钮断言同步脚本 |
| `rea-evidence/w50-v177.cjs` | V1.77 专属 35 项探针 |

**未改动**：`preload.js` / `main.js` 的 9 个 IPC / `route.js` / `library-data.js` / `license.js` / `js/{store,render,asset,gearlib,xlsx,gearbook}.js`（V1.71–V1.74 全部功能原样保留）。

---

## 3. 关键实现约束

1. **无 bundler**：`index.html` 的 `<script src>` 顺序即依赖；`js/power-data.js` 必须在 `js/data.js` 之前，`js/xlsx.js` 在 `js/gearbook.js` 之前。运行时脚本 14 个，未增减。
2. **contextIsolation 保持开启**：文件能力仍全部走 `preload.js` 的 `archerFS` 桥。
3. **功耗口径**：`user` > `datasheet` > `category_estimate` > `unknown`；`PASSIVE` 无源器件与 5 个模糊类别不兜底；类别兜底 `url` 留空、`note` 要求按实际型号复核。
4. **Pro 门禁在 UI 按钮层**，不在导出函数内部；CSV 兼容底线（既有表头列、`exportCableCsv()`、合并键）只能追加不能破坏。
5. **顶栏 6 按钮隐藏但保留在 DOM**：快捷键（G / O）、`renderStatus()`、i18n、历史探针均继续工作；选项菜单通过 `.click()` 转发，不复制逻辑。
6. **版本串同步**：`package.json`（version + 两个 artifactName）、`VERSION`、`index.html`（title + badge）、`main.js`、`README.md`、`CHANGELOG.md`、探针断言。

---

## 4. 验证结果

| 项 | 结果 |
| --- | --- |
| 语法检查 | 17 个运行时 JS + 89 个探针副本，全部 `node --check` 通过 |
| `w50-v177.cjs`（V1.77 专属） | **35 / 35 PASS**，0 console error |
| 早期回归 | w31 25 / w35 16 / w38 10 = **51 / 51 PASS** |
| V1.71–V1.74 回归（V1.77 目录内同步副本） | w40 10 / w42 41 / w43 29 / w44 39 / w45 32 / w46 31 / w47 43 = **225 / 225 PASS** |
| 包内校验 | w44 19 / w45 26 / w46 29 / w47 33 / w50 20 = **127 / 127 PASS**（版本、四按钮、选项面板、中键、功耗规则、CSV 两列、14 个模块、archerFS） |
| 合计 | **438 项断言全绿** |
| 产物 | `dist/Archer-Diagram V1.77.exe`（81,974,463 B，sha256 `127e4258…`）与 `dist/Archer-Diagram V1.77 Setup.exe`（82,202,297 B，sha256 `47314962…`） |
| 旧版完整性 | 1.7备份版 `6c943ea9…`/`ba36ef39…`、V1.71fang `cb851c19…`/`7fba08d6…`、V1.74 `16786991…`/`b33b3a4a…` 六个 exe 哈希与升级前完全一致 |

---

## 5. 局限与未知

- **1.7备份版是功能集重建**，非原始 V1.7 二进制逐字节复原；本清单描述功能与行为差异，不是二进制补丁。
- 功耗的「参考估算」与「类别兜底」**不是官方标称值**：类别兜底对同类别不同型号可能偏差较大，配电时应以检查器手填值或官方规格为准；CSV 的 `power_note` 明确提示复核。
- 联网核对仅覆盖能找到官方规格页的型号（本轮 4 条新增）；官网未列功耗的系列继续由估算层标注覆盖，未编造数值。
- 反向兼容未验证：V1.77 可读 V1.7 旧计划（`normalize()` 有迁移），但 V1.77 保存的计划能否被 1.7备份版完整读回未测试，回退前请导出 JSON 备份。
- 本地图片叠底与中键平移建议在装好的 Electron 客户端上再实测一次（探针为 CDP 合成事件，等价于逻辑验证）。

---

## 6. 一句话结论

**V1.77 在 V1.71fang 分支 lineage 上补齐了 V1.72–V1.74 的全部能力，并新增「四按钮 + 选项收纳」「全库功耗 87.5% 覆盖且导出可追溯」「鼠标中键平移」，版本 1.77.0；三套旧版本原样保留。**
