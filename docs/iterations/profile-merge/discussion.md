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

依据包括 [1.100.0 资源定义](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L23-L56)、[1.151.1 资源与路径](https://github.com/microsoft/vscode/blob/1.151.1/src/vs/platform/userDataProfile/common/userDataProfile.ts#L188-L213)、[MCP 迁移](https://github.com/microsoft/vscode-docs/blob/main/release-notes/v1_102.md#L298-L313)和[快捷键匹配规则](https://code.visualstudio.com/docs/configure/keybindings#keyboard-rules)。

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
