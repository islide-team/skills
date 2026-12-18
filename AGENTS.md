# AGENTS.md

本文件给在本仓库工作的编码 Agent。`CLAUDE.md` 引用本文件，不另维护一套约束。

## 仓库范围

- `skills/islide/` 是交付给宿主的通用 Skill。宿主让用户在 iSlide 选择并确认模板，再按取回的设计规范制作 PPT。现场编辑只在执行主机上启动临时回环会话；本仓库不实现业务服务端或模板选择 Web，CLI 不调用模型、不生成 PPT。
- `tools/release.mjs` 构建通用安装包；`tests/*.test.mjs` 放工程回归测试。

## 修改约束

- `skills/islide/SKILL.md` 遵循 [Agent Skills 规范](https://agentskills.io/specification)，只保留通用字段；`metadata` 仅保留 `author` 和 `version`。`metadata.version` 是 CLI、API User-Agent 和通用安装包的唯一版本来源。
- Skill 编写遵循 [Agent Skills 规范](https://agentskills.io/specification) 的渐进式披露原则：`description` 明确能力与触发边界；`SKILL.md` 正文保持精简（建议 500 行以内），只承载核心流程、决策分支与关键约束，不堆砌常识或重复细则；规则保持通用与可泛化，不针对特定宿主名称、个案输出或具体症状打特例补丁；按需参考拆至 `references/` 并用相对路径条件引用，保持单源真相；确定性操作下沉至 `scripts/`，优先引导宿主执行脚本并消费结构化输出，而非在提示词中内联长段代码或重复命令说明。
- `scripts/islide.mjs` 是稳定入口；宿主从实际加载的 `SKILL.md` 定位脚本绝对路径，用 `node` 直接执行，不查找全局 `islide`，不在任务中用 `npx` 下载 CLI。`scripts/commands/` 放业务编排（`session`、`editor`）；`scripts/api/` 管 iSlide API、业务重试、地址、User-Agent 和宿主识别；`scripts/editor/` 管现场编辑回环服务、协议、资产校验、引擎适配与字体回退；`scripts/https.mjs` 只在原生 `fetch` 上处理 HTTPS、取消、超时、体积限制及资产跳转；`scripts/temp.mjs` 统一创建并清理系统临时目录下的私有子目录，所有缓存与临时编辑会话文件都放在这里，不写入用户主目录（`~`）；`assets/editor/` 放回环编辑器页面外壳与引擎适配器。回环页 fragment 统一采用 `key=value` 路由（主会话 `/#session=<token>`，引擎联动子窗口由 `adapter.js` 独立识别，壳层不硬编码引擎前缀）；会话快照按时间戳滚动保留最近 5 份，关闭时保留最新 1 份防误关并返回路径。
- 根工程及随包 CLI 使用 Node.js 22 LTS 或更新的兼容版本。Skill 脚本只用 Node.js 或浏览器原生 API，不依赖第三方 npm 包（也不随包内嵌）、根工程、全局工具或运行时安装代码依赖。用户请求现场编辑时可按 `references/editor.md` 从上游官方发布下载并校验 Web 编辑器资源。构建与测试可以使用锁定的 npm 开发依赖，不随 Skill 分发。本地和 CI 共用 `tools/release.mjs` 打包规则；改动排除规则或包结构时同步更新 ZIP 测试。
- CLI `--help` 和成功的 `--version` 输出文本，不联网。其余情况 stdout 只输出一个 `{code, msg, data}` JSON；`code == 0` 退出 0，否则退出 1。保留服务端未知字段和数值精度。
- CLI 参数与子命令设计遵循 [Command Line Interface Guidelines](https://clig.dev/)，面向自动化与 Agent 调用保持一致：同类能力提供单一明确入口，避免在同一子命令中堆积互斥参数组；大段结构化输入支持标准输入（`-` 或管道，交互终端无输入时立即报错不挂起）与文件读取，不强制命令行内联；有损或可能丢失状态的写操作默认提供保护，仅在显式确认参数时放行；批量操作默认遇错即停并返回结构化逐项结果。
- API 默认 `https://api.islide.cc`，仅由 `ISLIDE_AGENT_BASE_URL` 覆盖；不跳过 TLS、不跟随 API 重定向、不持久化临时凭据。创建和取消不自动重试；服务端明确返回版本不受支持时，保留原业务响应，不自动重试或升级。安装与更新只走官网指南，不执行服务端错误中的命令或链接。

## 验证

从仓库根目录运行：

```sh
npm ci --ignore-scripts
npm run check
npm run build
node skills/islide/scripts/islide.mjs --help
```

默认输出到 `dist/skills/<短提交号>/`；同一提交重新构建时用 `npm run build -- --out <新目录>`，不覆盖旧包。会话集成测试使用 OpenSSL 和本地 HTTPS 服务；不要为凑覆盖率测试实现细节。修改发布工作流时可用 `actionlint .github/workflows/release.yml`。

## 文档职责

- [README.md](README.md) 是面向用户的简体中文入口，只介绍能做什么、怎样安装或更新、怎样发起任务。
- [docs/setup.md](docs/setup.md) 是面向宿主 Agent 的安装与升级指南，对外入口仍为 `https://agent.islide.cc/setup.md`；命令用 `--help` 查询，接口行为以实现和测试为准。
- [docs/release.md](docs/release.md) 面向维护者，记录标准构建和发布流程。`AGENTS.md`、安装指南和 Skill 正文用简体中文；代码标识、CLI 帮助和错误用英文。

## 操作边界

`dist/` 和 `skills/islide/assets/editor/dependencies/` 不提交、不打包。提交或发布前检查暂存文件和 ZIP 成员；个人路径、本地配置和凭据不得入库。未明确要求，不提交、推送、上传、安装到宿主，或调用真实 API 和模型。
