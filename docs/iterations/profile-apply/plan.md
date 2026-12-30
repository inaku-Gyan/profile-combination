# Profile 应用范围与顶部导航实施计划

## Iteration State

- Phase: Implementation
- Status: Active
- Current: 步骤 1–6 验证通过，复核时补充手改来源后清除失效绑定的回归，进入步骤 7
- Next: 更新英文指南、核对截图，重跑检查并验证 VSIX

## 实施前核对结果

- `src/profiles.ts` 仍将被点名的共享设置项保留为来源，仅共用扩展者仍可编辑、导入和同步设置。`src/validation.ts` 有单独的发现流程。`src/session.ts` 的共享设置 JSON 入口还可能指向 Default。须统一判断资格，并保留所有原生名称用于 CLI 身份检查。
- 普通根和内置 Default 已按实际内容提供资源。`src/config.ts` 拒绝普通根的非空安装声明，Default 的安装声明被忽略并报告警告。沿用这些行为，Default 只需增加本地忽略项的编辑和限定保存。
- `src/plan.ts` 的分区规划只构造一个目标，`src/apply.ts` 的预检要求单目标，复核只取首个继承图。`src/profileSettings.ts` 的原生差异仅支持单个目标。现有预览定位只影响滚动位置，不能用定位代替宿主实际限定范围。
- `src/ui/profileEditor.ts` 的操作按钮共用资格判断。`src/session.ts` 的分区校验读取最新文件，但只更新比较结果。顶部校验只触发诊断。`src/apply.ts` 还可以单独写入比较基准或绑定，`src/profileSettings.ts` 的原生差异不展示这些内容。按钮状态须与宿主实际使用的计划一致。
- 核对 VS Code 1.100 的[原生编辑器](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/workbench/contrib/userDataProfile/browser/userDataProfilesEditor.ts#L1744-L1770)与[资源路径](https://github.com/microsoft/vscode/blob/1.100.0/src/vs/platform/userDataProfile/common/userDataProfile.ts#L147-L165)。原生编辑器可逐类解除共享，切换可能重新使用旧文件。按用户选择只说明操作，不写原生登记信息。

现有合成数据回归已通过。各组覆盖有重叠，仅证明当前实现的行为，尚未验证新设计。

- `pnpm test tests/unit/{profileEditor,resources,global,ignore,controls}.test.ts` 通过 34 项。
- `pnpm test tests/unit/{scope,listings,upgrade,sync,controls}.test.ts` 通过 30 项。
- `pnpm test tests/unit/{validation,controls,global,manager,install,session}.test.ts` 通过 75 项。
- `pnpm test tests/unit/{controls,global,ignore,inheritance,management,manager,profileEditor,profiles,resources,scope,sections,validation}.test.ts` 通过 101 项。涉及原生共享的部分用例仍断言旧版允许共享项参与管理，实施时随行为调整。
- `pnpm test tests/unit/{sections,sync,install,session,profileEditor}.test.ts` 通过 64 项，包含导入后仍有未应用的独立改动。当前测试未覆盖禁用无效操作。
- `pnpm test tests/unit/{sync,global,conflicts,sections,upgrade}.test.ts` 通过 37 项。另用临时合成目录调用 `snapshot` 和 `preview`，固定上游字号 16、本地 14、无本地覆盖，分别传入上次两边同为 14、16、12 的比较基准。三次应用都得到 16，普通导入依次保持继承、写入覆盖 14、报告一处冲突。未写入个人 Profile。
- `pnpm test tests/unit/{conflicts,session,sync}.test.ts` 通过 28 项。核对单个设置与整批普通导入已有的冲突选择，单个设置当前只为判定有冲突的项提供选择。

补充核对。现有 `force` 仍依赖旧记录判断缺安装项，且会把已生效的整项路径排除改成现有子项的排除。不能用它替代无历史的设置导入。仅有旧字段也会被纳管，退出管理会删除该字段。保留来源身份绑定与锁内计划复核，分别由 `bindings.json`、`planId` 承担。全局校验独立于 Webview，原生差异确认和取消只在差异编辑器中出现。VS Code 自带 CLI 与给外部工具用的 URI 请求入口相互独立。

## 实施步骤

1. **收拢到管理页**（D1–D4、D13、D17、D20–D24）。移除整批应用、整批导入、终端 URI 请求、指南及其宿主和界面入口。保留 `Manage Profiles`、`Validate Configuration`、页内校验、差异编辑器确认和取消、窗口身份识别及内部 VS Code 装卸调用。验证清单、激活、诊断与旧消息不能再触发整批写入。已实现并通过验证。
2. **取消同步记录，按当前差异计算**（D6–D20）。移除记录的注册、解析、生成、校验、升级和重建，以及冲突选择、强制导入与扩展导入。保留来源绑定和预览后复核。旧字段不参与纳管或判断，所有写入都保留它。应用按定义，设置导入只更新当前目标有差异的规则。验证缺失、空声明、显式覆盖、整项排除、忽略、JSONC、无变化、重复操作、来源或清单不可读与新建空资源。已实现并通过验证。
3. **统一纳管资格和来源编辑**（D6、D8–D11、D14、D17–D19、D23、D24）。原生共用设置或扩展的普通项一律列为未管理，只解释共用类别、限制与原生解除步骤。普通根和 Default 仅编辑本地忽略项，继续过滤实际内容，保留身份差别。覆盖共享组合、失效引用、切换与刷新、重名、绑定、全局扩展、直接继承 Default、保护原文及旧草稿。已实现并通过验证。
4. **按资源计算并复核范围**（D6–D10、D13–D16、D18、D19、D24）。按已保存的资源开关查找全部下游，按依赖顺序去重。每个目标仍合并完整来源。普通目标可选仅自身，根只更新下游。预检和锁内复核覆盖所有目标、来源、身份及输入。验证多级、多来源、菱形、断开的资源边、独立分支、另一资源不受影响，以及预览后增删下游、共享变化、过期与失败处理。已实现并通过验证。
5. **预览和分区操作**（D9、D13–D15、D20、D23、D24）。去掉整行标签。有下游的普通目标显示分体按钮，右侧仅本次应用自身。涉及下游时按 Profile 展示变动、覆盖、装卸与跳过原因，一次确认后执行。返回与取消不写入。单目标设置用原生差异，扩展核验后直接执行。设置只导入当前，扩展用 `Move to`。验证键盘、鼠标、窄屏、预览重试、草稿保留、所选目标与窗口标记不同的情况。已实现并通过验证。
6. **按实际效果启用操作**（D13–D17、D20、D23、D24）。打开、刷新、保存、校验、应用或导入后按最新保存数据离线重算。仅当前应用、含下游的主按钮、当前导入与预览提交独立判断。验证无差异、只有下游变化、导入后传播、两类资源独立、待核验、跳过、失败、只缺绑定和未保存草稿。校验通过不等于数据一致，不因筛选改变结果或为启用按钮联网。已实现并通过验证。
7. **文档、验证与复核**（D1–D4、D6–D24）。更新英文 README、用户指南、贡献指南与受影响的管理页截图。使用隔离合成数据运行 `pnpm check`、`pnpm test`、`pnpm test:extension` 和 `pnpm package`。核对产物、设计差距、回归风险与链接，全部通过后归档。进行中。

## 实施记录

- Q33 已确认。首轮改动覆盖清单、宿主、发现、解析、合并、预检、分区预览与管理页。第一次 `pnpm check` 格式通过，类型检查发现残留的未使用导入和旧测试引用已删除的模块与字段，尚未通过。
- 迁移旧测试后首次单元测试有 18 项失败，涉及已删除的记录与接口、共享资格及文件大小边界。修正预期并重新验证，`pnpm check` 通过，`pnpm test` 通过 195 项，在线商店测试按默认配置跳过。宿主测试第一次因运行目录套接字不可写而退出，使用隔离的 VS Code 1.100.0 在沙箱外重跑，9 项全部通过。
- 新增下游、范围变化、共享与旧字段的 14 项测试均通过。修正静态检查发现的未使用导入与测试数据联合类型。首次使用合成数据在 Chromium 加载打包的管理页，能打开纳管、退出管理、元数据和来源菜单。
- 分开计算设置导入与应用的可用性。校验刷新避开正在进行的预览和写入。补充全局刷新、受保护子项阻止应用但可导入的测试后，`pnpm check`、211 项单元测试与 9 项 VS Code 1.100.0 宿主测试通过。默认跳过在线测试。
- 用 Playwright 在 Chromium 加载实际构建的 Webview 与 Session，使用临时 Profile 目录、模拟商店清单和差异确认。验证选中项与窗口标记不同、设置差异、键盘展开与 Esc、340/410/650 像素宽菜单、仅当前、导入后分别禁用、含下游的取消和确认、Default 下游预览、共用项只读、扩展勾选与 Move to、停止核验和重试。脚本首次把 Move to 也计入新增规则选项，另一次在加载时提前读取列表。限定选择器、等待可执行状态后全流程通过。原生差异与桌面装卸另由宿主套件验证。
- 对照 D11 复核绑定，发现手改来源后分区操作会保留旧引用。改为只保留现有直接引用，同时保留另一资源仍使用的绑定，增加回归。重跑静态检查、212 项单元测试和 9 项宿主测试全部通过。
