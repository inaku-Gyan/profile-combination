# Profile Combination 设计规范

## D1 扩展目标与边界

Profile Combination 的长期目标是支持 VS Code Profile 合并与继承。合并规则、继承关系和写入策略留待专门的功能设计。确定这些行为之前，扩展不读取或修改用户的 Profile，也不沿用参考项目的实现。

当前交付目标是一个最小可运行的桌面扩展，让开发者能验证安装、激活、调试和打包。浏览器扩展宿主在有 Web 支持需求时另行设计。

## D2 身份与激活

扩展名为 `profile-combination`，显示名为 `Profile Combination`。开发、测试、打包和发布统一使用标识 `inaku-Gyan.profile-combination`。最低支持 VS Code 1.100，扩展清单、API 类型和构建目标应与最低版本兼容。

扩展在桌面版 VS Code 的 Node.js 宿主中按需激活。用户通过命令面板运行 `Profile Combination: Self Check` 时可看到成功提示。自检只验证命令可用，无须打开文件夹或准备配置数据。

## D3 开发与构建

采用单包项目、严格模式 TypeScript 和 pnpm 锁文件。开发环境固定为 Node.js 26.15.1、pnpm 12.31.0、Vite+ 1.12.0。开发工具的 Node.js 版本不改变扩展的最低宿主要求。

Vite+ 统一格式化、静态分析、类型检查、单元测试、构建与监听。扩展使用 CommonJS 入口，由宿主提供 `vscode` 模块。F5 调试应能从干净检出的项目在安装依赖后直接启动，并能通过源映射定位 TypeScript 源码。

## D4 验证、打包与协作

单元测试可独立运行。官方 VS Code 测试工具在隔离的桌面宿主内验证扩展发现、激活和命令执行。VSIX 仅包含运行与展示所需的文件，避免携带源码、开发依赖、测试、源映射或内部文档。

公开文档、扩展商店描述和自检提示使用英文。README 说明安装、开发、测试、本地打包和发布。内部设计与迭代记录使用中文。

推送到 `main` 或发起拉取请求时，GitHub Actions 的 CI 工作流复用本地脚本，在 Linux 上执行检查、单元测试、宿主测试和 VSIX 打包，核对压缩包及其入口。发布工作流可调用相同的验证流程，取得已验证的 VSIX。CI 无发布权限，不安装 Git 钩子。

## D5 标签发布

发布工作流 `release.yml` 独立于 CI，由推送形如 `v1.2.3` 的正式版本 Git 标签触发。只接受三段无多余前导零的十进制数字，排除预发布和构建后缀。去掉 `v` 后必须与该提交的 `package.json` 版本完全一致，发现不一致立即失败，不自动改写版本。

发布流程只构建一份 VSIX。VS Code Marketplace 发布成功后，才为同一标签创建 GitHub Release，附上同一份 VSIX 并由 GitHub 自动生成发布说明。这样两个下载渠道的扩展内容保持一致。

Marketplace 的发布者 `inaku-Gyan` 通过 Trusted Publishing 绑定 `inaku-Gyan/profile-combination` 中的 `release.yml`，不指定 Environment。仅发布到 Marketplace 的任务可请求 OIDC 令牌。仅创建 GitHub Release 的任务可写仓库内容。任务分离后，下游失败可复用本次运行的产物单独重试，无需重复向 Marketplace 上传。
