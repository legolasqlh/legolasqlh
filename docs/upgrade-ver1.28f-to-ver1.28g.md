# 升级说明：Ver1.28f → Ver1.28g

> 基线 `Archer_Diagram_Ver1.28f/`。新版本独立目录 `Archer_Diagram_Ver1.28g/`，
> Ver1.28f 及更早版本的源码、网页包与 exe 全部原样保留。
> package version `1.28.5 → 1.28.6`，显示名/产物名 `Ver1.28g`。

## 本次需求与确认口径

1. **重组重合可以取消**：右侧检查器按钮在「重组重合 / 取消重组」之间切换。点击取消后，
   把选中线束**精确恢复到重组前的走线并解除编组**（不是只拆组）。选中组内任意一根
   即可取消整组。
2. **接收端保留 6 个距离点位**：按画布网格计算，6 格 = **48px**。接收端口到最近分支点
   至少保留 48px。
3. **重组后的拖拽**：保持 1.28f 的操作手感——默认拖动锚点为**整组平移**；按住 `Alt`
   拖动锚点只调整**当前线段**。检查器下方明确显示该提示。

## 行为变化

### 1. 取消重组（恢复走线 + 解组）

- `store.js` 在重组前把每根线的 `wp` 快照写入 `c.regroupBackup = { wp }`。
- 新增 `RD.cancelRegroupForSelection()`：
  - 选中组内任一线缆即可，自动收集同 `groupId` 的全部成员；
  - 用备份还原 `wp`（备份为 `null` 表示重组前是自动走线）；
  - 清空 `groupId` 与 `regroupBackup`；
  - 整步进入撤销栈，可 Ctrl+Z 复原。
- 检查器单根 / 多选线缆视图都会根据是否处于重组态切换按钮文案：
  - 未重组：`重组重合` + 线束间距输入；
  - 已重组：`取消重组` + 「恢复重组前的走线并解除整组绑定」。

### 2. 接收端 6 网格点（48px）净空

- `route.js` 新增 `STUB_IN = 48`，与源端 `STUB = 24` 分离：
  - 自动路由 A* 的接收短截使用 48px；
  - 手动路由 `manRoute()` 回接接收端时强制落在 48px 线上；
  - `RDRoute.STUB_IN` 对外导出。
- `render.js` 的线缆 bundling 同步修正：`stubOf(p, receiver)` 在接收侧使用 48px，
  避免"同信号自动并线"把共享通道重新拉回距端口 24px 的旧值。
- `store.js` 新增 `RD.enforceReceiverClearance(cable)`，在重组、取消恢复、整组平移、
  单段 bend 后都校验最后一个折点沿接收端口法线至少 48px。横向拖拽不再吃掉净空。

### 3. 拖拽提示与操作保持一致

- 默认拖锚点：整组平移（`cable-group-move`），端点仍锁定端口。
- `Alt` + 拖锚点：只 bend 当前这一根（`cable-bend`），组关系不变。
- 多选检查器下方新增高亮提示：
  「按住 Alt 拖动锚点可单段调整；默认拖动为整组平移（端点仍锁定设备）」。
- 单根重组线的检查器同样显示：「重组线束：默认整组平移；按住 Alt 拖动锚点只调当前线段。」

## 兼容性

- 旧存档中的 `groupId` 继续有效；但没有 `regroupBackup` 的旧重组线在点击「取消重组」时，
  会清除编组并回到自动走线（无历史折点可精确恢复）。
- 复制计划 / 复制粘贴会重映射 `groupId` 并携带 `regroupBackup`，不与源组串组。
- 1.28f 的端口备注、隐藏开关、链路自动重写等行为完全保留。

## 验证

- CDP 功能探针：`rea-evidence/w114-v128g.cjs` 25/25。
- 截图视觉证据：`rea-evidence/w115-v128g-shots.cjs` 6/6，输出 6 张 PNG。
- 持久化 / 复制计划探针：`rea-evidence/w116-v128g-persist.cjs` 13/13。
- 1.28f 功能回归：`rea-evidence/w117-v128g-regression.cjs` 25/25。
- asar 内容校验：`rea-evidence/w118-asar-v128g.cjs` 24/24。
- exe / Setup 校验：`rea-evidence/w119-exe-v128g.cjs` 5/5。
- 网页包解压冒烟：`rea-evidence/w120-v128g-web.cjs` 7/7。

## 交付路径

- 源码：`Archer_Diagram_Ver1.28g/`
- 网页包：`Archer_Diagram_Ver1.28g-web.zip`
- 桌面便携版：`Archer_Diagram_Ver1.28g/dist/Archer_Diagram Ver1.28g.exe`
- 安装版：`Archer_Diagram_Ver1.28g/dist/Archer_Diagram Ver1.28g Setup.exe`
