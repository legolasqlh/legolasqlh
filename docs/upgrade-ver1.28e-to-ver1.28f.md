# 升级说明：Ver1.28e → Ver1.28f

> 基线 `Archer_Diagram_Ver1.28e/`。新版本独立目录 `Archer_Diagram_Ver1.28f/`，
> Ver1.28e 及更早版本的源码与 exe **原样保留、未改动**。
> package version `1.28.4 → 1.28.5`，显示名/产物名 `Ver1.28f`。

## 本次需求与确认口径

用户原话：
> 目前信号的来源和接收是不可编辑状态+备注可编辑。需求是备注自动生成为目前信号的来源和接收，且可编辑。作为注释在画布上呈现，同时可以隐藏。

两处歧义经确认：
1. **连线变化时**：每次都重写备注（覆盖手动编辑内容）。
2. **隐藏方式**：每台设备单独一个开关。

## 行为变化

### 之前（1.28e）
- 画布注释 = 自动链路（只读，由线缆实时计算）+ 手动备注（`p.note`），两者用 ` · ` 拼接。
- 侧栏每个端口有备注输入框，手动内容追加显示在自动链路之后。

### 现在（1.28f）
- 端口备注 `p.note` **本身就是**完整链路：`来源 <设备/端口> → 接收 <设备/端口>`，
  在连线建立/改接/删除时自动生成并写入，直接作为画布注释呈现（不再有只读 peer 拼接，避免重复）。
- 侧栏备注框**可自由编辑**这块文字；编辑后立即反映到画布注释。
- **连线变化时按最新链路重写**（即手动编辑会被覆盖）——按用户确认口径。
- 检查器接口区新增 **「隐藏端口注释」** 开关（每台设备独立）：勾选后该设备全部端口注释从画布隐藏，
  其它设备不受影响，开关状态随存档保存。

## 实现要点

- `js/store.js`
  - `normalize()`：新增 `it.hidePortNotes`（默认 `false`）；预留 `plan.notesAutoRev` 一次性迁移标记。
  - 新增 `chainTextForPort(plan, it, p)`：生成某端口的 `来源 → 接收` 链路文字（最多 2 条，端口连多线时逐条列出）。
  - 新增 `syncPortNotes(plan)`：遍历所有端口，按当前线缆重写 `p.note`。
  - 所有线缆变更点挂接同步：`connect` / `deleteCable` / `removeSelection` / `insertOnCable` /
    `normalize` 迁移 / `duplicatePlan`。
- `js/render.js`
  - 画布注释直接取 `p.note`（移除原 `portPeerText` 只读拼接）；`it.hidePortNotes` 时跳过绘制。
  - 检查器端口列表上方增加「隐藏端口注释」复选框；备注框 placeholder 更新。
- `js/ui.js`
  - 处理 `data-item-toggle="hidePortNotes"` 的 change 事件；删除端口后同步备注；
    粘贴/复制后同步备注。
- `js/i18n.js`
  - 新增 `隐藏端口注释`、`端口注释（来源→接收，可编辑）` 的英/繁译文（简体用键本身）。
- 版本号：`VERSION` = `1.28.5`，`package.json.version` = `1.28.5`，显示名/产物名 `Ver1.28f`。

## 兼容性 / 迁移

- 旧版存档首次用 1.28f 打开时，`notesAutoRev !== 2` 触发一次性迁移：把当前链路写入各端口备注，
  然后写入标记 `notesAutoRev = 2`。之后重新加载不再重写，保留用户编辑内容。
- 隐藏开关缺省为关（显示注释），旧存档打开后行为与 1.28e 一致（链路文字从原来的只读拼接改为可编辑备注）。

## 验证

- `rea-evidence/w109-v128f.cjs`：CDP 真实浏览器功能探针 **25/25 PASS**
  （自动生成、可编辑、连线重写、每台设备隐藏、检查器开关、持久化、撤销、三语、API 一致性）。
- `rea-evidence/w110-v128f-shots.cjs`：继承功能视觉回归 **10/10 PASS**
  （框选→重组重合→拖锚点整组移动→三语）。
- `rea-evidence/w111-v128f-feature-shots.cjs`：特性截图 **4/4 PASS**
  （`shot-v128f-notes.png` / `shot-v128f-edit.png` / `shot-v128f-hidden.png`）。
- JS 语法检查、asar 完整性、桌面 exe 启动、网页包 smoke 均通过（详见交付时汇总）。

## 交付物

- 源码目录：`Archer_Diagram_Ver1.28f/`
- 网页包：`Archer_Diagram_Ver1.28f-web.zip`（静态直传）
- 桌面版：`dist/Archer_Diagram Ver1.28f.exe`（便携）、`dist/Archer_Diagram Ver1.28f Setup.exe`（安装）
- 文档：本文件 + `CHANGELOG.md` + `README-web.txt`
