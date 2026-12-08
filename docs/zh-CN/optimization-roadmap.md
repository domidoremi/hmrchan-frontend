# 持续优化路线图

[返回 README](../../README.md) · [验证与部署](validation.md) · [技术栈记录](stack-policy.md)

本路线图从 2026-12-05 开始维护。长期目标覆盖功能完整性、设计布局、响应式、交互与可访问性、性能与资源、可靠性与离线、安全与依赖、架构、测试及文档；以可复现问题和有输入归属的测量决定下一步。每轮选择能够独立验证、独立提交的改动，并及时清理不再使用的可重建产物；没有测量数据时不声称性能收益。

## 工作范围与分支约束

`hmrchan-frontend` 与 `hmrchan-frontend-next` 原来是同一 Git 仓库的两个 worktree，分别位于 `main` 和 `next`。Next 是 Vue / Vite 的产品变体名称。现在两个应用都在 `main` 维护：阅读版位于仓库根目录，摄影版位于 `apps/next`。两者保留独立依赖、锁文件、构建与验证结果，不能把单个应用通过记为两站通过。

本轮实施、提交与推送仅在 `main` 进行，不创建其他分支。原 `next` 工作树与分支引用保持只读，作为迁入对照；后续摄影版改动在 `main` 的 `apps/next` 完成。迁入阶段双应用本地完整门禁和公开合成数据浏览器核验已有回执。安全依赖、P1-07 与扫描回归更新已提交并推送；其后 Next 五个 Functions 测试文件的配置归属修复已完成两应用本地完整门禁，并以 `6df64f38` 提交、推送。新 CI [47516452668](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47516452668) 已 completed / success，两应用冻结安装、独立 audit 与完整静态门禁均通过；旧 CI 失败及部署根目录未核实的边界保留。

长期执行范围固定为 `hmrchan-frontend` 仓库的根应用与 `apps/next`，全部改动只在 `main`；原 `hmrchan-frontend-next` 仅用于必要的只读对照。巡查、改动与清理不扩展到其他项目、`hmrchan-data` 或 `H:`。技术栈和依赖可按兼容证据升级，每批仍按逻辑拆分提交、执行正常 hooks、推送并核验最终 SHA 的双应用 CI。

## 当前证据与状态

