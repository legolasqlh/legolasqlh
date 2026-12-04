# Ver1.28c → Ver1.28d 升级说明

日期：2026-11-30
基线：`Archer_Diagram_Ver1.28c/`（version 1.28.2）
新版本：`Archer_Diagram_Ver1.28d/`（version 1.28.3，显示名/产物名 Ver1.28d）
旧版本源码与 exe 原样保留，未做任何改动。

---

## 一、本次需求

用户：**"如果连线重合后，拖动锚点可以进行编组后的整体线条组移动。"**
动手前确认了两处设计选择，用户选定：

- **编组界定 = 重组操作持久成组**：点一次「重组重合」生成的线绑定为一个持久组，之后拖组内任一线的锚点，整组一起移动，取消选择后仍有效，随存档保存。
- **单根调整 = Alt+拖动临时单根**：默认拖锚点 = 整组平移；按住 Alt 拖锚点 = 临时只调整这一根。

## 二、实现

### 数据层（store.js）
- cable 新增 `groupId` 字段：`regroupSelectedCables()` 为每个方向组生成唯一 `groupId`（`uid()`），赋给该组所有线。
- 新增 `cablesInGroup(groupId)` 导出，返回共享同一 groupId 的所有线。
- `normalize()` 保留 `groupId`（类型安全）；`duplicatePlan()` 复制计划时用 `groupMap` 重新映射，避免副本与原计划串组。

### 交互层（ui.js）
- pointerdown 的锚点分支：`handleEl && c.groupId && !altKey` 时，取 `cablesInGroup()` 全部成员，进入 `cable-group-move` 整组平移；`Alt` 时走原有单根 `cable-bend`；无 groupId 的锚点保持原单根行为。
- **关键点**：整组平移的 `bases` 直接取每条线的原始 `c.wp`（重组后的共享 lane），而不是 `RR.cablePts().slice(1,-1)`。后者会因各线端口位置不同产生不同数量的折点，平移写回后破坏 lane 对齐。端点仍由 manRoute 自动接回端口，符合"端点锁定"。
- 复制 / 粘贴 / 复制一份：用模块级 `pasteGroupMap` 在同一操作内重映射 groupId，粘贴出的线形成自己的组，不与源组联动。

### 持久化与撤销
- 编组关系存于 cable.groupId，随存档写入 / 读取；撤销用 `beginEdit()` 整机快照，整步还原 groupId 与走线。

## 三、改动文件

| 文件 | 改动 |
|------|------|
| `js/store.js` | `regroupSelectedCables()` 打 groupId；新增 `cablesInGroup()` 并导出；normalize 保留字段；duplicatePlan 重映射 |
| `js/ui.js` | 锚点拖动整组平移 / Alt 单根分支；pasteGroupMap 复制粘贴重映射 |
| `VERSION` / `package.json` | 1.28.2 → 1.28.3；产物名 Ver1.28d |
| `index.html` / `main.js` / `js/ui.js` | 用户可见版本号 Ver1.28d |
| `README-web.txt` / `CHANGELOG.md` | 功能与版本说明 |
| `docs/upgrade-ver1.28c-to-ver1.28d.md` | 本文档 |
| `rea-evidence/w100…w102` | 功能 / 持久化 / 视觉回归探针 |

## 四、验证结果

- JS 语法检查：全部通过。
- 功能探针 `w100`（CDP 真实浏览器）：**18 PASS / 0 FAIL**
  - 重组打组、groupId 一致、锚点真实拖拽整组同 delta 平移、仍共享 lane、groupId 不变、撤销还原、Alt 单根、端点锁定、三语。
- 持久化 / 复制探针 `w101`：**6 PASS / 0 FAIL**
  - 存档 groupId 保留、duplicatePlan 重映射且不与源组串组、无异常。
- 视觉端到端 `w102`：**10 PASS / 0 FAIL**
  - 真实框选 6 根 → 重合 → 拖 1 根锚点 → 6 根整组上移且保持重合，截图见 `rea-evidence/shot-v128d-*.png`。
- 网页包 smoke、asar 完整性、桌面 exe 启动：见交付说明。

## 五、使用方式

1. 框选 ≥2 根线缆 → 右侧「线缆重组」→ 设间隔 → 点「重组重合」，这些线成为一个持久编组。
2. 之后选中组内任一线缆，拖其中段锚点（手柄）→ 整组一起平移，端点锁定端口。
3. 按住 Alt 再拖锚点 → 只调整这一根（临时微调，不解除编组）。
4. 不满意按 Ctrl+Z 撤销整步。
