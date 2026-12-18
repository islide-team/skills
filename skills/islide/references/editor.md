# 在 Agent 内置浏览器交互修订

1. **触发前提**：按 [Skill 的现场编辑调度规则](../SKILL.md#5-制作与交付)决定是否进入本流程。启用时先用同包 CLI 的 `editor --help` 核对命令，再执行 `editor start "<PPTX>"`（首次缺依赖时按需自动准备）；宿主不允许执行或下载时如实说明，不换通道绕过授权。
2. `editor start` 只在后台启动临时回环服务并返回 JSON，**不会自动打开浏览器**。同一文件已有运行中的会话时，它直接返回该会话（`data.reused: true`）而不新建；仅当用户明确要求另开一份时才加 `--new`。保留 `data.edit_session_id`（非模板 `session_id`），再按 `data.status` 处理：
   - `ready`：浏览器已连接，直接继续，不再打开标签页（除非用户明确要求重新打开）。
   - `waiting_for_browser` / `browser_disconnected`：按 [Skill 的浏览器打开规则](../SKILL.md#浏览器打开规则)**实际打开 `data.url`**（内嵌浏览器不可用或短时间内仍未连接时立即改用系统默认浏览器），并向用户明文展示完整可点击链接；之后用 `editor status` 确认变为 `ready`。
3. 浏览器就绪后，用 `editor help` 查询引擎原生 RPC 方法和命令及参数说明（可先 `--groups` 看分组，再用 `--filter` 筛选），不要凭猜测编造命令名或参数。
4. 按操作类型选用对应命令（所有画布修改可 `edit.undo` / `Ctrl+Z` 撤销，不改写本地原稿）：
   - **查看状态与选区**：用 `editor exec` 执行 `document.inspect`、`slide.inspect`、`shape.inspect` 或 `ui.inspect`。
   - **批量顺序编辑**：连续执行多条查询或编辑命令时，**优先用 `editor batch <EDIT_SESSION_ID>`** 一次顺序执行（支持管道 / `--file -` 读 stdin、`--file <路径>` 或 `--steps <JSON>`，最多 100 步；默认遇错即停，加 `--continue-on-error` 继续）。单条编辑用 `editor exec`（大段参数支持 `--args -` 读 stdin）。
   - **导出缩略图（视觉确认）**：首轮批量生成后抽检代表页，或修改涉及版式、构图、元素位置、文字换行、字号或配色需要确认视觉效果正常时，用 `editor render <EDIT_SESSION_ID>` 导出 PNG 缩略图（优先 `--slides 0,2-4` 只渲染改动页，省略默认全部页；可选 `--scale`、`--out-dir`，拒绝覆盖），读取 `data.slides[].path` 实际看图确认。此操作不清除未导出标记。
   - **导出 PPTX 原文件（保存与交付）**：确认未停留在文字输入态后，统一运行 `editor export <EDIT_SESSION_ID>`（可选 `--out "<新路径>"`，拒绝覆盖）。浏览器在线导出实时画布（`source: "live"`），离线自动导出后台最新同步快照（`source: "snapshot"`），导出后按 [Skill 要求](../SKILL.md#5-制作与交付)重新验收文件完整性。其他格式（如 PDF）用 `editor exec` 调用对应命令。
5. **会话保活与关闭前确认**：
   - 绝不主动调用 `editor stop`。编辑后浏览器会自动将最新快照同步到临时会话目录；标签页关闭、强关或刷新后，对同一文件再次 `editor start`（或用 `editor list`）取回原会话的 `data.url` 重开即可续接。离线改写本地文件后也不自动加 `--new` 新开会话，仅在用户明确要求时才另开。
   - 仅在用户明确提出关闭编辑器时：先跑 `editor status`（浏览器在线时配合 `document.inspect`；`has_unexported_changes` 与 `dirty` 任一为 `true` 即视为有未导出修订），向用户说明并询问是否需要先 `editor export` 保存；确认无需保存或已导出验收后，再执行 `editor stop`（明确放弃未导出修改时加 `--force`）。

调用示例：

```sh
node "<CLI绝对路径>" editor start "<本地 PPTX 路径>"
# 用户在 Agent 内置浏览器中打开 data.url 后，检查编辑器是否就绪。
node "<CLI绝对路径>" editor status "<EDIT_SESSION_ID>"
# 标签页已关闭或链接已丢失时，列出会话取回 data.url 重新打开（对同一文件再次 start 也会返回原会话）。
node "<CLI绝对路径>" editor list
# 发现编辑器全部原生接口和参数说明（可先 --groups 看分组，再 --filter 按前缀筛选）。
node "<CLI绝对路径>" editor help "<EDIT_SESSION_ID>" --groups
node "<CLI绝对路径>" editor help "<EDIT_SESSION_ID>" --filter shape.
# 查看当前文稿与选区、单页元素。
node "<CLI绝对路径>" editor exec "<EDIT_SESSION_ID>" document.inspect
node "<CLI绝对路径>" editor exec "<EDIT_SESSION_ID>" slide.inspect --args '{"index":0}'
# 直接执行单条原生编辑命令（所有改动可撤销，不改写原文件；大段参数可用 --args - 从 stdin 读入）。
node "<CLI绝对路径>" editor exec "<EDIT_SESSION_ID>" edit.delete
# 连续执行多条编辑或查询命令时，优先用 editor batch 一次按顺序执行（支持 stdin 管道、--file 或 --steps）。
node "<CLI绝对路径>" editor batch "<EDIT_SESSION_ID>" --file - <<'EOF'
[
  {"command": "shape.insertShape", "args": {"preset": "roundRect", "x": 100, "y": 100}},
  {"command": "document.inspect"}
]
EOF
# 导出单页/多页/全套缩略图供 Agent 视觉验收（0-based 页码与区间，省略 --slides 渲染全部页）。
node "<CLI绝对路径>" editor render "<EDIT_SESSION_ID>" --slides 0,2-4
# 统一导出新 PPTX 原文件（在线导出实时画布，离线自动导出后台最新快照；可选 --out，不覆盖已有文件）。
node "<CLI绝对路径>" editor export "<EDIT_SESSION_ID>"
# 用户明确要求关闭并确认是否保存后，停止编辑服务（放弃未导出修改时加 --force）。
node "<CLI绝对路径>" editor stop "<EDIT_SESSION_ID>"
# 查询编辑会话的通用诊断日志（支持 --tail N、--level info|warn|error；服务异常退出或停止后仍可离线查询）。
node "<CLI绝对路径>" editor log "<EDIT_SESSION_ID>" --tail 50
# 主动检查并升级本地 Web 编辑器依赖（无需打开演示文稿，同版本和摘要不会重复下载）。
node "<CLI绝对路径>" editor upgrade
```

## 编辑器依赖

`editor start` 会复用已有依赖，不联网检查更新。首次缺少依赖时才从[官方 Latest Release](https://github.com/islide-team/deckcraft/releases/latest) 下载 Web ZIP；要主动检查新版本，直接运行 `editor upgrade`，同一版本和摘要不会重复下载。依赖放在 Skill 内的 `assets/editor/dependencies/`，不需要用户指定路径或安装桌面程序。

可设置 `GITHUB_MIRROR` 加速 ZIP 下载，值为支持 `镜像前缀/完整官方资源 URL` 的 HTTPS 镜像前缀。版本和 SHA-256 仍直接取自官方发布附件 `SHA256SUMS.txt`；校验失败不启用新版本。不调用 GitHub REST API。手工部署时，可将已校验的 Web 资源放到 `assets/editor/dependencies/`，使 `deckcraft-web-*.js` 与对应 `_bg.wasm` 直接位于该目录。不要将已下载的本地依赖提交或随默认包分发。

检测到中文时，编辑器会尝试加载执行主机已有的系统字体：Windows 优先微软雅黑，其次等线；macOS 优先苹方简体；Linux 尝试 Noto Sans CJK。必要时可使用已安装的 Arial Unicode；普通 Arial 不作为中文回退。不会下载字体或替换 PPTX 指定的字体。找不到可用字体时，部分文字可能仍显示为方框；回退字体的字形和布局也可能与原字体不同。

现场编辑服务仅监听 `127.0.0.1`，不暴露到公网；页面在会话活动中会拦截关闭并提醒确认保存；后台会话在无活动四小时后自动结束。
