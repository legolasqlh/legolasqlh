# 从 Ver1.28j 升级到 Ver1.28k

## 概览

Ver1.28k 在 Ver1.28j 基础上只调整端口注释的显示语义，**旧版本源码与产物完全保留、未改动**。

| 项目 | Ver1.28j | Ver1.28k |
| --- | --- | --- |
| 版本名 | Ver1.28j | Ver1.28k |
| version | 1.28.9 | 1.28.10 |
| 源码目录 | `Archer_Diagram_Ver1.28j/` | `Archer_Diagram_Ver1.28k/`（独立派生） |
| 端口注释 | 每个端口都显示「来源 → 接收」完整链路 | input 只显示来源，output 只显示接收 |

## 本次改动

### 1. 端口注释按方向精简

- `input` 端口：`来源 <设备/端口>`，**不再显示接收端**。
- `output` 端口：`接收 <设备/端口>`，**不再显示来源**。
- 一个端口接了多根线时仍逐条列出（最多 2 条，与原有行为一致）。
- 侧栏端口备注框仍可直接编辑；连线变化后仍按最新链路自动重写。
- 侧栏占位文案改为「端口注释（输入显示来源 / 输出显示接收，可编辑）」，简 / 繁 / 英三语同步。

### 2. 旧存档一次性迁移

- `plan.notesAutoRev` 从 2 升到 3。
- 打开 1.28f–1.28j 存档时，只有「看起来是自动生成的完整链路」（含 `→`，并同时含来源与接收字样）的备注会被改写为方向化短文本。
- 手工写的不像自动链路的备注原样保留，避免升级覆盖用户输入。
- 之后连线变化仍由 `syncPortNotes()` 按新格式重写备注。

## 不变的行为（继承 1.28j 及更早）

- 编组节点同步拖曳、Alt 整组平移、自动布局保留已编辑连线路径。
- 接收端 20 网格点（160px）净空、源端 24px 净空、端口正交顺滑、折线精简。
- 编组 / 取消编组、隐藏端口注释、复制计划 / 粘贴的备注同步。
- 三语界面、VIP / 咨询 / 付款码、XML 同步、导出与网页部署。

## 交付物

| 类型 | 路径 |
| --- | --- |
| 源码 | `Archer_Diagram_Ver1.28k/` |
| 便携版 | `Archer_Diagram_Ver1.28k/dist/Archer_Diagram Ver1.28k.exe` |
| 安装版 | `Archer_Diagram_Ver1.28k/dist/Archer_Diagram Ver1.28k Setup.exe` |
| 网页包 | `Archer_Diagram_Ver1.28k-web.zip` |
| 更新日志 | `Archer_Diagram_Ver1.28k/CHANGELOG.md` |

## 验证

| 项目 | 脚本 | 结果 |
| --- | --- | --- |
| 新功能（方向化注释 / 迁移） | `rea-evidence/w130-v128k.cjs` | 22/22 |
| 端口备注与隐藏回归 | `rea-evidence/w117-v128k-regression.cjs` | 25/25 |
| 1.28g 功能回归 | `rea-evidence/w114-v128k.cjs` | 25/25 |
| 端口顺滑 | `rea-evidence/w123-v128k-smooth.cjs` | 30/30 |
| 1.28i 功能回归 | `rea-evidence/w126-v128k.cjs` | 22/22 |
| 1.28j 节点同步 / 布局保留 | `rea-evidence/w128-v128k.cjs` | 24/24 |
| 存档持久化 | `rea-evidence/w116-v128k-persist.cjs` | 13/13 |
| 截图证据 | `rea-evidence/w131-v128k-shots.cjs` | 7/7 |
| asar 内容 | `rea-evidence/w118-asar-v128k.cjs` | 37/37 |
| exe / Setup | `rea-evidence/w119-exe-v128k.cjs` | 5/5 |
| 网页包冒烟 | `rea-evidence/w120-v128k-web.cjs` | 10/10 |

## 注意事项

- 端口方向由检查器里的 `IN / OUT` 按钮决定；切换方向后会自动重算该端口备注。
- 旧存档中的手工备注如果本身写了「来源 … → 接收 …」字样，升级时会被当成自动链路改写；如需保留请在升级前另存文本。
