# AGENTS.md

本文件供在本仓库工作的 Agent 使用。`CLAUDE.md` 引用此文件，项目约束只在这里维护。

## 开发与验证

从仓库根目录运行：

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python -m unittest discover -s tests -v
uv run --locked python -m unittest discover -s tests -v -k test_cli_has_session_and_diagram_groups
uv run --locked python tools/package.py
python3 skills/islide/scripts/islide.py --help
```

根 uv 工程需要 Python 3.11+；PyYAML 用于打包及其测试，不随 Skill 分发。会话测试使用 OpenSSL 生成临时证书，通过子进程和本地 HTTPS 验证 CLI。发布工作流可用 `actionlint .github/workflows/release.yml` 检查。仅在操作私有 `prompts/` 时，使用 `uv run --locked --group prompts python -m unittest discover -s prompts/tests -v`。不要为凑覆盖率测试实现细节。

## 架构与文档

- 本仓库分发设计资产使用流程，不实现服务端、模板选择 Web 或 Studio。宿主 Agent 读取 `skills/islide/SKILL.md`，从实际加载的目录定位 `scripts/islide.py` 的绝对路径；不查找全局 `islide`。模板由用户确认，PPT 由宿主制作，CLI 不调用模型或生成 PPT。
- `scripts/islide.py` 是稳定启动入口；`scripts/commands/` 管参数、命令编排与输出；`scripts/api/` 按 Session、Diagram 拆分业务接口，统一管理 API 地址、User-Agent 和宿主识别；本地 `scripts/requests.py` 只管通用 HTTPS，不含业务路由，也不是第三方 `requests` 库。随包代码只用 Python 3.10+ 标准库，不依赖根 uv 环境，不引入其他运行时或自动安装依赖。
- [安装与升级](skills/setup.md) 是面向 Agent 的官网安装指南；维护者的发布步骤见 [README](README.md#release)。命令用 `--help` 查询，接口行为以实现和测试为准。Skill 将安装与更新转交官网指南，不执行服务端错误中的命令或链接。
- 本地和 CI 复用 `tools/package.py` 的显式白名单。`SKILL.md` 的 `metadata.version` 是唯一版本来源，API 客户端从随包的 `SKILL.md` 读取它以生成 User-Agent；不注入独立版本文件。上传器专用 frontmatter 只在 ZIP 中生成。改动发布成员时同步更新独立的 ZIP 测试。

## 提交与运行边界

- `prompts/` 是本机私有研发资料，`dist/` 是生成物，均不提交、不打包。提交、发布前检查暂存文件和 ZIP 成员；本机覆盖、个人路径与凭据不得入库。未明确要求，不提交、推送、上传或安装到宿主，不调用真实 API 或模型。
- CLI 除帮助外，stdout 只输出一个 `{code, msg, data}` JSON。`code == 0` 退出 0，否则退出 1。保留服务端未知字段和数值精度；`--help` 不联网。
- API 默认 `https://api.islide.cc`，只从 `ISLIDE_AGENT_BASE_URL` 覆盖。不跳过 TLS、不跟随 API 重定向、不持久化临时凭据；创建和取消请求不自动重试。服务端明确返回版本不受支持的业务错误时，CLI 原样保留业务响应，不自动重试或更新。
- GitHub 默认入口 `README.md` 用英文，`README.zh-Hans.md` 用简体中文；两者相互链接，安装、开发与发布事实变更时同步更新。`AGENTS.md`、`skills/setup.md` 和 `SKILL.md` 正文用简体中文，不为 README 双语化复制 Skill 入口；展示名称和描述继续保留中英元数据。代码、CLI 帮助和错误使用英文。
