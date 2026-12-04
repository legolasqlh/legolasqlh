# 从 Ver1.26c 升级到 Ver1.27

> 基线：`Archer_Diagram_Ver1.26c/`。独立目录 `Archer_Diagram_Ver1.27/`，Ver1.26c 及更早版本的源码与 exe 全部原样保留。
> version `1.27.0`，显示名 / 产物名 `Ver1.27`。

本次升级完成三件事：**① XML 同步包（授权 + 预设库）**、**② 付款码验证 / 密钥生成工具**、**③ 关于 / 咨询入口**。并额外提供**可直接部署到网页的静态压缩包**。

---

## 1. XML 同步包（授权票据 + 预设库共用）

### 需求
Ver1.26c 的票据只能以一段文本复制，且只包含授权。本次要求「导出的票据以 xml 形式保留在本地，可以导入到网页端或直接使用的版本中进行同步使用，同步的功能包含预设的库共用」。

### 实现

**新文件 `js/sync-bundle.js`**（`window.RDSync`）：

| API | 作用 |
| --- | --- |
| `buildXml({ticket, presets, tier})` | 生成 XML 字符串 |
| `downloadXml(xml, name)` | 触发浏览器下载 `.xml` 文件 |
| `parseXml(text)` | 解析 + 校验（结构 / 编码 / SHA-256 完整性 / 数量一致） |
| `readFile(file, cb)` | 从 `<input type=file>` 读取并解析 |

XML 结构：

```xml
<?xml version="1.0" encoding="UTF-8"?>
<ArcherSync version="1" app="Archer Diagram" exportedAt="...">
  <license>
    <tier>pro</tier>
    <ticket>ARCHER-LICENSE-v1:...</ticket>
  </license>
  <presets encoding="base64url-utf8-json" cols="2" plans="3">...</presets>
  <integrity algo="SHA-256">...</integrity>
</ArcherSync>
```

- 票据为纯文本，便于查看；预设 JSON 用 base64url(UTF-8) 编码，彻底规避 XML 转义问题。
- `integrity = SHA256(tier + "\n" + ticket + "\n" + presetsJson)`，涵盖元数据，篡改 `<tier>` 也会被拒。
- 文件上限 10 MB；`cols/plans` 数量属性与解码结果不一致时判为损坏。
- 算法全部复用 `js/license-core.js`，桌面版 / 网页版 / 直开 HTML 版完全一致。

**`js/store.js` 新增 `importPresets(box, {overwrite})`**：
- 按 `name` 合并，同名更新而非重复追加；
- 计划预设经 `normalize()` 净化，栏位预设经 `LIST_IDS` 白名单过滤（延续 Ver1.26b 的安全策略）；
- 写入采用已有的 `writePresets()` 读回校验，失败上抛。

**UI 接入**：
- 授权弹窗：「导出 XML 同步包」/「导入 XML 同步包」按钮 + 隐藏文件输入；原文本票据入口保留为兼容通道。
- 「预设 ▾」下拉菜单：新增「预设库互通 → 导出预设库 (.xml) / 导入预设库 (.xml)」。
- 免费用户也能同步预设库（票据为空即可）；导入时先合入预设，再验签票据，票据无效仅提示「仅导入了预设」，不会把预设一起丢掉。

---

## 2. 付款码验证 + 密钥生成工具

### 需求
「付费的用户的码需要验证，从而生成密钥，验证并生成密钥的软件给到我一个。」

### 实现

**`js/license-core.js` 新增**：

| API | 说明 |
| --- | --- |
| `verifyPaymentCode(code)` | 校验 `ARCHERQIN-设备码8-时间戳6-校验4`：正则 + FNV-1a 校验和 + 时间戳范围（不早于 2020 年、不超过当前时间 1 天） |
| `deriveProKey(code)` | 由验证码确定性派生 `ARCHER-PRO-XXXXXXXX-XXXX`：`SHA256("ARCHER-PAY-DERIVE:" + 规范化验证码)` 取前 5 字节 → 8 个 base32 字符 → 附校验和。同一验证码永远得到同一把密钥 |
| `generateProKey(bytes)` | 生成随机合法密钥（优先 `crypto.getRandomValues`） |

**交付给卖家的工具**（`tools/keygen/`）：

- **`ArcherQin-密钥生成器.html`** — 单文件独立 HTML，双击即可用，核心已内嵌，不联网、可单独转发。三个功能区：
  1. 单个验证码 → 验证并显示设备码 / 生成时间 / 距今天数 → 生成并复制密钥；
  2. 批量验证（每行一个）→ 结果表格 → 导出 CSV 供登记激活服务器；
  3. 密钥格式校验 + 随机密钥生成。
- `keygen.cjs` — 命令行版：`<验证码...>` / `--batch FILE` / `--gen N` / `--check KEY`。
- `build.cjs` — 从 `js/license-core.js` 重新内嵌生成独立 HTML（核心变更后再跑一次）。
- `README.md` — 完整使用流程与激活服务器登记步骤。

> 桌面 exe 的联网激活仍需把密钥登记到 `tools/activation-server/server.js` 的 `keys.json`（未登记 = `unknown`）。网页版 / 直开 HTML 版优先用 XML 同步包，无需服务器。

---

## 3. 关于 / 咨询按钮

- 顶栏新增 `关于/咨询` 按钮与 `#aboutModal`：
  - 展示版本号、`FREE / PRO / VIP` 徽章；
  - 固定展示 **微信 `legolasqlh`**、**邮箱 `legolasqlh@gmail.com`**，各带复制按钮；
  - **付费 / VIP 用户**可填写姓名、联系方式（微信/电话）、邮箱，保存到 `localStorage['archer.contact.v1']`，并生成含付款验证码的咨询信息（可复制 / `mailto:` 发送）。
  - 免费用户输入框禁用、操作按钮锁定，并提示仅付费 / VIP 可用。
- 新增 CSS（`.about-*`）与 44 条三语文案，简 / 繁 / 英 key 完全对齐；繁体采用台湾用语（匯出/電子郵件/諮詢…）。

---

## 4. 其他修正

- `copyText()` 处理 `navigator.clipboard.writeText()` 在文档未聚焦时返回的 rejected promise：捕获后回退到 `execCommand('copy')`，消除无头/自动化环境下的未捕获异常。

---

## 5. 验证

| 探针 | 结果 |
| --- | --- |
| `rea-evidence/w86-v127.cjs`（CDP 真实浏览器：环境 / 权限门控 / XML 往返 / 篡改拒绝 / VIP 同步 / i18n / 密钥核心 / 运行时错误） | **33 / 33** |
| `rea-evidence/w87-v127-shots-keygen.cjs`（新 UI 截图 + 独立密钥工具浏览器实测） | **7 / 7** |
| Node 算法探针（付款码验签 / 确定性派生 / 随机密钥 / 篡改拒绝） | 通过 |
| `node --check` 全部 JS | 通过 |

---

## 6. 网页部署

压缩包 **`Archer_Diagram_Ver1.27-web.zip`** 位于工作区根目录，仅含静态资源：

```
index.html
css/app.css
js/*.js          (含新增 sync-bundle.js)
assets/pay-qr.png
README-web.txt
```

上传到任意静态托管（Nginx / GitHub Pages / OSS / COS）即可。无后端、无构建、无 CDN；`file://` 双击打开同样可用。
