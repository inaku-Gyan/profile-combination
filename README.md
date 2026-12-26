# Profile Combination

面向 VS Code 桌面版的 Profile 合并与继承扩展，目前处于开发初期。当前版本只提供运行环境自检，尚未实现 Profile 合并与继承，也不会读取或修改你的 Profile。

## 运行自检

在 VS Code 1.100 或更高版本中，通过命令面板执行 **Profile Combination: Self Check**。成功时，通知会显示当前 VS Code 版本。自检不需要打开文件夹。

本地安装可在扩展视图的「…」菜单里选择「从 VSIX 安装…」，再选择打包生成的 `profile-combination-<版本>.vsix`。

## 开发

安装 [Vite+](https://viteplus.dev/guide/) 后，在仓库根目录执行以下命令。项目用 `.node-version`、`packageManager` 和锁文件固定 Node.js 26.15.1、pnpm 12.31.0 和 Vite+ 1.12.0。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm test
```

在 VS Code 中打开仓库，按 **F5** 启动扩展开发宿主。预启动任务会先构建扩展。可在 `src/extension.ts` 内设置断点，然后在新窗口中执行自检。持续开发时，另开终端运行 `pnpm watch`，修改后在开发宿主中执行「开发人员: 重新加载窗口」以加载最新产物。

| 命令                  | 用途                                                            |
| --------------------- | --------------------------------------------------------------- |
| `pnpm fmt`            | 用 Oxfmt 格式化项目文件                                         |
| `pnpm check`          | 检查格式、lint 规则和 TypeScript 类型                           |
| `pnpm build`          | 用 `vp pack` 生成 `dist/extension.cjs` 和源映射                 |
| `pnpm watch`          | 监听源码并自动重新构建                                          |
| `pnpm test`           | 用 Vitest 运行单元测试                                          |
| `pnpm test:extension` | 重新构建，在隔离的 VS Code 1.100.0 宿主中验证按需激活和命令执行 |
| `pnpm package`        | 重新构建，在根目录生成带版本号的 VSIX                           |

第一次运行宿主测试会下载 VS Code。测试实例和用户数据保存在已忽略的 `.vscode-test/` 下。在无桌面的 Linux 环境中，安装 Xvfb 后运行 `xvfb-run -a pnpm test:extension`。

长期目标和当前行为见[设计规范](docs/design.md)。
