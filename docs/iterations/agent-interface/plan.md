# 直接编辑 Profile 定义与同步

## Iteration State

- Phase: Discussion
- Status: Waiting
- Current: 用户调整方向，重新讨论直接编辑定义和无冲突同步。Q14–Q16 已撤回，原通用命令行计划失效。
- Next: 根据 Q17–Q20 确定明文归属、扩展安装意图、同步入口和检查范围。
- Constraint: 当前进行设计讨论，修订后的完整计划确认前不修改实现和测试。

## 修订范围

原七步草案尚未开始实施。保留可复制指南和正常路径无需界面确认的要求。暂停通用操作分发、配置更新命令、跨请求决定模板与全套请求文件管理，按同步入口的实际需要重新确定范围。

## 已明确的工作

1. **区分可编辑定义和生成内容（D6、D11、D16、D20）**。明确哪些信息由人或 Agent 编辑，哪些只能由扩展在执行成功后生成。用两个字号相同、继承意图不同的 Profile 检验能否无歧义表达。待确定明文格式。
2. **统一同步与校验（D7–D10、D13–D20）**。复用现有继承图、预检和执行逻辑，验证无冲突时无需点选、冲突时可以手改解决、失败时不提前推进基准。待确定自动判定规则。
3. **提供可复制的说明（D2、D21）**。在编辑器显示只读英文 Markdown。验证可根据指南定位文件、编辑定义并发起同步，过程中无需自行维护恢复点或指纹。待确定入口。

## 已有验证

前期在隔离的 VS Code 1.100.0 桌面环境中为临时扩展副本注册了 URI 入口，预先信任该扩展链接。冷启动和已有窗口各调用一次校验，两次均检查两份模拟 Profile，检出一个预设错误。两次启动进程均返回 0 且标准输出为空，冷启动时进程先于扩展激活退出。该实验未覆盖未预置信任、Windows 与 WSL 互操作或写操作，仓库实现尚未包含此入口。

按 [VS Code URI 处理逻辑](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/services/extensions/browser/extensionUrlHandler.ts#L165-L198)，宿主可能在调用扩展前询问是否允许打开链接。[URI API](https://code.visualstudio.com/api/references/vscode-api#window.registerUriHandler) 由最上层窗口处理请求，处理器没有业务返回值。[WSL 中的远端 CLI](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/server/node/server.cli.ts#L90-L159) 不能假定支持桌面版的全部启动参数。
