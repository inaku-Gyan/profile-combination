# Profile 合并与继承讨论记录

## 资源调查

按桌面版最低支持版本 1.100.0 与 1.151.1 的源码核对。资源落在同一个目录、由同一个 Profile 使用和允许随模板导出是三件不同的事。

| 资源           | 1.100.0            | 1.151.1                   | 合并时需要考虑                                                |
| -------------- | ------------------ | ------------------------- | ------------------------------------------------------------- |
| 用户设置       | `settings.json`    | 同左                      | JSONC 注释、语言块、数组、对象和跨 Profile 共享的键           |
| 快捷键         | `keybindings.json` | 同左                      | 规则从后往前匹配，同一按键可有不同 `when`、参数和取消绑定规则 |
| 扩展           | Profile 扩展清单   | 同左                      | 安装、启用、激活、固定版本、预发布和跨 Profile 共享各有语义   |
| 代码片段       | `snippets/`        | 同左                      | 文件、语言范围、片段名和前缀都可能冲突                        |
| 用户任务       | `tasks.json`       | 同左                      | 任务与输入的标识、依赖、可执行命令                            |
| 提示词与指令   | `prompts/`         | 同左                      | 文件名、相对引用和版本支持                                    |
| 界面与存储状态 | `globalState`      | 同左                      | 导出只选用户级状态，未覆盖整个存储目录或扩展私有数据          |
| MCP 服务器     | 设置中的 `mcp`     | `mcp.json`                | 1.102 起独立，配置可能启动外部进程                            |
| 语言模型       | 无独立资源         | `chatLanguageModels.json` | 资源类型随版本变化，配置可能包含服务地址和凭据引用            |

