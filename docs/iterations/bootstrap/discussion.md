> Archived

# 开发环境初始化讨论记录

## Q1 文档位置

仓库为空，可以自定义结构或采用 `iterate-with-docs` 约定。用户确认采用中文，长期设计放在 `docs/design.md`，讨论与计划分别放在 `docs/iterations/bootstrap/discussion.md` 和 `docs/iterations/bootstrap/plan.md`。这样迭代归档后仍可独立维护设计。

## Q2 本轮交付范围

只配置工具无法验证扩展是否能被宿主激活，直接加入合并功能则需要先决定 Profile 语义。用户选择最小可运行扩展，用一个自检命令验证开发流程。合并和继承的具体机制留待后续迭代，本轮不读写 Profile。

## Q3 开发目标

同时支持 Web 需要第二种扩展宿主的构建与测试。用户确认先面向桌面 Node.js 扩展宿主，使用严格模式 TypeScript 和 pnpm 单包项目，减少初期维护工作。

## Q4 扩展标识和兼容性

预先确定正式发布者可以避免以后变更扩展标识，使用本地标识则无需绑定发布账号。用户选择 `local.profile-combination`、显示名 `Profile Combination` 和命令 `Profile Combination: Self Check`，最低支持 VS Code 1.100。

## Q5 工具链和验证

单元测试启动快，真实宿主测试还可发现清单、构建和激活问题，但首次需要下载 VS Code。用户确认两者都做。固定本机已有的 Node.js 26.15.1、pnpm 12.31.0、Vite+ 1.12.0，使用 Vite+ 做格式化、检查、单测和构建，提供监听、F5 调试、VSIX 打包和中文 README。

## Q6 自动化范围

仅保留本地脚本即可在没有远程仓库的情况下工作。用户选择同时配置 GitHub Actions，使推送与拉取请求能够复用本地验证。工作流不发布，不额外安装 Git 钩子。

## Q7 是否按完整计划开始实施？

计划用固定版本的 Vite+、Node.js 和 pnpm 建立严格模式 TypeScript 单包项目，交付桌面扩展 `local.profile-combination` 的自检命令、F5 调试和监听、单元测试、VS Code 1.100.0 隔离宿主测试、VSIX 打包、中文 README 和 GitHub Actions 验证。验收包括冻结安装、检查、测试、监听重建、包内容检查和工作流本地校验。无远程仓库，不触发远端运行。通过后复核并归档。

用户选择先调整计划，尚未同意开始实施。

## Q8 如何调整发布流程？

用户要求将日常验证与正式发布分开。保留原有 CI，在推送 SemVer Git 标签时另行触发发布。先发布到 VS Code Marketplace，成功后自动创建 GitHub Release。用户同时要求在合适的阶段做本地 Git 提交。仓库已新增 `origin` 和包含 MIT 许可证的初始提交，实施时沿用。

## Q9 发布版本来自哪里？

可以在发布时用标签改写版本，或提前在仓库中提交版本。用户选择后者，要求标签中的版本与对应提交的 `package.json` 完全一致，避免发布内容与源码声明不同。

## Q10 GitHub Release 包含哪些内容？

只建发布记录会缺少直接下载渠道，另行打包则可能产生不同的内容。用户确认复用上传到 Marketplace 的同一个 VSIX，并让 GitHub 自动生成发布说明。

## Q11 如何识别 Marketplace 发布者？

用户询问账号的 User ID 是否可用。扩展需要发布者的公开 Publisher ID，可在 [Marketplace 发布者管理页](https://marketplace.visualstudio.com/manage/publishers/) 查看或创建。账号标识不能代替发布者标识。发布者可以写入清单，也可由发布任务从仓库变量读取。

## Q12 已有项目如何配置发布者？

用户提出先对照 Live Serial Plotter。该项目直接在清单里填写 `inaku`，用令牌在 GitHub Release 之后发布到 Marketplace，并按次版本奇偶选择发布渠道。此处仅参考公开的发布者 ID，执行顺序按本项目的要求确定。

## Q13 接受哪些版本标签？

用户选择只用 `vX.Y.Z`，避免同一个版本有带前缀与不带前缀两种触发方式。去掉 `v` 后必须与清单一致。按 [Marketplace 版本限制](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#pre-release-extensions) 排除预发布和构建后缀，同时拒绝多余前导零。

## Q14 如何认证与重试？

长期令牌需要保管和轮换。用户选择 [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace)，将 Marketplace 绑定到本仓库的 `release.yml`，用 OIDC 短期凭据完成上传。拆开两个发布任务，减少写权限并允许下游重试。

## Q15 是否固定使用 inaku？

用户确认在清单中固定 `publisher` 为 `inaku`，替代 Q4 暂定的 `local`。开发、测试与正式发布统一为 `inaku.profile-combination`，无需仓库变量。

## Q16 是否确认修订后的完整计划？

保留开发工具、最小自检扩展、调试、测试、打包和中文文档的范围，统一使用 `inaku`。CI 在 main 推送和拉取请求中验证。独立的发布工作流对照标签和清单版本，通过检查后用 OIDC 发布到 Marketplace，再用同一 VSIX 和自动说明创建 GitHub Release。本地执行静态、单元、宿主、打包、工作流和标签验证，分阶段提交，复核后归档。本轮不推送、不创建标签、不实际发布。

用户已确认修订后的完整计划并授权开始实施。按计划分阶段做本地提交，验证通过后复核并归档。

## Q17 公开文档使用哪种语言？

实施期间用户明确要求公开文档使用英文，更新 Q5 中 README 的语言约定。README、扩展商店描述和公开的使用与发布说明改用英文，内部设计、讨论和实施记录仍按 Q1 使用中文。步骤 4 需重新打包并核对文案，步骤 6 同步用英文说明发布流程。工具链、行为和发布权限不变。
