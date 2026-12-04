# 升级说明：Ver1.28m → Ver1.28n

> 版本：`1.28.13`，显示名 / 产物名 `Ver1.28n`。
> 基线：`Archer_Diagram_Ver1.28m/`。本版本为独立目录，Ver1.28m 及更早版本的源码与产物原样保留。

## 1. 需求与目标

把「一键自动布局」从「能排」提升到「排得整齐、可读、可工程交付」，重点解决四类观感问题：

1. 交叉 / 缠绕太多（尤其汇入切换台、视频矩阵的多路输入）；
2. 线束不整齐（同向线各走各的，没有并成梳状）；
3. 设备框 / 区域排布乱（区域框大小不一、互相压叠）；
4. 绕路太长 / 折点太多。

并新增两种布局语义，由用户显式选择：

- **彻底整理**：清空手动折点与编组，按新拓扑重排全部走线。
- **保留手改**：保留用户手动拖过的线（随设备位移一起平移），只重排其余线。

## 2. 变更内容

### 2.1 双布局模式（`js/ui.js` · `js/store.js` · `index.html`）

- `state.ui.layoutMode`：`'full'`（彻底整理，默认）/ `'preserve'`（保留手改），偏好持久化在 `localStorage['rd.layoutMode']`。
- 入口：右下「选项」弹出层新增 **布局模式** 行（在「自动布局」下方），点击即在两态间切换并记忆；简 / 繁 / 英三语同步。顶栏 `#layoutBtn` 与右键「自动布局」沿用同一逻辑。
- 线缆新增 `manual` 字段（`store.js` normalize 持久化；退化为 `false`）：
  - 手动拖折点（`commitBend`）、方向键微调、编组拖拽（`applyGroupBend`）、「重组重合」（`regroupSelectedCables`）→ 置 `manual = true`；
  - 右键「重置走线」/「恢复自动走线」→ 清 `manual`。
- `preserve` 分支：`manual && wp` 的线按两端设备平均位移平移折点并重新贴合端口净空；`full` 分支：清空 `wp / groupId / regroupBackup / manual`。

### 2.2 线束自动成组（`js/ui.js` + `js/route.js · combRoute`）

- 新布局在 A\* 逐根走线（短先长后、互为软交通）之后，增加 **成组 pass**：按「同设备 + 同信号」聚合，把汇入 / 扇出到同一设备的同信号线吸附到一组等间距 **8px 通道**上，形成梳状线束。
- 成组几何用 `RDRoute.combRoute(a, b, lane)`：`a → stubA → lane → lane → stubB → b`，严格正交；通道方向随端口法线（左右边缘→通道取 x，上下边缘→通道取 y）。
- 每条候选通道都用所有设备外扩 11px 做 `segBlocked` 校验，**压到设备即回退该线的 A\* 结果**；通道落在源端短截“身后”（会导致倒着走）时同样回退——即沿用 Ver1.28m/Beta 已验证的护栏，保证不会为了成组把线强行穿框或回折。
- 成组线写回 `c.wp`，与 A\* 线共享同一份数据：渲染层、存档、规范一致。

### 2.3 交叉最小化与折点精简（`js/ui.js` · `autoLayout`）

- 重心（Sugiyama barycenter）正反交替扫描 **4 轮 → 6 轮**，让线缆两端更充分地互相靠拢。
- 折点继续由路由层 `tidy()` 剔除回折与微小折点；本次 8 设备样本折点 **17 → 14**、交叉 **0**。
- 走线仍服从源端 24px、接收端 160px 净空与「端口沿法线正交引出」约束。

### 2.4 区域框（zone）整齐贴合（`js/ui.js` · autoLayout）

- 记录原有区域框成员与内边距后，改为 **按成员数从大到小依次贴合**：
  - 内边距统一 **≥ 24px**；
  - 四条边 **吸附到 8px 网格**（`q8()`），大小与位置成整点；
  - 与前一个已贴合框重叠时，**向下顺移**（`guard` 上限 40 次）避免压叠；
  - 空框保持原样，不凭空新建区域（沿用 1.28m 语义）。

### 2.5 可解析布线方案规范 v2（`js/ui.js` · `plan.routingSpec`）

