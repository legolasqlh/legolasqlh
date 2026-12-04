# 从 Ver1.26 升级到 Ver1.26b

> 日期：2026-11-22 ｜ 基线：Ver1.26（1.26.0）｜ 新版本：Ver1.26b（1.26.1）
> 性质：按 `docs/code-review-ver1.26.md` 的 17 项建议**全量修正**，旧版源码与 exe 未改动。

## 总览

Ver1.26b 不新增画布功能，专注修复审查中发现的真实缺陷，按原报告编号逐项落地：

| 编号 | 原问题 | 本次处理 |
| --- | --- | --- |
| P0-1 | 6 处「先改数据后入栈」导致 Ctrl+Z 无效 | `addCustomCol` / `removeCustomCol` / `addListCol` / `removeListCol` / `applyColumnPreset` / `applyPlanPreset` / `removeUnderlay` 全部把 `pushHistory()` 前移到修改前；`removeUnderlay` 只在确有删除时入栈 |
| P0-2 | 套用计划预设无确认、无撤销 | 套用前二次确认（明确提示覆盖画布）、`pushHistory()` 后可 Ctrl+Z；删除预设也加确认 |
| P0-3 | 保存失败静默，UI 仍提示成功 | `save()` 返回布尔值并回读校验；预设写入失败向上传 `reason:'storage'`；首次失败 toast 明确提示导出 JSON 备份；授权写失败同样提示 |
| P0-4 | 导入 JSON 可造成 SVG 属性注入 | `esc()` 扩展为转义 `'`/反引号/换行；颜色 `#RRGGBB` 白名单；id 限 `[A-Za-z0-9_-]`；URL 仅 https；原型键过滤；`rel="noopener noreferrer"` |
| P1-5 | IPC 无 sender 校验、库路径可任意指定 | 所有 10 个 IPC handler 校验 `senderFrame.url`；库目录强制限定在 `userData` 子目录；写文件大小上限；`sandbox:true` + `webSecurity:true`；`activation.json` 读取移到主进程 |
| P1-6 | 授权是前端布尔标志、VIP 码明文 | 改为主进程 HMAC 签名票据（含过期时间），渲染层只保存不透明票据；VIP 码改为加盐 SHA-256 摘要比对，源码无明文；启动由主进程校验，票据失效自动降级；移除客户端 `issue()`；正式版禁用 `?act=` 覆盖；网络请求 8 秒超时 |
| P1-7 | 弹窗打开时快捷键改后台画布 | `.overlay.open` 时屏蔽除 Escape 外所有画布快捷键；Escape 统一关闭含授权弹窗在内的弹窗 |
| P1-8 | 导入无上限、原型键未过滤 | 文件 ≤10MB；items ≤5000、cables ≤20000、labels ≤5000、underlays ≤200；`JSON.parse` reviver 拒绝 `__proto__`/`constructor`/`prototype` |
| P1-9 | 空 catch、导出兜底不足 | 25 处空 catch 改为 `console.warn`；SVG→Canvas 改用 Blob URL（绕开 data URL 长度限制）；位图失败自动降级导出 SVG 源文件；`toBlob` 判空；PNG/PDF 按钮 busy 态；toast 加 `role="status"` |
| P2-10 | 滚轮缩放一帧内多次重建 | `zoomAt()` 改用 `requestRender()`，实测 6 次 wheel 合并为 1 次渲染 |
| P2-11 | 双序列化、metrics 无缓存、route 缓存全清 | `pushHistory()` 改尾部 120ms 防抖（与紧随的 `save()` 合并为一次写）；`metrics()` 用 WeakMap + 端口签名失效；route 缓存改 LRU 淘汰 |
| P2-12 | 16 个脚本同步阻塞、eq-power 体积大 | 全部 `<script>` 加 `defer`；`eq-power.js` 的重复 note 改枚举（78,010 → 29,761 字节，850 条 lookup 逐条比对零差异） |
| P3-13 | 浅色主题呼吸灯过淡、选中描边色不一致 | 浅色专用 keyframes（最低 0.68）；选中描边改用 `PAL().accent`（暗 `#35d0ba` / 亮 `#0f9c8c`） |
| P3-14 | 繁体表残留简体字 | 「两個→兩個」「恢複→恢復」「PDF 文檔→PDF 檔案」；以简体差异字表扫描 538 条繁体文案，残留 0 |
| P3-15 | README 过时 | 标题/版本/三语说明更新；Backspace 行为纠正；「无 lane / 无手工拐点」改为准确描述 |
| P3-16 | 导出无反馈、吸附失败无解释、对话框中文硬编码 | busy 态 + 失败降级 + toast role；几何判定与吸附开关解耦，关闭吸附时说明原因；文件对话框标题/filter 随三语切换 |
| P4-17 | 根目录 `library-data.js` 冗余 | 已删除（与 `js/library-data.js` MD5 相同，运行时从未加载根目录副本） |

## 使用上需要注意的变化

1. **本地库路径**：为防任意文件写入，库目录现在必须是 `userData` 的子目录。若你此前把库设到了外部路径，Ver1.26b 会回退到默认位置；请在「选择本地库存储位置」里重新选一个 `userData` 下的文件夹。
2. **授权状态迁移**：旧版 localStorage 里的明文 `tier:'pro'` 不再被信任，需要用激活密钥或 VIP 码重新激活一次（会签一张新票据）。VIP 码仍为原作者那一个，但不再以明文存在客户端。
3. **保存失败会明确提示**：看到「保存失败：本地存储不可用或空间已满」时，请立即导出 JSON 备份，不要依赖自动保存。
4. **套用计划预设**：会弹确认框并可用 Ctrl+Z 撤销；删除预设仍不可撤销（已加确认）。

## 验证结果

- **CDP 真实渲染/鼠标/键盘探针** `w76-v126b.cjs`：**39/39 全绿**
  - 撤销栈 5 类操作、预设确认、保存失败提示、注入净化、原型键过滤、导入上限
  - 弹窗快捷键隔离、6 次 wheel 合并为 1 帧、浅色/暗色呼吸灯与描边
  - 三语 key 集合 549/549 一致、新文案三语齐全、导出无动画残留
  - 真实鼠标双击改标签、No.N 复制、页面零未捕获异常
- **asar 打包探针** `w77-asar-v126b.cjs`：**50/50 全绿**（逐项确认 17 项改动都在打包产物里）
- **真实 Electron 授权票据探针** `w79-license-electron.cjs`：**10/10 全绿**（主进程签发/校验、篡改拒绝、重载保持 Pro、手写 tier 标志被拒）
- **打包 exe IPC 探针** `w80-packaged-ipc.cjs`：**11/11 全绿**（在 app.asar 真实渲染器里验证 sender 校验放行、库路径拒绝越界、VIP 票据签发与校验、预设保存与撤销）
- **打包 exe 启动冒烟** `w78-exe-v126b.cjs`：通过
- **数据等价性**：压缩前后 `eq-power.js` 850 条 `lookup()` 逐条比对，差异 0

## 交付文件

- `Archer_Diagram Ver1.26b.exe`（免安装版）
- `Archer_Diagram Ver1.26b Setup.exe`（安装版）
- 源码目录：`Archer_Diagram_Ver1.26b/`
