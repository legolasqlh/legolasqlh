# 功耗数据审计 · V1.78（含 V1.77 / V1.72 / V1.71 历史记录）

生成时间：2026-11-15　数据源：厂商公开规格页（联网检索）

## V1.72 口径变更（用户确认）

> 「设备的功耗数值可以预估并呈现，状态依旧时可编辑，Black magic 的设备在 BMD 等官网中可以查询，请自行搜索并查询。」

因此 **V1.71 的「查不到一律留空」口径改为分层呈现**，但保留两条安全底线：

| 来源 | 库中 watts | 标记 | 计入总功耗 | 可编辑 |
|---|---|---|---|---|
| 厂商官方规格（含本次 BMD 官网核对） | 数值 + URL | `datasheet` | 计入 | 是 |
| 同系列官方区间推导的**参考估算** | 数值 | `category_estimate` | 计入，界面/CSV 明确标注「参考估算」 | 是 |
| 用户手填（检查器 / 清单单元格） | 数值 | `user`（优先级最高） | 计入 | 是 |
| 无源配件（线材、镜头、三脚架、支架、电池、电源、机柜…） | `null` | `unknown` | 不计入 | 是 |

- 估算值**一律不当作官方标称值**：`note` 明确写「参考估算（非官方标称值）」，`url` 指向作为锚点的官方规格页。
- `PASSIVE` 排除表保证不会给三脚架、SDI 线材凭空编造瓦数，避免配电计算被污染。

### 本次联网核对的 Blackmagic Design 官方 Tech Specs

