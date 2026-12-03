# iSlide for Agent

[English](README.md) · 简体中文

使用 iSlide 模板的设计规范制作可编辑的 PowerPoint 演示文稿。Skill 自带 CLI：用户在 iSlide 确认模板，CLI 获取设计规范和参考图链接，再由 Agent 制作演示文稿。

## 安装

复制以下内容发给你的 Agent：

```text
请阅读 https://agent.islide.cc/setup.md，按指南帮我安装 iSlide Skill。如果已经安装，请在需要时更新。
```

可以用 `npx` 安装，也可以用 [GitHub Releases](https://github.com/islide-team/skills/releases) 的 ZIP。安装方式和位置由当前宿主决定。运行 Skill 需要 Python 3.10+，只使用标准库。

## 开发

在仓库根目录使用 uv 和 Python 3.11+ 运行以下命令。HTTPS 测试使用 OpenSSL 和本地测试服务，不访问真实 iSlide API。

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python -m unittest discover -s tests -v
uv run --locked python tools/package.py
```

用 `uv run --locked ruff check --fix .` 整理导入并应用可安全自动修复的规则，用 `uv run --locked ruff format .` 格式化。已安装 Lefthook 时，每个克隆运行一次 `lefthook install`，即可在提交前检查暂存的 Python 文件。

默认生成 `dist/skills/skills.zip`，可用 `--out <目录>` 指定其他输出目录，不覆盖已有 ZIP。

## 发布

1. 更新 [`skills/islide/SKILL.md`](skills/islide/SKILL.md) 的 `metadata.version`，将改动合入 [`islide-team/skills`](https://github.com/islide-team/skills) 的默认分支。
2. 给该提交打 `v<版本>` 标签（例如 `v0.2.0`）并推送标签。[发布工作流](.github/workflows/release.yml) 会校验版本、打包，并在测试通过后发布。
3. 在对应的 [GitHub Release](https://github.com/islide-team/skills/releases) 核对 `skills.zip` 和 `SHA256SUMS`。启用服务端最低版本要求前，先确认 ZIP 可下载且宿主能完整加载该 Skill。
