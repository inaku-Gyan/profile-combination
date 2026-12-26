# 开发环境初始化实施计划

## Iteration State

- Phase: Implementation
- Status: Active
- Current: 步骤 6 配置独立发布流程
- Next: 验证标签规则和权限，说明 OIDC 绑定与重试
- Constraint: 分阶段做本地提交，本轮不推送、不创建标签、不实际发布

## 步骤 1 建立单包开发工具链（D3）

- 目标是固定 Node.js、pnpm 和 Vite+，建立清单、锁文件、严格类型配置、静态检查、格式化和忽略规则。
- 验证版本与锁文件一致，执行冻结安装，检查格式、lint 和类型检查配置。
- 已完成。用 `vp env pin` 固定 Node.js 26.15.1 和 pnpm 12.31.0，`vp --version` 确认项目使用 Vite+ 1.12.0。首次安装遇到 pnpm 存储锁只读和依赖构建审批，授权访问存储并仅允许已核对的 `@vscode/vsce-sign@2.1.1` 后，`pnpm install --frozen-lockfile` 通过。运行 `pnpm fmt` 后，`pnpm check` 与 `pnpm exec tsc --noEmit` 通过。

## 步骤 2 构建并调试最小扩展（D1、D2、D3）

- 实现 `inaku.profile-combination` 按需激活的自检命令，配置构建、监听和 F5 调试任务。
- 检查构建入口与清单一致，确认宿主模块未打入产物，验证监听重建、源映射和调试配置。
- 已完成。`pnpm build` 生成 `dist/extension.cjs`，保留对 `vscode` 的外部引用。用 Node 断言检查 F5 的预启动任务和输出匹配规则，确认源映射指向原始 TypeScript。在 `pnpm watch` 下临时改变再恢复自检文本，两次重建均完成，最终产物与原始构建相同。

## 步骤 3 验证扩展行为（D1、D2、D4）

- 通过 Vite+ 运行单元测试，在隔离的 VS Code 1.100.0 宿主中用官方工具运行集成测试。
- 验证扩展身份、按需激活和命令执行结果，检查扩展不依赖真实 Profile 数据。
- 已完成。`pnpm test` 通过 1 个单元测试，验证命令注册、释放和提示时机。`pnpm test:extension` 在隔离的桌面版 1.100.0 上通过 1 个集成测试，执行自检前扩展未激活，执行后已激活并返回正确的宿主版本。首次运行出现 GPU 初始化诊断，加入 `--disable-gpu` 后复测通过。检查入口确认没有访问 Profile。

## 步骤 4 提供本地 VSIX 和开发说明（D3、D4）

- 配置本地打包，编写中文 README，说明安装、开发、调试、验证和打包。
- 生成 VSIX，核对扩展清单、入口和文件列表，排除源码、测试、映射和开发依赖。
- 已完成。`pnpm package` 生成 `profile-combination-0.0.1.vsix`，`unzip -t` 通过。仅包含 2 个 VSIX 元数据文件、清单、README、许可证和扩展入口。清单标识和版本正确，`cmp` 确认入口与构建产物相同。解包到隔离目录后以其中的扩展为加载路径，VS Code 1.100.0 自检测试通过。中文 README 已覆盖开发与本地使用。

## 步骤 5 配置自动验证（D3、D4）

- 推送到 main 或发起拉取请求时，在 GitHub Actions 的 Ubuntu 环境用 setup-vp 初始化工具链，复用本地脚本，在 Xvfb 下运行宿主测试。
- 校验工作流，按 CI 顺序在本地运行冻结安装、静态检查、单元测试、宿主测试和打包。
- 已完成。只读 CI 支持主分支、拉取请求和工作流调用。`actionlint` 1.7.12 校验通过。按 CI 顺序执行 `pnpm install --frozen-lockfile`、`pnpm check`、`pnpm test`、`pnpm test:extension`、`pnpm package` 及 VSIX 完整性和入口比对，全部通过。本地使用 WSL 的显示服务，GitHub 的 Ubuntu 运行器使用 Xvfb。

## 步骤 6 配置独立发布流程（D2、D4、D5）

- 推送 `vX.Y.Z` 标签触发严格版本校验，通过后验证、打包，先用 OIDC 发布到 Marketplace，再创建附带同一 VSIX 和自动生成说明的 GitHub Release。说明首次配置和失败重试方式。
- 本地验证工作流、版本匹配与失败分支，检查发布顺序、产物复用和权限划分。不推送、打标签或实际发布。
- 进度为待实施。

## 步骤 7 复核并归档（D1–D5）

- 对照规范复核所有验收结果，检查设计、文档链接和归档独立性。按用户要求分阶段提交到本地，最后核对 Git 历史和工作区。
- 进度为待实施。验收限于本地验证，远端首次运行需配置 Marketplace 信任策略。