截至 2026-12-07，生产 SW 浏览器入口已完成两应用各 12/12，覆盖真实安装、缓存与离线，详见 [P1-06](#p1-06测量并缩短媒体缓存持久化等待) 与[对应验证](validation.md#2026-12-06-生产-sw-安装与离线浏览器入口)。该入口没有加载完整 Vue UI，也没有设备性能前后样本或生产站点验收；P1-06 整项继续开放。P2-05 的完整测试项目类型诊断已在两端清零，`type-check:tests` 已纳入持续门禁，详见 [P2-05](#p2-05按场景消除测试夹具类型债务)。

快照竞态修复的本地完整门禁为 Main full-v2 与 Next full-v1 通过，分别 3,418 passed / 1 skipped 与 3,328 passed / 2 skipped；Main full-v1 超时仍保留为失败。六笔提交已通过正常 hooks 并推送至 `a6edb98b1fcf7962b429da4b5cba34ddb973330e`，该 SHA 的 [CI 47677593740](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47677593740) 两应用冻结安装、独立 audit 与完整静态门禁成功，交付时本地与远端 main 一致且工作区干净。详见 [P1-09](#p1-09拒绝异步快照返回后的过期页面请求) 及其实际回执。下方历史阶段表与各项原始记录保留，早期“测试类型仍失败”“产品 SW 未通过”等描述只适用于当时输入，不覆盖上述后续结果；完整 UI、性能、受控站点和生产验收继续分别核实。

播放器取消手势修复已随 `d8aea5b7` 正常推送，该 SHA 的 [CI 47690372336](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47690372336) 双应用完整静态门禁成功。[P1-11](#p1-11搜索结果替换前交接焦点) 随后以 `ce884a78` 完成正常推送，[CI 47714044185](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47714044185) 两端冻结安装、独立 audit 和完整静态门禁成功；历史超时及浏览器 harness 失败保留。上一批 [P1-12](#p1-12作者身份换行与摄影版窄屏列数) 回到作者目录布局：完整应用的 24 组旧版几何记录复现身份裁切与 Fluent 窄屏两列，修复后 24 组各项布局断言通过。截图、reduced motion、字号和验证边界见[作者布局记录](validation.md#2026-12-07-作者目录身份文本与窄屏布局)。作者布局已以 d5d36726 推送，[CI 47725520583](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47725520583) 双端成功。其后的 [P1-13](#p1-13搜索框只导航当前可见选项) 完成搜索布局与键盘回归，本地 full 两端均通过；本批提交、最终 SHA CI 和收尾清理以实际回执为准。下一领域转入性能基线，真实移动菜单、颜色对比度、读屏器与真机继续开放。

本轮 [P2-02](#p2-02在当前包体上限内建立可比较的性能基线) 已在同一机器串行采集两应用共 36 个有效样本，原始 LHR、输入与构建哈希、中位数 / 范围均持久化；两次运行均 `complete`，临时 Chrome 与构建目录已清理。移动预设下阅读探索页 LCP 中位数约 5.55 秒，摄影首页 / 探索页约 5.17 / 5.12 秒，登记为后续调查线索，不声称产品性能已改善。本轮完整门禁、正常 hooks、提交推送和最终 SHA 的双应用 CI 按实际交付回执登记；下一领域回到可靠性 / 离线的原生 IDB 阻塞场景。

原生 IDB 场景已补入生产 SW 入口：空 v4 连接持续阻塞升级期间，首次 PNG 完整响应与 Cache Storage 校验完成，随后显式放锁并核对 v5 元数据。两端各 12/12，原安装、媒体差异及离线场景保持通过；这补齐原生升级阻塞证据，不关闭历史迁移、真机性能、完整 UI 或 P1-06 整项。详见[原生 IDB 验证](validation.md#2026-12-07-原生-indexeddb-升级阻塞)。同轮修复已稳定复现的 tinyexec 跨块 UTF-8 工具缺陷，双端定向 red / green 与实际 hooks 通过；完整交付按本批回执核验。

### 长期轮转台账

每域维护最近证据的日期、输入 SHA 或工作区归属、证据位置与覆盖边界；未测项登记为验证缺口。常规顺序为功能 → 设计布局响应式 → 交互无障碍 → 性能资源 → 可靠性离线 → 安全依赖 → 架构，测试验证与清理交付贯穿每批。已证实的严重故障或安全公告可以插队，处理后回到最久未覆盖领域，不能长期只推进有既有绿灯的领域。

| 领域           | 最近证据及边界                                                                                                                                                                                                               | 可验证指标                                                                                                         | 下一项                                                                                                    |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 功能           | 2026-12-08 P1-16 为活动快看增加站内详情入口；两端真实 Shell 集成覆盖导航取消、详情请求和返回来源日，完整 dev 浏览器验证键盘导航、筛选保留与 390 宽快看；合成只读 API，不含真实鉴权                                           | 明确路由、组件、状态及断言分母，覆盖直达、刷新、历史导航、参数、空态、错误态和鉴权                                 | 独立鉴权入口仍待验证；活动提醒文字配色由 P1-17 补验，下一领域转入实际菜单与图片弹窗交互                   |
| 设计布局响应式 | 2026-12-08 P1-17 实测 Next 活动快看提醒按钮，修复前四主题浅色选中态仅 1.01–1.18:1，修复后四主题明暗及选中状态共 16 项为 12.85–18.10:1；根应用对照 14 项有效、2 项合成影响未验收                                              | 两应用 × 四主题 × 三配置；记录明暗、字号与 reduced motion，分别断言文本与控件边界                                  | 其他实际页面和非零 safe-area 继续开放；本批颜色验证不替代软键盘、读屏器或真机                             |
| 交互无障碍     | 2026-12-08 P2-07 修复联系表单失败后的焦点恢复，定向各 36/36；完整浏览器两端各 5/5，指针和 Tab 主动离开均保持焦点，旧 BODY 断言失败保留                                                                                       | Tab / Shift+Tab / Enter / Escape 完成，焦点可见及恢复，可访问名称；违规与 incomplete 分别登记                      | 已恢复性能轮转，先采集首页 / Explore 依赖链基线；读屏器、其他浏览器及真机继续开放                         |
| 性能资源       | 2026-12-08 两端 Home 模块拆分对照 / 候选各 18/18；Explore 每导航少传 26,131 / 12,525 B，但首页存在未解决的模拟 LCP 退化，候选六份源码 / 测试已撤回，仅保留测量文档                                                           | 固定本地数据、机器、浏览器与冷缓存；保留 FCP、LCP、字节原始值、中位数和范围，预算不放宽                            | 回到可靠性 / 离线轮转；后续性能先确认 Home 实际 LCP 元素，不将主图 observation 或网络实采时间替代模拟指标 |
| 可靠性离线     | 2026-12-08 P1-22 修复公共快照原始 TTL；完整首页停止源站再刷新后 posts 恢复，日程 / 讨论显示错误，一次重试恢复；本地 full 与 2d40f76f CI 双端成功，完整离线继续开放                                                           | 原生生命周期、首次完整 UI 在线成功、自然缓存内容、断网后文档来源与启动资源、实际挂载或恢复提示分别断言             | 先明确日程 / 讨论匿名请求与内容契约，再决定持久化；延迟模块恢复与真实设备离线继续开放                     |
| 安全依赖       | 2026-12-08 lint-staged 17.7.0 修复部分暂存恢复；旧版各 3 项位置失败，新版含 UTF-8 各 4/4，真实三方恢复不暂存草稿；冻结安装、audit 通过，完整交付按本批回执登记                                                               | 两应用独立 audit、冻结安装、manifest / 锁 / 实际解析一致，Vue 与 compiler 配对；构建安全、SRI 和受影响运行路径回归 | 保留 RC peer 边界与 tinyexec override；回到日程页架构轮转，Vite 构建效率候选留待性能领域测量              |
| 架构           | 2026-12-08 [P2-01](#p2-01按已有复杂度预算拆分有明确边界的模块) 提取详情生命周期并门控首次直达详情的日历请求；June URL / July 活动 mock 下两次请求减为一次；修复 watcher 外重试清理注册，两端各 33/33；全量交付以本批回执为准 | 目标行数不超过原基线、预算匹配实测；真实路由、替换请求取消、首次失败与日期恢复行为不退化                           | 日程页其他日历编排仍排队；下轮回到功能领域，维持 Next 独立 Agenda、planner 与详情展示                     |
| 测试验证       | P1-16/17 CI 见对应回执；本批 lint-staged 完整本地门禁根 / Next：3,746 通过 + 1 跳过 / 3,652 通过 + 2 跳过；最终 SHA 双端 CI 见本批回执                                                                                       | 真实 URL、鉴权与目标内容对账；两应用独立门禁、正常 hooks、最终远端 SHA 及其 CI                                     | 保留所有原始失败与夹具更正，远端双端 CI 按本批回执核验                                                    |
| 清理交付       | P1-16 核实退出后清理两端六个闲置构建 / Vite / 类型缓存目录，共 33,299,770 逻辑字节；原失败和必要证据保留，P1-17 按其回执继续登记                                                                                             | 核实绝对路径、所属批次、在用与 Git 跟踪状态；记录 I: 同位置实际前后 free，不将 ReFS 逻辑量当物理释放               | 正常 hooks 后清理本批 dist、工具缓存、类型增量文件，回执记录实际路径与保留理由                            |

### 历史阶段回执

| 检查项                 | 本轮已知结果                                                                                                                                                                                            | 状态与边界                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 迁入阶段完整本地门禁   | 根应用 `final-main-approved`：369 个文件全通过，3,086 项通过、1 项既有条件跳过，单元 370.51 秒；摄影版 `final-next-approved`：364 个文件全通过，3,024 项通过、2 项既有条件跳过，单元 346.13 秒          | 两次完整 `prepush-full` 均退出 0，contract 自检及各 10 项静态命令通过；这是后续安全、偏好与扫描更新前的历史回执，不包含浏览器发布或生产验收                       |
| 开发服务器配置集成测试 | `src/__tests__/scripts/dev-server-guard.spec.ts` 加载完整 `resolveConfig`，冷启动与全量负载下约 18 秒，超过默认 10 秒；后续单跑约 4 秒                                                                  | 已限定该集成用例使用 Node 环境与 30 秒超时；保留实际配置加载断言                                                                                                  |
| 清理命令夹具           | `final-main` 在 `clean.spec.ts:90` 创建 external junction 夹具时遭遇 `EPERM`；该轮 368 个文件通过、1 个失败，3,085 项通过、1 项失败、1 项跳过                                                           | 未修改清理产品代码或跳过断言；获准环境 `final-main-approved` 完整通过，原失败证据保留                                                                             |
| 迁入阶段依赖公告扫描   | 迁入阶段根应用与 `apps/next` 各自执行 `bun audit --json`，均退出 0 且返回 `{}`；各 43 个直接依赖与当时 manifest、锁文件、实际安装一致，普通与可选依赖边未发现缺失                                       | Node `26.14.0` 与 Bun `1.4.5` 满足约束；该阶段四份 manifest / 锁文件哈希未变；后续公告阻断及 11.4.22 安全更新另记，旧扫描不代表当前依赖状态                       |
| 迁入阶段根应用冻结安装 | `bun install --frozen-lockfile` 检查 778 个包、732 个安装项，无变更                                                                                                                                     | 沙箱临时目录访问失败后在获准环境重跑通过；该次安装未修改 manifest 与锁文件，不代表后续安全更新没有改动                                                            |
| 根应用浏览器基线       | 独立 Chromium 与固定公开数据完成 7 项搜索、历史导航及详情存储故障场景，均通过；没有未捕获页面异常                                                                                                       | 本机缺少 ego-browser，使用项目 Puppeteer；控制台有预期存储异常与夹具缩略图失败，不代表生产验收                                                                    |
| Next 迁入后浏览器      | 实际 `apps/next` 开发应用完成 16/16 个场景，23.132 秒；77 个 fixture 请求，未知 API、拦截错误、Puppeteer pageerror 和起止 cookie 均为 0；16 张截图已保存，图库、灯箱及移动菜单 / 搜索截图已视觉复核     | 回环公开合成数据；外部请求与所有非 GET 请求被阻断；3 条 auth POST 阻断与 1 条存储注入 console 均有分类，终端另保留 1 条 Vite 转发的 ResizeObserver 提示；根因待查 |
| 迁入阶段构建与资源预算 | 迁入阶段两应用完整 runner 的构建、安全及预算通过；根应用 JS 1.76 MiB、CSS 732.4 KiB、图片 1.91 MiB；摄影版 JS 1.73 MiB、CSS 759.4 KiB、图片 1.85 MiB                                                    | 两应用最大 JS 均为 139.4 KiB、最大 CSS 均为 166.4 KiB，首页初始资源均为 6 / 8；复杂度、文本与前端模式审计分别通过；当前大小另记                                   |
| 早期完整 runner        | `full-02` 中 368 个文件、3,054 项单元通过，1 项条件跳过，随后被文档措辞审计阻断；`full-03` 在 600 秒单元总时限处中止，未报告断言失败                                                                    | 两轮历史结果仍为失败；迁入后两个应用各有独立、完整通过的回执，没有拼接局部结果                                                                                    |
| 远端根应用基线         | [Actions 47433016060](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47433016060) 在 `6c3d71f849e2711dbc9805f6fd6dbc63c15c2722` 完成并成功，冻结安装、`bun audit` 与 `prepush-full` 均通过 | 该提交早于 Next 迁入，只证明根应用历史基线；迁入后失败及当前结果分别登记                                                                                          |
| 迁入入口与依赖隔离     | `apps/next` 冻结安装通过，616 个安装项且锁文件未变；迁入边界回归 19/19 通过；两应用各 43 个直接依赖与各自锁文件及实际安装版本一致                                                                       | 根应用 Vue / compiler-sfc 为 `3.5.47`，Next 为 `3.6.0-rc.18`；实际 Node 解析与对象身份确认各应用独立，完整门禁另有各自回执                                        |
| 迁入阶段定向回归       | Next 实际入口 9 个文件、122/122 项通过；根应用 auth / 应用边界 2 个文件、8/8 项通过，相关严格 lint 与格式检查通过                                                                                       | 两应用历史完整本地 runner 与 Next 浏览器结果另行登记；后续更新须有自身的完整回执                                                                                  |
| API 容量与失效回归     | 根应用和 `apps/next` 实际目录分别通过策略 83/83、导航 23/23、runtime 5/5，共各 3 个文件、111/111 项，并分别纳入完整通过的单元门禁                                                                       | 包括串行与并发 150 次写入、队列交错、held lookup、限制响应失效及查询 / Vary 键语义；开发模式浏览器不验证 SW 生命周期                                              |
| 技术栈                 | 2026-12-04 已完成 Node 26.14.0、Bun 1.4.5、Vue 3.5.47、Vite 8.4.1、Vitest 5.1.2 等升级                                                                                                                  | 沿用现有兼容关系，按具体问题决定后续升级；不以追逐新版本作为优化指标                                                                                              |

后续更新按自身输入和运行登记；完整数量、预算与失败原因见[验证记录](validation.md#2026-12-05-迁入后-ci-与后续更新)。

| 当前轮次                    | 已确认结果                                                                                                                                                                                                                                                                                                                                          | 状态与边界                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 两次历史远端失败            | 迁入 `b417c706` 的 [47451642908](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47451642908) 根应用通过、Next setup 转换失败；修复 `16d4b779` 的 [47500055925](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47500055925) 两应用冻结安装成功、独立 audit 失败                                                            | 首轮 Next 断言未开始；第二轮两应用 `prepush-full` 均 skipped，不能据此登记双应用通过                                                                                               |
| 安全依赖与 P1-07            | 两应用 exact `vue-i18n` 升至最低修复版 11.4.22；存储隔离定向真实 red 各 9 failed / 24 passed，green 各 33 passed；新独立 audit 均 `{}` / exit 0                                                                                                                                                                                                     | Bun 1.4.5 冻结安装 root 检查 731 installs / 778 packages，Next 检查 763 installs / 790 packages，均 `no changes`；Next RC peer 边界见 P2-03                                        |
| 安全与偏好 v3 完整本地门禁  | root 371 文件，3,114 passed / 1 skipped / 3,115 total，单元 396.42 秒；Next 366 文件，3,052 passed / 2 skipped / 3,054 total，单元 324.30 秒；两应用 contract 及 10 项静态命令、构建、安全与预算均通过                                                                                                                                              | v3 root JS 1.76 MiB、Next JS 1.74 MiB；保留 v1 lint 失败及 v2 Next 扫描 timeout；原 full 为 HEAD 16d4 加十份未提交输入，提交后 raw / LF 与最终 blob 全匹配                         |
| 三提交与 main 推送          | `58d15c72` fix(deps)、`0c4e532a` fix(player)、`7494d39b` perf(test) 的提交 hook 均通过；`pull --rebase` 无改动，push exit 0，远端 main 从 `16d4b779` 更新至 `7494d39b`                                                                                                                                                                              | 两端 pre-push contract 及各 7 项静态 / 聚焦命令通过；该 hook 不执行全量单测或构建                                                                                                  |
| 安全更新历史 CI             | [47509274412](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47509274412) 对应 `7494d39b86632bb3df3b4720be2df047e10c5a35`，completed failure；两 job 的 frozen install 和独立 audit 成功，root 完整门禁成功（371 文件、3,112 passed / 3 skipped，单元 184.25 秒）                                                                      | Next setup 已通过，五个 Functions 测试文件因父 tsconfig 解析失败在断言前受阻；361 文件通过，2,946 passed / 3 skipped，单元 185.64 秒；单元之后的命令未执行，不能登记该轮双应用通过 |
| Functions 定向修复          | 两应用镜像纳入 `functions/**/__tests__/**/*.ts`；真实自动转换 red 每端 5 failed / 6 passed，green 六文件各 116 passed，无失败或跳过                                                                                                                                                                                                                 | 五项测试归属各自 Vitest 配置，五份生产源码仍归属本地 Functions 配置；Vitest 类型检查仍未启用                                                                                       |
| Functions 完整本地门禁      | root 371 文件，3,124 passed / 1 skipped / 3,125 total，单元 199.95 秒；Next 366 文件，3,062 passed / 2 skipped / 3,064 total，单元 213.63 秒                                                                                                                                                                                                        | 两应用 contract 自检、10 项静态命令及 app / 生产 Functions / worker 类型检查通过；本地 full 为 HEAD 7494 加七份未提交 tracked 输入                                                 |
| Functions 提交与推送        | 四文件修复 `6df64f389330a843d0edfe7783339ac1006559fb` 的提交 hook 通过；autostash `038502d8` 恢复，main 已是最新；push exit 0，origin main 从 `7494d39b` 更新至 `6df64f38`                                                                                                                                                                          | 九输入 raw / LF 一致，四份修改及两份生产配置共六 blob 匹配；恢复后九输入一致；两端 pre-push contract 及各 7 项命令通过                                                             |
| Functions 阶段双应用远端 CI | [47516452668](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47516452668)，push/main，SHA `6df64f389330a843d0edfe7783339ac1006559fb`，创建于 `2026-12-05T11:49:50Z`，completed / success；root 371 文件，3,122 passed / 3 skipped / 3,125 total，单元 186.17 秒；Next 366 文件，3,061 passed / 3 skipped / 3,064 total，单元 221.93 秒 | Static(main) `145662971032` 与 Static(next) `145662971202` 均 success；两端 frozen install、独立 bun audit、prepush-full 及 artifact upload 全部 success；不替代浏览器或生产验收   |

上述本地基线证据保存在 `output/validation/20261205-optimization/` 的 `full-02`、`full-03`、`completion` 与 `browser` 目录，不随源码提交。迁入后依赖声明、锁文件和实际 Node 解析核验保存在 `output/migration/integration-tooling/post-import-review/isolation-verification.json`。迁入阶段的依赖公告扫描与一致性复核保存在 `output/validation/20261205-optimization/dependency-final/`；API 容量实际目录定向日志位于 `targeted-final/main-api-cap.log` 与 `targeted-final/next-api-cap.log`。Next 浏览器最终证据位于同一验证根目录下的 `browser-next/runs/2026-12-04T23-25-32-266Z/evidence.json`，Vite 提示保留于 `browser-next/final-run-terminal.log`。浏览器结果不覆盖真实 API、登录账号、生产站点或 SW 生命周期。迁入阶段根应用完整通过的证据位于 `final-main-approved/summary.json`；摄影版位于 `apps/next/output/validation/20261205-optimization/final-next-approved/summary.json`。沙箱根应用夹具失败保留于 `final-main/summary.json`。测试数量会随回归用例增加而变化。[2026-12-04 核验](validation.md#2026-12-04-本地核验)是历史记录，不能代替迁入后的结果。初次基线日志未落盘，不提供不存在的日志链接；局部补验与前轮通过不能拼接为完整 runner 通过。

新依赖审计、冻结安装、活动解析及 v3 十输入归属证据位于 `output/migration/ci-tsconfig-isolation/`；P1-07 red / green JSON 位于 `output/migration/preferences-storage-isolation/`。两应用 v3 完整证据分别位于根应用的 `output/validation/20261205-optimization/security-preferences-main-v3/` 和 Next 的 `apps/next/output/validation/20261205-optimization/security-preferences-next-v3/`；该轮 pre-push hook 证据为 `output/validation/20261205-192419/` 与 `apps/next/output/validation/20261205-192442/`。

Functions 后续修复的 red / green、`inputs-v1.json` 与 `committed-inputs-v1.json` 位于 `output/migration/ci-tsconfig-isolation/functions-followup/`；完整本地回执为 `output/validation/20261205-optimization/functions-tsconfig-main-v1/` 与 `apps/next/output/validation/20261205-optimization/functions-tsconfig-next-v1/`。本轮 pre-push hook 证据为 `output/validation/20261205-204858/` 与 `apps/next/output/validation/20261205-204923/`；hook 不执行完整单元套件或构建，不能替代完整 runner。

新 CI 独立证据位于 `output/migration/ci-tsconfig-isolation/functions-followup/ci-47516452668/`。两应用各十项静态命令均 passed / exit 0；root / Next 独立 audit 分别检查 657 / 659 个包，均无漏洞。该次预算 JS 分别 1.76 / 1.74 MiB，CSS 732.4 / 759.4 KiB，images 1.91 / 1.85 MiB，两端最大 JS 139.4 KiB、最大 CSS 166.4 KiB、首页初始资源 6 / 8，均通过。CI summary 对应修复 SHA，仅 contract 与 local-static 被选择并完成，browser / controlled / production 未执行；没有用空 changedFiles 推断干净工作区，也没有将静态通过计为发布或产品性能验收。

上述迁入阶段两次本地完整运行的既有条件跳过均位于各自 `JournalPageBrowseIntegration.spec.ts` 的 `it.runIf(edition === 'archive')`。文件对 editorial 与 archive 两版参数化执行：根应用的 gallery URL 回归在 archive 运行、在 editorial 跳过，共 1 项；摄影版的显式 list URL 与图库方向键两项回归在 archive 运行、在 editorial 跳过，共 2 项。这两次历史完整运行均未报告其他跳过。首轮远端根应用另有工具条件跳过，不能沿用本地的单项说明；各轮须按自身回执核对，具体边界见验证记录。

迁入前，原 Next 代码的只读类型检查通过，覆盖 app、Functions 与 Worker。10 个定向文件首次运行 86/88 项通过：清理夹具的沙箱 `EPERM` 在获准环境复跑后 3/3 通过；开发服务器配置加载仍超过默认 10 秒超时，其余定向用例通过。main 搜索与历史服务的四文件补丁通过 Next 的 `git apply --check`。这些是迁入前的准备证据，不表示迁入后修复或完整验证已经完成。

## P0：建立仅在 main 维护的双应用入口

此项是将修复实际用于 Next 的前置条件。两个现有 worktree 的初始提交分别为 `main@1e2edb0` 与 `next@3ec98e6`；两版有 984 个完全相同的已跟踪文件，但 `src` 有 121 个非测试差异路径，涉及照片舞台、移动导航、媒体和缓存语义。仅修改 `designEdition` 或 Vite alias 无法复现 Next，不能直接覆盖这些差异。

真实 Next 应用已纳入 `main` 的独立 `apps/next` 目录，保留独立入口、资源、构建输出与锁文件。根目录用 `bun run dev:next`、`bun run build:next`、`bun run validate:next` 等显式入口调用 `bun run --cwd apps/next <script>`；开发端口为 5174，预览端口为 4174。先保持两版行为与依赖边界，再按证据提取共享模块。原 Next worktree 仍作为迁移对照，不创建或修改其他分支。

导入来源固定在 `next@3ec98e68f1d98f0440d3d62457ef734886cfc4af`，迁入提交为 `624ee141`。来源共 1,183 个已跟踪文件，迁入 1,153 个、排除 30 个，并新增 5 个迁入说明与工具文件。原始文件中 1,146 个逐字节保留，7 个包含嵌套目录工具边界适配或提交 hook 格式化；261 个样式或 Vue 文件与 86 个 public 文件全部原样保留。来源、排除原因、适配和初次迁入后的 1,158 个文件哈希记录于 [`apps/next/.migration/import-manifest.json`](../../apps/next/.migration/import-manifest.json)。该清单描述初次迁入状态，后续可靠性修改由独立 Git 提交追踪。

新入口冻结安装与 19 项迁入边界回归已经通过。实际 Node 解析检查确认 Vue、compiler-sfc、Vite、Vitest、TypeScript API、原生类型检查 CLI、Vue 插件、ESLint 和 Prettier 均来自各应用自己的 `node_modules`；Vue 插件与显式编译器也分别使用本应用实例。CI 仅监听 `main`，分别在根目录和 `apps/next` 运行；提交与推送 hook 按应用执行，根检查排除嵌套目录后由 Next 检查补齐。迁入阶段两个应用分别完整通过本地 `prepush-full`，Next 开发应用浏览器 16/16 场景另有回执。三次历史远端失败保留；Functions 配置归属修复已通过两应用本地完整门禁并推送 `6df64f38`，新 CI 双应用完整门禁成功，线上部署入口尚未核实。

可验证指标与退出标准：

- 记录来源提交与导入清单，逐文件校验源代码和公开资源；不得复制本地环境、依赖目录、生成产物或凭据。
- 两个入口分别冻结安装和检查，Next 的 Vue 与 compiler-sfc RC 版本保持配对；Node 导入、Functions、SW、public 资源及构建输出均位于正确应用边界。
- 根目录与 Next 的检查范围明确且互相补齐；CI 在 main 上分别验证两个应用，不能通过排除嵌套目录漏掉 Next。
- 在新入口适配本轮搜索、可选存储与缓存可靠性修复，按 Next 实际媒体和流处理逻辑保留差异，并重新执行完整门禁和固定数据的浏览器验收。
- 原 Next 工作区与分支引用保持完整；本地迁移、main 推送与部署配置是三个独立结果，部署根目录尚未核实时不宣称 Next 线上已切换。

## P1：本轮可靠性修复

以下问题已有代码依据与复现。根应用早期修复 `6c3d71f8` 的远端历史基线通过；Next 适配与两应用 API 容量实现已落入 `main` 的实际应用目录，各有定向及完整本地回执。安全、P1-07 与扫描更新已完成两应用 v3 完整本地门禁；后续 Functions 配置归属修复也已完成两应用独立完整本地门禁，并提交、推送 `6df64f38`。旧 CI 的 Next 转换失败保留，新 CI 的两应用冻结安装、独立 audit 与完整静态门禁均已成功。

### P1-01：缓存故障时保持网络请求可用

证据位于 [`src/sw/strategies.ts`](../../src/sw/strategies.ts)：静态缓存策略曾将网络请求与缓存写入放在同一失败路径，成功下载的资源会在 `cache.put` 配额耗尽时被替换为 `503 Offline`；运行时缓存 `open` 或 `match` 失败也会阻止本可成功的网络请求。

修复将运行时缓存的打开、查询、删除作为可失败的辅助操作，并单独处理写入失败。安装阶段的关键资源 precache 仍须成功，不能把安装失败吞掉。

另一个复现是：旧公开响应收到 `403`、`private` 或 `no-store` 后，若删除旧缓存被拒绝，后续离线请求仍会取得旧正文。现在 posts / API 命名空间在打开或删除失败后进入当前 Worker 生命周期内的不可信集合；集合最多包含两个命名空间，禁止后续读取及并发请求已经持有的缓存回退，不因单次网络恢复而重新信任。成功删除保留其他条目的可用性，静态、媒体和另一个内容命名空间不受影响。此实现没有持久失效标记，不保证 Worker 重启后的失效状态。

可验证指标与退出标准：

- Cache Storage 拒绝访问、查询抛错或写入配额耗尽时，静态资源、媒体、帖子与 API 策略均返回已成功取得的网络响应，状态、正文和响应头不被替换。
- 删除过期记录失败时仍尝试网络，网络也失败时按策略返回受控离线结果，不返回已经过期的条目。
- 导航缓存故障保留真实服务端错误；关键 precache 缺失仍拒绝安装。
- 内容缓存失效但删除失败后，后续离线请求与并发缓存回退均返回受控结果；正常网络响应继续交付，隔离范围有固定上限。
- [`strategies.spec.ts`](../../src/sw/__tests__/strategies.spec.ts)及导航、runtime 回归通过。API 容量合入后的实际目录检查中，两应用各 3 个文件、111/111 项通过（策略 83、导航 23、runtime 5），最终仍以完整门禁为准。

### P1-02：搜索请求与当前会话保持一致

证据位于 [`useSearchPageState.ts`](../../src/views/search/useSearchPageState.ts)。发现推荐请求在分页尺寸变化时需要取消并替换，现有竞态会让 loading 状态悬空；搜索历史读取和删除、清空操作需要绑定当前会话，否则退出、账号切换、查询切换或卸载后的旧响应仍会更新历史、错误提示或 busy 状态。

修复为发现请求建立替换规则，并在搜索历史请求中结合取消信号、请求版本、会话快照与生命周期检查；[`historyService.ts`](../../src/api/historyService.ts)接收可选请求配置，使这些取消信号传至传输层。

可验证指标与退出标准：

- 分页尺寸变化后，新发现请求确实发出；旧成功与旧失败均不覆盖新结果、错误和 loading 状态。
- 退出、账号 A 切换为 B、查询切换与卸载后，旧历史读取不再更新页面；账号身份变化但登录布尔值不变时仍重新加载当前账号历史。
- 旧删除或清空操作完成后，不改变新会话的历史、busy 或 toast；当前操作仍可刷新，清空成功时提示。
- [`useSearchPageState.spec.ts`](../../src/views/search/__tests__/useSearchPageState.spec.ts)和 [`historyService.spec.ts`](../../src/api/__tests__/historyService.spec.ts)的相关回归通过；最终全量检查不出现新增失败。

本轮两个定向文件 24/24 项通过，ESLint 零警告。

### P1-03：详情加载与跳转不依赖可选 sessionStorage

已确认的入口包括 [`thumbnailPresentation.ts`](../../src/utils/thumbnailPresentation.ts) 的预览写入、[`postNavigation.ts`](../../src/utils/postNavigation.ts) 的导航上下文，以及 [`PostDetailPage.vue`](../../src/views/PostDetailPage.vue) 的详情加载、换帖和卸载清理。预览写入配额耗尽会中断随后执行的路由跳转；存储 getter 或主加载逻辑前的读取抛出 `SecurityError` 时，实体与网络加载没有开始，且 loading 未收尾。

这些导航和预览提示统一通过 [`optionalStorage.ts`](../../src/utils/optionalStorage.ts) 的 `optionalSessionStorage` 访问，读取失败视为没有提示，写入和清理失败不抛出。此项只覆盖这些可选提示，不改变登录或其他存储协议。

可验证指标与退出标准：

- 对存储 getter、`getItem`、`setItem`、`removeItem` 分别注入失败，工具调用不抛错。
- 无法读取预览时仍实际发起详情加载，成功后内容显示且 loading 结束；无法写入预览时仍完成跳转。
- 无法删除预览时，换帖和卸载仍完成，旧内容不覆盖当前详情；正常存储下的预览与导航上下文保持可用。
- 工具单测和真实详情组件生命周期回归通过，再纳入最终全量检查。

本轮四个定向文件 33/33 项通过，覆盖可选存储、预览、导航上下文和详情组件，相关八个文件 ESLint 零警告。

### P1-04：用最终完整门禁关闭本轮

定向通过只证明对应回归。先核对两应用工具链与各自冻结安装，再在本轮最终源码上分别运行根应用的 `bun run validate:release --mode prepush-full --quiet` 和摄影版的 `bun run validate:next`（等同于 `bun run --cwd apps/next validate:release --mode prepush-full --quiet`）；应用、Functions、Worker 类型、严格 lint、格式、单元测试、构建、安全与预算检查均须按各自现有合同完成。

退出标准是 runner 的所有必需阶段通过，且两个初始基线失败均在完整执行中获得明确结果。任何尚未消除的环境失败、超时或跳过都单独登记，不能以局部复跑代替完整通过。现有条件跳过须说明原因，不新增跳过掩盖回归。文档净化由 `bun run audit:docs` 验证。

迁入阶段根应用在获准环境完整通过，包含 contract 自检、10 项静态命令、369 个文件的 3,086 项通过与 1 项既有条件跳过；摄影版同样完整通过，364 个文件的 3,024 项通过与 2 项既有条件跳过。这是当时源码的历史回执。安全、偏好与扫描更新的两应用 v3 完整本地门禁均通过；`7494d39b` 的远端 root 完整门禁成功、Next 五个 Functions 测试文件转换受阻仍是历史结果。其后 Functions 修复的两应用完整本地门禁通过，修复已推送 `6df64f38`，新 CI 两应用独立完整静态门禁成功。原沙箱 `final-main` 的 junction 夹具 `EPERM` 仍记为失败。

容量实现已提交为 `dbb4dcc2318b7d17f76fc8f8c410263c649fa34a`。两个完整 runner 当时记录的 HEAD 均为前置提交 `0474d66116c7cb82bdb0da74a726ad4a90900558`，容量六个文件尚未提交；`api-cap-source-inputs.json`、`api-cap-inputs-recheck.json` 与 `api-cap-committed-inputs.json` 记录的 SHA-256 确认被测工作区字节与容量提交的六份原始 blob 一致，证据位于根应用 `output/validation/20261205-optimization/`。这些是提交前工作区的完整运行，不是干净提交上的运行。

完整测试配置的既有类型债务单独跟踪：2026-12-04 在升级前后均观测到 `tsconfig.vitest.json` 的 277 条诊断；这不是应用类型错误的豁免，也不应误写为该配置检查已经通过。本轮 Functions 修复保留 `typecheck.enabled: false`，自动转换的配置 owner 回归和 app / 生产 Functions / worker 类型门禁通过均不表示 Vitest 测试项目已通过类型检查。

## P1：缓存容量与后续响应路径

### P1-05：为 API 缓存设置可验证的条目上限

[`networkFirstApi`](../../src/sw/strategies.ts) 与摄影版对应实现现已使用独立的 [`API_CACHE_CONFIG`](../../src/sw/runtime.ts)：条目上限为 100，离线可复用时间保持 24 小时。此配置限制 API 查询和分页组合的累积，帖子与媒体继续使用各自的命名空间和预算。100 是本轮明确的维护配置，后续按条目与资源测量记录决定调整。

公开响应的 `put → keys → FIFO delete` 整段维护、限制响应失效和过期记录删除共用当前 Worker 的 mutation 队列；执行写入前再次检查命名空间可信状态。清理采用 `cache.keys()` 返回的完整 `Request`，保留查询参数及响应 `Vary` 对应的请求头。网络请求仍可并发；队列按维护入队顺序执行。

离线查询先等待已入队的维护，再在队列外执行 `match`。若查询挂起期间队尾变化，丢弃旧快照并重新等待、查询；因此 held lookup 不阻塞后来入队的失效，也不在失效或刷新后复用旧正文。读取到过期条目时，在再次让出执行前将删除入队，避免用旧快照删除后来的刷新。

写入失败后队列可继续运行。枚举或淘汰失败会隔离当前 Worker 的 API 命名空间，后续公开写入及离线复用均停止；成功网络响应的状态、响应头和正文仍交付。成功维护后不超过 100 项；存储操作失败时，物理条目可超过上限，隔离状态也不跨 Worker 重启持久化。该队列只覆盖单个 Worker，不提供跨 Worker 事务或请求发起顺序保证；持续新维护会延长离线读取等待。维护仍由 `respondWith` 的响应 promise 等待，没有本轮延迟收益数据。

两应用在实际目录各通过策略 83/83、导航 23/23、runtime 5/5，共 111/111 项。回归覆盖串行与并发 150 次不同请求写入后最多 100 项、保留的离线读取、不可缓存请求、完整查询 / Vary 键、维护失败保留真实网络响应，以及 held lookup 遇到 `403`、`private`、`no-store`、刷新或枚举 / 删除失败的交错。独立最小交错另有 14/14 项通过；两个应用的实际策略回归也已分别随最终完整单元门禁通过。

### P1-06：测量并缩短媒体缓存持久化等待

[`cacheFirstMedia`](../../src/sw/strategies.ts) 原先在未知长度 miss 返回网络响应前等待 `manageMediaCache`，其中包含大小计算、Cache Storage 写入和 IndexedDB 元数据维护。缺少 `Content-Length` 时大小计算会读取克隆响应的完整正文。本轮已在两端接入客户端驱动的有界 tap，Next 完整静态门禁通过；main 五项独立补充检查通过，原完整 runner 仍保留失败状态。产品浏览器验证仍未通过，没有实际设备收益数据。

既有研究保留两个应用实际策略的 84 个 Bun 受控时序样本、12 组生命周期原型断言，以及客户端驱动 tap 的 30 passed / 0 failed Node 断言。tap 已覆盖字节、块数、绝对截止、取消和真实存储 settle 前保留 slot 的受控边界，不重复这些原型实验。实验使用替身或 synthetic Response，不是产品接线、Chromium 存储、真实 SW 保活、整个进程内存上限或性能验收；该历史阶段的候选预算尚未成为产品配置。资料位于 `output/migration/media-response-path/`，本轮实际实现与后续验证分开登记。

两端真实 `handleFetch` 的 hit-touch 已接入：策略首次 await 前同步登记受管理 lifetime，成功后交付同一个缓存 Response，由每个 Worker 一个后台 slot 执行访问时间更新。busy 时跳过当次可选 touch，不排队、不调用 helper、不推进五秒 throttle；真实 helper settle 后才释放 slot，没有 timer 或超时 race。无 hook 或同步登记抛错时保留 awaited fallback，且不受后台 slot 限制。跳过不重放、不自行推进 lastAccess；该记录没有其他成功更新时，旧值继续参与淘汰排序。容量 1 尚无最佳配置或性能收益结论；未知长度 miss 原等待链与根图片 stream / Next 视频 stream 差异保留。旧 awaited 响应 promise 已保活，本项不将缺少媒体 waitUntil 单独登记为旧生命周期缺陷；历史设计见 `output/migration/error-message-lookup/NEXT-PRIORITY-REVIEW.md`。

实际 focused red / green 后，最终四文件 SW regression green-v2 为 main 128/128、Next 122/122，均 exit 0、无跳过。旧 61 项 full 继续分别保留 main v1 失败 / v2 通过、Next v1 不完整 / v2 单例源码扫描超时失败及后六条未运行。随后仅给两端该扫描用例独立 30 秒，不改扫描范围、断言或全局 10 秒默认，硬件 / 负载根因未确立；两端 scan 各 19/19。

扩展为 63 项输入的 preliminary-v3 两端各自 exit 0，合同与十条静态命令及预算全部通过：main 373 文件、3,188 passed / 1 skipped / 3,189 total；Next 368 文件、3,120 passed / 2 skipped / 3,122 total。两端快照、before / after 与 Git 窗口分别一致；具体 skipped 不逐例归因。63 项不是完整依赖闭包，后续三文档检查独立归属，不回填 full。这是提交前工作区验证；随后 SW 六文件已独立提交为 `586bbc5f`，扫描测试两文件已提交为 `db19b446`，正常提交 hook 均通过。推送与新 CI 按后续实际回执登记，没有新增真实 SW 或产品性能验收；详情与历史失败见[媒体缓存命中验证](validation.md#2026-12-06-媒体缓存命中访问时间后台更新preliminary)。IDB request success / error 不等于 transaction complete 或 durable commit；P1-06 整项仍未完成。

上一轮已推送 `f156940194b6d4820fc8ac3f3c29618781a0b72b`，正常提交与推送 hook 通过。[CI 47570464909](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47570464909) 两端 completed / success，冻结安装、独立 audit、合同与十条静态命令均成功；CI main 3,186 passed / 3 skipped / 3,189 total，Next 3,119 passed / 3 skipped / 3,122 total。CI skipped 与本地 preliminary 分别登记。

本轮进一步修复写事务结算：两端 `idbPut` / `idbDelete` 不再在 request success / error 时结算，已创建事务等待 complete / abort，实际 hit-touch slot 与 lifetime 随之保持到写事务终态。每端 29 项旧实现 red 为 4 passed / 25 failed，修复后六文件 SW regression 为 main 159/159、Next 153/153，均 exit 0、无跳过。main full v1 保留一个 `resolveConfig({}, 'serve')` 用例超过独立 30 秒的失败，根因未确立；后六条命令未执行。Next full v1 合同与十条静态命令通过，369 文件、3,149 passed / 2 skipped / 3,151 total。随后保持源码、配置、断言和时限串行执行 main v2，合同与十条静态命令通过，374 文件、3,217 passed / 1 skipped / 3,218 total，exit 0，所选 30 项终态不变。四文件提交为 `8528eedfa623bab885272c43a43e9564b2522096`，两应用正常提交 hook 与提交后 30 项归属核对通过。选定输入快照不构成完整依赖闭包、Git 窗口或 clean-commit full 证明。修复仅覆盖 put / delete 写事务；complete 不等于强制磁盘 durable commit。详见[写事务终态验证](validation.md#2026-12-06-indexeddb-写事务终态结算preliminary)。

真实 SW 生命周期原型首次 harness 的 `Socket ECONNRESET` / exit 1、无 results 记录保留；静态修订后两次请求因自动审批等待超时而未启动，在该历史阶段没有新 run。随后 bounded-tap 已实际启动 Chrome/157.0.8103.50，但注册 SW 时发生 `unknown error occurred when fetching the script`，0 cases / 0 passed / 0 failed、success=false、exit 1。证据 runId 为 `16915c82-d056-4904-8d32-395842663775`，见 `output/migration/media-response-path/tap-prototype/browser/results.json`。5 项 cleanupIssues、browser.close / 所拥有子进程退出未确认及保留 profile 均据实登记，不能视为 12 场景验证或产品接线依据。

后续独立原型 browser-v2 / v3 各 12 项断言通过，但离线负例由 `respondWith` 拒绝引发未处理拒绝报告，整体均为 success=false。browser-v4 将该负例的 harness 返回改为 `Response.error()`，保留离线 fetch 失败语义；runId `08310e1d-2da6-4ffd-95d7-9cba7e5732fd` 为 12/12、success=true，无未处理拒绝或 cleanupIssues。结果分别位于 `output/migration/media-response-path/tap-prototype/browser-v{2,3,4}/results.json`。这是独立原型的真实浏览器结果，不是两端产品策略或产品 SW 验收，既有失败不改记。

本轮产品 miss 在同步 `waitUntil` 登记成功后使用 [`mediaCacheTap.ts`](../../src/sw/mediaCacheTap.ts)：每个 Worker 最多一个 tap，没有队列，客户端 `highWaterMark: 0` 驱动原响应读取，额外副本最多 16 MiB / 256 块，并设置从开始收集计算的 15 秒绝对截止。busy、已知长度超预算或不适用响应直接绕过；收集超预算或达到截止时只放弃可选缓存副本，在线正文继续由客户端需求驱动。客户端取消则放弃副本并将取消传给原 reader。EOF 前不持久化，EOF 后等待 Cache.put、metadata 写事务、stats 只读事务、limits 淘汰事务及所有已启动 Cache.delete 实际结算；持久化阶段没有超时释放 slot。无 hook 或同步登记抛错时保留 awaited fallback。根图片 stream / Next 视频 stream 路由差异保留。

tap 使用 `new Response` 重建交付响应和缓存候选，保留 status、statusText 与 headers，无法保留原 `type`、`url`、`redirected`；这些属性不宣称透明。预算仅限制收集的额外字节副本及块数，不是整个进程内存或存储操作时长保证。stats / eviction 已改为先安装事务监听，再操作 store / cursor，等待 complete / abort；错误不阻止默认回滚，同步异常请求 abort 后继续等终态。Cache.delete 拒绝即时观测且被容忍，所有已启动删除排空后才结算；metadata 先删除与每轮最多 50 次淘汰保持原语义，不提供跨存储原子性或孤儿修复。

本轮旧 miss 定向 red 两端各 2 passed / 2 failed；main 中间八文件为 196 passed / 1 failed，失败夹具仅等 nextTurn，未等待 Blob 持久化所需的后续 turn。夹具已改为等待登记 lifetime，产品时限未改；main tap / fetch 两文件随后 54/54，Next 中间八文件 191/191。最终九文件回归为 main 231/231、Next 225/225，均通过；两端本轮共 18 份 TypeScript 文件 ESLint 零警告通过，两端 app type-check 通过。Vitest 测试项目类型检查仍失败：main exit 2、288 条诊断，Next exit 2、256 条诊断；再次筛查两端本轮五份 SW 生产文件及四份测试文件均无匹配，不将此登记为测试项目类型全绿，也不与不同环境或版本的历史诊断数计算改善比例。

本轮 main 完整门禁 v1 在沙箱内的 unit 命令 exit 1、551,707 ms，未触发 600,000 ms 时限：379 文件中 377 passed / 2 failed，3,302 passed / 12 failed / 1 skipped / 3,315 total。`clean.spec.ts` 在产品命令调用前创建目录联接报 `EPERM`；11 项配置隔离转换的正文 marker 通过，但 `tsconfigFilePaths` 返回空数组。沙箱外原样重跑两份文件 14/14 passed，支持沙箱环境关联，不证明某个路径字符的单独因果。v1 与独立重试均保留。main v2 在沙箱外的合同、format、类型、lint、unit 与复杂度预算通过，unit 为 379 文件、3,314 passed / 1 skipped / 3,315 total、exit 0、310,531 ms；后续 text-style 因本轮中文文档禁用措辞失败，完整门禁仍 exit 1，余下 patterns / build / security / bundle-budget 未执行。措辞已修订，后续检查另记。main full 回执在 `output/validation/20261206-media-cache-miss/`，独立重试在 `output/migration/media-cache-miss/focused/main-environment-retry-v1.{json,log}`。

Next 沙箱外 next-v1 已完成，`prepush-full` passed / exit 0；合同与全部十项静态命令通过，包含 unit、build、security 与 bundle-budget。374 文件全部通过，3,246 passed / 2 skipped / 3,248 total；unit 命令耗时 385,360 ms，Vitest 为 384.45 秒，完整静态阶段为 455,261 ms，三者计时范围分别登记。回执在 `apps/next/output/validation/20261206-media-cache-miss/next-v1/`。该轮只选择合同与完整本地静态阶段，浏览器、受控站点与生产阶段未执行；不能据此补记 main 通过或产品验收。此次后续文档补录需独立检查，不追认为该轮已检查的输入。

产品浏览器 v1（runId `0d1aace4-48a7-4122-bbf4-5d69b87fca52`）与 v2（`16eff7d0-2aaa-41c5-a0a6-a33f40566681`）均 0 passed / 1 failed、success=false、cleanupIssues 0。v1 在线真实 img、93 字节 Cache 正文 SHA / metadata 与 waitUntil fulfilled 检查通过，但离线未出现新 FetchEvent，freshid / x-cached-at 断言失败；同页媒体内存复用只是怀疑，根因未证实。v2 已通过在线导航的新 document / controller、同 Worker 与离线负对照检查，随后 offline consume 的真实图片消费者约 10.2 秒超时；缺少离线事件与 state 诊断，尚不能归因。证据在 `output/migration/media-cache-miss/product-browser-v{1,2}/runs/<runId>/results.json`。产品 v3 已完成静态准备与脚本语法检查，保留原断言和时限，补充离线现场诊断；两次自动审批等待超时均未启动，没有新 run 或浏览器结果。

main 独立补充执行 text-style、frontend-patterns、build、build-security 与 bundle-budget 五条原命令，全部 exit 0，依次耗时 1,279 / 399 / 14,265 / 110 / 99 ms；回执为 `output/validation/20261206-media-cache-miss/main-supplement-v1/receipt.json`。这是独立补充，不改记 main-v2 完整 runner 的 exit 1，也不拼接为本地 full passed。实现已拆为 `28c50350`（媒体维护事务与缓存删除终态，10 文件）和 `19de4498`（客户端读取受限媒体副本，12 文件，包含本项中文路线与验证记录）。三份文档的格式、docsanitization 与文本风格检查通过；最终文档提交、推送、远端 SHA 与对应 CI 以 `output/migration/media-cache-miss/delivery-v1/delivery-receipt.json` 的实际回执另行登记。详见[媒体 miss 验证草稿](validation.md#2026-12-06-媒体-miss-有界副本与维护终态preliminary)。后续仍以固定媒体、相同浏览器与节流条件记录响应交付、缓存维护完成时间和传输字节；P1-06 整项、产品真实 SW 与性能测量仍未完成。

媒体 miss 三笔提交已正常推送至 `452d9c0ebb5499635505bda9305202362fa76c41`，对应 [CI 47612374778](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47612374778) 双应用冻结安装、独立 audit 与完整 `prepush-full` 成功。后续原样执行 product-browser-v3 的两次请求仍在自动审批等待时超时，进程未启动，没有新 run；记录为 `output/migration/media-cache-miss/product-browser-v3/start-attempts-20261206-continuation-v1.json`。静态审查保留离线 CDP API 混用、负对照计时与页面可见性三个待验证假说，未建立根因；CI 成功不关闭产品浏览器和性能验收。

随后产品 browser-v3 已实际运行，runId `206a65dc-ed50-4b08-9aff-0b20e0734ff6` 为 0 passed / 1 failed / 0 cleanupIssues。首个普通 PNG 离线场景出现同 Worker 的新 FetchEvent，命中 200 缓存，真实图片 load、完整 93 字节及 2×2 尺寸均已记录，但 hidden 页面中的 `decode()` 在 10 秒内未结算；在线 hidden 页面曾成功 decode，不能直接认定后台节流为根因。browser-v4 仅在每次消费前切到前台并断言 visible，保留消费者、时限和全部断言；runId `3a815e11-6442-439e-b760-f7aa7b961ec3` 为 3 passed / 1 failed / 0 cleanupIssues。main 普通 PNG、main API stream 图片、Next 普通 WebM 的在线、缓存与离线场景通过。Next API stream 视频在线直连且无缓存 / metadata / lifetime，离线新 FetchEvent 按预期拒绝，但 Next Worker 另记录一条 `TypeError: Failed to fetch` 未处理拒绝，整轮仍失败。

两次实际回执位于 `output/migration/media-cache-miss/product-browser-v{3,4}/runs/<runId>/results.json`。产品、观察 wrapper 与原生 SW Promise 的拒绝来源尚未分清；下一步保留原断言，增加 Promise 身份及 stack 诊断，再以真实视频运行独立原生 direct-fetch 对照。页面标记的 CDP Worker 错误未按 registration / source 过滤，不能把重复标签当作两个 Worker 均失败。此验证使用实际 fetch 依赖图和合成媒体，不覆盖完整应用安装 / precache、206 Range、其他浏览器或设备性能；前三项通过不关闭 P1-06。

后续产品 v5 仍为 3 passed / 1 failed、无 cleanup issue。Next stream 离线拒绝中的 Error 对象相同，但未处理 Promise 与已标记的响应、preload 或 observer Promise 不同，尚不能仅据此定位拒绝归属。独立原生 direct-fetch 和真实 Next handler 直连原生 FetchEvent 的对照均保留未处理 TypeError；读取 `handled` 后新增的 NetworkError 也不能解释原 TypeError。独立原生放行对照第二轮 1/1、清理成功，第一轮虽场景通过但浏览器关闭超时，整体失败记录保留；这些对照不直接确立浏览器缺陷或产品验收。

本批将已匹配 stream 的不可缓存请求交还浏览器网络：Main 仅对无 Range / Authorization / Cookie 头的 GET 图片继续走既有缓存路径，任何上述头的存在（包括空值）、其他 method 或 destination 均同步返回；Next 对既有视频 stream 匹配全部同步返回。旁路不调用 `respondWith`、`fetch` 或 `waitUntil`，不进入 Cache Storage / IDB，不合成错误响应，也不抑制拒绝；真实网络失败由浏览器交付。两端原 URL 匹配和导航优先级保留，Main 可缓存图片的 MIME、失败和生命周期语义继续由原策略负责。

同一组定向回归在旧实现上分别为 Main 34 passed / 14 failed、Next 19 passed / 8 failed，修复后为 48/48、27/27。最终九文件 SW 回归分别为 248/248、227/227，均 exit 0、无跳过；此前 v1 实际只匹配六文件的 188/188、167/167 单独保留。六份改动代码 / spec 的严格 ESLint 均通过，13 项选定输入前后哈希一致，但不构成完整依赖闭包。修改后产品 v6 首轮 `9edc5d11-ed92-40a0-996b-87d117ccff1f` 为 9/9；补充同步 `dispatchError` 拒绝断言后的独立第二轮 `4a5bf050-efd5-42e3-ab8e-4a0b0ae9c322` 同样 9/9、success=true、exit 0，无 cleanup issue、browserDiagnostics 或 nodeUnhandled，选定输入稳定。原四类媒体合同、Main 非图片 stream 原生旁路、独立脚本 206 / 416 与合成凭据合同通过，真实视频仍为完整 200 播放。两端完整 `prepush-full` 的合同与十条静态命令随后均通过，Main 为 380 文件、3,374 passed / 1 skipped，Next 为 375 文件、3,291 passed / 2 skipped，构建安全与包体预算均通过。证据与各轮诊断见[媒体 stream 原生网络旁路](validation.md#2026-12-06-媒体-stream-原生网络旁路)。本批提交、正常 hooks、推送与最终 SHA 的 CI 以 `output/migration/stream-pass-through/20261206/delivery-receipt.json` 的实际终态另行登记；P1-06 整项及设备性能测量仍开放。

新增可复跑入口 `bun run test:sw:browser`，从当前源码分别构建两端未经包装的生产 `sw.js`，使用原生 register / install / activate / controller，以及实际 Cache Storage、IndexedDB 和可见媒体元素。最终 run `67664d81-3159-41a4-b608-5e6ecc0ed200` 两端各 12/12、success=true、exit 0，源码窗口稳定，运行时异常与清理问题均为 0。六项 precache 与本轮 dist 字节一致；PNG miss / hit、Main 图片 stream、Next WebM、视频 stream 原生网络归属、双侧离线和 `/login` 的真实 offline.html 回退均通过。该入口不加载完整 Vue 应用，未验收完整 UI 或设备性能；历史启动失败与观察器等待失败保留。详见[生产 SW 浏览器入口](validation.md#2026-12-06-生产-sw-安装与离线浏览器入口)。P1-06 整项继续开放，下一步在相同媒体、浏览器和节流条件下建立可比较的前后样本。

退出标准是延迟的缓存写入或元数据操作不再阻止调用方获得成功网络响应，后台任务在完成前受到 SW 生命周期保护，拒绝不会产生未处理错误；缓存限额、离线读取和不可缓存响应回归继续通过。性能报告保留前后样本和测量条件，只陈述实测差异。

### P1-07：隔离播放器偏好的两种可选存储

[`useVideoSettings.ts`](../../src/composables/useVideoSettings.ts) 及摄影版对应模块原先在同一失败路径读取和保存 localStorage 偏好与 sessionStorage 亮度。现已分别使用既有 optional local / session helper；一种存储的 getter、读取、写入或清理受限时，可用一侧继续处理自身字段，当前内存设置继续可用。

每应用 27 项 composable 加 6 项 helper 回归，实际 red 各 9 failed / 24 passed，green 各 33 passed，九项 red 均是预期行为断言失败。现有默认值、键名、共享 ref、公开 API、单个 deep watcher、local 排除 brightness 以及 reset 的同步 remove / 后续 tick 写回规则保持原样；`JSON.stringify` 自身异常仍按既有外层失败处理。

首次完整 runner 均因 spec 的 `vitest/no-conditional-expect` 在 lint 停止，unit / build 未执行；改为无条件比较完整 remove 调用列表后断言得到加强。v2 root 完整通过，Next 的唯一失败是 retired facade 源码扫描超时，随后构建未执行；旧失败保留。扫描调整后定向两应用各 19/19 通过，v3 两应用完整本地门禁通过。偏好隔离以 `0c4e532a` 提交并随 `7494d39b` 成功推送，提交及推送 hook 均通过；该轮远端 root 完整门禁成功，Next Functions 转换失败保留。后续 Functions 修复已通过两应用本地完整门禁并推送 `6df64f38`，新 CI 双应用完整静态门禁成功，未声明真实浏览器存储或 HMR 验收。

退出标准是分别处理两种存储的 getter、读取、写入和清理失败：一种存储受限时，另一种仍可读取和保存自身字段，当前页面内设置继续可用；正常存储下保留现有持久偏好和会话亮度规则。两应用分别补对应回归，再纳入完整门禁。

### P1-08：定位 ResizeObserver 提示的触发路径

Next 最终浏览器 16/16 场景通过，Puppeteer pageerror 为 0；同次开发服务器终端记录 1 条由 Vite 转发的 `ResizeObserver loop completed with undelivered notifications`。该提示与 pageerror 分开登记，仍是待查现象。先固定页面、视口、数据与操作顺序，记录提示、布局变化及页面错误，再判断是否存在可复现的产品问题。当前没有根因结论，也没有修复或性能收益回执。

后续定向调查的实际浏览器运行两次因审批等待超时而未执行；没有新的调查结果或通过结论，不重复发起相同的未执行调查来替代证据。

退出标准是得到稳定复现与明确调用路径后再实施对应修复，验证相关布局和交互；不能通过扩大日志过滤、忽略页面错误或删除断言来登记通过。浏览器 smoke 的 harness 修正及其重跑结果另行记录。

### P1-09：拒绝异步快照返回后的过期页面请求

日程和作者目录的 API 请求已检查取消信号与请求标识，但服务不可用后读取公共快照会再次让出执行。旧快照在切月、离页或新请求之后返回时，原实现仍会覆盖当前内容、分页或来源状态。两端现于快照读取后再次检查请求有效性；日程缓存写入后也检查再选择日期。作者目录将 live 卡片、游标和来源同步更新，再执行可选缓存写入，防止慢写入留下不完整分页状态。

同一规则覆盖保留的 `CommunityPage` 热门与搜索组件，以及 discussions store 的列表、详情和评论方法。当前 `/community` 首页加载 `JournalPage`，并未挂载 `CommunityPage`；其回归属于保留组件测试。`/schedule` 也加载 `JournalPage`，`SchedulePage` 经 `/schedule/:id` 挂载并执行 calendar 请求；本批日程回归验证该组件的请求逻辑，不覆盖 Journal 日历列表。讨论详情路由调用 store 的 detail 方法，列表仅由保留组件调用，评论 store 方法未接入当前 `DiscussionCommentList`，三者的验证范围分别登记。

定向验证中，两端日程各 25/25；作者相关 Main 16/16、Next 22/22；Community 组件各 18/18；discussions store 各 13/13。新增回归先在旧实现上复现，修复后通过。退出标准是这些回归和双端完整静态门禁通过、正常提交并推送 `main`，最终 SHA 的双端 CI 成功；实际结果见[快照竞态验证](validation.md#2026-12-07-异步公共快照请求竞态)。本项不登记全部异步竞态清零；播放器取消手势仍作为后续独立问题处理。

本批 Main full-v1 的 unit 超时保留为 failed，后六项未执行；正常权限下按原命令、断言与时限重跑的 Main full-v2，以及 Next full-v1，均合同与十条静态命令完整通过。Main 为 383 文件、3,418 passed / 1 skipped / 3,419 total，Next 为 377 文件、3,328 passed / 2 skipped / 3,330 total。16 份源码与测试哈希保持一致，文档后补检查单独登记；这些是前置 `e79fe1b2` 加工作区输入的本地验证。正常 hooks、提交推送与最终 SHA CI 以 `output/migration/snapshot-races/20261207/delivery-receipt.json` 的实际结果登记，不扩大为浏览器、性能或发布验收。

### P1-10：取消播放器接触不结算为点击

两应用 `useVideoGestures` 原先将 cancel 按 end 处理，第二次按下立即触发双击。新增每端 30 项受控回归在旧实现各 14 failed / 16 passed；修复后连同播放器既有 29 项，各 59/59。现在正常松开才结算，cancel / drag 切断双击关联，保留此前合法单击的计时，容器替换或卸载清全部待处理状态。

实际 Chromium run `ad202a6c-cd93-479f-b36e-d7e771358891` 两端各 5/5，使用各自本地 Vue / compiler 与真实播放器、原生媒体、全屏和可信 touch cancel。第二次松开在产品监听同栈调用原生全屏并实际成功；取消自身不播放或全屏，取消后一次合法点击及首次单击保留均通过。记录的 transformed 输入前后一致，自有浏览器、profile 与 fixture 正常收尾；首次沙箱启动失败保留。详见[取消手势验证](validation.md#2026-12-07-播放器取消手势)。

本批 Main full-v1 因新增中文代码注释失败，后续命令未执行；只修正对应注释语言后，串行 Main full-v2 与 Next full-v1 均合同和十项静态命令完整通过。Main 为 384 文件、3,448 passed / 1 skipped，Next 为 378 文件、3,358 passed / 2 skipped；27 项选定输入前后匹配，结果文档后补检查另记。原始失败保留，未拼接局部结果登记完整成功。

退出标准是取消与正常完成回归、双端完整静态门禁、正常提交推送和最终 SHA CI 通过。该浏览器夹具不覆盖完整产品页、Touch 回退兼容 mouse 序列、真机或性能比较；这些保持独立验证。本批实际门禁与交付结果按 `output/migration/video-gesture-cancel/20261207/delivery-receipt.json` 登记。下一轮继续设计布局基线和实际 Journal 搜索键盘流程，不重复将保留组件或隔离播放器结果当作完整入口验收。

### P1-11：搜索结果替换前交接焦点

真实 `/explore` 页头搜索重试会用 loading 内容替换聚焦按钮，旧版焦点因节点移除落到 `BODY`。两端 `useJournalDialogs` 在结果区域包含当前焦点时，先聚焦稳定搜索输入并禁止焦点滚动，再替换内容；用户已移到 Close 或其他区域时不抢焦点。请求 / 缓存 / 取消与 locale 语义保留，成功、错误和缓存结果均走同一交接。

初始单元 red 各 8 passed / 5 failed，最终各 14/14。Main full-v3 与 Next full-v2 的合同和十项静态命令通过，分别 3,455 passed / 1 skipped 与 3,365 passed / 2 skipped；Main full-v1/v2 与 Next full-v1 的十分钟超时保留。最终运行用本轮二十分钟命令环境，两端单元实际均在十分钟内完成；未改默认时限、断言或跳过，早期超时原因仍未确定。

完整应用 Chromium 对照每端 baseline 7 场景、5 处预期焦点失败，green 7 场景、88/88 断言通过；页面异常、未知 API、拦截错误及 harness error 均为 0。原生 Escape 清空 / 关闭顺序、baseline 记录失败后的显式点击恢复、合成 HTTP 失败及摄影版内联纹理拦截分别保留边界，详见[验证记录](validation.md#2026-12-07-journal-搜索结果替换的焦点交接)。本批不登记完整视觉、读屏器、移动端、其他浏览器或生产验收。

四份选定输入在 full 前后原始字节与 SHA-256 一致，不等于完整依赖闭包；文档后补检查独立登记。两端证据根均为各自 `output/migration/journal-search-focus/20261207/`，根目录保存浏览器对照、清理与最终交付回执。退出标准为正常 main 提交推送、最终 SHA 双端 CI 和本批可重建产物清理完成，实际结果以 `delivery-receipt.json` 登记。随后回到作者目录布局基线，不把本次焦点截图代替四主题 / 大字号 / 窄屏验收。

### P1-12：作者身份换行与摄影版窄屏列数

完整 `/authors` 旧版几何记录中，阅读版 12/12、摄影版 11/12 配置出现名字或账号裁切；摄影版 Fluent 在 320 宽仍为两列，单卡 136px，身份内容越出卡片。两端作者身份改为自然换行并允许长连续文本断行，摄影版 Fluent 两列特化只在 560 以上生效，保留两端卡片设计和简介摘要规则。

最终 Chromium run `green-2026-12-06T23-46-19-013Z` 使用完整 Vue / router / bootstrap / styles、公开合成作者 API 与 loopback Vite，两端各 12 组、144/144 断言，身份裁切、卡片越界、视口越界、页面错误和 Vite 错误均为 0。四主题分别覆盖 1365 标准字号、390 大字号与 320 大字号并原生 reduced motion；最终窄屏 Journal 运行状态为 reduced / auto。large 设置不等于全部旧字体都会放大，阅读版作者名字仍为 22px。

选定旧版基线 `baseline-2026-12-06T23-26-34-166Z` 每端 96/96 测量前置断言通过，但原浏览器关闭超时使整轮失败；后续 OS 独立核实已退出，未改写原结果。中间 green-v3 布局通过、动效夹具断言失败，修正 JSON 偏好写法后得到最终 green-v4。早期启动、导航和 watcher 失败均保留。既有 AuthorCard 单元各 3/3；完整门禁、提交归属和 CI 按[验证记录](validation.md#2026-12-07-作者目录身份文本与窄屏布局)及本批 `delivery-receipt.json` 逐项登记。

Main full-v1 的沙箱目录联接 / 配置路径失败保留，正常权限下两份独立重试 14/14。随后 Main full-v2 与 Next full-v1 均完整通过合同与十项静态命令，分别为 3,455 passed / 1 skipped 与 3,365 passed / 2 skipped；三份选定源码 full 前后哈希一致。两轮沿用本批显式二十分钟命令时限，Next unit 实际为 617865ms，超过默认十分钟；默认 runner 设置和产品断言未改，后补文档检查独立归属。

证据根为 `output/migration/authors-layout/20261207/`。清理已核实路径与在用状态，删除五轮 profile / 缓存及重复截图，保留完整 24 组布局基线、24 组最终 full-page 图、3 张人工查看的最终 viewport 和两轮失败各 2 张代表图；全部原始 JSON、harness 和源码快照保留。尚未覆盖搜索 compact 卡、对比度、读屏器、真机、其他浏览器或性能前后比较，固定底部导航的全部滚动可达性也未验收。后续从搜索布局与移动交互继续轮转，退出标准仍含正常 main 提交推送、最终 SHA 双端 CI 和构建缓存清理。

### P1-13：搜索框只导航当前可见选项

完整 `/search` 基线复现两端方向键选中隐藏历史、覆盖正在输入的搜索词，并在 Enter 后提交错误关键词；空输入 Up 会选择未展示的第八条历史并令列表消失。两端统一以实际可见历史或候选项计算高亮与确认，方向键保留输入，Enter 确认选中项；补充 combobox / listbox / option 关联、独立实例 ID、loading / 清空重置和输入法组合键保护。

同组初始单元 red 各 6 passed / 9 failed / 15 total；修复后 15/15，补充历史确认、多实例 ID 和旧式 IME 三项后各 18/18。完整应用 24 组涵盖长查询、帖子 / 作者筛选、compact 作者身份、四主题、三种视口字号及 reduced motion，最终每端 168/168，页面异常、未知 API、拦截 / harness / Vite error 与横向几何问题均为 0。人工仅查看三张最终代表图；列表项文本继续保留原有省略显示，未验收对比度、读屏器、全部固定导航遮挡、真机或生产。

原始 compact username 读取失败、匿名 bootstrap 被拒 POST 的过严夹具断言、Escape leave transition 等待不足分别保留，未改记旧报告为成功。修复后的浏览器 harness v3/v4 仅校准夹具归属或等待条件，仍阻断全部真实写请求，最终关闭断言保持。详情见[搜索框验证](validation.md#2026-12-07-搜索框可见选项键盘导航)，证据根为 `output/migration/search-interaction/20261207/`。

四轮浏览器临时 profile / Vite 缓存清理 132986369 逻辑 bytes，另删 92 张重复截图、8795180 bytes；保留完整选定基线、最终图及两轮失败各两张代表图，共 148 张，原始 JSON / harness / 快照保留。两端完整门禁、12 项选定输入的起止及提交 blob 对账、正常 hooks、最终 main SHA 双端 CI 和构建缓存收尾以本批 `delivery-receipt.json` 实际结果登记。选定输入不等于完整依赖闭包，文档独立检查不追溯回填 full。

本轮先关闭当前可复现的搜索交互问题；随后转入 [P2-02](#p2-02在当前包体上限内建立可比较的性能基线)。只读复核确认现有循环每端可采 18 项，但仍需补原始指标持久化、中位数与范围、输入归属、固定内容及媒体资源有效性和自有进程退出核验，再串行采集两端共 36 样本，不能以仅打印的舍入数值或清理 helper 返回当作完整基线。实际移动菜单、图片弹窗、读屏器、对比度、全部底部导航可达性及搜索框 loading / 空候选项时的组合框关联继续开放，不用本次键盘或几何结果替代。

### P1-14：Journal 身份跟随真实匹配记录

真实 router 默认接受大小写和尾斜杠，但四个 Journal 组件按精确 path 识别页面。`/Schedule/` 等 URL 原先会显示首页或错误 chrome，收藏变体还会误显示账户导航；大写 profile 漏账户区，未知 profile 前缀又被误计入。两应用改用 route name 和 matched 父记录，账户 RouterLink 采用精确激活标记。保留原 DEV 参数和 Next 作者桌面 / 额外菜单差异，不修改 matcher、鉴权、URL 或滚动规则。

根应用真实 red 为 45 failed / 40 passed，Next 为 37 failed / 58 passed；初次 focused green 分别为 145 passed / 1 skipped 与 148 passed / 2 skipped。公开完整 dev 页面共 16/16 场景通过，实际 1366 / 390 CSS 像素视口覆盖日程、社区、探索，另验证菜单键盘打开与 Next 作者导航。后端未启动，作者使用既有回退，仅验导航；受保护路径的测试复用真实 records 但不继承 auth guards，不能登记为登录验收。原浏览器异步等待 / 视口问题、根完整门禁的测试类型与 lint 失败保持原状态。

沙箱内两端 full 各有 17 项清理 / 配置隔离测试失败，修改后路由测试通过，原失败保留；获准在沙箱外按相同输入与时限重跑后，根 `main-full-v4` 与 Next `next-full-v2` 的合同及十条静态命令均通过。两端分别 3,645 passed / 1 skipped 与 3,557 passed / 2 skipped，构建、安全与原包体预算通过；完整分母、实际时长及后补文档边界见验证记录。

最终源码完整门禁、正常 hooks、拆分提交、推送与最终 SHA 双应用 CI 以 `output/validation/20261207-journal-route-identity/delivery-receipt.json` 登记，详见[路由身份验证](validation.md#2026-12-07-journal-路由身份)。本批关闭已复现的身份缺陷；schedule detail、完整鉴权、读屏器与实际设备继续开放。交付后按轮转回到设计布局响应式，优先检查固定底部导航的内容可达性。

### P1-15：联系表单焦点避开固定底栏

主应用完整联系页的稳定基线共 22 个状态，其中 4 个控件本体及焦点轮廓被固定底栏遮挡，另有 2 个状态下方裁切。390 宽度下主题输入框被遮约 9.61px，320 宽度下称呼输入框被遮约 34.16px；命中测试确认点击位置属于底栏。根应用在原 800px 边界内为文档设置 `7rem + safe-area` 的底部滚动留白。Next 保留原有 59rem 断点、6rem 留白及产品布局差异。

单独增加文档留白仍不能保证多行输入框完整显示：800px 边界的浏览器原生聚焦只滚到 caret，Next 390px 也有同类问题。两端因此为联系页 textarea 增加 0.5rem 滚动边距，在可见焦点出现后的下一帧以 nearest / instant 显示整个控件，并在执行前复核连接、当前焦点及可见焦点。该判断依据浏览器可见焦点状态，输入设备类型不作为过滤条件；触摸行为未验收。

完整 dev 页面的核心矩阵为两端各四主题 × 两字号 × 两手机视口，每配置 6 次正向、5 次反向原生 Tab。最终按相同选定产品输入独立聚合核心 352 项、断点与显式减少动画 88 项，共 40 配置、440/440 状态通过。每状态断言实际视口、应用身份、焦点轮廓、底栏遮挡、上下裁切、横向溢出及滚动稳定；不是对原失败整轮改记成功。原视口取整、热更新及脚本等待失败继续保留，详见[联系页验证](validation.md#2026-12-07-联系表单焦点与固定底栏)。

两端完整 `prepush-full` v1 的 jsdom 集成路径缺少 `scrollIntoView`，产生未处理异常，原失败保留。仅在真实联系页语言切换 spec 补齐可恢复的 API mock 后，v2 两端合同与各十条静态命令通过，分别 3,648 passed / 1 skipped 与 3,560 passed / 2 skipped。两轮均显式采用逐命令二十分钟，单元超过默认十分钟；不记为默认时限内通过。后续鼠标 / footer 补充检查在点击拦截及重载超时后保持 failed，不计入 440 项聚合。正常 hooks、拆分提交、远端最终 SHA CI 与清理按 `output/validation/20261207-contact-dock/delivery-receipt.json` 登记。本批没有外观截图验收，非零 safe-area、软键盘、触摸、读屏器、其他浏览器及生产环境仍开放。交付准备阶段两端各自重新执行 `bun audit --json`，均返回 `{}` / exit 0；下一轮回到最久未覆盖的架构领域，新公告如确认影响当前版本则优先处理。

### P1-16：活动快看进入站内日程详情

Journal 活动原先只打开快看，快看中的“查看详情”实际指向活动外链；没有外链的活动缺少详情入口。两端保留快看，新增指向命名路由 `schedule-detail` 的真实站内链接，原外链明确标为“活动页面”。普通点击采用 SPA 导航，修饰键、中键和已取消的点击保留原生语义；语言切换更新文案而不替换链接。成功切页由既有 Shell 关闭对话框，导航被取消时保留快看及焦点。

旧实现上新增语言与链接回归两端各 10 failed / 10 passed；修复后该组与返回状态测试各 24/24，真实 Shell / 页面集成各 1/1，覆盖先取消导航再成功进入详情、独立详情 API 标题及返回来源日。完整 dev 浏览器核验两端 Tab / Enter、筛选参数保留、来源日返回和 390 × 844 快看无横向溢出；主端 Ctrl 新标签及 Next History API / reload 的实际范围与历史失败见[活动详情验证](validation.md#2026-12-08-p1-16-活动快看与站内详情)。主端浅色、Next 深色四张截图均已查看，不扩展为四主题、对比度、读屏器、真机或生产验收。

两端 `prepush-full` 合同与十条静态命令全部通过，主端 391 文件、3,662 passed / 1 skipped，Next 385 文件、3,574 passed / 2 skipped；单元命令 640,266 / 642,079ms，超过默认十分钟，使用本轮显式 1,200,000ms 时限，原有断言及预算不变。20 份选定输入在完整门禁前后哈希一致，不代表完整依赖闭包。正常 hooks、逻辑提交、最终 SHA 双端 CI 与清理以 `output/validation/20261208-journal-event-detail/delivery-receipt.json` 登记。本批交付后回到设计布局，优先实测 Next 快看“已提醒”状态的文本对比度；非零 safe-area、实际移动菜单和已打开图片弹窗继续作为待验证项。

本批已正常推送至 `94048f5d`，[CI 47883615659](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47883615659) 对应最终 SHA 的两应用冻结安装、独立 audit 与完整静态门禁全部成功；验收服务和浏览器已关闭，闲置构建、Vite 与类型增量缓存清理已登记，原始证据和失败保留。

### P1-17：活动提醒选中态使用主题文字配色

Next 活动快看“已记下”按钮使用 `var(--ink)` 背景，却被 `.site-body.next-body` 的固定深绿色文字覆盖。完整本地应用以合成只读活动复现：四主题浅色选中态对比度为 1.01–1.18:1，12.8px、600 字重普通文字未达到 4.5:1。根应用记录 16 项对照，其中 14 项符合不透明合成规则并通过，另 2 项受过渡 opacity 影响而不计入验收。仅删除 Next 的三行固定色覆盖，让选中态恢复既有 `var(--paper)`，背景及提醒行为不变；动态详情收藏按钮继续使用专用的 `accent / on-accent` 配色。

修复后四主题 × 明暗 × 未选中 / 已选中共 16 项实际计算颜色均为 12.85–18.10:1，逐项核实背景不透明、没有背景图，以及祖先 opacity / filter / blend 不改变合成结果。键盘使用原生 Enter 切换，未以 CSS 源字符串断言代替级联结果。进一步交互、截图、门禁、正常 hooks、最终 SHA 双端 CI 与清理见[本批验证](validation.md#2026-12-08-p1-17-活动提醒选中态对比度)和唯一 `output/validation/20261208-reminder-contrast/delivery-receipt.json`；浏览器工具失败单独保留，不计为产品通过。下一轮转入实际移动菜单与已打开图片弹窗的交互核验。

Next 完整门禁 v1 的 17 项沙箱执行失败保留；正常本机权限下同输入、原样重跑的 v2 合同与十条静态命令全部通过，385 文件、3,574 passed / 2 skipped。十一份选定输入前后一致；根应用未改动，复用上一批完整本地基线。正常 hooks、最终 SHA 的双端 CI 与清理按本批回执分别登记，不以本地 Next 结果代替双端远端核验。

### P1-18：画廊尊重修饰键与已取消事件

两端完整 dev 应用均以原生按键复现：Shift+左键仍换图，目标按钮先取消的右键仍换图并重新设置焦点。仅为各自真实画廊的 document 监听器增加 `defaultPrevented` 和四修饰键检查，保留普通翻图、循环、焦点与布局差异。定向 red 各 20 passed / 9 failed，修复后各 29/29；八个修饰键组合、上游取消、关闭 / 替换边界及普通双向环绕均覆盖。

实际 Chromium 下两端修复后各 12 项通过，包含图片与缩略图状态、Tab / Shift+Tab、缩略图 Enter、Escape 和页面入口焦点恢复；两张焦点截图已查看。390 × 844 菜单对照为摄影版五项、阅读版四项通过，但阅读版当前页目录链接的 Enter 激活会让焦点落到 body，已作为下一批独立缺陷保留。完整门禁、正常 hooks、最终 SHA 双端 CI 与清理按唯一 `output/validation/20261208-gallery-keyboard/delivery-receipt.json` 登记，详见[本批验证](validation.md#2026-12-08-p1-18-画廊方向键事件边界)。本批不包含真实账号、生产、读屏器、真机或其他浏览器验收。

### P1-19：移动目录链接关闭后恢复入口焦点

阅读版当前页目录链接经 Enter 激活后直接关闭菜单，焦点随链接移除落到 body；跨页与账号链接也经过同样的独立 handler。复用已有 `closeMenu(true)` 并接入两个 RouterLink，立即恢复目录入口，保留菜单外焦点行为。真实 Shell / RouterLink 定向 red 为 46 passed / 3 failed，green 为 49/49，同时验证同页不重复更新 runtime、跨页真实导航且仅更新一次。390 × 844 原生浏览器十项行为通过；截图两次超时仅记录工具限制，不声称视觉验收。

摄影版独立导航未改，复用 P1-18 完整本地基线；阅读版完整门禁、最终 SHA 双应用 CI、正常 hooks 与清理均按唯一 `output/validation/20261208-directory-focus/delivery-receipt.json` 登记。只读本机夹具因 exec stdin 关闭而核实 PID 后停止，请求退出报告不可得；原始失败和限制保留，详见[本批验证](validation.md#2026-12-08-p1-19-移动目录链接焦点恢复)。下一领域回到性能测量，不以本批焦点修复推断速度收益。

### P1-20：首次安装后缓存真实启动资源

两端生产 `/explore` 首次在线成功并自然激活 SW 后，原缓存仅六项，首次断网重开时入口 JS/CSS 503，Vue 未挂载而显示既有离线恢复。构建改为从明确八个 manifest 根收集静态依赖与 CSS，生成并注入同一必需清单，不跟随整个动态图。候选阅读 / 摄影版分别 83 / 82 项、1,279,575 / 1,282,241 raw bytes；逐项缓存哈希与本次构建一致。

第一候选还复现延迟 chunk 失败导致自动刷新，离线重载保护修复后两端首次离线 Document 各一次、所有请求到的启动资源均 SW 200，实际中文 Browse 连续前台 30 秒保持同一文档。帖子数据未补存，正常错误与重试保持可用，延迟模块原始失败保留。两端守卫 16/16、产物 8/8，正式 SW harness 各 12/12；本地 full 单元受沙箱 junction 和配置发现失败阻断，原记录不标通过。三份失败文件在获准环境两端各 42/42，剩余七条独立检查各 7/7，audit 均 exit 0、`{}`；整轮审批超时没有启动命令。正常 hooks 与最终远端 CI 以 `output/validation/20261208-first-offline/delivery-receipt.json` 为准。具体对照、候选、失败和边界见[首次离线验证](validation.md#2026-12-08-首次安装后的离线启动)。下一领域回到安全依赖，完整离线内容、其他路由 / 语言、真机与生产继续开放。

### P1-21：评论区认证后返回来源详情

游客从帖子或讨论评论框进入登录 / 注册时，两端原先均只导航到裸路径；普通成功响应没有 `return_to` 时，登录后回到首页。登录、注册页实际底部的互切链接也会再次丢失来源。两端评论入口现在按点击时的 `route.fullPath` 携带 `redirect`，认证页底部链接复用已规范化的返回目标。普通邮箱注册仍先进入登录页，之后返回详情；没有来源时保留原目标，产品样式和会话处理不变。

生产路由、真实认证 store / 页面和真实评论组件的合成旅程在原实现两端各 6 failed / 9 passed；候选连同组件回归各 32/32。覆盖查询值、锚点、登录 / 注册底部互切、发码与普通注册后登录、内存路由历史返回，以及点击时读取最新来源。URL 空格允许路由既有 `%20` 到 `+` 的等价规范化；原夹具和首次候选失败保留。完整门禁、正常 hooks、最终 SHA 双端 CI 和清理以 `output/validation/20261208-comment-auth-return/delivery-receipt.json` 为准；不扩展为真实邮件、外部认证、浏览器或生产验收。

### P1-22：公共快照按原始时间到期

两端热内存原先绕过 caller TTL，IDB 记录在默认七天到期前 1ms 提升后仍能被读取；短 TTL 的 IDB miss 还会删除其他默认读取仍接受的共享记录。真实 red 为阅读版 7 failed / 10 passed、摄影版 6 failed / 6 passed。最小修复统一按原 `cached_at` 与 `age >= ttl` 拒绝返回，短 TTL miss 保留共享记录；等待 IDB 时优先采用同键仍驻留的新写入，保留七天 / 五分钟、克隆、显式删除和容量契约。阅读版快照及消费者 21/21，摄影版补齐并发 / 五分钟重载后 18/18，定向 lint 与格式通过。未声称跨 tab、并发删除或淘汰后的一致性保证。

同轮完整生产首页基线已完成两端“在线读过→源站停止后刷新→原页面重试恢复”：Vue 与 posts 由 SW 恢复，日程 / 讨论旧条目清空并提示失败；恢复源站后一次真实重试恢复三日程、四讨论。完整已读内容离线仍有缺口，先明确匿名请求与内容契约，再决定缓存范围，不把 `skipAuth` 当作去 Cookie。原始脚本与环境失败、选定输入、后续完整门禁、正常提交 / 推送、准确 SHA CI 和清理由唯一 `output/validation/20261208-journal-offline/delivery-receipt.json` 登记，详见[验证记录](validation.md#2026-12-08-公共快照有效期与首页离线恢复)。下一轮转向依赖与资源效率，离线扩展保持开放且不以静态门禁替代真实 API 或发布验收。

## P2：维护成本、包体与依赖兼容性

### P2-01：按已有复杂度预算拆分有明确边界的模块

[`complexity-budget.json`](../../scripts/config/complexity-budget.json) 已登记 `HomePage.vue`、`PostDetailPage.vue`、`SchedulePage.vue` 等大文件，其中部分标记为待拆分。优先提取请求生命周期、纯视图模型或可独立使用的交互控制，保持当前页面行为。

每次仅选择一个有现有调用关系的边界，保留对应路由、交互与取消回归。退出标准是目标文件的实测行数下降、对应 `maxLines` 同步收紧、复杂度检查通过，且不新增超过软限制 1,000 行的提取文件；不能只移动代码后提高预算。逐步消除登记例外，不要求一次重写整页。

2026-12-08 将日程详情请求、controller identity / 取消、快照恢复、同 id 重试与返回导航一起提取到两端各自的 `views/schedule/useScheduleRouteDetail.ts`。`connectRoute()` 在原 watcher 位置调用，保留 metadata、calendar query 恢复与 calendar 请求的注册顺序；页面继续拥有日历、日期选择、滚动 DOM、元数据、分享和展示。两页均从 1,508 降至 1,394 行，新模块各 172 行，预算同步收紧，软线例外与后续 calendar 编排任务保留。新增七项行为回归与补强的 404 断言在 Next 原实现及提取后均通过；主端包含 Journal 导航等七文件定向验证 83/83。完整门禁、正常 hooks、最终 SHA 双端 CI 与清理以 `output/validation/20261208-schedule-route-detail/delivery-receipt.json` 为准；没有浏览器、生产或性能收益测量。

2026-12-07 选择 PostCard 的响应式展示边界：两端分别将作者、标题、摘要、标签、平台映射与无障碍卡片名称提取到本地 `post-card/usePostCardPresentation.ts`。完整 props 对象留在 computed 读取路径，翻译仍在 computed 内求值；主端继续将空值归一化为 null，Next 继续将可选值直接传给纯模型。媒体选择、比例缓存、发布时间、路由以及两端布局未合并。按现有检查器口径，组件由 1,023 / 1,057 降至 952 / 990 行，新模块为 99 / 100 行；两处 PostCard 例外已删除，其余上限不变。三条可观察组件回归在提取前后均通过：主端 20/20、Next 19/19，覆盖 props 更新、摘要开关和真实 i18n 的无障碍名称更新。两端 `prepush-full` 合同与十项静态命令均通过，主端 390 文件、3,651 passed / 1 skipped，Next 384 文件、3,563 passed / 2 skipped；单测命令分别为 584,929 / 583,324ms，每条命令显式超时上限 1,200,000ms，runner 默认值未变。完整门禁未运行浏览器、受控站点或生产阶段；正常 hooks、最终 SHA 双端 CI 与清理按 `output/validation/20261207-post-card-presentation/delivery-receipt.json` 最终登记。本次没有性能收益测量，也不声称 P2-01 整项完成。交付后轮转回功能领域，先核实 Journal 活动打开事件对话框与独立 `/schedule/:id` 详情页的交互意图和正向集成路径。

本轮以 `43801e47` 十文件提交推进详情文档纯格式化边界：两应用各原样提取八函数到本地 `detailDocumentFormatting.ts`，resolver 由 1,272 / 1,292 降至 1,199 / 1,219 行，各减少 73 行，对应预算收紧。身份核对、独立静态审查、两端各 43 项定向测试及类型 / ESLint / 格式 / 复杂度检查通过；两端提交 hook 通过，30 份选定输入的提交后 blob 对账通过。fixture 集成测试局部超时另以 `3d100377` 两文件提交，两端各 38 项 focused 通过。完整验证按[验证记录](validation.md)分别归因：root 使用原 fixture 输入 full 加新 fixture focused，Next 新输入 full 全部通过；历史失败及后续未执行阶段保留。以上提交已随 `10663d73` 推送 `main`，该 SHA 的两端完整 CI 成功；不登记 P2-01 整项完成或性能收益，resolver 软线例外继续保留。

详情标签查表已独立修复为 `50c34b49`：真实 red 确认 `constructor`（含空白及混合大小写）和 `__proto__` 将继承函数 / 对象带入标签，置顶讨论进一步退回 HTTP 200 的通用详情文档。两端各在三个查表点增加 `Object.hasOwn`，保留已知、普通未知与空标签语义，代码与回归共四文件。red 两端各 8 failed / 8 passed；修复后各 51 / 51 focused 通过，覆盖真实文档及序列化 JSON-LD。root 本轮 full 通过 372 文件、3,167 passed / 1 skipped / 3,168 total；Next 通过 367 文件、3,105 passed / 2 skipped / 3,107 total；两端 contract、十项静态命令与预算均通过。前置 `e2ffdbff` 加四个 dirty 文件的 30 份选定输入前后核对一致，提交后快照 / 工作区 / blob 对账通过，提交 hook 通过。正常推送以 `10663d73` 到达 `origin/main`，两端推送 hook 均通过；该 SHA 的 CI [47539207440](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47539207440) 双应用冻结安装、独立 audit 与完整静态门禁成功。证据见 `output/migration/detail-label-lookup/` 及[验证记录](validation.md)，不扩大为 P2-01 整项完成或产品性能收益。

API 错误消息映射已完成两端真实 handler red / green：各一份物理 spec、9 total，red 为 7 passed / 2 failed，green 为 9 passed；`__proto__` 与带空白 / 混合大小写的 `constructor` 原先误读继承值，跳过标准文案回退，status 保持 400。两端各仅将 exact lookup 改为 `Object.hasOwn`，代码与回归共四文件。root preliminary full v1 的 unit 有 12 项失败，后六条静态命令未执行，11 项配置归属断言的根因未确立；获准重跑的 v2 合同与十条静态命令通过，372 文件、3,171 passed / 1 skipped / 3,172 total。Next preliminary full v1 合同与十条静态命令通过，367 文件、3,109 passed / 2 skipped / 3,111 total；两端预算均通过。full 使用前置 `10663d73`、三份 staged 文档与四份 unstaged 源码/spec 的 preliminary 窗口，45 份选定输入及记录的 Git 窗口前后一致，不等于完整依赖闭包或提交归属。本轮文档在 full 之后追加，另做格式与文本审计。证据见 `output/migration/error-message-lookup/` 与[验证记录](validation.md)，不扩大为真实 i18n、完整客户端、status 0 或 UI 复现。

### P2-02：在当前包体上限内建立可比较的性能基线

现有 [`bundle-budget.json`](../../scripts/config/bundle-budget.json) 的上限如下，优化时不为通过检查而放宽：

| 指标           |           上限 |
| -------------- | -------------: |
| 全部 JS        | 1,955,000 字节 |
| 全部 CSS       |   956,000 字节 |
| 全部图片       | 2,953,128 字节 |
| 最大 JS chunk  |   255,923 字节 |
| 最大 CSS chunk |   384,000 字节 |
| 首页初始资源数 |              8 |

每次正常生产构建后运行 `bun run check:bundle-budget`，记录实际大小与剩余空间。布局、懒加载或媒体策略改动需要性能证据时，使用既有 `bun run test:perf --baseline`：首页、探索、搜索三个页面，桌面与移动预设各采样三次，记录 FCP、LCP 和传输字节的中位数与范围。

退出标准是预算检查通过，并且目标页面实际内容被验证。只有同一机器、浏览器、固定数据和缓存条件的前后样本才进行性能比较；合成数据与移动模拟不代表真实 API、手机或生产体验。没有前后样本的改动只能报告包体或行为结果。

2026-12-07 已补齐持久化与有效性：每次先保存完整原始 LHR，再检查 URL、页面归属、固定帖子集合、当前封面和视口内主媒体，以及必需资源 / API 的完成状态；失败记录与局部样本保留，不能拼接运行。采样前后保存选定源 / 配置及构建文件哈希，运行时关闭和自有目录清理均须通过才记为 `complete`。普通 HTML / JSON 审计与显式 live 模式保持原有入口，baseline 不接受 live。

两应用在同一机器串行完成三页面 × 两设备 × 三轮，各 18 个有效样本。阅读版 `.lighthouse/fixtures/baseline-1SuwHP/baseline.json` 与摄影版 `apps/next/.lighthouse/fixtures/baseline-Y3RBnM/baseline.json` 保留原始精度、实际 profile、输入归属和统计；归属为 `64befdb3355b1bc738da2a5d59811bc9928bf64b` 加已记录工作区修改，选定哈希不是完整依赖闭包。两端分别有 1,189 / 1,169 项选定输入、364 / 357 项构建文件前后一致，四个临时目录均清理成功。完整数值及测试边界见[本轮验证](validation.md#2026-12-07-两应用持久化性能基线)，门禁、正常提交推送与最终双端 CI 见 `output/migration/performance-baseline/20261207/delivery-receipt.json`。

摄影首页后续诊断确认真实 LCP 为 `img.idol-photo-field`。仅提高优先级的候选未确立收益且清理失败，已撤回并保留原始失败。采用的最小产品改动是空图库跳过观察器、监听和字体 Promise 初始化，异步内容与图库重建由原 watcher 接续；定向 red / green 为 2 failed / 5 passed → 7/7。完整候选 `baseline-hJ7D9k` 为 18/18、输入稳定、停机与清理成功，模拟首页移动 LCP 中位数 5,161.584 → 5,011.135 ms，桌面 1,166.307 → 1,180.456 ms。早期字体布局转到指示器测量，不能按原栈减少的耗时宣称收益；采用依据是减少空图库初始化开销。两端清理工具同时修复真实 Windows 占用和检查中文件消失的有限重试，各 28/28，身份 / 链接边界保持；首次候选的 `ENOENT` 失败记录保留。完整前后范围、归属及限制见[首页 LCP 定位](validation.md#2026-12-07-摄影首页的-lcp-定位)，门禁与交付见 `output/migration/performance-discovery/20261207/delivery-receipt.json`。

2026-12-08 两端 Explore 实际 LCP 均定位到首帖图片，原 lazy 请求位于布局及交集计算后。采用 eager-only、fetch priority 保持 auto，不提升文字首帖后的第二图；阅读收藏和摄影首页 / 收藏 / 索引行保留原策略。各端对照与候选均 18/18，输入与构建稳定、运行时停止及清理通过；移动模拟 Explore LCP 中位数分别 5,567.898 → 5,471.239ms、5,112.621 → 5,079.577ms。桌面范围重叠，摄影首页桌面有效 1,535ms 样本及中位数增加 33.086ms 保留，未建立稳定收益或所有页面无回退结论。完整数值、选定输入归属和顺序采样限制见[Explore 验证](validation.md#2026-12-08-explore-首图加载与-lcp)；本地完整门禁、文档检查、正常 hooks、main 提交推送、最终双端 CI 和清理以 `output/validation/20261208-explore-lcp/delivery-receipt.json` 为准。下一领域验证完整应用离线重开，之后再查路由 / 数据发现和呈现时序。不同产品布局继续分别测量，移动模拟不代表真实手机；必要基线与原始失败证据保留，不随构建缓存删除。

2026-12-08 后续 Home 模块拆分实验未采用。两端各有完整对照与候选 18/18，共 72 个有效冷导航样本；同端 profile / attribution 相同，运行内输入和构建稳定。Explore 分别少传 26,131 / 12,525 B，但阅读首页桌面模拟 LCP 从 181.299 增至 1,113.761ms，摄影首页移动从 4,921.099 增至 5,227.942ms，范围均分离；摄影首页桌面中位数也增加，范围重叠。六份实验文件已撤回，预算与现有产品保持原值，原始失败、完整记录与可复现补丁由 `output/validation/20261208-home-module-loading/delivery-receipt.json` 索引。详见[实验验证](validation.md#2026-12-08-首页模块拆分实验未采用)。下一性能轮转先确认实际 LCP 元素，再决定是否值得调查模块并行发现；不根据主图 observation 推断节点身份，不追加未经测量的预取机制。本轮回到可靠性 / 离线，完整 UI 的已缓存内容恢复和延迟模块恢复仍待验证。

### P2-03：依赖升级通过兼容门禁后再采用

2026-12-04 已有较新的栈与依赖安全更新，后续从公告、安全修复、项目所需能力或已证实的兼容问题选择升级。核对官方发布、peer 与引擎约束，使用正常安装与锁文件解析，不执行无差别全树 `--latest`。

2026-12-07 两端将 tinyexec 1.3.1 精确 override 到首个修复版 1.4.0，保留 lint-staged / Vitest 版本。真实子进程逐字节输出稳定复现旧解码损坏，更新后两端各 1/1 通过；合成仓库正常 hooks 不再把静止中文文档纳入提交。冻结安装、独立 audit、格式、严格 lint 和完整测试项目类型检查通过。完整门禁、正常 main 提交推送、最终双端 CI 与临时产物清理见 `output/migration/lint-staged-utf8/20261207/delivery-receipt.json`，不以定向检查代替完整交付。

2026-12-08 两端继续将 lint-staged 17.6.0 升至 17.7.0，修复任务增删行后未暂存草稿恢复位置错误，以及三方恢复连带暂存。独立 Git fixture 的正式旧版回归各 3 failed / 0 passed；新版连同既有 UTF-8 回归各 4/4，换行案例实际进入三方恢复并明确断言 index 不含草稿。tinyexec 仍固定 1.4.0，仅必要 string-argv 更新为 0.4.0；双端冻结安装 no changes、audit 均 `{}`。完整范围见[验证记录](validation.md#2026-12-08-lint-staged-部分暂存恢复)，完整门禁、正常 hooks、准确 SHA 双端 CI 与清理由 `output/validation/20261208-lint-staged-restore/delivery-receipt.json` 登记；stdin 文件清单改进不计为实测性能收益。

退出标准包括冻结安装、声明与安装版本一致、`bun audit`、完整 `prepush-full`，以及升级影响到的真实构建或运行路径验证。Vue 与 compiler-sfc、Vitest 与覆盖率插件保持配对；TypeScript JavaScript API 与原生 CLI 的现有兼容安排须在工具链真正支持后再调整。移除 override 之前，验证父依赖已经接受修复版本，不能只删除配置。

配置修复 `16d4b779` 的两应用 CI 因 [GHSA-786j-gfwp-vhm5](https://github.com/intlify/vue-i18n/security/advisories/GHSA-786j-gfwp-vhm5) 阻断：vue-i18n、@intlify/core-base、@intlify/shared 11.4.19 的三条 moderate 包记录对应同一公告，v11 影响范围为 `>=11.1.10 <11.4.22`。两应用以 exact pin 升至最低修复版 11.4.22，同步更新四个 intlify 包，提交为 `58d15c72`。更新后的独立 audit 均 `{}` / exit 0，冻结安装和两应用 v3 完整本地门禁均通过。

锁文件删除旧嵌套 source-map 记录；活动解析确认 message-compiler 复用各自应用顶层传递依赖 source-map-js 1.3.0，Next 旧嵌套 1.2.2 已可逆隔离并独立复核。没有新增 source-map 直接依赖或放宽 override，冻结安装本身不能单独证明活动残留消失。细节见验证记录及 `output/migration/ci-tsconfig-isolation/i18n-dependency-review.md`。

Next 继续使用 Vue / compiler-sfc `3.6.0-rc.18`，根应用仍为 `3.5.47`，本次未更改配对。vue-i18n 官方 peer `^3.0.0` 在默认 semver 下不包含 Next 预发布版本，不能表述为严格匹配；安装、解析和 audit 也不替代运行兼容性验证。当前两应用 Functions 修复后的完整本地门禁已通过并推送 `6df64f38`，新远端 CI 双应用完整静态门禁成功；旧远端 Next 配置失败保留，新静态结果不扩大为 RC 运行兼容验收。

2026-12-08 复核确认官方稳定 / RC 标签仍为 `3.5.47` / `3.6.0-rc.18`。八个选定包的 manifest、lock 与安装版本一致，活动 Vue 编译器与运行时配对；摄影版 Pinia `^3.5.11`、motion-v `>=3.0.0` 与 i18n 一样默认排除 RC，Router 和 Vite 插件已显式纳入。较新 i18n / motion-v 仍不能消除这些 peer 边界，未复现对应运行问题，保留精确配对。完整范围、官方来源与嵌套工具包解析见[技术栈记录](stack-policy.md#2026-12-08--vue-预发布-peer-复核)；复用相同锁的前一批独立 audit `{}` / exit 0，最终文档提交的正常 hooks 与双端 CI 以 `output/validation/20261208-rc-peer-review/delivery-receipt.json` 为准。下一领域回到日程页剩余 detail / API 编排拆分。

### P2-04：明确构建元数据的进程选项与目录来源

两应用构建 Git 查询已归入各自本地 helper，使用参数数组、解析后的应用目录、逐查询 2 秒 timeout 与 16 KiB maxBuffer；Vite 从配置文件目录传入 `CONFIG_ROOT`。build hash / SW version 原有成功、空串、失败回退及包文件错误语义保留。两端旧实现 focused red 各 12 passed / 3 failed，修复后五文件 regression 各 72/72；Node 配置类型检查通过。Vitest 类型项目仍失败，剔除实现前缺 helper 的瞬时诊断后，main 418 / Next 388 个既有诊断块完整一致，没有新增。仓库外 cwd 的真实配置探针两端通过，仅证明元数据目录接线。

本地 main full v1 在逐命令 20 分钟处超时，v2 唯一失败为既有 `dev-server-guard` 完整配置加载超过独立 30 秒；两轮均 failed，unit 后六条命令未执行。Next full v1 合同与十条静态命令全部通过，371 文件、3,174 passed / 2 skipped / 3,176 total。34 项选定输入前后一致，不是完整依赖闭包。保留 main 失败，不为交付修改 loader、断言或时限；最终提交 SHA 的双应用完整 CI 成功后才接受本轮完整静态验证。详见[本轮验证](validation.md#2026-12-06-构建-git-元数据的执行边界与目录来源)。

源码 `800efd2a`、文档 `ecdb2406` 与仅统一两端测试注释语言的 `dadfffeb` 已正常推送至 main。首次 push 被中文注释 lint 阻断，保留 exit 1；修订后正常 hooks 与 push 均通过，交付时本地、tracking 与独立远端 main 一致且工作区干净。最终 SHA `dadfffeb31056ae521735df9a0a12f8a63aa7a4e` 的 [CI 47597599129](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47597599129) 双应用冻结安装、独立 audit 与完整 `prepush-full` 成功，P2-04 的实施与静态交付完成。实际回执位于 `output/migration/build-git-metadata/delivery-v2/delivery-receipt.json`。本地混合结果、首次 push 失败与 CI 分别登记；逐查询 timeout 不是绝对墙钟保证，mock 不代替原生 OS 超时验证，历史配置加载超时根因、整个 Vite build 与 cwd 独立及产品性能收益仍没有结论。

### P2-05：按场景消除测试夹具类型债务

完整 `tsconfig.vitest.json` 的既有诊断按独立场景逐步处理。每轮使用真实领域类型、Vue ref 与组件公开类型修正夹具，保留有效行为断言及防御性坏输入；已失效的接口用例按当前公开 API 迁移并记录调整。不放宽严格选项、不排除测试，也不通过新增忽略指令登记通过。

2026-12-06 首轮覆盖两应用各六份搜索与评论 spec：默认搜索状态工厂消除循环推导，状态 mock 直接使用真实 ref；评论夹具补齐领域字段，Textarea stub 使用 `defineComponent`，可选挂载参数按条件传入。刻意畸形的后端输入仍保留原值，仅在对应测试边界断言类型。两端各 67/67 项通过、无跳过，相关 ESLint 零警告与格式检查通过。完整测试项目仍失败：main 从 288 降至 262 条，Next 从 256 降至 230 条；按文件、错误代码和完整消息忽略行列位移后，每端消除 26 条、无新增，选定六份 spec 无剩余诊断。证据与中间检查见[验证记录](validation.md#2026-12-06-搜索与评论测试夹具类型修复)及 `output/migration/vitest-type-debt/20261206-v1/`，Next 的独立回执位于自身 `output/`。

首轮三笔提交已推送至 `add7f485f5280dd1a4294e3d6d72c732f0f20391`，[CI 47616425154](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47616425154) 两端冻结安装、独立 audit 与完整 `prepush-full` 成功；这不代表完整测试类型项目通过。

第二轮修正首页、UI、journal 与详情的测试类型，实际修改 main 11 份、Next 9 份 spec；Next 未修改的图片策略 spec 也参与定向检查。main 143/143、Next 136/136 项通过，相关 ESLint 零警告与格式检查通过。完整测试类型仍失败：main 262 → 191、Next 230 → 182；按完整多行诊断多重集比较分别消除 71 / 48 条，无新增，选定 11 / 10 份 spec 无剩余诊断。根应用图片策略和详情测试迁移到当前无候选 URL / resolver 的公开接口，移除失效参数、重复政策断言及一条死调用断言；实际 URL、null、placeholder 与防御输入保留，Next 保留其 resolver 契约。证据位于各应用 `output/migration/vitest-type-debt/20261206-v2/`，详情见[验证记录](validation.md#2026-12-06-首页ui-与内容模型测试类型修复)。

第二轮四笔提交已推送至 `8e11c0ef80dcf7db450e7cbdc7b0fb1ecbe95554`，交付时工作区干净且远端 main 一致。[CI 47619084222](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47619084222) 两端冻结安装、独立 audit 与完整 `prepush-full` 成功；实际命令与输入归属见该轮 `delivery-receipt.json`。

第三轮覆盖两应用各 17 份设备、收藏、平台 API、路由与国际化 spec。UUID 夹具经过真实领域校验，组件与 toast mock 引用公开类型，idle / ViewTransition mock 对齐原生接口；延迟 resolver 用属性容器表示。路由坏 ID、九个 profile 场景、字典延迟加载及收藏显式 undefined / 恶意 getter 均保留，非法 feedback 只在测试输入处作局部类型过渡。两端各 142/142 项通过、无跳过或 todo，相关 ESLint 零警告与格式检查通过。完整测试类型仍失败：main 191 → 138、Next 182 → 129；按完整多行诊断多重集每端消除 53 条、无新增，所选 spec 无剩余诊断，其他诊断完全相同。本轮不涉及生产、配置或依赖修改；证据位于各应用 `output/migration/vitest-type-debt/20261206-v3/`，详见[验证记录](validation.md#2026-12-06-设备收藏平台与路由测试类型修复)。

第三轮四笔提交已推送至 `80431b7d6aeec62ed23a75925e7f2c4568041b4c`，远端 main 核对一致，交付时工作区干净。[CI 47622738329](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47622738329) 双应用冻结安装、独立 audit 与完整 `prepush-full` 成功，实际 hook、输入归属和 CI 结果见该轮 `delivery-receipt.json`。

第四轮覆盖 main 43 份、Next 38 份认证、组件、journal 与离线 spec，以及两端 `vitest.setup.ts`。mock、DOM、ref 与 observer 夹具对齐真实契约，保留显式 undefined / null 输入、原对象引用、全部断言和异步顺序；setup 用 `Buffer.isEncoding` 收窄解码参数。main 417/417、Next 364/364 项通过，无跳过或 todo，相关 ESLint 零警告与格式检查通过。前后均使用各自全新隔离的类型缓存，完整测试类型仍失败：main 138 → 75、Next 129 → 75，分别消除 63 / 54 条，其中各含 setup 的 1 条；无新增，所选范围零诊断，其他完整多行诊断相同。实际 spec 文件及逐条测试结果已与清单核对；证据位于各应用 `output/migration/vitest-type-debt/20261206-v4/`，详见[验证记录](validation.md#2026-12-06-认证组件journal-与离线测试类型修复)。

第四轮五笔提交已推送至 `389afd342c2630c7b4030a81cb8200e69dd9513c`，[CI 47628152407](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47628152407) 两端冻结安装、独立 audit 与完整 `prepush-full` 成功；该轮仍各有 75 条测试类型诊断，交付回执位于 `output/migration/vitest-type-debt/20261206-v4/delivery-receipt.json`。

第五轮处理剩余 Functions、审计脚本和脚本模块契约：两端各补 12 份相邻声明，共 24 份；审计代码按真实结果与可选字段收窄，Functions 的 Cloudflare 类型保留在模块内，补齐完整测试项目实际依赖的 Functions 源码。完整 `tsconfig.vitest.json` 前后各使用全新独立缓存，`before-v1` 两端各 75 条 / exit 2，最终 `after-v2` 均零诊断 / exit 0，各次所选输入起止一致。`type-check:tests` 已接入总 `type-check`，测试配置设 `assumeChangesOnlyAffectDirectDependencies: false`；实际负例两端均报告 TS2322 / exit 2，临时探针已清理，控制输入哈希未变。

声明复核还发现快照外链对非字符串平台与目标 ID 的隐式转换问题。新增两项防御回归后，每端真实 red 为 2 failed / 2 passed；两端 JS 增加字符串守卫后，green 各 4/4。27 文件定向首轮 main 为 213 passed / 11 failed，Next 为 206 passed / 11 failed，11 项均为 Oxc 配置路径返回空数组的断言失败；保留失败记录，同命令在正常权限下重跑 main 224/224、Next 217/217，均 exit 0、无跳过，未修改断言或超时。两端各 33 份代码文件的 ESLint 均零警告 / exit 0，包含两份 `.d.mts`；各 35 份代码及配置变更文件的格式检查 exit 0。证据位于各应用 `output/migration/vitest-type-debt/20261206-v5/`，详见[验证记录](validation.md#2026-12-06-脚本契约functions-与测试类型门禁)。

第五轮六笔提交已正常推送至 `bb4b5320cc59f7412425e5c4bd5dbfd4f0e7250b`，交付时本地、tracking 与独立远端 main 一致且工作区干净。[CI 47632074980](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47632074980) completed / success，两应用各自冻结安装、独立 audit 与完整 `prepush-full` 成功，正常推送 hook 也已通过；实际回执为 `output/migration/vitest-type-debt/20261206-v5/delivery-receipt.json`。P2-05 的完整测试类型清零与持续门禁目标已完成。未启用 Vitest 的 `typecheck.enabled`，未放宽严格选项或排除测试；P1-06 的产品真实 SW、设备性能、受控站点与生产验证继续未完成。

### P2-06：按真实 CSS 作用域审计优先级例外

两端 [`scripts/audit/css.ts`](../../scripts/audit/css.ts) 原先倒扫括号，将已闭合的 reduced-motion 媒体块误当作后续声明的祖先，并在注释、自定义属性及 at-rule 整行跳过时漏报 `!important`。本轮以保留源位置的词法扫描追踪实际父级块，按优先级标记所在位置判断；媒体逗号 / OR 的每一分支须保证 reduce，AND 至少一支保证，leading NOT 不直接豁免。注释、字符串、转义及括号内字面内容不改变块栈；字符串保留显著占位，避免把 `reduce "x"` 或 `! "x" important` 误读成有效语法。同一违规源行仍只报一次，Vue 多 style 块保留原行号，既有路径兼容例外保留。

两应用公开 `cssAudit.run` 的第一组真实 red 各 12 passed / 14 failed，scope 修复后各 26/26；追加字符串边界后 red 各 27 passed / 2 failed，最终各 29/29。两端对应 ESLint 零警告、格式与完整测试项目类型检查均 exit 0。真实仓库审计仍 failed：main 782 → 784 errors、295 warnings 不变，Next 764 → 766 errors、292 warnings 不变；每端仅新增 `presentation-motion.css:156–157` 的两个 tilt 自定义属性优先级，没有删除既有问题。这是扫描漏报修复，不是样式债务清零。

本批源码、回归与中文验证说明一并提交，路线及英文验证记录另行提交，实际正常推送与最终 SHA CI 以 `output/migration/css-scope/20261206/delivery-receipt.json` 登记。证据及精确差集位于两应用各自 `output/migration/css-scope/20261206/`，详见[CSS 验证](validation.md#2026-12-06-css-优先级例外的实际作用域)。后续样式治理先补 full → reduced 时清除内联 tilt 且排队指针帧不能复写的运行时回归，再处理新检出声明；不扩大媒体豁免或直接提高规则预算。

扫描修复已以 `1fe63537`、`26b30a6e` 正常推送，最终 SHA 的 [CI 47635922120](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47635922120) 双应用完整静态门禁成功。后续 tilt 治理现已补齐每端六项运行时回归，保留原四项 scroll 断言；真实 preference 链覆盖设置请求、auto 系统变化、跨标签 storage、冷启动 reduced 与排队帧执行前快速恢复 full。仅移除两端 `presentation-motion.css` 的两个 tilt `!important`、保留 `0deg`，生产 runtime 未改。三份相关测试各端 48/48，定向 ESLint、格式与完整测试项目类型检查通过；真实 CSS 审计各仅删除这两项、无新增，main 784 → 782 errors / 295 warnings，Next 766 → 764 errors / 292 warnings，仍 failed。

同一 Chromium 受控 DOM 夹具在修改前后各 16/16，加载各端实际 motion / viewport 模块与 journal 样式依赖图，验证计算变量及继承消费者、原生 media / 跨标签 storage 事件、清理与恢复。合成 pointer 和手动帧队列不代表原生 rAF 时序、完整 Vue 页面或产品性能验收；首次沙箱内启动失败单独保留。两应用各自 `output/migration/tilt-motion/20261206/` 保存回归、审计精确差集及输入快照，完整门禁、正常提交推送与最终 SHA CI 以该目录 `delivery-receipt.json` 实际登记。剩余 CSS 债务与 P1-06 浏览器问题继续开放。

### P2-07：联系表单失败后恢复原控件焦点

两端真实联系页在原生 Enter 提交后，禁用的控件会失焦到 body；失败虽保留草稿并重新启用发送按钮，下一 Tab 却跳到联系渠道链接。Shift+Tab 仍可返回发送并重试，因此本项针对失败后的键盘连续操作。各应用只在失败且焦点仍在 body、窗口仍聚焦时恢复原表单控件；提交期间有指针、按键、其他焦点或窗口失焦即取消恢复，成功和卸载也不恢复。两端独立页面、布局、文案及防重复提交行为保留。

初始 red 每端 4 failed / 12 passed；最终联系页 17/17，加真实页面语言切换共各 36/36。覆盖按钮与输入框、异常及服务拒绝、直接重试、主动离开、成功和卸载。jsdom 不模拟禁用后的原生失焦，测试显式 blur 并说明边界。首次定向 lint 的条件断言失败保留，拆分成功与卸载场景后通过，未放宽规则。

首次沙箱完整门禁各 17 项失败的报告保留；相同四份选定输入在获准环境重跑后，两端合同与十条完整静态命令全部通过，阅读版 3,726 passed / 1 skipped、摄影版 3,635 passed / 2 skipped，构建、安全和资源预算通过。后补文档独立检查；该模式未覆盖浏览器或生产验收。

完整浏览器补验两端各五项、共 10/10 通过，覆盖原生 Enter 失败恢复可见焦点、再次 Enter 服务拒绝、输入框隐式 Enter、指针取消和 Tab 主动离开。标题点击实际聚焦 `MAIN#main-content`，失败后仍是同一元素，原输入的恢复调用为零；原 BODY 断言过严的失败与两次未执行审批超时保留。补验前确认旧空间已关闭，新专用空间与自有开发服务在补验后关闭。修复以 `16881502` 正常推送，[准确 SHA CI 48003957815](https://github.com/domidoremi/hmrchan-frontend/actions/runs/48003957815) 双端成功；完整门禁、浏览器输入归属、正常 hooks 和清理以唯一 `output/validation/20261208-contact-retry-focus/delivery-receipt.json` 登记。真实联系服务、邮件、读屏器、其他浏览器、真机与生产继续开放。下一性能轮转先用两端首页 / Explore / 搜索基线核对依赖链，再决定是否实施首页模块延迟加载，并保留离线资源覆盖。

## 每轮推进与结果记录

1. 按开头轮转台账选择最久未覆盖的领域，确定一个可复现问题或有测量计划的目标，记录实际入口、当前行为、预期结果与退出标准。严重故障和安全公告插队须记录依据，完成后恢复轮转。
2. 仅在 `main` 的根应用和 `apps/next` 实施，保留既有产品差异；按逻辑独立拆分提交，回归测试随行为修复提交，环境测试调整与文档可以单独提交。旧 Next 仅只读对照，不跨到其他项目、`hmrchan-data` 或 `H:`。
3. 测试验证贯穿每批：先运行相关检查，再执行所需完整门禁。测试、构建、公告审计与浏览器结果各自记录日期、命令、输入归属和证据路径，环境失败保留原始状态；不能拼接不同输入的局部通过。
4. 清理交付贯穿每批：列明本批服务、浏览器、profile、探针、缓存与报告，清理前核实解析后的绝对路径仍在授权项目范围、确认目标不在使用。先保留必要的一份基线、失败、验证和待交付证据，再清理过期重复产物及已停止的自有资源；不直接清空 `output`。若报告空间收益，记录相同位置的实际前后可用空间或实际分配量，不能用文件逻辑大小之和代替实际回收读数。
5. 通过正常提交和推送 hooks 后推送 `main`，核对本地、tracking 与独立远端最终 SHA，再等待该 SHA 的双应用 CI 终态，分别确认冻结安装、独立 audit 与完整静态门禁。记录工作区状态、提交、推送与证据位置，回填本批各域台账；未完成或未验证的项目保持待处理。
6. 部署后的受控与生产检查仍遵循 [candidate / production 合同](validation.md)，本地门禁、正常推送与 CI 不等同于完整 UI、性能或发布验收。以下阶段叙述为历史记录，当前结论以开头摘要及相应后续回执为准。

Functions 修复阶段源码提交为 `6df64f38`：安全依赖、P1-07、源码扫描及 Functions 测试配置归属修复已分别提交并推送；Functions 修复的两应用独立完整本地门禁通过，新 CI [47516452668](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47516452668) 已 completed / success，两端冻结安装、独立 audit 与完整静态门禁均成功。`7494d39b` 的旧 CI 仍记录 root 完整通过、Next 五个 Functions 测试转换失败及后续构建未执行。迁入阶段浏览器 16/16 和 P1-05 两应用各 111/111 的既有回执保留，各轮失败不被后续通过覆盖。P1-06 的 hit-touch 与本轮 miss tap 已接入，miss 的完整验证、产品真实 SW 与性能测量仍未完成，实施和验证见本项及验证记录；既有 30 组 tap 原型不重复实施；首次 `ECONNRESET`、审批等待超时、注册失败与原型 v2 / v3 整体失败继续保留，v4 原型通过另有归属。P1-08 两次定向调查未执行，根因与修复未确定，不盲目重试。当前没有本轮产品性能收益或发布验收回执，完成状态按对应输入和实际执行证据判断。

当前 P2 详情格式化提取已提交为 `43801e47`，输入 / blob 对账完成；fixture 超时修复已独立提交。root 原 fixture full 加新 fixture focused、Next 新输入 full 的结果已分别登记；以上提交已随 `10663d73` 推送，最终 SHA 的两端完整 CI 成功。

详情标签修复 `50c34b49` 已通过两端各 51 项 focused、完整静态门禁及提交输入对账，随 `10663d73` 推送后双应用 CI 成功；其历史文本风格阻断与推送审批超时按[验证记录](validation.md)保留归属。错误消息修复、P1-06 hit-touch 和扫描测试已完成 red / green、各自 preliminary 验证与逻辑拆分提交：`b1f11291`、`96a1d7d7`、`586bbc5f`、`db19b446`、`f1569401`。最初两次 Git 请求在审批等待阶段超时未启动，记录保留；用户授权重试后，正常提交及推送 hook 通过，`main` 已推送至 `f156940194b6d4820fc8ac3f3c29618781a0b72b`，远端一致。[CI 47570464909](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47570464909) 双应用冻结安装、独立 audit、合同与完整静态门禁成功。

写事务终态修复和 bounded-tap 注册失败按上方 P1-06 及[验证记录](validation.md)分别登记：main v1 失败保留，Next v1 与 main v2 的完整静态门禁通过，所选 30 项终态一致。源码 `8528eedf` 与文档 `8e16e170` 已通过正常提交和推送 hook，并推送至 `main`；最终 SHA 为 `8e16e170770ae73fe5ac5aa9760dce463120a919`，收据记录本地、tracking 与远端 main 一致且工作区干净。[CI 47585162740](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47585162740) 双应用冻结安装、独立 audit、合同与十条静态命令成功；Linux main 为 374 文件、3,215 passed / 3 skipped / 3,218 total，Next 为 369 文件、3,148 passed / 3 skipped / 3,151 total。本轮构建 Git 元数据改进另按 P2-04 的本地混合结果与后续最终 SHA CI 登记。本轮 miss tap 接线与完整验证待补按 P1-06 新段登记，产品真实 SW 与性能测量仍 open，没有新增产品性能或发布验收结论。
