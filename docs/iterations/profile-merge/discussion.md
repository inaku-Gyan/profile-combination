> Archived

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

可选一次性复制、保留来源后手动更新、保留来源并自动更新。用户起初选择持续关联并自动更新，随后保留来源关系，改为执行命令后手动同步，详见 Q20。一次性导出的快照无法独立感知原始 Profile 的变化。

## Q2 首版合并哪些资源

可选只做设置、加入快捷键或扩展，或三者一起做。用户选择设置和扩展。这覆盖了编辑器偏好和实际可用的工具，暂缓快捷键及其他资源。扩展安装和设置合并需分别制定规则。

## Q3 来源数量与优先级

可选单一来源、多来源遇到冲突时询问，或有序多来源自动决胜。用户选择有序多来源，后者优先，目标自己的覆盖最高。这样可以组合通用与专项配置，并保留目标的个性化修改。

## Q4 由谁在何时更新目标

讨论了目标打开时持续跟进、任一运行中的窗口写入所有目标、只在打开时更新一次三种方案。起初选择目标打开时跟进，重开时补齐。用户随后明确取消自动更新，这一决定已被 Q20 的手动命令取代。

## Q5 来源从哪里取得

可选现有本机 Profile、独立维护的配置文件和扩展清单、同时支持两者。用户选择直接使用已有的本机 VS Code Profile，避免维护第二套配置。允许只读解析本地目录和登记信息，遇到未知结构时暂停并提示。

