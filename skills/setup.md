# iSlide for Agent

`islide` Skill 自带 CLI，运行需要 Python 3.10+，无需另装 CLI 或 pip 依赖。

## 安装或更新

按当前宿主选择一种方式：

- **用 `npx`**：

  ```sh
  npx skills@latest add islide-team/skills --skill islide
  ```

- **用 ZIP**：从 [最新正式发布](https://github.com/islide-team/skills/releases/latest) 下载 `skills.zip` 和 `SHA256SUMS`，核对 SHA-256 后直接导入，或解压到新的空目录后安装完整的 `islide/`。

更新时用新版替换旧副本；已有可用副本且无需更新时直接复用。

## 验证

从宿主加载的 `SKILL.md` 所在目录找到 `scripts/islide.py`，运行 `python3 "<CLI绝对路径>" --help`（Windows 可用 `py -3`）。确认命令正常退出，并显示 `session` 和 `diagram`。这个检查不联网。

## 下载镜像

- **GitHub ZIP**：在 `skills.zip` 的官方 URL 前加 `https://gh-proxy.com/` 或 `https://gh-proxy.org/`。`SHA256SUMS` 从同一官方 Release 下载。
- **npm**：使用 `npx` 时可加 `--registry=https://registry.npmmirror.com`。镜像不可用时改用 `--registry=https://registry.npmjs.org`。