| 型号 | 官方功耗 | 来源页 | 备注 |
|---|---|---|---|
| ATEM Mini Pro ISO | 36 W | [atemmini/techspecs](https://www.blackmagicdesign.com/se/products/atemmini/techspecs) | Power Usage 36 W |
| ATEM Mini Extreme | 36 W | 同上 | Power Usage 36 W |
| ATEM Mini Extreme ISO G2 | 120 W max | 同上 | Power Usage 120 W max |
| ATEM Mini Pro | 30 W | 同上 | V1.71 已收录 |
| ATEM Mini | 36 W | [atemmini IT techspecs](https://www.blackmagicdesign.com/it/products/atemmini/techspecs/W-ABP-12) | V1.71 已收录 |
| ATEM SDI | 18 W | [atemsdi/techspecs](https://www.blackmagicdesign.com/products/atemsdi/techspecs) | Power Usage 18 W |
| ATEM SDI Pro ISO | 36 W | 同上 | Power Usage 36 W |
| ATEM SDI Extreme ISO | 36 W | 同上 | Power Usage 36 W |
| ATEM Television Studio HD8 / HD8 ISO | 100 W max | [atemtelevisionstudio/techspecs](https://www.blackmagicdesign.com/products/atemtelevisionstudio/techspecs) | 含 2TB 变体 |
| ATEM Television Studio 4K8 | 120 W | 同上 | Power Usage 120 W |
| ATEM 1 M/E Constellation HD | 36 W | [atemconstellation/techspecs](https://www.blackmagicdesign.com/products/atemconstellation/techspecs) | Power Usage 36 W |
| ATEM 2 M/E Constellation 4K | 140 W | 同上 | Power Usage 140 W |
| ATEM 4 M/E Constellation 4K | 255 W | 同上 | Power Usage 255 W |
| HyperDeck Studio HD Mini | 50 W max | [hyperdeckstudio/techspecs](https://www.blackmagicdesign.com/products/hyperdeckstudio/techspecs) | Power Usage 50 W max |
| HyperDeck Studio HD Plus / HD Pro / 4K Pro | 100 W max | 同上 | Power Usage 100 W max |
| Studio Camera 4K Plus G2 | 22 W | [blackmagicstudiocamera/techspecs](https://www.blackmagicdesign.com/products/blackmagicstudiocamera/techspecs) | 官方 15–22 W，取上限 |
| Studio Camera 4K Pro G2 | 40 W | 同上 | 官方 26–40 W DC，取上限 |
| Studio Camera 6K Pro | 52 W | 同上 | 官方 32–52 W DC，取上限；G2 变体不匹配 |
| Blackmagic Studio Converter | 40 W max | 同上 | 不含摄像机功耗 |
| ATEM Streaming Bridge | 6 W max | 同上 | Power Consumption 6 W max |

> 页面未列出功耗的（Micro Converter 产品总览页、Video Assist 5"/7" 12G 页、HyperDeck 产品总览页）**没有编造数值**，这些系列改由参考估算层覆盖并明确标注。

### 覆盖率（V1.72，`RDData.powerStats()`）

- 库总量：**10401** 条
- 官方规格：**72** 条（新增 BMD 官方条目后由 19 → 72）
- 参考估算：**2476** 条
- 未知·可编辑：**7853** 条（多为线材、镜头、支架与非标准社区俗称）

---

## V1.77 — 全库覆盖扩大（2026-11-18）

> 用户口径确认：**扩大官方核对 + 分类估算**。扩大官方规格的联网核对范围，扩展参考估算覆盖的设备类别；无源器件仍不编造，查不到的仍显示「未知·可编辑」，所有数值在检查器 / 清单里可手填覆盖。

### 本轮联网核对新增的官方规格

| 型号 | 官方功耗 | 来源页 | 备注 |
| --- | --- | --- | --- |
| ATEM Constellation 8K | 300 W | [atemconstellation8k/techspecs](https://www.blackmagicdesign.com/products/atemconstellation8k/techspecs) | 官方规格 PDF：2× 内置 100–240 V AC 冗余电源，`Power Usage 300 W` |
| ATEM Camera Control Panel | 30 W | [Constellation 8K 面板 techspecs](https://www.blackmagicdesign.com/it/products/atemconstellation8k/techspecs/W-ABP-08) | 官方 `Consumo energetico 30 W` |
| ATEM Micro Camera Panel | 4 W max | 同上 | 官方 `Power Usage 4 W max`，内置电池 / USB-C 供电 |
| Shure ULXD4Q | ≈77 W | [Shure ULX-D 官方规格](https://pubs.shure.com/file/259380) | `100–240 V AC / 0.32 A max`，按 240 V 计；与既有 ULXD4D 62 W 同口径 |

> 甄别说明：官方 techspecs 聚合页里同时出现「30 W」与「4 W」，分别属于 Camera Control Panel 与 Micro Camera Panel，不是 Constellation 8K 主机；主机功耗以官方 PDF 的 **300 W** 为准。页面未给出瓦数的型号继续不编造。

### 规则变化

| 层 | V1.72 | V1.77 | 说明 |
| --- | --- | --- | --- |
| `VERIFIED` | 29 条规则 / 72 条命中 | **33 条规则 / 82 条命中** | 新增上表 4 条，均带官方 URL 与 `note` |
| `ESTIMATES` | 19 条 | **43 条** | 新增 PTZ / CCU / 采集 / 编解码 / 多画面 / 图像处理器 / 分配器 / 延长器 / 音频接口 / 无线音频 / 有源音箱 / 功放 / 通话 / Dante / 显示屏 / PoE / DMX / UPS / 信号发生器 / 控制面板 / 媒体播放器 / Mac 工作站 / KVM / 通用音频 |
| `CATEGORY_FALLBACK` | — | **20 个库类别** | `lookup(name, maker, category)` 第三参数；`data.js` 注入时传入库类别。`other` / `venue` / `patch panel` / `lens` / `pcie` 等模糊类别不兜底 |
| `PASSIVE` |  unchanged | unchanged | 线材 / 镜头 / 三脚架 / 电池 / 电源 / 机柜 / 跳线盘等仍一律 unknown |

所有新增估算均为 `kind: 'category_estimate'`，`note` 明确写「参考估算（非官方标称值）」；类别兜底的 `url` 留空并在 note 中要求按实际型号复核，避免伪造官方锚点。

### 覆盖率（`RDData.powerStats()`，V1.77）

| 指标 | V1.72 | V1.77 |
| --- | --- | --- |
| 库总量 | 10401 | **10401** |
| 官方规格 | 72 | **82** |
| 参考估算 | 2476 | **9020** |
| 未知·可编辑 | 7853 | **1299** |
| 覆盖率 | 24.5% | **87.5%** |

剩余 1299 条未知 = 771 条 `PASSIVE` 无源配件 + `other` / `venue` / `patch panel` / `lens` / `pcie` 等无法判定类别的条目。它们仍可在检查器与清单中手填，手填后 `kind='user'` 优先级最高并计入总功耗。

### 导出中的体现

`设备与线材清单 CSV` 的设备明细表在既有 `watts_per_unit` / `watts_total` / `power_source` 之后，末尾追加：

- `power_source_label` — `官方规格` / `参考估算` / `手动填写` / `未知`；
- `power_note` — 估算口径说明与官方规格 URL。

其余 CSV（集成清单、EFP 使用清单、线材清单）与清单预览保持原有功耗列。框选总功耗 HUD 计入估算值并标注「含手填/估算 N 台」。

### 估算锚点（可编辑）

ATEM 切换台 36 W、HyperDeck 录机 60 W、Studio Camera 30 W、URSA 45 W、口袋摄影机 20 W、Video Assist 15 W、SmartView 监视器 25 W、Web Presenter / 编码器 15 W、Videohub 60 W、Teranex 40 W、Micro/Mini Converter 8–12 W、工程投影机 200 W、导播工作站 150 W、灯具 100 W、网络交换机 30 W、音频设备 15 W、通用摄像机 25 W、其他 Blackmagic 有源设备 25 W。

---

## V1.71 口径与记录（历史）

生成时间：2026-11-15　数据源：厂商公开规格页（联网检索）

## 口径（用户确认）

> 「如果没有明确给出的，可以在功耗栏标注未知，且可编辑的状态」；求和时「计入并标注」。

因此本版本**不做类别估算、不填猜测值**：

| 情况 | 库中 watts | 来源标记 | 是否计入总功耗 |
|---|---|---|---|
| 找到厂商官方规格 | 数值 | `datasheet` + 官方 URL | 计入 |
| 用户在检查器手动填写 | 数值 | `user` | 计入，界面标注「含手填/估算 N 台」 |
| 没有明确依据（含线材、镜头、三脚架等无源器件） | `null` → 显示「未知」 | `unknown` | **不计入**，界面标注「未知 N 台」 |

## 联网核对结果（11 组型号，逐条带来源）

| 型号 | 功耗 | 来源 | 说明 |
|---|---|---|---|
| Sony HDC-2500 | 84 W | https://pro.sony/en_GA/pdf/hdc-2500 | 官方 12 V DC / 7 A (max) |
| Sony HDC-2000 | 120 W | https://assets.pro.sony.eu/Web/supportcontent/HDC2000Series.pdf | 官方 12 V DC / 10 A (max) |
| Blackmagic ATEM Mini Pro | 30 W | https://www.blackmagicdesign.com/sg/store/atem-live-production/live-production-switchers/W-APS-14 | 官方 Power Usage 30 W |
| Blackmagic ATEM Mini | 36 W | https://www.blackmagicdesign.com/it/products/atemmini/techspecs/W-ABP-12 | 官方 36 W |
| Shure ULXD4 | 9 W | https://pubs.shure.com/file/259380 | 官方 15 V DC / 0.6 A |
| Shure ULXD4D | 62 W | https://pubs.shure.com/file/259380 | 官方 240 V AC / 0.26 A max |
| Panasonic AW-UE150 | 48 W | https://ap.connect.panasonic.com/node/1644 | 官方 12 V DC / 4.0 A |
| Sony PVM-A250 | 80 W | https://pro.sony/s3/cms-static-content/operation-manual/4488667111.pdf | 官方手册平均功耗（最大 115 W） |
| Sony PVM-A170 | 60 W | 同上 | 官方手册平均功耗（最大 75 W） |
| Sony PVM-2541A | 88 W | https://pro.sony/en_CZ/pdf/pvm-2541a | 官方平均功耗（最大 130 W） |
| Sony UWP-D21 / UTX-B40 / URX-P40 | 1 W | https://pro.sony/en_PT/pdf/products/broadcastaudiouwpdseriesmicpackages/uwp-d21 | 电池 / USB 5 V 供电，标称参考 |

## 覆盖率

- 库总量：**10401** 条
- 精确到官方规格：**19** 条（Sony HDC-2500 1、Panasonic AW-UE150 4、ATEM Mini 3、ATEM Mini Pro 5、PVM-A170 2、ULXD4D 2、UWP-D21 2）
- 标「未知·可编辑」：**10382** 条

> 首轮宽松匹配曾把 34 条 `ATEM Mini Extreme / ISO / SDI` 等变体误标成 36 W。已收紧为**精确型号匹配**（`exact` 规则），变体一律回退为「未知」。
> 库中大量条目是线材、镜头、三脚架、非标准社区俗称，本就没有公开功耗规格，逐条联网查证既不可行也不可靠。

## 在应用里如何补填

1. 选中设备 → 右侧检查器 → **Watts**：留空即「未知」，填入数字后来源变为「手动填写」。
2. 检查器同时可填租赁价、采购价、官网主页。
3. 新建自定义设备时功耗留空即标未知。
4. 框选多个设备时右下角 HUD 自动汇总总功耗，并单列未知台数与手填台数。

## 导出体现

- 设备清单 CSV：`watts_per_unit` / `watts_total` / `power_source`（`datasheet` / `user` / `unknown`），以及 `rental_price_cny` / `purchase_price_cny` / `homepage` / `in_types` / `in_ports` / `out_types` / `out_ports`。
- 集成清单 CSV：`watts_per_unit` / `watts_total` / `power_source`。
- 清单预览：新增「功耗/台」「功耗来源」列，顶部提示「未知 N 台（未计入）· 含手填/估算 N 台（已计入）」。

## V1.78 — 从用户设备表填充功率（2026-11-18）

> 用户提供 `Archer_EQ.xlsx`，要求「设备单中第一页的功率和设备匹配对应，填充功率项给到相应设备」。

### 数据源与提取
- 第一页「设备目录(去重)」：12,078 条设备，列 C=名称 / D=品牌 / J=功率(W)。
- 其中 **1,693 条有功率值**（官网核对/实测），10,385 条为空；另附「功率查询明细」46 条官网来源说明。
- 项目自带 `RDXlsx.read()` 对缺列的行存在**列错位**（把表头「序号」填进功率列），因此 `tools/gen-eq-power.cjs` 改用 ZIP central-directory + sharedStrings + 单元格坐标（`c r="J2"`）精确解析，避免错位。

### 匹配与消歧
- 生成 `js/eq-power.js`（55 KB）：按**归一化名称**索引（小写、仅保留字母数字与汉字），使 `Blackmagic` / `Black Magic Design` / `BMD` / `黑魔术` 等写法统一。
- 1,693 条 100% 命中库（10,401 条）；品牌写法差异不再造成漏配。
- 12 个同名字号存在多值（如 `Mini Converter UpDownCross` 5 / 5.2 W、`ATEM 2 M/E Constellation HD` 52 / 30 W），采用**众数优先、平局取大**消歧；原始出现次数保留为审计字段。
- 官网说明（如「手册规格: Power consumption (typical) 82 W (100-240V)」）按型号并入 `note`，其余标注「设备表实测功耗（Archer_EQ.xlsx · 官网核对）」。

### 覆盖率（V1.78）
| 来源 | V1.77 | V1.78 |
| --- | --- | --- |
| 厂商官方规格 `datasheet` | 82 | 17 |
| 设备表实测 `equipment_sheet` | — | **1005** |
| 参考估算 `category_estimate` | 9020 | 8090 |
| 未知·可编辑 `unknown` | 1299 | 1289 |
| 覆盖率 | 87.5% | **87.6%** |

> 官方规格从 82 降到 17 不是丢失：`RDPower.lookup()` 现在优先查设备表，原先命中官方规则的 65 台已被更具体的设备表值覆盖（如 ATEM Constellation 8K 仍为 300 W，但标记改为「设备表实测」）。所有数值继续可在检查器/清单手填覆盖，优先级 `user > equipment_sheet > datasheet > category_estimate > unknown`。

### 导出体现
- 设备清单 CSV 的 `power_source_label` 新增 **设备表实测**；`power_note` 写明来源说明（官网规格原文或设备表标注）。
- 汇总卡与检查器显示「功耗来源」不变，值随新标记自动更新。
