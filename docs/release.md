# 构建与发布

## 构建通用安装包

从仓库根目录运行，需 Node.js 22 或更新版本及 npm：

```sh
npm ci --ignore-scripts
npm run check
npm run build
```

默认产物是 `dist/skills/<短提交号>/skills.zip`，以 `islide/` 为根，完整保留 `skills/islide/` 的目录结构（`SKILL.md`、`scripts/`、`references/`、`assets/`）。打包不维护逐项清单，只排除隐藏文件、测试文件与目录、`node_modules` 和本地下载的编辑器依赖；遇到符号链接直接失败。各市场在通用内容之上叠加各自的元数据与附件。

ZIP 内所有文件的修改时间统一为 HEAD 的提交时间（UTC），因此需在 Git 检出目录中构建；同一提交在相同 Node.js 版本下重复构建得到逐字节相同的 ZIP，不同版本的压缩结果可能不同，请以 Release 附带的 `SHA256SUMS` 为准。构建不覆盖已有文件，失败时也不留下部分产物；同一提交需要重新构建时，用 `npm run build -- --out <新输出目录>`。`npm ci` 只为开发和构建安装依赖，安装 Skill 不需要它。

## GitHub 正式发布

1. 更新 [`SKILL.md`](../skills/islide/SKILL.md) 的 `metadata.version`，将改动合入默认分支。
2. 给该提交打 `v<版本>` 标签并推送。[发布工作流](../.github/workflows/release.yml) 校验版本、构建并测试通用 ZIP，再创建 GitHub Release。
3. 在 GitHub Release 核对 `skills.zip` 和 `SHA256SUMS`。启用服务端最低版本要求前，先确认压缩包可下载且宿主能加载完整 Skill。