[稳定扩展 API](https://code.visualstudio.com/api/references/vscode-api) 没有提供原生 Profile 的枚举接口。桌面版通过[本地登记信息](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/node/userDataProfile.ts#L30-L60)读取已保存 Profile 的名称、目录和共享标志。默认项单独构造。常规 Profile 的 ID 取自位置，允许显示名改变。文件结构属于内部实现，需隔离版本差异。扩展宿主使用[默认的全局存储根目录](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/extensions/electron-sandbox/localProcessExtensionHost.ts#L480)，不能根据 `globalStorageUri` 直接判断当前窗口使用的 Profile。

## Q6 扩展继承到什么程度

可选提示后补装、只自动补装、自动补装并清理失去来源的继承项，或扩展到启禁状态。用户选择补装并清理失去来源的继承项。根据 Q20 和 Q21，仅在手动发起并确认的同步中执行。为避免误删，必须区分目标自有项与补装成功的继承项，并检查是否仍有其他来源需要它。

[命令行](https://code.visualstudio.com/docs/configure/command-line#_working-with-extensions)可以指定 Profile 列举和增删用户扩展，列举结果不包含每个扩展的启用状态。[内置命令](https://code.visualstudio.com/api/references/commands)也提供安装和卸载能力。当前宿主的 `vscode.extensions.all` 无法替代其他 Profile 的完整清单，`isActive` 仅表示扩展代码是否已经激活。

## Q7 是否按来源选择资源

可选所有来源统一继承两类，或每个来源单独勾选。用户选择按来源分别选，支持只取某个专项 Profile 的扩展，避免同时引入其设置。

## Q8 继承层级

可选一个目标只组合独立来源，或允许来源也有自己的来源。用户选择多层继承并禁止循环。中间 Profile 关闭时，目标需要根据祖先和中间层的覆盖重新计算，避免复制中间层过期的结果。

## Q9 Default 与共享资源的写入范围

讨论了只作来源、允许作目标或完全排除 Default 三种选择。根据下述实验，用户决定首版 Default 只作来源，保护共享资源与全局单项，避免误改其他 Profile。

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

用户决定让使用者在配置中指定粒度，语法和缺省策略见 Q17–Q19。

## Q11 目标改动与恢复

可选自动记住排除、删除后立即回到来源值，或在另一个清单维护覆盖。用户选择自动识别。关联前已有的内容归目标自己，改动继承值形成覆盖，删除或卸载继承项形成排除。提供恢复继承的操作，避免下次同步撤销用户的修改。

## Q12 配置入口

可选命令面板逐步选择、直接编辑 JSON 或使用图形管理界面。用户要求同时支持后两种入口，既能批量编辑，也能直观看到关系。数据来源需要一致，以避免两套规则产生分歧。

## Q13 共同上级的优先级

若「通用」设为 14，「前端」改为 16，「后端」原样继承 14，逐个合入完整结果会让后者把字号改回 14。用户选择共同上级只参与一次，结果为 16，避免重复继承抹去分支的显式覆盖。

## Q14 配置存放位置

用户比较以下方案后选择各 Profile 自己的 settings.json。继承关系随目标配置就地维护，扩展需从合并输入中剔除控制项。

- 家目录独立目录便于版本管理，但需要区分 Stable、Insiders、测试等不同用户数据目录中的 Profile。
- 本机扩展数据目录与 VS Code 的用户数据目录对应，便于集中读取多层关系、检测循环和隔离测试。路径较深，可在管理界面提供打开文件的操作。
- 各自的 `settings.json` 易于就地编辑，但继承规则与合并输出共用同一文件。沿用 Default 设置的 Profile 很难独立声明扩展来源，复制设置也可能一起复制关系。

讨论过的集中式 `config.jsonc` 方案未采用。本机运行记录仍可与可编辑配置分开，扩展的 `globalStorageUri` 与 `globalState` 的作用域不同。[本地宿主](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/extensions/electron-browser/localProcessExtensionHost.ts#L540)传入 Default 的存储根目录，[扩展 API 实现](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/api/common/extHostStoragePaths.ts#L80-L86)再按扩展 ID 分目录。

## Q15 扩展版本与启禁状态

可选继承安装清单、仅继承启用项、跟踪版本或同步禁用状态。用户选择只继承安装清单，包含来源中已禁用的项。保留目标已有版本及状态，缺少的交给 VS Code 安装兼容稳定版。该选择无须读取私有状态库，代价是来源的禁用选择不会传递给目标。

## Q16 扩展包和依赖的卸载保护

可选一律保留扩展包，或确认影响范围后自动清理。用户选择后者。VS Code 的卸载可递归涉及已安装的扩展包成员，检查依赖关系也无法阻止一个目标自有成员被包带走。仅在整个受影响集合都允许卸载时执行，其他情况保留并说明原因。始终保护本扩展、内置和全局共享项。

依据为 [1.100 卸载检查](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/extensionManagement/common/abstractExtensionManagementService.ts#L788-L807)、[1.151.1 递归查找成员](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/extensionManagement/common/abstractExtensionManagementService.ts#L997-L1018)和[工作台卸载命令](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/contrib/extensions/browser/extensionsActions.ts#L3544-L3559)。该命令接收扩展 ID，无法附加归属、版本等前置条件。自动处理需要在调用前重新核对，并在调用后再次读取实际结果。

## Q17 自定义规则的格式

用户选择常用规则只写策略名，需要例外时，使用 `strategy` 和 `children` 指定各层的行为。下例中 `example.options` 为假设的扩展设置。

```jsonc
{
  "profileCombination.mergeRules": {
    "editor.rulers": "replace",
    "files.exclude": "shallow",
    "terminal.integrated.profiles.linux": "shallow",
    "workbench.colorCustomizations": "deep",
    "example.options": {
      "strategy": "deep",
      "children": {
        "runner": "replace",
        "ui.palette": "shallow",
      },
    },
  },
}
```

在这个方案中，`ui.palette` 是完整子键。进入 `ui` 下面的 `palette` 需要增加一层 `children`。另一种方案是按路径数组列出规则，能直接区分 `["ui.palette"]` 和 `["ui", "palette"]`，但会重复写设置名。也可以只支持每个设置一个策略，代价是无法表达对象内部的例外。

## Q18 策略与默认行为

用户确认三种策略及内置规则。`replace` 整项替换，`shallow` 逐个合并直接子键且同名子项整条替换，`deep` 在双方都是对象时递归合并。数组、显式 `null` 和类型变化均整体替换。文件匹配规则、保存动作和终端配置默认浅合并，工作台颜色默认深合并，其他设置默认替换。备选方案是未配置对象一律深合并或一律替换，或增加专门的数组策略。

## Q19 规则的作用范围

用户选择所有目标和语言块共用按设置名指定的规则，语言块保留完整分组。同一设置的合并单位在多层继承中保持一致。允许各目标或语言单独指定规则可提高灵活性，但同一个上级的覆盖和排除可能需要在不同粒度之间转换。

## Q20 改为手动命令及一次同步的范围

用户明确取消自动更新，取代 Q1、Q4 的自动触发方式。保留已记录的来源与优先级。比较只处理当前窗口、每次全部同步和默认全选且可调整后，用户选择第三种。用户在一个窗口运行命令就能更新未打开的目标，未选中的中间层只参与计算。

原计划中由目标窗口监听变化和打开时补齐的步骤改为一次性读取、预览和执行。扩展补装与卸载只在手动同步中发生。需要验证保存配置、变更来源和重新打开目标均不会静默改动继承内容。

## Q21 同步前预览

可选直接执行、只在删除时确认或每次预览后一次确认。用户选择每次先预览，按目标显示增改删和跳过项，取消不写入。一次确认覆盖本次选择，避免逐项打断。

## Q22 共享设置时如何声明关系

沿用 Default 设置的 Profile 打开用户设置时得到 Default 的文件，无法仅为自己声明来源。可以额外引入存储，也可以要求目标先拥有独立设置。用户选择后一种。仍希望获取 Default 设置时，可在切回独立存储后显式将它添加为来源。扩展清单的共享状态仍单独判断。

## Q23 手写来源引用

可选直接配置 ID、始终只认名称或配置名称并在本机校验 ID。用户选择第三种，在手写可读性和身份核验之间取得平衡。来源改名、同名重建或失联时提示重新绑定。

## Q24 各自来源和统一规则的保存位置

用户选择在目标的 `settings.json` 保存 `profileCombination.sources` 与 `profileCombination.exclude`，将 `profileCombination.mergeRules` 注册为应用级设置，避免逐个目标重复配置或另行管理规则文件。应用级规则由用户在 Default 的设置中维护。同步不会把它们带到其他 Profile。

普通 Profile 可以用 [Open Application Settings (JSON)](https://code.visualstudio.com/docs/configure/settings#_profile-settings) 访问应用级设置。稳定接口提供的[配置作用域](https://code.visualstudio.com/api/references/contribution-points#contributes.configuration)不足以区分所有共享关系。工作区的有效值不能用来决定本机扩展的安装与卸载。

## Q25 图形管理界面

比较侧栏树配原生选择框和在编辑器区域集中管理后，用户选择后者。左侧列出 Profile，右侧编辑来源和排除项，查看来源链、值的出处、恢复继承或打开 JSON。同步预览和结果沿用同一页面，便于检查影响并返回修改规则。

## Q26 主动移除与来源异常

可选清理继承项或把它们转为自有项，失败时可整批停止或按目标隔离。用户选择仅在主动移除来源时清理失去来源的继承项，先预览再执行。读取失败、名称指向另一个 ID、循环和无法判断归属时仅暂停受影响的目标，防止将异常当作删除，同时保留其他目标的同步能力。

## Q27 排除项写法

可选仅支持整项、所有设置都用路径数组，或允许整项简写。用户选择整项用设置名，子项用路径数组，扩展用 ID，分别放在 `profileCombination.exclude.settings` 和 `profileCombination.exclude.extensions` 列表。数组中的各段保留原键，避免将 `**/*.js` 拆开。手动删除产生的排除在预览中列出，确认后写回目标自己的 `profileCombination.exclude`。

## Q28 分支之间的排除

可选排除仅作用于当前分支，或作为有优先级的显式决定参与后续合并。用户选择后者。后一个来源可以排除前一个来源的设置或扩展，因此需要保留来源的排除声明，单纯对最终扩展清单取并集无法表达该语义。

## Q29 记录与失败恢复

用户选择在本机保留必要的同步记录，部分失败后重新同步。只存继承值指纹和实际补装记录，避免复制整份配置。写前复核依据，过期目标停止写入。对成功和失败分别报告，下次只重试剩余差异。未选择完整历史和一键回滚。

## Q30 远程开发窗口

用户选择在 WSL、SSH 或开发容器窗口也能发起同步，范围限于桌面客户端的本机 Profile。相比禁用所有远程窗口，此方案保留日常使用入口，同时避免混入远端扩展。预览标注本机范围，无法确认本机路径或 CLI 时停用对应操作。

[本机 UI 宿主](https://code.visualstudio.com/api/advanced-topics/extension-host#_preferred-extension-location)可以运行在连接远端的窗口中。子进程需要隔离远端 CLI 的转发环境，按本机产品和用户目录选择可执行文件。桌面 CLI 对 [1.100](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/code/node/cliProcessMain.ts#L283-L306) 和 [1.151.1](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/code/node/cliProcessMain.ts#L306-L329) 的扩展操作均按名称查找 Profile，省略名称时会操作 Default。因此要核验名称、ID 和共享标志。预览用只读清单，确认后再调用 CLI。

## Q31 排除之后的重新加入

用户确认需要后续来源有显式值才能重新加入。如果「通用」提供 GitLens，「前端」排除它，「后端」只沿用「通用」，依次引用「前端、后端」所得的结果仍排除 GitLens。若「后端」自己明确安装它，结果才重新包含它。逐来源合入最终清单的方案会重复引入共同上级，因此不采用。

## Q32 缺少来源键与空列表

最初建议将缺少来源键视为暂停、空数组视为清理。用户指出两种写法都应表示无来源。考虑到用户必须手动执行并确认预览，最终统一语义，只有仍有可证明的继承项时才展示清理预览。整个目标文件丢失或损坏仍按异常处理。

## Q33 当前窗口无法识别的设置

已讨论跳过、照常复制和预览时按项选择。直接写入独立设置文件不会经由 VS Code API 重定向到 Default，但值可能不起作用，或在以后安装扩展时开始生效。用户提出无需识别每个键和校验普通值。按当前窗口的扩展注册情况过滤，会导致同一份配置从不同窗口发起同步时得到不同结果。

用户确认按原始键值合并。只检查 JSONC 文件结构和本扩展的控制项，不再为普通设置补查注册信息或校验值。继续保护已知共享项和范围外的资源。

## Q34 非商店扩展的安装来源

可选直接管理本地 VSIX，或限制为来源可确认的商店扩展。用户选择后者。同步预览列出完整 ID，未发布 VSIX、开发扩展等提示手动处理，避免仅凭名称匹配到来源不同的扩展。

## Q35 VS Code 账号同步

用户询问本机扩展数据是否随账号同步。[扩展本地目录](https://code.visualstudio.com/api/extension-capabilities/common-capabilities#_data-storage)中的文件不会被 VS Code 自动带到另一台机器。`globalState` 的某些键可以通过 `setKeysForSync` 选择同步，用户设置另受 [Settings Sync](https://code.visualstudio.com/docs/configure/settings-sync#_configure-synced-data) 控制。

用户选择来源、排除项和规则可随账号同步，执行状态只在本机保留。相比只同步规则或全部默认免同步，用户可跨设备共用继承配置。本扩展只读取本机的用户文件，忽略工作区提供的控制项。

## Q36 同步基准与交互式合并

讨论过首次同步时主动认领已有内容或全部视作自有项。用户强调首版无需操作历史。用户描述的核心流程是从任意入口编辑 Profile 后手动执行同步，打开图形界面查看所有差异，能判断的项目先给出合并结果，不能判断的项目逐项选择继承、覆盖或删除。

这将原先只读的变更预览扩展为可决策的合并界面，影响设置合并、扩展增删、同步执行和界面验证。用户比较了保存指纹、保留旧值和完全不留基准三种选择，最终要求只保留最近一次基准的指纹和选择。界面能标出变动位置、显示当前双方的值，无法还原上次的具体值。用户同时增加同一路径直接改动的限制。

## Q37 哪些变动可以预选

可选只要求双方冲突时手动决策、目标单边改动也手选或所有变动都手选。用户决定首版所有变动都逐项手选，以后根据使用情况再讨论哪些可以预选。此决定取代 Q11、Q27 中根据编辑动作直接推定覆盖或排除的做法。保留对变化的检测，先展示差异，用户选择后才决定意图。

## Q38 继承、覆盖、删除

用户确认「继承」采用来源结果，「覆盖」保留目标自己的值或扩展，「删除」从当前目标移除并记为排除。只删一次会让之后的同步反复带入同一项。自有项须用户明确选择删除，扩展仍须通过卸载保护。所有决定在最后一次确认时统一执行。

## Q39 启禁状态是否计入变化

用户提到 GUI 中的安装、卸载、禁用和启用。已确认首版仅按安装清单增删产生扩展差异，单独切换启禁状态不参与。原生[扩展清单](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/extensionManagement/common/extensionsProfileScannerService.ts#L23-L29)不含禁用字段，[工作区启禁](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/extensionManagement/browser/extensionEnablementService.ts#L650-L668)还会改变最终状态。处理所有未打开的 Profile 时，稳定接口无法可靠同步启禁状态。

## Q40 首次同步的决策数量

比较所有来源项都手选、只列差异或连目标独有项一起决定。用户指出新建目标通常只加少数设置，大部分从来源取得，要求逐项勾选来源内容成本过高。最终确定首次仅同名异值需手选。来源独有项按组默认继承，允许展开调整。目标独有和相同项默认归目标自己，可将相同项切到继承。此规则也用于新设备缺少本机基准的情况。

## Q41 多层同步的预览顺序

可选择各层只看当前文件，或让下级使用上级已经作出的合并决定。用户选择后者，避免先写入上级才能看到最终影响。修改上级选择时只撤销受影响的下级决定，全部目标最后统一确认。

## Q42 新增来源

可选只在首次同步时简化，或将新增来源带来的全新项也按组处理。用户选择后者。区分来源本身刚加入和原来源后来新增了内容，后者仍属于日常变动。

## Q43 同一继承链上的直接变动范围

假设「工作」继承「通用」，「通用」改了字号，同时「工作」卸载了扩展。用户确认即使两者影响不同资源也要整批停止。这样不同键和跨资源的修改沿用相同规则。

按有基准的 Profile 比较用户设置值和安装清单。首次建立基准、注释与格式变化、升级、启禁、来源顺序和排除等控制项调整不计入直接变动。其他方案有只拦截同类资源的双边变化，或把控制项调整也计入。

## Q44 触发同链检查后如何继续

用户要求同步命令直接报错终止，冲突后只提供一个恢复到上一次合法版本的操作。指纹足以辨认哪些项变了，却无法还原原来的值。

讨论过另设「确认本地修改」操作、让用户自己还原、重建基准并按首次同步处理。确认本地修改会改变归属，重建基准也可能丢失前次选择。用户选择直接恢复。需要重新界定 Q35、Q36 中的存储限制、同步成功的范围和可恢复的内容，涉及步骤 2、3、5、6、7、8。

## Q45 最近一次合法版本的存放位置

此前决定仅用指纹比较。为支持 Q44 的直接恢复，用户要求指纹和上一次合法版本的数据都写入 `settings.json`，提出可以使用类似 Base64 的编码。保留最近一份数据可以支持恢复，不需要维护操作流水。该选择改变了 Q14、Q35、Q36 中对执行记录位置和内容的约定。

## Q46 恢复哪些 Profile

可选固定恢复下级、全部撤回或让用户挑选。用户选择自行勾选冲突中的一个或多个普通 Profile，以便保留另一方的修改。例如「通用」和「工作」都变动时，可以只回退「工作」。恢复前展示撤销内容，确认一次，保留继承配置，保护 Default 和共享项，完成后不自动同步。

## Q47 扩展恢复的边界

用户确认按扩展 ID 恢复安装清单，沿用来源和安全卸载检查，不恢复版本和启禁状态。相比能恢复多少就恢复多少或仅恢复设置，预检未通过时暂停该 Profile 的全部写入，可避免已知无法完成时留下半恢复状态。

## Q48 来源自己的恢复点

最初建议目标统一保存自己和来源的恢复数据，保持来源只读。用户提出各 Profile 只记录自己的恢复点。多个目标可能在不同时间同步，分别留存同一来源的旧值既会重复存储，也会让来源的回退版本难以确定。

用户确认每个普通 Profile 只存自己的恢复点。预览必须展示对普通来源和未选中间层的状态更新，它们不代为执行继承。Default 和共用其设置的 Profile 保持只读。目标保留用于比较的来源指纹。

用户进一步明确，应保存展开继承前的输入，包括排除、覆盖和继承等选择，避免存入继承计算后的设置值。要求分别命名这两类内容。这个变化会影响步骤 3、4、6、7、8 及端到端验证。

## Q49 状态的编码与设备范围

用户选择压缩后转 Base64，允许随账号同步，取代 Q35 中指纹和执行状态只留本机的约定。Base64 可直接解码。过去的设置值可能仍保存在恢复点中，分享文件或同步状态前应提示。即使原设置单独被忽略，VS Code 也无法按原键过滤压缩字段里的副本。

考虑过用 [SecretStorage](https://code.visualstudio.com/api/extension-capabilities/common-capabilities#_data-storage) 保存本机加密密钥，但它不会跟随账号跨设备，丢失后无法恢复。也考虑过将字段注册为 [机器设置](https://code.visualstudio.com/api/references/contribution-points#Configuration-property-schema)。这种方式默认忽略，实际仍依赖[各 Profile 的已安装扩展](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataSync/common/settingsSync.ts#L320-L351)与[用户的忽略项配置](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataSync/common/settingsMerge.ts#L23-L57)。这些方式均未采用。

## Q50 使用从另一台设备收到的状态

考虑过首次导入确认、直接比较或每台设备重新建基准。用户说明选择 `settings.json` 的目的就是让 VS Code 同步这份数据，不希望绑定本机密钥。最终确认直接用于下一次手动比较，不增加导入步骤。本机 ID 核验仍独立进行，失联、重名或已绑定 ID 改变时提示处理。

## Q51 展开继承前后的术语

用户要求把继承输入和生成后的内容明确分开，确认采用「Profile 定义」（Profile Definition）和「合并结果」（Resolved Profile）。备选是原始 Profile 和生成 Profile，但同步前磁盘上看到的内容可能已包含上次合并结果，称为「原始」容易和本地决定混淆。

定义记录来源顺序、各自的资源选择、显式继承、排除、自有值及覆盖。合并结果是用户层的设置和扩展安装清单。比如字号跟随来源，结果里有字号 14，定义里不复制这份 14。

## Q52 恢复点对应哪一次选择

可以保留本轮选择之前的旧定义，用于撤销整轮同步，或保存本轮已确认、尚未展开继承的定义。用户选择后者。操作成功后替换恢复点，反映用户刚确认的继承、覆盖或排除。恢复点只有一份，不记录各轮操作。

## Q53 上级变化后的恢复结果

比较按上级当前内容重算、用最近确认的各层定义重算和无法还原原值时暂停。用户选择用最近确认的定义重算并预览。如果「通用」原为 14，刚改成 16 还未确认，恢复「工作」得到 14。若「通用」已另行确认为 16，新结果为 16。Default 没有恢复点，采用当前值。恢复的是继承关系及自有内容，无法保证得到旧文件的每一个值。

## Q54 只存定义是否足够

用户提出既然定义足以重算，是否还要指纹。讨论了只存定义、整份结果记一个指纹和按项记录三种方式。若「通用」字号 16，「工作」定义为跟随，实际为 14，仅看定义无法区分还未同步和已同步后手改回 14。整份指纹可以识别存在变动，但难以定位具体改动项。

用户确认恢复点只存定义，另存上次来源结果和落地结果的逐项指纹用于比较。这样可以在部分同步后正确判断同链冲突，保留逐项决策且避免重复询问。指纹不承担数据恢复功能。

## Q55 恢复是否还原控制项

用户选择恢复所选 Profile 的完整定义，连同 `sources`、`exclude` 一起还原，覆盖 Q46 中保留当前继承配置的约定。保留改动过的来源和排除会导致恢复后配置与结果不再一致。全局规则由 Default 提供，不随恢复操作回退。

## Q56 整体计划确认

首版在桌面 UI 宿主中用手动命令合并本机 Profile 的设置和扩展安装清单。支持有序多层继承、共享保护、JSON 配置与图形管理、首次和新增来源批量继承、日常逐项决策、上级预览联动和一次确认。每个普通 Profile 保存自己的定义与指纹，允许账号同步。同链多处直接修改时整批终止，单独预览恢复所选完整定义并重算。

已写好协作指南。其余工作包括本机数据读取、合并算法、扩展增删保护、同步、恢复、图形界面、英文公开文档和隔离验收。运行静态检查、单元测试、VS Code 1.100.0 宿主测试与 VSIX 验证。仅本地提交，不触及个人数据，不推送或发布。

用户指出内置 Default 与用户创建的同名 Profile 可能混淆，要求查清身份与操作范围。整体尚未确认，回到设计讨论。这会影响步骤 2、3、5、6、7、8、9。

### 名称冲突的原生行为与实验

VS Code 以内置 ID `__default__profile__`、`isDefault` 和独立资源位置构造内置项。它排在普通登记项之前，显示名称来自本地化。英文显示 `Default`，简体中文显示「默认」。[原生界面查重](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/contrib/userDataProfile/browser/userDataProfilesEditorModel.ts#L229-L237)和[新建 Profile 服务](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataProfile/common/userDataProfile.ts#L384-L395)按名称精确匹配。英文界面通常阻止创建 `Default`，允许 `default`。其他界面语言下普通项可能使用英文 `Default`。参见[内置身份和顺序](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L235-L283)及[简体中文翻译](https://github.com/microsoft/vscode-loc/blob/f2ec9f33e8558c4d98766c64f312382fc985d9e2/i18n/vscode-language-pack-zh-hans/translations/main.i18n.json#L6395-L6397)。

[读取本机登记](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L233-L244)时按原名加入普通项，不会对照新语言的内置名称重新查重。例如从简体中文切换到英语后就可能看到两个 Default。还要考虑[账号同步按 ID 更新名称](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataSync/common/userDataProfilesManifestSync.ts#L192-L203)的情况。

扩展管理 CLI 在 [1.100.0](https://github.com/microsoft/vscode/blob/1.100.0/src/cli.ts#L16-L18) 和 [1.151.1](https://github.com/microsoft/vscode/blob/1.151.1/src/cli.ts#L12-L14) 都指定英语。[1.100.0](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/code/node/cliProcessMain.ts#L283-L306) 和 [1.151.1](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/code/node/cliProcessMain.ts#L306-L329) 都在完整列表中取首个名称完全相同的项。省略 `--profile` 则使用内置项。非空名称失联时报错。新版还有[共用 Default 资源的内部 Profile](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataProfile/common/userDataProfile.ts#L282-L303)，核对 CLI 候选时也要考虑。

在 VS Code 1.100.0 的隔离用户目录、扩展目录中预置普通项，使用本项目的 0.0.1 VSIX 检查实际清单。未改动日常安装。该实验验证 CLI 路由，未在图形界面创建同名项。

| 扩展 CLI 的参数                       | 观察到的结果                                                 |
| ------------------------------------- | ------------------------------------------------------------ |
| `--profile=Default --locale=zh-cn`    | 安装到内置项，同名普通项 `aa11` 保持空白。卸载也只影响内置项 |
| `--profile=default`、`--profile=默认` | 各自在对应普通项的清单中安装                                 |
| `--profile=__default__profile__`      | 命中以这串文字命名的普通项，未按内置 ID 查找                 |
| `--profile=aa11`、`--profile=DEFAULT` | 列举时报找不到 Profile。前者是目录 ID，后者没有完全同名项    |

## Q57 内置来源如何引用

可将所有来源改为 ID，也可给内置项一个专用字段。用户选择内置项用 `builtin`，普通项用 `profile` 加显示名并在本机核验 ID。手写配置无需查找内部 ID 和本地化名称。管理页明确标注内置项，普通名查找失败时不能回退到内置 Default。

## Q58 重名普通项的处理范围

原提案允许独立设置继续合并，只暂停不安全的扩展增删。用户提出统一禁止重名并确认采用。重名普通项不作为来源和目标，也不允许写状态或恢复。这样避免只完成一半的同步。管理页指出改名位置，无关目标和显式引用的内置项仍然可用。原生 Profile 的新建和改名由 VS Code 自己管理。

## Q59 显示名冲突的比较规则

用户确认按 CLI 的完整名称精确匹配，固定保留英文 `Default`。不忽略大小写，也不根据当前语言追加保留名。这样切换界面语言不会令引用忽然失效。普通 `default`、`DEFAULT`、中文「默认」均能使用。即使可以通过其他 ID 唯一识别目标，也要核对 CLI 候选是否重名。

## Q60 手动指定当前 Profile 的 ID

用户提出在自己的 `settings.json` 指定 ID。VS Code 的[原生 ID](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L298-L359)在改名后保留，[账号同步到空白设备](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataSync/common/userDataProfilesManifestSync.ts#L192-L219)也会沿用。两台设备独立创建、[新建副本或导入](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/userDataProfile/browser/userDataProfileImportExportService.ts#L461-L479)可以产生不同 ID。手填 ID 便于引用这些独立创建的普通项，但[复制设置](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/workbench/services/userDataProfile/browser/settingsResource.ts#L58-L85)也会复制这个字段。

用户选择可选的 `profileCombination.id`。备选包括要求全部普通项手填、仅保留名称、直接引用原生 ID。新增 `id` 引用与 `profile`、`builtin` 互斥且不相互兜底。自定义 ID 重复时先处理冲突。名称和本机原生 ID 校验继续执行。

## Q61 修订后整体计划确认

按手动命令同步本机设置和扩展清单，支持多层有序来源、自定义设置粒度、共享保护、JSON 与图形管理。补充 `builtin`、显示名及可选自定义 ID 三种来源引用和精确重名检查。首次及新增来源全新项可批量继承，日常变动逐项选择，统一确认后执行。各 Profile 保存自身定义和逐项指纹，允许账号同步。同链多处直接变动先整批停止，另可恢复所选完整定义并重算。

协作指南已完成。后续实施步骤 2–9，交付英文公开文档，使用合成数据完成静态检查、单元测试、VS Code 1.100.0 宿主测试、图形界面与 VSIX 验证，复核后归档。只做本地提交，不推送或发布。

用户确认修订后的完整计划并要求开始实施，按阶段提交。授权范围为步骤 2–9 的实现、验证、复核和归档。
