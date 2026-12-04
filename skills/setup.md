# iSlide for Agent

`islide` Skill 自带 CLI，运行需要 Python 3.10+，无需另装 CLI 或 pip 依赖。

## 升级前清理旧版 iSlide CLI 和 Skill

已有可用副本且无需更新时直接复用。升级时，由 Agent 按实际安装情况检查并清理以下旧版 iSlide CLI 和 `islide` Skill 的残留，再安装新版：

- **旧 npm CLI**：包括从 npm 仓库或本地 `.tgz` 安装的 `@islide/cli`。如果用了 `--prefix "$HOME/.local"` 或其他前缀，按原前缀卸载。
- **旧 CLI 文件**：检查 `~/.local/bin` 或实际安装目录中手工复制、或卸载后残留的 `islide` 启动器、二进制文件和链接。
- **旧 Skill 副本**：检查当前宿主的项目级和用户级安装位置，清理此前导入或手工复制的旧 `islide`，避免宿主继续加载旧副本。

只清理确认属于旧版 iSlide CLI 或 `islide` Skill 的条目。路径、来源或本地修改不明确时，先说明并确认，不删除整个 `~/.local` 或宿主的 Skill 目录。

## 安装

按当前宿主选择一种方式：

- **用 `npx`**：

  ```sh
  npx skills@latest add islide-team/skills --skill islide
  ```

- **用 ZIP**：从 [最新正式发布](https://github.com/islide-team/skills/releases/latest) 下载 `skills.zip` 和 `SHA256SUMS`，核对 SHA-256 后直接导入，或解压到新的空目录后安装完整的 `islide/`。

升级后让宿主加载新版 Skill，再做下方验证。

## 验证

从宿主加载的 `SKILL.md` 所在目录找到 `scripts/islide.py`，运行 `python3 "<CLI绝对路径>" --help`（Windows 可用 `py -3`）。确认命令正常退出，并显示 `session` 和 `diagram`。这个检查不联网。

## 下载镜像

- **GitHub ZIP**：在 `skills.zip` 的官方 URL 前加 `https://gh-proxy.com/` 或 `https://gh-proxy.org/`。`SHA256SUMS` 从同一官方 Release 下载。
- **npm**：使用 `npx` 时可加 `--registry=https://registry.npmmirror.com`。镜像不可用时改用 `--registry=https://registry.npmjs.org`。
