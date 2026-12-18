# iSlide for Agent

`islide` Skill 自带 Node.js CLI，需要 Node.js 22 LTS 或更新的兼容版本。不需要安装全局 CLI 或在 Skill 目录运行 `npm install`；`npx` 只用于安装 Skill。

## 安装前核对版本

用户要求安装最新版或更新时，即使已有副本可用，也要核对宿主实际加载的 `SKILL.md` 中的 `metadata.version`，并与所选官方安装渠道的版本比较。未安装就安装；已安装且有更新就升级。只有确认没有更新时才复用现有副本，不自动降级。无法核实目标版本时，如实说明，不把「已安装」或 `--help` 正常当成「已是最新版」。

## 升级前保留可用副本

1. 记录当前加载路径和目标安装路径，确认目标版本可获取。用 ZIP 时，先校验 SHA-256，再解压到宿主扫描范围外的新建空目录；验证通过后才替换旧副本。
2. 覆盖前，将旧版完整备份到宿主扫描范围外的临时目录，并记录备份路径。
3. 保留备份直到新版验证通过。安装或验证失败时，从备份恢复到原安装位置，再确认宿主重新加载旧版。

## 安装

使用当前宿主的**用户级全局**安装位置，让 Skill 在不同工作目录都可用，不需要管理员权限。升级也在宿主的全局位置完成。按宿主支持的方式二选一：

- **用 `npx`**：

  ```sh
  npx skills@latest add islide-team/skills --skill islide -g
  ```

- **用 ZIP**：下载最新正式版的 [`skills.zip`](https://github.com/islide-team/skills/releases/latest/download/skills.zip) 和 [`SHA256SUMS`](https://github.com/islide-team/skills/releases/latest/download/SHA256SUMS)。核对 SHA-256 后，导入到宿主的用户级全局位置；如果导入界面不能选择全局位置，则解压到新的空目录，再用宿主支持的全局安装方式安装完整的 `islide/`。也可在解压目录运行 `npx skills@latest add ./islide --skill islide -g`。

升级后让宿主加载新版 Skill，再做下方验证。

## 验证

1. 确认宿主实际加载的 `SKILL.md` 来自目标安装位置，且 `metadata.version` 与目标版本一致。路径或版本不符、无法核实时，不报安装或升级成功。
2. 运行 `node --version`，确认宿主使用 Node.js 22 或更新的兼容版本。用实际加载的 Skill 同目录下的 `scripts/islide.mjs` 运行 `node "<CLI绝对路径>" --help`。这两条命令都不联网；CLI 能启动不等于宿主已加载目标副本。

## 验证后清理旧版

确认宿主已加载目标版本后，再清理确认不再使用的旧 Skill 副本、旧 `islide` 启动器和 `@islide/cli`。旧 npm 包若用自定义 `--prefix` 安装，按原前缀卸载。路径、来源或本地修改不明确时，先说明并确认；不删除整个 `~/.local` 或宿主的 Skill 目录。

## 下载镜像

- **GitHub ZIP**：如果无法直接下载上面的 `skills.zip`，在完整下载地址前加 `https://gh-proxy.com/` 或 `https://gh-proxy.org/`。下载后用同一正式版本的 `SHA256SUMS` 校验。
- **npm**：使用 `npx` 时可加 `--registry=https://registry.npmmirror.com`。
