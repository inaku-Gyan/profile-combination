# 忽略项讨论记录

## Q1 忽略时如何处理本地值和缺失的设置

已决定。保留已有本地值。设置缺失时，允许每一项分别选择采用上游值或交给 VS Code。统一保留缺失状态适合频繁开关，统一补齐则会打扰希望使用默认值的用户。两种需求都要满足。该项的本地值不进入受管指纹、恢复点和冲突，不作为当前 Profile 的覆盖向下游提供。

## Q2 忽略规则的配置范围

已决定。同时支持全局和按 Profile 配置。全局规则方便一次指定各处都要独立使用的开关，单个 Profile 可以表达自己的需要。两层规则如何组合还需确定。

## Q3 中间层忽略时下游能否继续继承

已决定。跳过这一层自己的值，保留有效的上游路径。例如「通用」开启 Minimap，「Python」忽略并关闭，「工作」仍能从「通用」继承开启。若在中间层截断，子 Profile 会失去「通用」的值，超出了让本地开关独立生效的需求。

## Q4 忽略是否也适用于扩展

已决定。设置和普通扩展一并支持。用户临时安装、卸载的扩展也有不想传给下游的需求。扩展仍按 ID 处理并遵守依赖、扩展包和全局范围保护。未安装时是否允许按 ID 补装另行确定。

## Q5 是否将 exclude 更名为 remove

已决定。改用 `profileCombination.remove`，界面标明移除后持续阻止继承，便于与保留本地值的 `ignore` 区分。用户明确不做任何兼容处理。旧配置和旧恢复点均不提供别名、兼容读取或自动迁移。VS Code 自己的 `files.exclude` 等设置名保持原样。

已核对 0.1.0 的状态格式。即使移除清单为空，每份已保存的定义仍含有 `exclude`。改名后旧键按未知控制项处理，旧状态按不支持的格式处理，保留原文件并暂停相关操作。只修改明文配置键无法使旧恢复点生效。

## Q6 缺失时采用上游值的时机

待确认。建议默认保留缺失，明确选用上游值时只在手动同步预览中补齐，已有值不变，删除后下次可再补。其他选项包括仅首次补齐，或允许恢复时补齐。

VS Code 1.100 的 [Minimap 默认值](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/editor/common/config/editorOptions.ts#L3247-L3269) 为 `true`。[切换命令](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/contrib/codeEditor/browser/toggleMinimap.ts#L35-L40) 只更新用户层且值等于默认值时，[配置服务会删除该键](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/configuration/browser/configurationService.ts#L349-L362)。因此从文件中无法区分首次缺失和刚切回默认。若上游关闭 Minimap，选择反复补齐可能撤销本次开启。保留缺失时有效值遵循 [VS Code 设置优先级](https://code.visualstudio.com/docs/configure/settings#_settings-precedence)。

## Q7 全局与单个 Profile 的优先级

待确认。建议全局提供默认规则，允许各 Profile 改缺失策略或恢复正常管理。也可限制单个 Profile 只能改策略，或始终服从全局。若所有来源均忽略，便没有可以补齐的上游值。

## Q8 扩展缺失策略

待确认。建议默认保持未安装，允许指定 ID 在缺失时经预览从上游补装，继续执行商店来源与安全检查。也可对忽略的扩展完全不执行安装。

## Q9 设置忽略粒度

待确认。建议接受完整设置、语言块内的完整设置，以及合并规则能单独处理的子项。仅支持整项会限制文件匹配规则等场景。任意子路径则要处理上层整体删除或类型改变时如何保留本地子项。
