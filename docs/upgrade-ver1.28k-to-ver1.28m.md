# 升级说明：Ver1.28k → Ver1.28m

> 版本：`1.28.12`，显示名 / 产物名 `Ver1.28m`。
> 基线：`Archer_Diagram_Ver1.28k/`。本版本为独立目录，Ver1.28k、Ver1.28Beta 及更早版本的源码、exe、网页包均原样保留，不做任何改动。

## 1. 需求与目标

实现一套面向音视频系统 / 舞台信号链路 / Dante 与矩阵拓扑的自动线束与设备框排布能力。输入为画布内的设备节点与信号连接关系，输出为整洁、可用于工程调试与方案展示的拓扑图。

**「美观且简约」的走线准则（本次落地的约束）**

1. 正交走线：端口处沿法线正交引出，圆角过渡，无接口斜线 / 回折。
2. 最少折点：提高转弯代价并剔除微小折点，路径简洁。
3. 并行成束：同向信号错开到相邻 8px 通道，形成整齐并排线束。
4. 自动避障：不穿越设备节点；已有线束作为软障碍，重叠代价远高于交叉。
5. 减少交叉：先布短线后布长线，重心排序减少拓扑交叉。
6. 栅格对齐：坐标吸附到 8px 网格。
7. 净空：源端 24px、接收端 160px 净空保持。
8. 信号流方向：信号源在左，视频在上 / 音频在下，推流类在右。

## 2. 变更内容

### 2.1 智能自动布局（`js/ui.js` · `autoLayout`）

- 保留原有拓扑分层（最长路径定深度、源端固定左列、推流固定右列、video/audio/infra/stream 分带）与 4 轮重心排序（Sugiyama barycenter）。
- 取代 1.28j 的「保留已编辑路径」：布局时清空 `c.wp` / `c.groupId` / `c.regroupBackup`，按新拓扑逐根重规划走线。布局是一次显式的整理动作。
- 走线顺序按端点曼哈顿距离升序（短先长后）；每根线以已布线段作为软交通障碍调用 `RT.route(a, b, obs, traffic)`。
- 走线后写回 `c.wp`（保留 1 位小数），端口短截与净空由路由层与 `R.enforcePortClearance` 保证。
- 统计折点数、交叉数、总长度，供规范使用。

### 2.2 线束避障（`js/route.js`，移植自 Ver1.28Beta 已验证算法）

- A* 网格路由增加软障碍代价层：重叠 `SOFT_OVERLAP=90`、交叉 `SOFT_CROSS=48`、近平行 `SOFT_NEAR=14`（距离 < 7px），上限 160 段。
- 候选线加入已布线两侧的 ±8px 通道，让被避让的线落入干净的平行通道而非绕远路。
- 仅取端点包围盒附近的交通段参与计算，控制大图性能。
- 端口短截不作为交通（避免把后续线推离其自身端口）。
- 设备硬障碍、端口 burial 保护、转弯代价、折线精简逻辑均保持不变。

### 2.3 设备框随动（`js/ui.js`）

- 布局前按设备中心点落入矩形的关系，记录每个已有 zone 的成员设备与原始内边距（l/t/r/b）。
- 设备重排后，用相同成员与内边距重新计算每个 zone 的 `x/y/w/h`；保留 `label` 与 `color`。
- 空框保持原样；布局不新建任何区域。

### 2.4 可解析布线方案规范（`js/ui.js` + `js/store.js`）

- 每次布局生成纯 JSON 规范写入 `plan.routingSpec`，并提供 `R.routingSpec()` 读取、`R.setRoutingSpec(spec)` 写入。
- 结构（全部为普通对象 / 数组，无函数与 DOM 引用，可被脚本或外部工具直接解析）：

```json
{
  "version": 1,
  "generatedAt": 1730000000000,
  "orientation": "lr",
  "grid": 8,
  "metrics": {
    "deviceCount": 8, "cableCount": 7, "zoneCount": 2,
    "bends": 14, "crossings": 1, "totalLength": 5240
  },
  "frames": [
    { "id": "z1", "label": "STAGE", "color": "#22c55e",
      "rect": { "x": 64, "y": 64, "w": 360, "h": 300 },
      "deviceIds": ["i1", "i2"] }
  ],
  "devices": [
    { "id": "i1", "label": "CAM 1", "x": 88, "y": 88, "w": 140, "h": 96 }
  ],
  "cables": [
    { "id": "c1",
      "from": { "itemId": "i1", "portId": "p1" },
      "to":   { "itemId": "i2", "portId": "p2" },
      "waypoints": [{ "x": 300, "y": 140 }, { "x": 340, "y": 140 }] }
  ]
}
```

- `normalize()` 校验 `routingSpec`：仅当其为含 `cables` 数组的对象时保留，否则丢弃，避免脏数据影响渲染。
- 渲染层仍以 `c.wp` 为准，规范中的 `waypoints` 与之逐点一致——同一份数据，既是规范也是渲染结果。

### 2.5 文案

- `js/i18n.js` 新增布局完成提示「已自动布局：信号源在左，已智能重排线束并生成布线方案」，简体用源 key、英文与繁体各一条，三语 key parity 一致。

## 3. 验证与证据

| 项目 | 脚本 | 结果 |
| --- | --- | --- |
| 智能布线 / 设备框 / spec 新功能 | `rea-evidence/w137-v128m.cjs` | 22/22 PASS |
| 1.28k 端口注释继承 | `rea-evidence/w130-v128m.cjs` | 22/22 PASS |
| 1.28k 端口备注回归 | `rea-evidence/w117-v128m-regression.cjs` | 25/25 PASS |
| 存档持久化 | `rea-evidence/w116-v128m-persist.cjs` | 13/13 PASS |
| 1.28g 功能回归 | `rea-evidence/w114-v128m.cjs` | 25/25 PASS |
| 端口顺滑 | `rea-evidence/w123-v128m-smooth.cjs` | 30/30 PASS |
| 1.28i 功能回归 | `rea-evidence/w126-v128m.cjs` | 22/22 PASS |
| 自动布局视觉证据 | `rea-evidence/w138-v128m-shots.cjs` | 7/7 PASS |
| asar 内容 | `rea-evidence/w139-asar-v128m.cjs` | 41/41 PASS |
| exe / Setup | `rea-evidence/w140-exe-v128m.cjs` | 5/5 PASS |
| 网页包冒烟 | `rea-evidence/w141-v128m-web.cjs` | 12/12 PASS |

截图证据：`shot-v128m-before-layout.png`、`shot-v128m-after-layout.png`、`shot-v128m-before-closeup.png`、`shot-v128m-after-closeup.png`。4 条并联信号线布局后折点为 8、交叉数为 0、总长度 1604px，线束分成独立平行通道。

## 4. 使用提示

- 点击工具栏「一键布局」即可获得智能排布：设备按信号流分层、线束自动避障成组、已有背景框随设备移动。
- 布局后可通过 `R.routingSpec()` 在 DevTools 中读取布线方案；字段含义见第 2.4 节。
- 如只希望微调个别走线，布局后仍可手动拖动折点；但再次布局会按新需求重新规划全部走线。
