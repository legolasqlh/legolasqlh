# Ver1.26b → Ver1.26c 升级说明

**主题：VIP 密钥校验修正 + 本地版 / HTML 版授权互通**

日期：2026-11-22　|　version `1.26.3`　|　显示名/产物名 `Ver1.26c`

> 从 `Archer_Diagram_Ver1.26b/` 派生到独立目录 `Archer_Diagram_Ver1.26c/`。
> Ver1.26b 及更早版本的源码与 exe 均未改动。

---

## 一、背景与问题定位

1. **VIP 密钥校验**：`ArcherQin` 与 Ver1.26b 主进程内置的 salted SHA-256 摘要完全一致，
   桌面版兑换链路本身正常。真正的问题是 **HTML 版（浏览器直开 `index.html`，无主进程桥）**
   在 Ver1.26b 中 `activateVip()` 直接返回 `unsupported`（提示"VIP 码兑换需要桌面版"），
   无法兑换 VIP。
2. **本地 / HTML 不互通**：桌面版授权票据由主进程私有密钥签发，HTML 版既无法签发也无法
   校验票据；两者的授权状态互不相认。

## 二、本次改动

### 1. 共享授权核心 `js/license-core.js`（新增）

- 纯 JS 实现 **SHA-256 / HMAC-SHA256 / base64url**，不依赖 Node crypto 或 WebCrypto，
  `file://` 与 `http://` 下都能运行。
- 已逐字节比对：与 Node `crypto` 的 SHA-256、HMAC-SHA256、base64url 输出**完全一致**。
- 桌面版 `main.js` 与 HTML 版 `license.js` 都引用它：**同一密钥、同一 VIP 摘要、同一票据格式**。
- VIP 明文口令不写入代码，只保存 `SHA256(VIP_SALT:规范化口令)` 摘要。

### 2. HTML 版也能兑换 VIP

- `license.js` 检测到无主进程桥时，改用共享 core 本地验签；`activateVip()` 在 HTML 版
  用同一 core 校验口令并本地签发票据，输入正确口令后立即变 VIP，重载后仍为 VIP。
- 错误口令、被篡改的票据、手写的 `tier:'pro'` 标志一律拒绝并降级为免费版。

### 3. 票据导出 / 导入（真正互通）

- 授权弹窗新增「导出授权票据 / 导入授权票据」按钮与文本框。
- 导出格式：`ARCHER-LICENSE-v1:<票据>`。一端激活后导出，在另一端粘贴导入即可。
- 双向互认：桌面主进程签发的票据 HTML 能验；HTML 本地签发的票据桌面主进程也能验。

### 4. 安全边界

- 桌面版**优先**走主进程验签（防篡改能力不变）：sandbox、IPC sender 校验均保留。
- 权衡说明：为满足"HTML 静态版互通"，签名密钥必然随前端分发，因此 HTML 静态版
  提供的是"防手滑/防误改"级别的完整性，**不是**防逆向的强授权。桌面版exe仍保留主进程验签路径。

### 5. 三语

- 新增 11 条文案，简 / 繁（台湾用词）/ 英三语字典 key 完全一致（560 个 key）。

## 三、验证结果（全部真实运行）

| 探针 | 结果 | 覆盖 |
| --- | --- | --- |
| `w81-v126c-license.cjs`（CDP 真实鼠标/键盘） | **25/25** | HTML 版 ArcherQin 本地兑换、重载保持、错误码/篡改拒绝、票据导出导入双向互通、真实鼠标点击兑换、三语、无 JS 报错 |
| `w82-license-electron-v126c.cjs`（真实 Electron 主进程） | **10/10** | contextBridge 三桥、票据签发/校验、桌面票据被 HTML core 验证、篡改/错误码/手写 flag 拒绝 |
| `w83-asar-v126c.cjs`（打包产物逐项校验） | **26/26** | 共享核心入包、VIP 摘要/密钥、导出导入 API、UI/文案、安全边界 |
| exe 启动冒烟 | 通过 | 免安装版可启动 |

## 四、使用说明

- **桌面版**：授权弹窗输入 VIP 密码即可兑换 VIP（与之前一致）。
- **HTML 版**：同样在授权弹窗输入 VIP 密码，即可立即兑换 VIP，无需桌面版。
- **两端互通**：在一端"导出授权票据"→ 复制文本 → 到另一端"导入授权票据"→ 粘贴，
  即获得相同的 Pro / VIP 状态。

## 五、产物

- `Archer_Diagram Ver1.26c.exe`（免安装版）
- `Archer_Diagram Ver1.26c Setup.exe`（安装版）
- 源码：`Archer_Diagram_Ver1.26c/`
