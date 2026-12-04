# V1.78 → V1.79 升级清单

**基线**：`archer-digram-v1.78/`　**产物目录**：`archer-digram-v1.79/`（独立目录，V1.78 及更早四套源码与 exe 原样保留）

## 需求逐条对照

| 用户原话 | 落地方式 | 代码位置 |
| --- | --- | --- |
| 「添加器材这一按钮和前面三个按钮保持一致，尤其是亮色的时候」 | 第 4 个按钮移除 `.primary`；四按钮统一 `.act.tile`，并加 `#stageActions > .act.tile` 显式守卫（暗色/亮色 + `.armed`） | `index.html`、`css/app.css` |
| 「SDI，XLR，JACK等接口的output与input连线到空白时，自动联想部分推荐teranex AV这个型号的设备」 | 新增 `RDData.recoModels()`；弹层在「已在画布」之后插入「智能联想 · Teranex 系列」卡片，固定推荐 `Teranex AV`（`converter/836`）；可用则点击放置并自动连线，不可用则「仅放置」并列出可连线的 Teranex 兄弟型号 | `js/data.js`、`js/ui.js`、`js/i18n.js`、`css/app.css` |

## 改动明细

### 1. 四按钮样式统一
- **根因**：`.act.primary` 把文字设为 `#eafffb`；亮色主题的 `[data-theme="light"] .act` 只把背景改写为白色，未同步文字色，导致白底白字。
- **处理**：`index.html` 第 4 个按钮 `class="act tile primary"` → `class="act tile"`；`css/app.css` 删除 `.act.tile.primary .tile-ico`，新增显式守卫组，确保四按钮在两种主题下的 `background-color / color / border-color / 图标色` 完全一致，同时保留 `.armed` 激活态。
- **不影响**：其他控件（导出、新建项目、创建、保存、激活等）继续使用 `.btn.primary`；历史探针中「第 4 个按钮必须 primary」的旧断言已同步改为「四按钮都无 primary」。

### 2. SDI / XLR / JACK 连线到空白联想 Teranex AV
- `js/data.js`
  - `RECO_RULES` 的 SDI 两组加入 `converter` 类别与 `/Teranex AV$/i` 置顶正则；音频回退（XLR / TRS / XLR-JACK）同样加入 `converter` 与 Teranex 置顶。
  - 新增 `RECO_MODELS` 与 `recoModels(sig, needDir)`：接口 `sdi / hdmi / xlr / trs / xlrjack / rca / fibre / eth`，两方向均返回 Teranex AV，并按 `compatible()` 计算 `ports` 与 `connectable`。
  - `RDData` 导出 `recoModels`。
- `js/ui.js`
  - `renderReco()` 在「已在画布」分组之后、常规「推荐设备」之前插入 `.reco-smart` 分组；卡片带 `data-gid="converter/836"`，不可接时带 `data-place-only="1"`。
  - 不可接时同时列出 4 个可连线的 Teranex 型号（如 Teranex 2D / Teranex HDMI-Fibre / Teranex Mini SDI to Audio 12G），避免给出接不通的推荐。
  - `placeRecommended(gid, placeOnly)`：可接则放置 + 自动连线；仅放置则只落设备并提示手动连线。
  - 提示文案追加「已自动联想 Teranex AV 等转换设备。」
- `js/i18n.js`：新增 6 条中英映射（智能联想、点击添加并连线、仅放置、可连线型号、已放置提示等）。
- `css/app.css`：`.reco-smart` / `.reco-smart-item` / `.reco-alt` 样式，含亮色主题适配。

**实际兼容性**（按库端口与 `RDData.compatible` 计算）：

| 线缆接口 / 方向 | 新设备需要的端口 | Teranex AV 可用端口数 | 行为 |
| --- | --- | --- | --- |
| SDI output | input | 3 | 放置并连线 |
| SDI input | output | 8 | 放置并连线 |
| XLR output | input | 2 | 放置并连线 |
| XLR-JACK output | input | 2 | 放置并连线 |
| XLR input | output | 0 | 仅放置 + 列出可连线兄弟型号 |
| XLR-JACK input | output | 0 | 仅放置 + 列出可连线兄弟型号 |

> 排序说明：画布上已有设备仍排第一组，Teranex 联想排第二组，之后才是常规推荐与其他分类——保留 V1.73 起「优先接入现有设备」的交互约定。

### 3. 版本标识
`package.json`（version + 两个 artifactName）、`VERSION`、`index.html`（title + 角标）、`main.js`（窗口标题）、`README.md`、`CHANGELOG.md` 全部同步到 `1.79.0 / V1.79`。

## 验证

| 项 | 结果 |
| --- | --- |
| 语法检查 | 18 个运行时 JS + 93 个探针，全部通过 |
| `w52-v179.cjs`（V1.79 专属） | **19 / 19 PASS**：双主题四按钮计算样式一致、无 `.primary`、亮色文字可读；SDI/XLR/JACK 四组拖拽到空白均出现 Teranex AV；可接放置+连线 / 不可接仅放置；V1.78 功能保留；0 console error |
| 历史回归（V1.79 目录内同步副本） | w31 25 / w35 16 / w38 10 / w40 10 / w42 41 / w43 29 / w44 39 / w45 32 / w46 31 / w47 43 / w50 36 / w51 15，**327 / 327 PASS** |
| 包内 asar 校验 | **137 / 137 PASS**：V1.79 扩展 30（含 4 项新断言）+ 旧版 w44–w47 共 107 |
| 合计 | **483 项断言全绿**，0 console error |
| 旧版完整性 | V1.78 及更早四套源码与 exe 哈希打包前后一致 |

### 产物
| 文件 | 大小 | sha256 |
| --- | --- | --- |
| `dist/Archer-Diagram V1.79.exe`（便携版） | 81,983,650 B | `0f2b6931f941b3e2250643b2748bcfb96b653a49b26e1a5bb4ca18177d08634e` |
| `dist/Archer-Diagram V1.79 Setup.exe`（安装版） | 82,211,476 B | `e3879806f808cae148f70e51c000f89aa97085c5a4858ceea9c0996a0740f19f` |

## 使用提醒
- 「仅放置」的 Teranex AV 卡片不会凭空虚接一根线；如需从 XLR 输入侧接续，请点击同分组列出的可连线 Teranex 型号（例如 Teranex 2D），或在放置后手动指定端口。
- 推荐只影响「拖到空白」弹层，不改动端口兼容校验与连线规则。
