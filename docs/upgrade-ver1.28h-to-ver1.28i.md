# Ver1.28h → Ver1.28i 升级说明

日期：2026-12-01  
基线：`Archer_Diagram_Ver1.28h/`（version 1.28.7）  
新版本：`Archer_Diagram_Ver1.28i/`（version 1.28.8）  
旧版本源码、exe、网页包均未改动。

## 一、本次变更

### 1. 接收端净空：6 点 → 20 点
- `RDRoute.STUB_IN` 由 48px 提升为 **160px（20 个网格点 × 8px）**。
- 自动路由、手动路由、并线 bundling、编组共享线束以及拖拽都遵守同一净空。
- `route.js` 新增 `withReceiverStub()`：共线简化 / tidy 可能把接收短截当作多余折点删掉，该函数在打包后把短截重新插回最后一个端口锚点之前。
- `render.js` 的并线通道检查改为方向性走廊：短距离连接若无法满足「源端 24px + 接收端 160px」的双向净空，就不参与并线，回退到保持净空的 A* 路由。

### 2. 「重组重合」改名为「编组」
- 多选线缆检查器标题：`线缆重组` → `线缆编组`。
- 主按钮：`重组重合` → `编组`；切换后：`取消重组` → `取消编组`。
- 提示文案中的「重组」统一改为「编组」；取消行为不变（精确恢复编组前走线并解除整组绑定）。
- 简 / 繁 / 英三语词条全部补齐，键名使用新中文文案。

### 3. 编组后每个锚点独立拖曳
- `ui.js`：默认拖动编组线缆的锚点 → 单段调整（`cable-bend`）；按住 `Alt` 拖动 → 整组平移（`cable-group-move`）。这是与 1.28g/h 相反的语义，检查器与单线检查器均已写明。
- `store.js`：源端 / 接收端各夹紧相邻**两个** waypoint（此前只夹紧首 / 末一个）。拖拽产生的折角内点因此不会跑到端口后方，端口处不再出现回折。
- 复选框、删除、撤销、存档行为不变。

### 4. 折线尽可能少
- A* 转弯代价 `TURN` 14 → 22，同等长度下优先选择转角更少的路线。
- 新增 `RDRoute.tidy()`：
  - 剔除回折（U 形钩）：沿同一行 / 列先前进再返回的多余折点合并为更短的直线；
  - 合并 6px 以下的微折点，并把后续折点拉回同一条正交线；
  - 端口锚点（首尾点）永不移动。
- `pack()` 统一调用 tidy；自动 / 手动 / 并线 / 编组路由受益。`store.js` 在每次改写 waypoint 后也调用 tidy，存档折点同步精简。

## 二、使用注意
- 旧存档中已保存的手动 waypoint 仍按其原坐标读取；下一次拖拽 / 编组 / 取消编组时会自动施加 160px 接收端净空与折线精简。
- 设备间距很近（源端 24px + 接收端 160px 无法同时满足）时，线缆可能保留一段必要的回折；这是净空要求的几何后果，端口处仍保持正交、顺滑。
- `Alt` 的作用现在与旧版相反：默认单段，按住 `Alt` 整组。

## 三、验证与证据

| 项目 | 探针 | 结果 |
| --- | --- | --- |
| 新功能（净空 / 编组改名 / 独立拖曳 / Alt 整组 / tidy） | `rea-evidence/w126-v128i.cjs` | 22/22 |
| 端口顺滑回归 | `rea-evidence/w123-v128i-smooth.cjs` | 30/30 |
| 1.28g 功能继承 | `rea-evidence/w114-v128i.cjs` | 25/25 |
| 1.28f 功能回归 | `rea-evidence/w117-v128i-regression.cjs` | 25/25 |
| 持久化 / 复制 | `rea-evidence/w116-v128i-persist.cjs` | 13/13 |
| 视觉截图 | `rea-evidence/w124-v128i-shots.cjs` | 4/4 |
| 端口特写 | `rea-evidence/w125-v128i-closeup.cjs` | 3/3 |
| 编组按钮截图 | `rea-evidence/w127-v128i-groupshot.cjs` | 5/5 |
| asar 内容 | `rea-evidence/w118-asar-v128i.cjs` | 32/32 |
| exe / Setup | `rea-evidence/w119-exe-v128i.cjs` | 5/5 |
| 网页包冒烟 | `rea-evidence/w120-v128i-web.cjs` | 7/7 |

截图：`shot-v128i-group-button.png`、`shot-v128i-grouped-hint.png`、`shot-v128i-regroup.png`、`shot-v128i-dragged.png`、`shot-v128i-port-closeup.png`。

## 四、交付路径
- 源码：`Archer_Diagram_Ver1.28i/`
- 便携版：`Archer_Diagram_Ver1.28i/dist/Archer_Diagram Ver1.28i.exe`
- 安装版：`Archer_Diagram_Ver1.28i/dist/Archer_Diagram Ver1.28i Setup.exe`
- 网页包：`Archer_Diagram_Ver1.28i-web.zip`