依据包括 [1.100.0 资源定义](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L23-L56)、[1.151.1 资源与路径](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataProfile/common/userDataProfile.ts#L188-L213)、[MCP 迁移](https://github.com/microsoft/vscode-docs/blob/main/release-notes/v1_102.md#L298-L313)和[快捷键匹配规则](https://code.visualstudio.com/docs/configure/keybindings#_keyboard-rules)。

[Profiles 编辑器](https://code.visualstudio.com/docs/configure/profiles)支持复制内容、按整类复用 Default、将个别设置或扩展应用到所有 Profile。整类共享会把资源位置直接指向 Default，向该位置写入可能影响其他 Profile。普通复制不会维持与源的联系。名称、图标和工作区关联是元数据。

[1.100.0](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/userDataProfile/browser/userDataProfileImportExportService.ts#L580-L650) 与 [1.151.1](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/userDataProfile/browser/userDataProfileImportExportService.ts#L609-L646) 的模板构造代码可导出设置、快捷键、任务、片段、扩展和部分 UI State。导出会筛选[机器设置](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/userDataProfile/browser/settingsResource.ts#L53-L77)和[扩展记录](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/userDataProfile/browser/extensionsResource.ts#L209-L247)。`.code-profile` 不记录工作区关联和各类资源的共享标志，缺少字段也不能推断原始内容为空。

## Q1 合并后是否保持关联

可选一次性复制、保留来源后手动更新、保留来源并自动更新。用户选择持续关联，来源变化后自动更新，避免逐个维护目标。一次性导出的快照无法独立感知原始 Profile 的变化。

## Q2 首版合并哪些资源

可选只做设置、加入快捷键或扩展，或三者一起做。用户选择设置和扩展。这覆盖了编辑器偏好和实际可用的工具，暂缓快捷键及其他资源。扩展安装和设置合并需分别制定规则。

## Q3 来源数量与优先级

可选单一来源、多来源遇到冲突时询问，或有序多来源自动决胜。用户选择有序多来源，后者优先，目标自己的覆盖最高。这样可以组合通用与专项配置，并保留目标的个性化修改。

## Q4 由谁在何时更新目标

讨论了目标打开时持续跟进、任一运行中的窗口写入所有目标、只在打开时更新一次三种方案。用户选择目标打开时自动跟进，关闭时等下一次打开再补齐。由目标窗口负责，避免要求每个来源都运行本扩展。打开时的检查也能补上所有 VS Code 窗口关闭期间发生的变化。

## Q5 来源从哪里取得

可选现有本机 Profile、独立维护的配置文件和扩展清单、同时支持两者。用户选择直接使用已有的本机 VS Code Profile，避免维护第二套配置。允许只读解析本地目录和登记信息，遇到未知结构时暂停并提示。

[稳定扩展 API](https://code.visualstudio.com/api/references/vscode-api) 没有提供原生 Profile 的枚举接口。桌面版通过[本地登记信息](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/node/userDataProfile.ts#L30-L60)读取已保存 Profile 的名称、目录和共享标志。默认项单独构造。常规 Profile 的 ID 取自位置，允许显示名改变。文件结构属于内部实现，需隔离版本差异。扩展宿主使用[默认的全局存储根目录](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/extensions/electron-sandbox/localProcessExtensionHost.ts#L480)，不能根据 `globalStorageUri` 直接判断当前窗口使用的 Profile。

## Q6 扩展继承到什么程度

可选提示后补装、只自动补装、自动补装并清理失去来源的继承项，或扩展到启禁状态。用户选择自动补装并清理失去来源的继承项。为避免误删，必须区分目标自有项与补装成功的继承项，并检查是否仍有其他来源需要它。

[命令行](https://code.visualstudio.com/docs/configure/command-line#_working-with-extensions)可以指定 Profile 列举和增删用户扩展，列举结果不包含每个扩展的启用状态。[内置命令](https://code.visualstudio.com/api/references/commands)也提供安装和卸载能力。当前宿主的 `vscode.extensions.all` 无法替代其他 Profile 的完整清单，`isActive` 仅表示扩展代码是否已经激活。

## Q7 是否按来源选择资源

可选所有来源统一继承两类，或每个来源单独勾选。用户选择按来源分别选，支持只取某个专项 Profile 的扩展，避免同时引入其设置。

## Q8 继承层级

可选一个目标只组合独立来源，或允许来源也有自己的来源。用户选择多层继承并禁止循环。中间 Profile 关闭时，目标需要根据祖先和中间层的覆盖重新计算，避免复制中间层过期的结果。

## Q9 Default 与共享资源的写入范围

用户要求先研究实现和效果，尚未决定。可让 Default 仅作来源、允许它作为可能影响多个 Profile 的目标，或首版完全排除 Default。

用户进一步询问 Default 与打开新工作区时采用的 Profile 有何区别。内置 Default 有[固定身份与独立存储位置](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataProfile/common/userDataProfile.ts#L352-L355)，也是整类共享资源的提供者。[新窗口偏好](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L1581-L1587)可以指定其他 Profile，已有的[工作区关联](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/windows/electron-main/windowsMainService.ts#L1824-L1828)仍可决定该工作区使用哪个 Profile。改变启动偏好不会改变共享关系。

在 VS Code 1.100.0 桌面宿主使用隔离的用户数据、扩展目录和合成 Profile 实测。普通配置 Independent 使用独立资源，Shared 沿用 Default 的设置及扩展。以下为 VS Code 原生行为，不涉及项目合并代码。

| 操作                                                               | 观察结果                                                         |
| ------------------------------------------------------------------ | ---------------------------------------------------------------- |
| 在 Independent 用 `ConfigurationTarget.Global` 把字号从 20 改到 21 | 仅改变 Independent，Default 仍为 14                              |
| 把「应用到所有 Profile」的 `editor.tabSize` 从 2 改到 4            | 更改落在 Default，Independent 未出现该键                         |
| 在 Shared 把字号改为 16                                            | Default 变为 16，Shared 自己未使用的文件保持原值 25              |
| 用 CLI 指定 Shared 安装本地测试 VSIX，再卸载                       | Default 同时出现和失去该扩展，Independent 没有安装               |
| 在合成登记数据中移除共享标志后重新打开 Shared                      | 字号恢复到独立文件中的 25，单独共享的缩进宽度仍为 Default 中的 6 |

整类共享、[单项跨 Profile 应用](https://code.visualstudio.com/docs/configure/profiles#_apply-a-setting-to-all-profiles)和[应用级设置](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/configuration/browser/configurationService.ts#L496-L503)都可能扩大写入范围。建议按资源分别判断，在独立目标上跳过共享项。通过 [Profiles 编辑器](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/userDataProfile/browser/userDataProfilesEditor.ts#L1750-L1777)切回独立存储后会重新使用自己的资源，原有文件可能重新生效。切换可能重启宿主，需核对本扩展仍可用、原清单中的扩展仍已安装。

隔离宿主还验证了 `vscode://schemas/settings/profile` 可读。它排除了 `extensions.autoUpdate` 等应用级项，但仍列出被用户设为跨 Profile 共用的 `editor.tabSize` 和旧版的 `mcp`。因此只看 schema 不足以决定可写范围，还需要检查共享标志、具体的共享键和资源边界。此 [schema 的生成](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/configuration/browser/configurationService.ts#L1177-L1210)依赖当前注册的设置，属于内部实现。

## Q10 设置名、子键和替换粒度

用户要求研究字段差异和点号含义。VS Code 对[设置名建树](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/configuration/common/configuration.ts#L236-L280)与对[值对象做跨作用域合并](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/configuration/common/configurationModels.ts#L147-L243)是不同步骤。文件根或语言块下的设置名如 `editor.fontSize` 在写回 JSONC 时保留为一个键。值对象内部按原始键匹配，不能对每层都用点号拆分。

在隔离的 VS Code 1.100.0 宿主分别设置合成用户层和工作区层，比较 `inspect()` 与 `get()`。这是研究[原生设置优先级](https://code.visualstudio.com/docs/configure/settings#_settings-precedence)的对照实验，产品的继承对象仍为 Profile 级用户设置。

| 设置                                  | 观察结果与设计影响                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `editor.rulers`                       | 用户层 `[80]`、工作区层 `[120]` 得到 `[120]`，JavaScript 专用值仍为 `[90]`                            |
| `files.exclude`、`files.associations` | 两层不同模式并存，`**/*.js` 可被后层的 `false` 覆盖，`*.conf.json` 保持完整                           |
| `editor.codeActionsOnSave`            | `source.fixAll.eslint` 与 `source.organizeImports` 两个完整动作名并存                                 |
| `workbench.colorCustomizations`       | 从对象取 `["editor.background"]` 得到颜色，继续拼点号作为设置路径读不到。同一主题中的不同颜色可以并存 |
| `terminal.integrated.profiles.linux`  | 两层同名 Tools 配置合并后，Zsh 路径配上了 Bash 的 `--norc` 参数，并继承了双方的环境变量               |

可完全沿用原生对象递归规则、统一整项替换，或按设置值的含义选择粒度。第三种可避免把不同程序的参数拼接起来，代价是要维护例外清单，并明确未知扩展设置的默认行为。

用户决定让使用者在配置中指定粒度，优先讨论规则格式。语法和缺省策略仍待定。

## Q11 目标改动与恢复

可选自动记住排除、删除后立即回到来源值，或在另一个清单维护覆盖。用户选择自动识别。关联前已有的内容归目标自己，改动继承值形成覆盖，删除或卸载继承项形成排除。提供恢复继承的操作，避免自动更新反复撤销用户的修改。

## Q12 配置入口

可选命令面板逐步选择、直接编辑 JSON 或使用图形管理界面。用户要求同时支持后两种入口，既能批量编辑，也能直观看到关系。数据来源需要一致，以避免两套规则产生分歧。

## Q13 共同上级的优先级

若「通用」设为 14，「前端」改为 16，「后端」原样继承 14，逐个合入完整结果会让后者把字号改回 14。用户选择共同上级只参与一次，结果为 16，避免重复继承抹去分支的显式覆盖。

## Q14 配置存放位置

用户要求比较以下方案，尚未决定。

- 家目录独立目录便于版本管理，但需要区分 Stable、Insiders、测试等不同用户数据目录中的 Profile。
- 本机扩展数据目录与 VS Code 的用户数据目录对应，便于集中读取多层关系、检测循环和隔离测试。路径较深，可在管理界面提供打开文件的操作。
- 各自的 `settings.json` 易于就地编辑，但继承规则与合并输出共用同一文件。沿用 Default 设置的 Profile 很难独立声明扩展来源，复制设置也可能一起复制关系。

建议在扩展的 `globalStorageUri` 中用 `config.jsonc` 保存可编辑关系与规则，自动维护的本机状态另存。它与 `globalState` 的作用域不同。[本地宿主](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts#L540)传入 Default 的存储根目录，[扩展 API 实现](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/api/common/extHostStoragePaths.ts#L80-L86)再按扩展 ID 分目录。

## Q15 扩展版本与启禁状态

可选继承安装清单、仅继承启用项、跟踪版本或同步禁用状态。用户选择只继承安装清单，包含来源中已禁用的项。保留目标已有版本及状态，缺少的交给 VS Code 安装兼容稳定版。该选择无须读取私有状态库，代价是来源的禁用选择不会传递给目标。

## Q16 扩展包和依赖的卸载保护

可选一律保留扩展包，或确认影响范围后自动清理。用户选择后者。VS Code 的卸载可递归涉及已安装的扩展包成员，检查依赖关系也无法阻止一个目标自有成员被包带走。仅在整个受影响集合都允许卸载时执行，其他情况保留并说明原因。始终保护本扩展、内置和全局共享项。

依据为 [1.100 卸载检查](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/extensionManagement/common/abstractExtensionManagementService.ts#L788-L807)、[1.151.1 递归查找成员](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/extensionManagement/common/abstractExtensionManagementService.ts#L997-L1018)和[工作台卸载命令](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/extensions/browser/extensionsActions.ts#L3544-L3559)。该命令接收扩展 ID，无法附加归属、版本等前置条件。自动处理需要在调用前重新核对，并在调用后再次读取实际结果。