在 1.28m 规范基础上扩展（仍为纯 JSON，可用 `R.routingSpec()` 读取）：

```jsonc
{
  "version": 2,
  "generatedAt": 1730000000000,
  "mode": "full",                     // 'full' | 'preserve'
  "orientation": "lr",
  "grid": 8,
  "metrics": {
    "deviceCount": 8, "cableCount": 7, "zoneCount": 2,
    "bundleGroups": 1, "bundledCables": 2,   // 新增：成组簇数 / 成组线数
    "bends": 14, "crossings": 0, "totalLength": 4574
  },
  "frames":  [ { "id","label","color","rect":{...},"deviceIds":[...] } ],
  "devices": [ { "id","label","x","y","w","h" } ],
  "cables":  [ { "id","from","to","signal",
                 "bundled": true,        // 新增：是否并入线束
                 "manual": false,        // 新增：是否手动调整过
                 "waypoints":[{ "x","y" }] } ]
}
```

### 2.6 应用图标与桌面打包（`build/` · `package.json`）

- 新增应用图标 `build/icon.png`（1024×1024，圆角深色底 + 青绿→天蓝「三分支汇入一节点」信号路由标志）与多尺寸 `build/icon.ico`（16 / 24 / 32 / 48 / 64 / 128 / 256）。图标由生成式图形裁切居中（去掉角标水印）并加圆角透明得到。
- `package.json` 的 `build.win.icon` 与 `nsis.installerIcon / uninstallerIcon / installerHeaderIcon` 指向 `build/icon.ico`。
- 打包产物：`dist/Archer_Diagram Ver1.28n Setup.exe`（NSIS 安装版）与 `dist/Archer_Diagram Ver1.28n.exe`（免安装便携版）；应用资源打入 `app.asar`，构建日志不再出现「default Electron icon」提示。

## 3. 验证与证据（无头 Chromium + 本地静态服务，真实按钮触发）

样本：内置示例计划 `Main hall — 2-cam livestream`（8 设备 / 7 线）。

| 项目 | 结果 |
| --- | --- |
| 折点（bends） | 17 → **14** |
| 交叉（crossings） | **0** |
| 穿过设备的线缆 | **0**（对全部线段 × 全部设备外扩框逐段判定） |
| 线束成组 | `bundleGroups 1` / `bundledCables 2`（VISION 三路 SDI 输入中，两路并成 8px 梳状；第三路源端在通道顺向之后，按护栏回退 A\*） |
| 区域框 | STAGE `40,40,560×752`、CONTROL `656,40,1176×1000`，无压叠、8px 对齐 |
| 模式切换 | `preserve`：手改线 `manual=true` 且折点保持（随设备平移）；`full`：`manual=false` 且重排 |
| 控制台 | 仅 `favicon.ico` 404（非应用错误）；应用脚本零异常 |
| 语法 | `node --check` route / store / ui / i18n / render 全通过 |

截图证据（`Archer_Diagram_Ver1.28n/shots/`）：`before-full.png`、`after-full.png`、`after-zoom.png`（VISION 扇入特写）、`after-full-overview.png`（整图）、`options-mode.png`（选项 → 布局模式）。

## 4. 使用提示

- 右下「选项」→ **布局模式** 切到「保留手改」，再点「自动布局」，即可在整理整体走线的同时保住你手调过的几根线。
- 布局后可用 `R.routingSpec()` 在 DevTools 读取本计划的布线方案（字段见 2.5）。
- 需要完全重排时切回「彻底整理」。

## 5. 已知边界

- 成组采用「同设备 + 同信号」的单走廊梳状（与既有 bundling 一致）；跨多个中间器件的复杂走线仍由 A\* 单独处理。
- 扇入线束里若某条的通道落在其源端短截顺向之后（会导致回折），按护栏回退 A\*，不强行成组。
- 布局仍以「信号源在左、视频上 / 音频下 / 推流右、全局最长路径分层」为准；跨信号域的长边（如音频链汇入视频切换台）会拉长整体宽度，这是保证信号自左向右、无反向线的代价。
- 本目录为独立副本，未改动 Ver1.28m 原件；`index.html` 直开与 Electron 运行方式不变。
