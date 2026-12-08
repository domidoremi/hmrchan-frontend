# 发布验证

[返回中文 README](../../README.md) · [English](../en/validation.md)

`validate:release` 是发布判定入口。各模式均在 `output/validation/<timestamp>/` 写入结构化证据，生成内容保持未跟踪状态。

应用类型检查必须零错误。`scripts/check-app-type-budget.mjs` 保留原文件名，但不再容许一定数量的错误；`build` 明确检查 `tsconfig.app.json`，仅运行 Vite 或对空的根配置执行非构建模式检查不算通过。

两应用的 `type-check` 现声明串联 app、生产 Functions、worker 与 `type-check:tests`。后者以 `vue-tsc --noEmit --pretty false --project tsconfig.vitest.json` 检查完整测试项目；其配置明确设 `assumeChangesOnlyAffectDirectDependencies: false`。Vitest 的 `typecheck.enabled` 保持关闭，运行测试与类型检查分别执行。本轮最终交付门禁状态见下方第五批记录。

## 命令

```bash
bun run validate:release --mode hook --quiet
bun run validate:release --mode prepush-full --quiet
bun run validate:release --mode local --quiet
bun run validate:release --mode candidate
bun run validate:release --mode production
```

`prepush` 是 `hook` 的兼容别名，默认模式为 `local`。

## 模式

| 模式              | 必需阶段                                     | 结果契约                    |
| ----------------- | -------------------------------------------- | --------------------------- |
| `hook`, `prepush` | 合同检查、格式、类型、严格 lint、runner 窄测 | 推送门禁                    |
| `prepush-full`    | 完整静态门禁、单测、构建、安全检查、包体预算 | 加强推送门禁                |
| `local`           | 完整静态门禁与本地浏览器门禁                 | 部署验证前为 `incomplete`   |
| `candidate`       | 本地门禁、受控站点门禁、生产预检             | 生产深回归前为 `incomplete` |
| `production`      | candidate 阶段与生产深回归                   | 全部通过才得到发布 `passed` |

Git pre-push hook 分别进入根应用与 `apps/next` 执行 `hook --quiet`；任一应用失败都会阻止推送。该模式不运行全量单测、构建、Docker、浏览器自动化或生产验证。

GitHub Actions 仅对 `main` 的推送及合并请求执行检查，矩阵分别在根目录与 `apps/next` 使用本应用的依赖和锁文件完成冻结安装、独立的 `bun audit` 和 `prepush-full`。两个应用共用根目录 `.node-version`，Bun 固定为 `1.4.5`；单测使用单 worker。各应用的验证证据无论成功或失败均分别上传并保留 7 天。此工作流不执行部署及生产访问，不能替代 `candidate` / `production`。

## 2026-12-05 远端根应用基线

[Actions 47433016060](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47433016060) 在 `6c3d71f849e2711dbc9805f6fd6dbc63c15c2722` 完成并成功，冻结安装、`bun audit` 与 `prepush-full` 均通过。该提交早于 Next 迁入，只证明根应用基线；迁入后的双应用完整检查和 CI 结果分别登记于[持续优化路线图](optimization-roadmap.md)，不能从此历史运行推定。

## 2026-12-05 迁入后本地核验

根应用与 `apps/next` 的实际目录各通过 Service Worker 策略 83/83、导航 23/23、runtime 5/5，共 3 个文件、111/111 项。API 容量实现为 100 项、24 小时离线窗口，完整写入 / 清理及失效共用当前 Worker 的维护队列；回归包含并发容量、held lookup 后失效 / 刷新、维护失败与完整查询 / Vary 键。成功维护建立条目上限；存储失败时隔离当前 Worker 的 API 命名空间，不提供跨 Worker 事务或持久隔离标记。

迁入阶段、安全依赖更新前，两应用各自的 `bun audit --json` 均退出 0 且返回 `{}`，各 43 个直接依赖与当时 manifest、锁文件、实际安装一致，普通和可选依赖边未发现缺失。Node `26.14.0` 与 Bun `1.4.5` 满足约束；该阶段四份 manifest / 锁文件哈希未变。历史证据位于 `output/validation/20261205-optimization/targeted-final/` 与 `dependency-final/`，保持不跟踪；后续公告阻断及安全更新另记，旧扫描不代表当前依赖状态。

迁入阶段，根应用 `final-main-approved` 的 `prepush-full` 整次退出 0，contract 自检和 10 项静态命令均通过。369 个测试文件全通过，3,086 项通过、1 项既有条件跳过，单元耗时 370.51 秒。构建、安全与预算通过：JS 1.76 MiB、CSS 732.4 KiB、图片 1.91 MiB，首页初始资源 6 / 8。原沙箱 `final-main` 因 `clean.spec.ts:90` 创建 external junction 夹具出现 `EPERM` 而失败，仍保留失败状态；获准环境完成了整次重跑，没有修改产品清理逻辑或跳过断言。完整回执位于 `output/validation/20261205-optimization/final-main-approved/summary.json`。

迁入阶段，摄影版 `final-next-approved` 的 `prepush-full` 也整次退出 0，contract 自检和 10 项静态命令均通过。364 个测试文件全通过，3,024 项通过、2 项既有条件跳过，单元耗时 346.13 秒。构建、安全与预算通过：JS 1.73 MiB、CSS 759.4 KiB、图片 1.85 MiB，首页初始资源 6 / 8。回执位于 `apps/next/output/validation/20261205-optimization/final-next-approved/summary.json`。两应用的跳过均来自各自 journal 参数化用例的既有 archive 条件：根应用 gallery URL 1 项、摄影版 list URL 和图库方向键 2 项均在 archive 运行、在 editorial 跳过；没有用新增跳过代替回归验证。

容量实现已提交为 `dbb4dcc2318b7d17f76fc8f8c410263c649fa34a`。两个完整 runner 当时记录的 HEAD 均为前置提交 `0474d66116c7cb82bdb0da74a726ad4a90900558`，容量六个文件尚未提交；`api-cap-source-inputs.json`、`api-cap-inputs-recheck.json` 与 `api-cap-committed-inputs.json` 记录的 SHA-256 确认被测工作区字节与容量提交的六份原始 blob 一致，证据位于根应用 `output/validation/20261205-optimization/`。这些是提交前工作区的完整运行，不是干净提交上的运行。

Next 实际开发应用另以 Chromium / Puppeteer、全新浏览器上下文及公开合成数据完成 16/16 场景，耗时 23.132 秒，覆盖搜索、历史导航、存储 getter 拒绝后的详情直达及 SPA 换帖、摄影图库 / 筛选 / 索引 / 灯箱与移动入口。77 个 fixture 请求中没有未知 API 或拦截错误，Puppeteer pageerror、初始与最终 cookie 均为 0。3 条 auth POST 因非 GET 请求规则被阻断，另 1 条 console 来自主动注入的存储拒绝，均逐条分类。16 张截图齐全，图库、第二张灯箱、移动菜单与搜索截图已视觉复核。终端另记录 1 条 Vite 转发的 ResizeObserver 提示，保留待查，不将 pageerror 为 0 写成没有浏览器诊断。证据位于 `output/validation/20261205-optimization/browser-next/runs/2026-12-04T23-25-32-266Z/evidence.json` 与 `browser-next/final-run-terminal.log`。

浏览器仅访问回环开发应用，外部 HTTP 与所有非 GET 请求均被阻断，不覆盖真实 API、登录账号、生产站点或 SW 生命周期。迁入阶段两个完整本地 runner 曾分别通过；后续提交、main 推送和各轮 CI 结果见下节。以上本地结果与静态 CI 均不替代 `candidate` / `production` 发布验收。

## 2026-12-05 迁入后 CI 与后续更新

| 运行与源码                                                                                                                                              | 实际结果                                                                                                                                                                                                                      | 边界                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 迁入后 [47451642908](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47451642908)，`b417c70699e63eebb751fe83b48a5b60fd2c5966`               | failure；根应用完整通过：369 文件、3,084 passed / 3 skipped，单元 183.89 秒；Next 失败                                                                                                                                        | Next 的 364 文件在 setup 转换阶段受阻，断言未开始，不是 364 项行为断言失败                                                                                                               |
| 配置修复后 [47500055925](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47500055925)，`16d4b779823761fc5ed02e95d70b8f43698df10a`           | failure；attempt 1、push/main，记录更新于 `2026-12-05T08:37:49Z`；两应用冻结安装成功，独立 audit 均 exit 1                                                                                                                    | 两应用 `prepush-full` 均 skipped，没有本轮测试、构建或预算结果                                                                                                                           |
| 后续更新 [47509274412](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47509274412)，`7494d39b86632bb3df3b4720be2df047e10c5a35`             | completed failure；attempt 1、push/main，记录更新于 `2026-12-05T10:29:28Z`；两应用冻结安装与独立 audit 成功，root 完整门禁成功：371 文件，3,112 passed / 3 skipped / 3,115 total，单元 184.25 秒                              | Next setup 已通过，五个 Functions 测试文件在转换阶段失败；361 文件通过，2,946 passed / 3 skipped / 2,949 total，单元 185.64 秒；单元之后的命令未执行                                     |
| Functions 配置修复后 [47516452668](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47516452668)，`6df64f389330a843d0edfe7783339ac1006559fb` | completed / success；push/main，创建于 `2026-12-05T11:49:50Z`；Static(main) `145662971032` 与 Static(next) `145662971202` 均 success，两端 frozen install、独立 bun audit、prepush-full 及 artifact upload steps 全部 success | root 371 文件全通过，3,122 passed / 3 skipped / 3,125 total，单元 186.17 秒；Next 366 文件全通过，3,061 passed / 3 skipped / 3,064 total，单元 221.93 秒；静态 CI 不替代浏览器或生产验收 |

Next setup 原先未纳入本应用引用的 TypeScript 项目；干净嵌套安装中解析向上触及父配置，无法加载 `@tsconfig/node26/tsconfig.json`。`16d4b779` 在两应用 `tsconfig.vitest.json` 纳入 `vitest.setup.ts`，并加入使用实际 Vite 转换器的嵌套配置隔离回归。第二轮 CI 在 audit 处停止，未执行修复后的完整 runner。首轮远端证据位于 `output/validation/20261205-optimization/remote/47451642908/main/` 与 `next/`，第二轮位于 `output/migration/ci-tsconfig-isolation/ci-47500055925/`。

第三轮 `47509274412` 中 setup 已成功转换；剩余五个 Functions 测试文件报告 `TSCONFIG_ERROR`，无法加载父配置的 `@tsconfig/node26/tsconfig.json`，这些 suite 的行为断言尚未开始。这与首轮 364 文件受 setup 阻断的范围不同；下方后续修复的定向、本地完整及新 CI 结果分别登记，不改写该次失败。该轮 artifacts 保存于 `output/migration/ci-tsconfig-isolation/ci-47509274412/artifacts/`；Next 的格式、类型及严格 lint 已通过，unit exit 1，之后的复杂度、文本与前端模式审计、构建、安全及预算未执行，不沿用本地 v3 结果填补。

Functions 测试虽已被 Vitest 发现，却未归入应用引用的 TypeScript 项目；最近的生产 `functions/tsconfig.json` 排除了测试，自动配置发现因而能越过子应用解析父级 Node 配置。两应用将 `functions/**/__tests__/**/*.ts` 纳入各自 `tsconfig.vitest.json`，并将现有配置隔离回归扩展为 11 项：1 项 setup、5 项曾失败的 Functions spec 和 5 项生产源码。每项使用新建临时父子目录、真实配置和源码，仅向子应用复制 Node preset，断言父目录没有 `node_modules`，通过公开 `transformWithOxc` 的 `tsconfig: true` 自动发现配置，检查生成代码标记及精确的 `tsconfigFilePaths`。

真实 red 每端均为 5 failed / 6 passed / 11 total、无跳过，五项失败准确复现缺失父级 `@tsconfig/node26/tsconfig.json` 的 `TSCONFIG_ERROR`，setup 与五项生产源码检查通过。修复后每端六个实际测试文件共 116 passed / 116 total、无失败、跳过或 todo：隔离回归 11、middleware 9、sitemap 3、telemetry 4、API proxy 84、uploads proxy 5。JSON 的 suite 计数 12 不代表 12 个文件。五个 Functions spec 的精确 owner 为子应用 Vitest 配置；生产 `_middleware.ts`、`sitemap.xml.ts`、`_shared/telemetry.ts`、`api/[[path]].ts` 与 `uploads/[[path]].ts` 的 owner 仍为子应用 Functions 配置。四份 red / green JSON 位于 `output/migration/ci-tsconfig-isolation/functions-followup/`。

生产 Functions 保留 ES2022 / `@cloudflare/workers-types` 环境，排除 `__tests__`、spec 和 test，未加入 DOM、Node 或 Vitest 类型。自动转换不执行源码的导入图，也不执行 TypeScript 类型检查；所选六文件的运行行为另由 green 测试记录证明。Vitest 仍为 `typecheck.enabled: false`，本轮 include 修复及后续完整门禁均不表示测试项目已通过类型检查。

新 CI `47516452668` 的 artifacts 位于 `output/migration/ci-tsconfig-isolation/functions-followup/ci-47516452668/artifacts/`；root 子目录为 `web-validation-main-47516452668-1/20261205-115013/`，Next 为 `web-validation-next-47516452668-1/20261205-115011/`。两份 summary 均为 `prepush-full` / passed，记录 `main` 与修复提交 `6df64f389330a843d0edfe7783339ac1006559fb`；选中的 contract 自检和 local-static 共 2/2 阶段完成，各十项命令均 passed / exit 0。browser、controlled 与 production 阶段未选择、skipped，不算发布通过；summary 没有独立输入指纹或 dirty 字段，空 `changedFiles` 不用于证明工作区干净。该次 unit 命令包装耗时分别为 186,578ms、222,388ms，区别于上表 Vitest duration；各三项 skipped 是测试用例数，不是文件数，不沿用本地跳过数解释本轮。

本轮远端日志确认 root 的三项 skip 分布为 `JournalPageBrowseIntegration.spec.ts`、`root-app-boundary.spec.ts`、`auth-surface.spec.ts` 各一项；Next 为 journal 两项、auth-surface 一项。日志只给出文件级 skip 数，未列逐项名称。当前源码中 journal 的 root gallery URL、Next list URL 和图库方向键均为仅 archive 运行的条件，与该分布一致；auth-surface 唯一 skip gate 是 `rg --version` 状态 0 探针，支持探针未成功，不能从未记录的 status / errno 断言 rg 未安装。root-app-boundary 的同类 rg gate 是与现有证据一致的解释，但该文件另有 Bun gate，缺少逐例日志和探针值，不能唯一锁定其跳过用例。

该次 CI frozen install 分别报告 root 606、Next 618 packages installed；独立 `bun audit` 分别检查 657、659 个包，均无漏洞。CI 自身预算输出均 passed：root / Next JS 1.76 / 1.74 MiB、CSS 732.4 / 759.4 KiB、images 1.91 / 1.85 MiB；两端最大 chunk / CSS 均 166.4 KiB、最大 JS 均 139.4 KiB，首页初始资源均 6。共同预算为 JS 1.86 MiB、CSS 933.6 KiB、images 2.82 MiB、最大 JS 249.9 KiB、最大 CSS 375.0 KiB、首页初始资源 8，最大 chunk 整体项无预算。以上数值来自本轮日志和 command artifacts，不从旧本地回执补入，也不从显示精度反推原始字节或产品性能收益。

第二轮 audit 各对 vue-i18n、@intlify/core-base、@intlify/shared 11.4.19 报告一条 moderate，三条包记录对应同一 [GHSA-786j-gfwp-vhm5](https://github.com/intlify/vue-i18n/security/advisories/GHSA-786j-gfwp-vhm5)。v11 影响范围为 `>=11.1.10 <11.4.22`，最低修复版为 11.4.22。不从早先 `{}` 与后续失败推断公告 feed 传播过程；静态审阅未证实项目满足完整服务端可利用条件，也不等于证明生产完全不受影响。

两应用以 exact pin 升级 vue-i18n 至 11.4.22，同步更新四个 intlify 包；Vue / compiler-sfc 仍分别为 root `3.5.47`、Next `3.6.0-rc.18`。锁文件删除旧嵌套 source-map 记录，活动 owner 解析确认 message-compiler 均复用本应用顶层传递依赖 source-map-js 1.3.0；Next 旧嵌套 1.2.2 已可逆隔离并独立复核。没有新增 source-map 直接依赖或放宽 override，冻结安装本身不能证明活动残留消失。审阅见 `output/migration/ci-tsconfig-isolation/i18n-dependency-review.md`。Next RC 不在 vue-i18n 官方 peer `^3.0.0` 的默认 semver 预发布匹配范围内；安装与解析通过不等于严格 peer 满足或运行兼容验收。

更新后的两应用独立 `bun audit --json` 均 exit 0、返回 `{}`，证据为 `output/migration/ci-tsconfig-isolation/dependency-v3/audit-main.json` 与 `audit-next.json`。Bun 1.4.5 冻结安装分别报告 root `731 installs across 778 packages`、Next `763 installs across 790 packages`，均 `no changes`；对应 `frozen-main` / `frozen-next` 的 stdout 与 stderr 保存在同目录。这是本次安装检查数，不是直接依赖数，也不否认此前安全更新改动了 manifest / lockfile；新独立审计不能由 `audit:repo` 或迁入阶段旧扫描替代。两次安装后十输入 raw / LF SHA 仍与 v3 清单一致。

P1-07 使用既有 optional local / session helper 隔离两种播放器偏好存储。每应用 27 项 composable 加 6 项 helper，真实 red 各 9 failed / 24 passed，green 各 33 passed、无失败或跳过；九项 red 均是预期行为断言失败，四份 JSON 位于 `output/migration/preferences-storage-isolation/`。默认值、键、共享 ref、公开 API、单个 deep watcher、local 排除 brightness 与 reset 同步 remove / 后续 tick 写回规则保持原样；`JSON.stringify` 异常仍按既有外层失败处理，没有真实浏览器存储或 HMR 验收结论。

| 完整本地轮次      | 实际结果                                                                                                    | 后续阶段                                                                                                        |
| ----------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| v1 两应用         | 严格 lint 因 spec 的 `vitest/no-conditional-expect` 失败                                                    | unit / build 未执行；后续以无条件比较完整 remove 调用列表加强断言，旧失败保留                                   |
| v2 root           | passed；371 文件，3,114 passed / 1 skipped / 3,115 total，单元 849.24 秒                                    | 构建、安全与预算通过                                                                                            |
| v2 Next           | failed；366 文件中 365 passed / 1 failed；3,051 passed / 1 failed / 2 skipped / 3,054 total，单元 856.07 秒 | 唯一失败为 retired facade 源码扫描超过 10,000ms，报告 11,029ms（root 同项 9,781ms）；后续构建、安全与预算未执行 |
| v3 root           | passed；371 文件，3,114 passed / 1 skipped / 3,115 total，单元 396.42 秒                                    | contract 与全部 10 项静态命令、构建、安全及预算通过                                                             |
| v3 Next           | passed；366 文件，3,052 passed / 2 skipped / 3,054 total，单元 324.30 秒                                    | contract 与全部 10 项静态命令、构建、安全及预算通过                                                             |
| Functions v1 root | passed；371 文件，3,124 passed / 1 skipped / 3,125 total，单元 199.95 秒                                    | contract 自检和全部 10 项静态命令 passed / exit 0，含 app / 生产 Functions / worker 类型、构建、安全及预算      |
| Functions v1 Next | passed；366 文件，3,062 passed / 2 skipped / 3,064 total，单元 213.63 秒                                    | contract 自检和全部 10 项静态命令 passed / exit 0，含 app / 生产 Functions / worker 类型、构建、安全及预算      |

v3 root 预算显示值与 v2 相同：JS 1.76 MiB / 1.86 MiB、CSS 732.4 KiB / 933.6 KiB、images 1.91 MiB / 2.82 MiB、最大 JS 139.4 KiB / 249.9 KiB、最大 CSS 166.4 KiB / 375.0 KiB；v3 Next 为 JS 1.74 MiB、CSS 759.4 KiB、images 1.85 MiB、最大 JS 139.4 KiB、最大 CSS 166.4 KiB。两应用首页初始资源均为 6 / 8，预算全部通过；迁入旧 Next JS 1.73 MiB 保留历史归属。v3 自身完整证据分别位于 `output/validation/20261205-optimization/security-preferences-main-v3/` 与 `apps/next/output/validation/20261205-optimization/security-preferences-next-v3/`，不能复用 v2 日志作为新证据。

Functions v1 的两应用 `prepush-full` 均为 passed，独立证据分别位于 `output/validation/20261205-optimization/functions-tsconfig-main-v1/` 与 `apps/next/output/validation/20261205-optimization/functions-tsconfig-next-v1/`。每端格式、类型、严格 lint、单元、复杂度、文本及前端模式审计、构建、构建安全、包体预算十项命令均实际执行并通过；类型链为 `type-check:app && type-check:functions && type-check:worker`，生产 Functions 和 worker 均执行原生 `tsc`，整链 exit 0，应用无诊断。该链不检查 `tsconfig.vitest.json`；构建安全通过也不等同于新一次独立 `bun audit`。

本轮 unit 命令包装耗时分别为 root 200,615ms、Next 214,521ms，区别于上表 Vitest duration；Next 命令自 `2026-12-05T11:22:42.229Z` 至 `2026-12-05T11:26:16.750Z`。11 项隔离回归文件整组耗时 root 220ms、Next 163ms，不能写成单个转换 case 或产品性能收益。本轮实际包体显示值为 root / Next JS 1.76 / 1.74 MiB、CSS 732.4 / 759.4 KiB、images 1.91 / 1.85 MiB，两端最大 chunk / CSS 166.4 KiB、最大 JS 139.4 KiB，首页初始资源均 6。共同预算为 JS 1.86 MiB、CSS 933.6 KiB、images 2.82 MiB、最大 JS 249.9 KiB、最大 CSS 375.0 KiB、首页初始资源 8，均通过；没有根据格式化值推算原始字节数。

v2 summary 均记录前置 HEAD `16d4b779823761fc5ed02e95d70b8f43698df10a` 加八份未提交输入，由 `output/migration/ci-tsconfig-isolation/security-preferences-v2-inputs.json` 登记；v3 同样记录 HEAD 16d4 加十份未提交输入，由同目录 `security-preferences-v3-inputs.json`、`security-preferences-v3-recheck-ordinal.json` 登记。两次早期辅助 recheck 的 BOM 文化比较误报已由最终逐码元检测纠正，旧记录保留，未发现输入漂移。提交后 `security-preferences-v3-committed-inputs.json` 确认十文件的 raw / LF 预期值、工作区与最终提交 blob 全匹配，最终 HEAD 为 `7494d39b86632bb3df3b4720be2df047e10c5a35`、`main`、tracked clean。这建立了提交归属，原 full 仍是提交前工作区运行。

Functions v1 两份 summary 均记录分支 `main`、HEAD `7494d39b86632bb3df3b4720be2df047e10c5a35`；对应运行的七份未提交 tracked 输入由 `functions-followup/inputs-v1.json` 在 `2026-12-05T20:17:12.1249664+09:00` 登记。其七个 dirtyPaths 为四份配置 / 回归修复及三份正式文档；九文件 raw / LF 快照额外包含两份未修改的生产 Functions 配置，不是九份修改。后续 `committed-inputs-v1.json` 将九份测试输入均对账为一致，并确认四份修复及两份生产配置共六份提交 blob 与 LF 输入匹配；三份文档未纳入修复提交，blob 字段为 null，不能写成九份文件均已提交。此映射建立修复输入归属，原 full 仍是提交前工作区运行。

扫描调整后的获准串行定向两应用 `auth-bootstrap` 文件各 19/19 通过。同目录 `scan-targeted-main-approved.json` 与 Next `apps/next/output/migration/ci-tsconfig-isolation/scan-targeted-next-approved.json` 中，单个扫描 case 的 `assertionResults.duration` 分别为 472.7423ms、3377.9529ms；root v3 stdout 的 281ms 是另一轮整个 19 项文件耗时，Next v3 保留的 400 行 tail 没有该文件 timing。不同运行及统计范围不用于推断端到端或产品性能收益。

首轮远端 root 的三项 skip 与本地一项分开登记：journal gallery URL 在 archive 执行、editorial 跳过；auth-surface 的真实 rg 用例未满足 `rg --version` 状态 0；root-app-boundary 另有一项条件跳过，同一 rg 条件是现有证据支持的解释，但文件还含 Bun 条件，默认日志未直接打印该项名称。探测未保留 errno，不能断言工具未安装或 `ENOENT`；fallback 通过不证明真实 rg 路径执行。后续各轮按自身回执核对。

三逻辑提交及各自提交 hook 均完成并通过：`58d15c727afc2c6935e374581124308cbbd2a6b8`（fix(deps)：安全依赖）、`0c4e532a5c508ead41d1270660874d0d1da4b431`（fix(player)：偏好隔离）、`7494d39b86632bb3df3b4720be2df047e10c5a35`（perf(test)：减少双应用源码扫描的重复文件查询）。`pull --rebase` 无改动，push exit 0，origin main 从 `16d4b779` 更新至 `7494d39b`。两端 pre-push contract 与全部 7 项静态 / 聚焦命令通过，证据为 root `output/validation/20261205-192419/`、Next `apps/next/output/validation/20261205-192442/`；hook 不等同于全量单测或构建，当前远端完整状态以本节 CI 行为准。

四文件 Functions 修复提交为 `6df64f389330a843d0edfe7783339ac1006559fb`，提交 hook 通过。`git pull --rebase --autostash` 的 autostash `038502d8` 已恢复，main 已是最新，恢复后九输入 raw / LF 均一致；push exit 0，origin main 从 `7494d39b` 更新至 `6df64f38`。两端 pre-push contract 及各七项静态 / 聚焦命令通过，证据为 `output/validation/20261205-204858/` 与 `apps/next/output/validation/20261205-204923/`。该 hook 不运行完整单元套件或构建；新远端状态以 `47516452668` 独立登记，旧 CI 的失败继续保留。

截至该历史阶段，P1-06 证据为 84 个 Bun 受控样本和 12 组生命周期原型。首次真实 SW harness 因 `Socket ECONNRESET` 退出 1，没有 results，初次终端日志保留。harness 静态修订已完成，其后两次请求提升权限的重跑均在 CreateProcess 前因自动审批等待超时未启动，属于审批超时而非风险拒绝，没有新 run / results。该阶段没有真实 SW 浏览器成功结论；后续 hit-touch 接线与工作区验证见[媒体缓存命中更新](#2026-12-06-媒体缓存命中访问时间后台更新preliminary)，未知长度 miss 与真实 SW 测量仍未完成。P1-08 后续定向浏览器运行也两次因审批等待超时而未执行，ResizeObserver 根因与修复仍未确定，不盲目重复重试。以上本地结果、提交、推送与静态 CI 不替代真实 API、账号、部署根目录或 `candidate` / `production` 验收。

## 2026-12-05 P2-01 详情文档格式化边界

root 与 `apps/next` 各将八个既有纯函数原样提取到本地 `src/edge/detailDocumentFormatting.ts`。身份核对及独立静态审查通过：声明只增加 `export`，resolver 其余源码与两端品牌、图片和 preload 差异保留。resolver 分别由 1,272 / 1,292 降至 1,199 / 1,219 行，各减少 73 行；新模块各 82 行，对应 `maxLines` 从 1,300 收紧至 1,199 / 1,219，其他预算不变。两端各 43 项定向测试通过（35 格式化 + 8 resolver，含完整 UTC 时间窗断言），类型、无修复 ESLint、格式与复杂度检查通过。

| 本地验证              | 实际结果与范围                                                                                                                                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| root full v1          | 372 文件中 2 失败；3,160 测试中 12 failed / 3,147 passed / 1 skipped。一项 junction `EPERM`、十一项路径列表为空；后十一项根因未唯一确认。unit 失败后复杂度 / build 等未执行。                                                      |
| root full v2-approved | 372 文件通过，3,159 passed / 1 skipped；contract 与全部十项静态命令通过，包含构建、安全及预算。使用原 fixture 输入；重跑成功不证明已定位或修复 v1 根因。                                                                           |
| Next full v1-approved | unit 达到 10 分钟上限。246 条文件完成记录不是最终 suite 统计；fixture 的 38 项中有两项失败，无完整汇总，复杂度 / build 等未执行。                                                                                                  |
| Next fixture 定向诊断 | 1 failed / 37 passed；唯一失败为 middleware 集成项达到 10 秒超时，与 full 的两项失败分别归因。                                                                                                                                     |
| fixture 独立修复      | `3d100377` 仅调整两份测试文件，每端三项 Vite 集成的局部超时为 30 秒，hook 通过。两端 focused 各 38 passed，无修复 ESLint / Prettier 通过；提交前后 raw hash 不变。                                                                 |
| Next full v2-approved | passed / exit 0；367 文件通过，3,097 passed / 2 skipped / 3,099 total；contract 与全部十项静态命令通过，包含构建、安全及预算。每条静态命令的 20 分钟时限来自 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000` 环境覆盖，未改默认值。 |

root full 证据为 `output/validation/20261205-detail-formatting-main-v1/`、`output/validation/20261205-detail-formatting-main-v2-approved/`；Next 为 `apps/next/output/validation/20261205-detail-formatting-next-v1-approved/`、`apps/next/output/validation/20261205-detail-formatting-next-v2-approved/`。Next 定向诊断为同目录 `20261205-detail-formatting-next-fixture-diagnostic-v1.json`；fixture 修复定向证据分别为 `output/validation/20261205-vite-fixture-timeouts-main-v1.json` 和 Next 对应的 `20261205-vite-fixture-timeouts-next-v1.json`。Next v2 本轮预算显示值为 JS 1.74 MiB、CSS 759.4 KiB、images 1.85 MiB、最大 JS 139.4 KiB、最大 CSS 166.4 KiB，首页初始资源 6 / 8，均通过；不从显示精度反推原始字节或性能收益。

输入及身份记录位于 `output/migration/detail-formatting-extraction/`。`inputs-before-v1.json` / `inputs-after-v1.json` 记录原 HEAD `9804a33` 上十个 P2 dirty 文件及 28 份选定输入，前后登记哈希一致；`inputs-before-v2.json` / `inputs-after-v2.json` 以 fixture 提交 `3d100377` 为基线，十个 P2 dirty 文件保持原样，30 份唯一选定输入包含两份 fixture，前后哈希及 fingerprint 一致。身份与独立审查见 `extraction-identity-v1.json`、`REVIEW-P2-01.md`。root 未重复新 fixture 输入下的本地 full，其证据为原 fixture full 加新 fixture focused；不登记为新 HEAD full 通过。

P2 十文件已独立提交为 `43801e47903b5e8c661be716ca065df1893aa87f`，两端提交 hook 通过。紧接提交、文档改动前的 clean `main` 上，`committed-inputs-v2.json` 记录 mapper passed：前置提交为 `3d100377`，30 份唯一选定输入的工作区及提交 blob 核对通过。该回执建立输入归属，full 仍是在各自前置 HEAD 加未提交 P2 文件的工作区运行；30 份快照不等于 30 份本轮提交。该提取与 fixture 提交已随 `10663d73` 推送 `main`，该 SHA 的双应用完整 CI 通过，详见下方详情标签修复的推送记录；旧 Functions CI 不代替本轮验证。

本轮仅推进维护边界，不登记 P2-01 整项完成或产品性能收益；两个 resolver 的软线例外继续保留。应用 / 生产 Functions / worker 类型检查与 Vitest 测试项目类型检查分开，既有类型债、RC peer、P1-06 / P1-08、浏览器及生产验收边界保持原记录；构建安全也不等同于新一次独立依赖 audit。

## 2026-12-06 详情标签继承属性查表修复

真实详情文档的 red 复现确认：`constructor`（含混合大小写及空白）和 `__proto__` 会从普通标签表读到继承的函数或对象，导致平台 / 类别标签失去字符串语义。置顶讨论随后调用字符串方法时进入 resolver 的捕获路径，返回 HTTP 200 的通用详情文档；因此不能只用状态码判断详情正确。

两端各仅为 `formatPlatform`、`formatDiscussionCategory`、`formatScheduleCategory` 的查表增加 `Object.hasOwn`，保留既有 `??` 回退、已知标签、普通未知值及空值语义。代码及回归共四文件，独立审查通过。回归检查真实标题、canonical、字符串统计值及实际序列化的 JSON-LD，并保留完整 UTC 时间窗、四项既有单例和两端产品差异。

| 本轮验证              | 实际结果与范围                                                                                                                                                                                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 实际 red              | 两端各 exit 1：一份 resolver 文件，8 failed / 8 passed / 16 total。八个新增继承属性用例失败，四个已知值基线及四个既有单例通过；首败后的断言不算独立执行失败。                                        |
| 修复后 green          | 两端各 exit 0：两份物理文件，51 passed / 51 total（35 格式化 + 16 resolver），无失败或跳过。                                                                                                         |
| root full v1-approved | `prepush-full` passed / exit 0；372 文件通过，3,167 passed / 1 skipped / 3,168 total。contract 与全部十项静态命令通过，覆盖格式、类型、严格 lint、单测、复杂度、两项源码审计、构建、安全及包体预算。 |
| Next full v1-approved | `prepush-full` passed / exit 0；367 文件通过，3,105 passed / 2 skipped / 3,107 total。contract 与全部十项静态命令及预算通过。                                                                        |

red / green 证据位于 `output/migration/detail-label-lookup/red-v1/`、`green-v1/`；root full 为 `output/validation/20261206-detail-label-main-v1-approved/`，Next 为 `apps/next/output/validation/20261206-detail-label-next-v1-approved/`。本次通过 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000` 为每条静态命令设置 20 分钟时限，未改默认值。预算显示 root / Next 的 JS 为 1.76 / 1.74 MiB、CSS 为 732.4 / 759.4 KiB、images 为 1.91 / 1.85 MiB；两端最大 JS 均 139.4 KiB、最大 CSS 均 166.4 KiB、首页初始资源均 6 / 8，全部通过。不从显示值推定精确字节或性能收益。

`inputs-before-20261206-label-v1.json` / `inputs-after-20261206-label-v1.json` 在 `main` 的前置 HEAD `e2ffdbffa30ff411b2dca85c5e169323bdc47906` 上记录四个未提交修复文件及 30 份唯一选定输入，前后 raw / LF 哈希及 fingerprint 一致。这是选定输入范围，不是完整执行依赖闭包。full 摘要中的 HEAD 标识前置提交，不能将未提交修复算作该提交内容。

修复独立提交为 `50c34b49f0b3b6bc29a600b584440161e6e31484`，两端提交 hook 通过。紧接提交、文档改动前的 clean `main` 上，`committed-inputs-20261206-label-v1.json` 核对恰四个提交路径及全部 30 份选定输入的快照、工作区 raw / LF 和提交 blob LF，结果 passed。该映射建立输入归属，不将提交前 full 改记为提交后重跑。

`git pull --rebase` 无新变更；正常 `git push` exit 0，将 `origin/main` 从 `9804a33a` 更新至 `10663d732eb1cfe77b242aedf877d849b3dfe5d6`，两端推送 hook 的合同自检与七条命令全部 passed / exit 0。回执为 `output/validation/20261206-005636/`、`apps/next/output/validation/20261206-005710/` 及 `output/migration/detail-label-lookup/push-label-v1-command.json`。该 SHA 的 CI [47539207440](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47539207440) attempt 1 为 completed / success；两端冻结安装、独立 `bun audit` 与完整 `prepush-full` 步骤均成功。已核对下载产物中的同一 SHA、合同自检与十条静态命令，均 passed / exit 0。Linux CI 的 root 为 372 文件、3,165 passed / 3 skipped / 3,168 total，Next 为 367 文件、3,104 passed / 3 skipped / 3,107 total；这些计数与 Windows 本地分别记录。CI 证据位于 `output/migration/detail-label-lookup/ci-47539207440-attempt1/`，安全投影为同目录上级的 `ci-main-47539207440-safe-readout.json` 与 `ci-next-47539207440-safe-readout.json`。

此前 P2 阶段首次推送被 root hook 的文本风格检查阻止，Next hook 未执行，证据保留于 `output/validation/20261205-232749/`；路线图措辞以 `e2ffdbff` 修正并通过定向检查及提交 hook。后两次推送请求在 CreateProcess 前因自动审批等待超时未启动，属于审批超时，不是测试失败或风险拒绝。本轮 Next full 的首次请求也在启动前审批超时，随后实际启动的一次完整运行通过。

本轮本地 full 与此前 P2 提取 / fixture 验证分开归因，既有失败不改记。浏览器、受控站点与生产阶段未选中；既有 Vitest 类型债、Next RC peer 及 P1-06 / P1-08 边界保持原记录。本轮本地 full 没有执行冻结安装或独立依赖 audit，构建安全不代替它们；上述 CI 已独立执行两项检查并通过。

## 2026-12-06 API 错误消息继承属性查表修复（preliminary）

两端真实 handler 的 red 确认：HTTP 400 的 detail-object 消息为 `__proto__` 或 `  CoNsTrUcToR  ` 时，普通对象 exact lookup 会读到继承对象或函数，经 identity 翻译 mock 后进入 ApiError message，跳过标准 `error.badRequest` 文案回退，status 仍为 400。两端各仅将 exact lookup 的 truthy guard 改为 `Object.hasOwn`，保留归一化、已知 exact、substring、普通未知消息及状态 fallback；源码与回归共四文件。

| 本轮验证                 | 实际结果与范围                                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 实际 red                 | 两端各 exit 1：各一份物理 spec，7 passed / 2 failed / 9 total，无跳过。失败仅为两个继承属性参数例，首次失败均为 message 对象匹配；后续翻译与 toast 断言在这些失败例中未执行。                                   |
| 修复后 green             | 两端各 exit 0：各一份物理 spec，9 passed / 9 total，无失败或跳过。参数例检查 ApiError 类型、status、code、message、reason / rawMessage、一次预期翻译及静默 toast，并保留其余四项既有用例。                      |
| root full preliminary v1 | failed / exit 1。contract 通过；format、type-check、strict lint 通过，第四条命令 test:unit 失败，后六条未执行。370 文件通过 / 2 文件失败 / 372 文件 total；3,159 passed / 12 failed / 1 skipped / 3,172 total。 |
| root full preliminary v2 | passed / exit 0。contract 与全部十条静态命令通过，372 文件全部通过；3,171 passed / 1 skipped / 3,172 total。                                                                                                    |
| Next full preliminary v1 | passed / exit 0。contract 与全部十条静态命令通过，367 文件全部通过；3,109 passed / 2 skipped / 3,111 total。                                                                                                    |

root v1 的一个失败发生在 clean 外部 junction 夹具创建，错误为 symlink `EPERM`；另 11 项为 Vitest 配置归属断言，实际 `tsconfigFilePaths` 为 `[]`，预期为单元素数组。这 11 项的根因未确立，v2 通过不改变 v1 的失败记录。v1 的 unit 命令耗时 625,505 ms，退出码为 1、signal 为 null，低于 1,200,000 ms 时限，没有 timeout 终态。

focused 通过 Node 直接调用 `scripts/run-vitest.mjs`，不是完整 `test:unit` package script。证据位于 `output/migration/error-message-lookup/preliminary-red-v1/`、`preliminary-green-v1/`；full 外层回执、快照与安全投影位于同目录的 `full-preliminary-v1/main/`、`full-preliminary-v2/main/`、`full-preliminary-v1/next/`。root runner 产物为 `output/validation/20261206-error-message-main-preliminary-v1/` 与 `20261206-error-message-main-preliminary-v2/`，Next 为 `apps/next/output/validation/20261206-error-message-next-preliminary-v1/`。

通过的两端 full 均包含合同自检与十条静态命令：格式、类型、严格 lint、单测、复杂度、文本审计、前端模式审计、构建、构建安全及包体预算。通过 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000` 为每条静态命令设置 20 分钟时限，未改默认值，也不是整个 runner 的总时限。预算显示 root / Next 的 JS 为 1.76 / 1.74 MiB、CSS 为 732.4 / 759.4 KiB、images 为 1.91 / 1.85 MiB；两端最大 JS 均 139.4 KiB、最大 CSS 均 166.4 KiB、首页初始资源均 6 / 8，全部通过。不从显示值推定精确字节或性能收益。

focused 回执覆盖七份选定源码、spec 与文档。full 在 `main` 的前置 HEAD `10663d732eb1cfe77b242aedf877d849b3dfe5d6` 上记录三份 staged 文档与四份 unstaged 源码/spec；每轮保存 45 份选定输入，即三份文档与两应用各 21 份输入。三次 full 的前后字节数、raw / CRLF 转 LF 哈希及 Git 窗口均一致；快照逐项复算匹配。这是 preliminary 工作区运行，选定输入不是完整执行依赖闭包；原 index-empty capture / mapper 未执行，没有 clean-commit full 或提交 blob 归属结论。

两个通过的 full 已独立核对实际 summary、十份底层命令回执、完整末尾单测汇总及 45 份快照，未发现不一致。报告位于 `output/migration/error-message-lookup/MAIN-FULL-PASS-REVIEW-v2.md` 与 `NEXT-FULL-PASS-REVIEW-v1.md`；v1 失败报告继续保留。

本节与路线图本次更新发生在 full 之后，不属于上述 full 当时的文档输入。三份文档另通过定向 Prettier 检查、仓库 text-style 审计与 `git diff --check HEAD`，这些检查不改记为新的 full。

本轮最初两次 Git 提交请求均在 CreateProcess 前因自动审批等待超时而未启动，当时没有提交、提交 hook、推送或对应 CI 回执。这是审批超时，与历史 P2 推送请求分开归因，不是测试失败或风险拒绝。用户随后明确授权继续重试提交并推送；历史文档已独立提交为 `b1f11291`，API 四文件修复已提交为 `96a1d7d7`，正常提交 hook 均通过。推送与对应 CI 待实际结果另行登记。

identity i18n 与 toast spy 将 focused 证据限定在 handler 边界，不构成真实 vue-i18n、完整 client、status 0、UI、HTTP 500 或 prototype pollution 复现。full 未执行冻结安装、独立依赖 audit、浏览器、受控站点或生产阶段；构建安全不替代公告扫描，应用类型门禁不表示 Vitest 测试项目类型检查通过。既有类型债、Next RC peer 及 P1-06 / P1-08 边界保留，本轮没有产品性能或发布验收结果。

## 2026-12-06 媒体缓存命中访问时间后台更新（preliminary）

两端真实 `handleFetch` 路由至 `cacheFirstMedia` 时，在媒体策略首次 await 前同步登记 lifetime。成功后，命中路径交付 `cache.match` 提供的同一个 Response，访问时间更新由每个 Worker 一个后台 slot 执行。busy 时跳过可选 touch，不排队、不调用 helper，也不推进五秒 throttle；slot 仅在真实 helper settle 后释放，没有 timer 或超时 race。跳过不重放、不自行推进 lastAccess；同一记录没有其他成功更新时，旧值继续参与淘汰排序。容量 1 尚无性能调优结论。无 hook 或同步登记抛错时保留原 awaited touch，不受该 slot 限制。

旧实现 focused red 为 main 5 passed / 12 failed / 17 total、Next 2 passed / 9 failed / 11 total，均 exit 1。多数首先失败于 waitUntil 次数；两个 busy 用例首先显示 IDB 挂起时响应未交付，main 另两项首先缺少 lifetime，首败后的断言不算已执行。应用四份生产候选后，green-v1 分别 17/17、11/11，均 exit 0。首次定向 lint 的两处 prefer-const 经合并声明赋值修复，断言不变；随后定向 ESLint、六文件 Prettier 通过。最终四文件 SW regression green-v2 为 main 128/128、Next 122/122，均 exit 0、无跳过。

回归使用真实 handler / strategy / runtime 及 mock IDB、Cache Storage、fetch、SW globals，覆盖 held get / put、同 Response 与完整正文、slot busy / 无队列 / 重试、立即和迟到拒绝恢复及对应未处理拒绝断言、两种 awaited fallback、miss 原等待链和 stream 路由差异。

| full 运行                         | 已确认结果                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main preliminary-v1，旧 61 项     | failed / exit 1。合同、format、type-check、lint 通过，第四条 unit 失败，后六条未执行。373 文件：371 passed / 2 failed；3,189 测试：3,176 passed / 12 failed / 1 skipped。                               |
| main preliminary-v2，旧 61 项     | passed / exit 0。合同和十条静态命令通过，373 文件全通过；3,189 测试：3,188 passed / 1 skipped。                                                                                                         |
| Next preliminary-v1，旧 61 项快照 | incomplete。运行句柄消失，无外层终态回执或 summary；仅合同 details issues=0、format 与 type-check 的 passed 收据可证。退出码、终止原因、后续命令及本轮输入 / Git 前后一致未知。                         |
| Next preliminary-v2，旧 61 项     | failed / exit 1，signal=null、spawnError=null。合同、format、type-check、lint 通过，unit 一个测试超时，后六条未执行。368 文件：367 passed / 1 failed；3,122 测试：3,119 passed / 1 failed / 2 skipped。 |
| Next preliminary-v3，新 63 项     | passed / exit 0，signal=null、spawnError=null。合同 issues=0，十条静态命令全部通过。368 文件全通过；3,122 测试：3,120 passed / 2 skipped。                                                              |
| main preliminary-v3，新 63 项     | passed / exit 0，signal=null、spawnError=null。合同 issues=0，十条静态命令全部通过。373 文件全通过；3,189 测试：3,188 passed / 1 skipped。                                                              |

main v1 的 clean 用例在产品清理命令前创建 external junction 夹具时收到 `EPERM`；另 11 项配置隔离用例路径数组为 `[]`，根因未确立，不能并归 junction 或沙箱错误。unit 为 425,804ms、exit 1、signal null，未触发单命令上限。main v2 在放宽沙箱限制后完成，旧失败保留。

Next v2 唯一失败为 `auth bootstrap helpers > does not reference the retired public passwordless options facade`，直接错误为 `Test timed out in 10000ms`，用例耗时 15,946ms。unit 回执 1,064,147ms、exit 1、signal null、timedOut=false，20 分钟命令上限未触发。证据只确立该单例超时，未确立 retired facade 引用违规或硬件、系统负载、沙箱等更深原因。复杂度、text-style、frontend-patterns、build、build security、bundle budget 六条未执行，Next v2 没有这些通过结果或 bundle 数值。

v2 退出后，两端仅给该全源码扫描集成用例设置独立 `30_000` 时限，并补说明、格式化；`src/functions/scripts` 范围、扩展名过滤、`expect(offenders).toEqual([])` 和既有 withFileTypes 遍历不变。全局 testTimeout / hookTimeout 仍为 10,000ms，生产逻辑未因此调整。递归读取源码的扫描使用单独预算，不代表已确立硬件或负载根因。两端随后 `scan/green-v1` 各单独运行该文件，均 19/19 passed、0 failed、0 skipped，exit 0、signal=null、spawnError=null；该定向结果与下述 full v3 分别归属。

main v2 的 Vitest duration 为 308.32 秒、unit 回执为 309,163ms，口径不同，均不作产品性能比较。其 JS / CSS / images 显示值为 1.76 MiB / 732.4 KiB / 1.91 MiB，最大 JS 139.4 KiB、最大 CSS 166.4 KiB，首页初始资源 6 / 8，预算通过，仅归属旧输入。main v2 的 1 skipped、Next v2 的 2 skipped 由各自汇总确证；条件源码相容但保存的 unit tail 不含相关文件行，不能逐例归属，也不从另一端借预算或通过结论。

两端 preliminary-v3 各自完成合同与十条静态命令：格式、类型、严格 lint、单元测试、复杂度、text-style、frontend-patterns、构建、构建安全及包体预算。7 个阶段中选中并完成合同与 local-static 两个阶段；hook、浏览器、受控站点和生产阶段未选中。两端均由独立审查逐项核对 63 份快照的字节数、raw / LF SHA-256、before / after、审查时当前输入、安全投影、阶段文件、十份回执及保存尾部；输入和 Git 运行窗口一致。63 项由两应用各 30 项与三文档组成，仅证明选定输入，不是完整依赖闭包。

| preliminary-v3 指标     | main                            | Next                            |
| ----------------------- | ------------------------------- | ------------------------------- |
| unit 回执 / Vitest 时长 | 491,256ms / 486.23s             | 573,292ms / 571.68s             |
| 外层整轮耗时            | 661,875ms                       | 726,506ms                       |
| JS / CSS / images       | 1.76 MiB / 732.4 KiB / 1.91 MiB | 1.74 MiB / 759.4 KiB / 1.85 MiB |
| 最大 JS / 最大 CSS      | 139.4 KiB / 166.4 KiB           | 139.4 KiB / 166.4 KiB           |
| 首页初始资源            | 6 / 8                           | 6 / 8                           |

两端本轮预算分别通过；显示尺寸为回执舍入值，不反推精确字节。时长分别对应 unit 命令、Vitest 与外层整轮，不登记为产品延迟收益。main v3 的 1 skipped 与 Next v3 的 2 skipped 仅按各自终端汇总确证，保存尾部缺少相关文件行，条件源码也不在所选快照中，不逐例归因或沿用历史说明。

旧 wrapper 的 focused / regression / full 选择 61 项：三份文档及每应用 29 项，不含两端 auth-bootstrap spec。Next v2 未保存失败 spec 原样输入，当前调整后源码不能补成历史快照。新 `run-verification-v2.mjs` 为 scan / full v3 加入这两份 spec，共 63 项。两端 scan 收据各有 63 项相同的 before / after 记录，inputsUnchanged / gitUnchanged=true。已完成旧运行只按各自 61 项终态记录归属；Next v1 仅有起始快照，不能套用结束对账，更不能把旧 full 追认为 63 项验证。

外层收据与快照位于 `output/migration/media-hit-touch/{focused,regression,scan,full}/{main,next}/`；full 内层为 `output/validation/20261206-media-hit-touch-main-preliminary-vN/`、`apps/next/output/validation/20261206-media-hit-touch-next-preliminary-vN/`。静态命令仍传入 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000`，不改 runner 默认值；这是逐命令 20 分钟，不是整轮总时限或恢复方案。历史独立审查保留于 `MAIN-FULL-REVIEW-v1.md`、`MAIN-FULL-PASS-REVIEW-v2.md`、`NEXT-INCOMPLETE-REVIEW-v1.md`、`NEXT-FULL-REVIEW-v2.md`；v3 独立审查为 `MAIN-FULL-REVIEW-v3.md` 与 `NEXT-FULL-REVIEW-v3.md`，均位于同一媒体证据目录。

本轮 full 是前置 `main` HEAD `10663d73` 加当时未提交修改的 preliminary 工作区验证。61 / 63 项不是完整依赖闭包、clean-commit full 或提交 blob 证明；后续文档格式 / 文本检查单独归属，不回写 full 输入。旧错误消息 full 保持自身归属。前节[错误消息修复](#2026-12-06-api-错误消息继承属性查表修复preliminary)的历史审批结果保留。

获准重试后，SW 六文件独立提交为 `586bbc5f`，扫描测试两文件独立提交为 `db19b446`，正常提交 hook 均通过。拆分期间 hook 曾额外纳入文档；未推送提交经修订，文档先逐字节备份、临时隔离，再原样恢复，最终 SW 提交仅含六个预期路径。本次提交登记后的三文档格式与文本检查单独保存于 `output/migration/media-hit-touch/docs/final-v3/`；最终提交 blob 对账、推送与新 CI 回执保存在 `output/migration/media-hit-touch/git-resume-20261206-v1/`，按实际执行结果判定，不据目录存在推定成功。此处不预先登记推送或 CI 通过。

本轮只改 hit-touch，miss 的正文读取、大小计算、cache.put、metadata / limits 等待链及 main image-stream / Next video-stream 差异保持原样。旧 awaited 响应 promise 已保活，缺少单独媒体 waitUntil 不直接登记为旧生命周期缺陷。IDB helper 按 request success / error 结算，不证明 transaction complete 或 durable commit。所用 full 未执行冻结安装、独立依赖 audit、浏览器、站点或生产阶段；build security 不替代公告扫描，应用类型门禁不代表 Vitest 测试项目类型检查。没有新增设备时延、真实 SW 或发布验收结果，P1-06 整项和未知长度 miss 仍未完成，既有原型不重复计为本轮产品验证。

## 2026-12-06 IndexedDB 写事务终态结算（preliminary）

上一轮媒体 hit-touch 交付已完成：历史文档 `b1f11291`、API 修复 `96a1d7d7`、SW 更新 `586bbc5f`、扫描测试 `db19b446` 与最终文档 `f1569401` 已通过正常提交、推送 hook，推送到 `main`；远端 SHA 为 `f156940194b6d4820fc8ac3f3c29618781a0b72b`，与本地一致。[CI 47570464909](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47570464909) 两应用均 completed / success，冻结安装、独立 `bun audit`、合同与十条静态命令通过。CI main 为 373 文件、3,186 passed / 3 skipped / 3,189 total；Next 为 368 文件、3,119 passed / 3 skipped / 3,122 total。该结果归属上一轮输入，不沿用本地 preliminary-v3 的 skipped 数，也不构成浏览器、产品性能或发布验收。

本轮两端 `idbPut` / `idbDelete` 共用局部 `idbWrite`，已创建的写事务仅在 `complete` / `abort` 后结算。request success 不结算；request error 与 transaction error 记录首错，不调用 `preventDefault()`。`complete` 在没有记录错误时 resolve，否则 reject；`abort` 按首错、`tx.error`、兜底 `AbortError` 取拒绝原因。错误使用 `{ reason: unknown }` 包装，保留同步 `throw undefined`。事件处理器先于 objectStore 获取和请求入队安装；入队同步抛错后记录错误并尝试 abort，即使 abort 抛错仍等待真实终态。开库或创建事务失败立即 reject。公开 helper API 不变。

每端新增 29 项：put / delete 各 13 项，以及 3 项真实 `handleFetch → strategies → idbGet/idbPut` 集成测试。旧实现 red 各为 4 passed / 25 failed / 29 total，exit 1，25 项均为断言失败，没有 timeout 或环境失败。修复后六文件 SW regression green-v1 为 main 159/159、Next 153/153，均 exit 0、无跳过；新增 29 项名称集与 red 一致且全部执行。六文件为 `idbWrite.spec.ts`、`idb.spec.ts`、`fetch.spec.ts`、`strategies.spec.ts`、`runtime.spec.ts`、`navigation-redirect.spec.ts`。两端定向 ESLint 通过；新 spec 的首次格式问题经 Prettier 修正，随后格式检查通过。

集成测试控制连接、Cache Storage 与网络，确认缓存 Response 先交付，request success / error 后 lifetime 仍 pending，busy 时不启动新事务，也不推进该 URL 的五秒 throttle；事务 complete / abort 后才释放 slot，后续请求重新获得执行机会。mock 事件测试不等同于浏览器原生 IDB 或真实 SW 生命周期验收。`complete` 也不表示强制磁盘 durable commit。

| full 运行           | 已确认结果                                                                                                                                                               |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| main preliminary-v1 | failed / exit 1。合同、format、type-check、lint 通过；第四条 unit 失败，后六条未执行。374 文件：373 passed / 1 failed；3,218 测试：3,216 passed / 1 failed / 1 skipped。 |
| Next preliminary-v1 | passed / exit 0。合同与十条静态命令通过，369 文件全通过；3,151 测试：3,149 passed / 2 skipped。unit 回执 930,430ms。                                                     |
| main preliminary-v2 | passed / exit 0。合同与十条静态命令通过，374 文件全通过；3,218 测试：3,217 passed / 1 skipped。unit 回执 892,054ms。保持源码、配置、断言及各级时限，串行重跑。           |

main v1 唯一失败为 `dev-server-guard.spec.ts:39` 的 `allows Vite to select the next available default port`：`await resolveConfig({}, 'serve')` 超过该用例独立 30 秒时限。unit 回执 950,873ms，未触发 20 分钟命令上限。根因未确立，不归因为硬件、负载或沙箱。失败记录保留；随后保持源码、配置、断言和时限，串行执行 main v2，所选 30 项已按终态核对。上述 skipped 仅按各自汇总登记，不逐例归因。

本轮 wrapper 为 `output/migration/idb-write-terminal/run-check.mjs`，外层证据位于 `output/migration/idb-write-terminal/{focused,regression,full}/{main,next}/{red-v1,green-v1,preliminary-vN}/`；full 内层分别为 `output/validation/20261206-idb-write-main-preliminary-vN/` 与 `apps/next/output/validation/20261206-idb-write-next-preliminary-vN/`。每轮选两应用各 15 项，共 30 项，保存原样快照、before / after 字节数与 raw / LF SHA-256。red / green 四轮的 120 份快照已独立复算匹配，审查见 `output/migration/idb-write-terminal/RED-GREEN-REVIEW.md`。main v1、main v2 和 Next v1 的 before / after 均一致，且与 green 的所选 30 项相同；独立审查分别为 `MAIN-FULL-FAILED-REVIEW-v1.md`、`MAIN-FULL-REVIEW-v2.md` 和 `NEXT-FULL-REVIEW-v1.md`，均位于同一证据根目录。30 项不是完整执行依赖闭包，本 wrapper 没有独立 Git 窗口快照，不构成 clean-commit full 或提交 blob 证明。

full 仍传入 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000`，即逐命令 20 分钟，runner 默认值未改。十条静态命令为格式、类型、严格 lint、单测、复杂度、text-style、frontend-patterns、构建、构建安全与包体预算；失败后未运行的命令不登记通过。本轮 full 未执行冻结安装、独立 audit、浏览器、受控站点或生产阶段。上一轮 CI 的冻结安装和 audit 保持自身归属；build security 不替代公告扫描。

独立 bounded-tap 原型已启动 Chrome/157.0.8103.50，但 SW 注册收到 `unknown error occurred when fetching the script`，结果为 0 cases / 0 passed / 0 failed、success=false、exit 1，未执行 12 场景。runId 为 `16915c82-d056-4904-8d32-395842663775`；证据为 `output/migration/media-response-path/tap-prototype/browser/results.json` 与 `terminal-20261206-await-executable.log`。结果记录 5 项 cleanupIssues，browser.close 与所拥有子进程退出未确认，临时 profile 已保留，精确路径记录于本地 results；fixture / proxy listener、socket、forwarded 与 timer 已清理为 0。该失败不构成产品原型接线依据。此前 `ECONNRESET` 和两次审批等待超时未启动的记录继续保留。

修复仅覆盖已启动的 put / delete 写事务。`idbGet`、`idbGetAll`、`getMediaMetaStats` 仍按 request 结算，`enforceMediaLimits` 自有事务与 `clearAllCaches` 的 Promise.all fail-fast 行为未改。未知长度 miss 仍等待正文读取、大小计算、Cache.put、metadata 与 limits；main image-stream / Next video-stream 差异保留。P1-06 整项、真实 SW 与性能测量仍 open，没有本轮产品性能或发布验收结论。

四文件源码与测试提交为 `8528eedfa623bab885272c43a43e9564b2522096`，两应用正常提交 hook 通过。随后在干净 main、文档修改前执行 `map-source-commit.mjs`；`source-commit-attribution-v1.json` 确认该提交恰含四个路径，四份成功回执的 30 项快照、当前 raw / LF 与提交 blob LF 均匹配。该归属检查不将提交前 full 改记为提交后重跑。

三份文档在 full 后更新，最终格式与 text-style 检查单独保存于 `output/migration/idb-write-terminal/docs/final-v2/`，差异检查另行执行 `git diff --check`；它们不回填 full 输入。推送、远端 SHA 与新 CI 的实际结果由 `output/migration/idb-write-terminal/delivery-v1/delivery-receipt.json` 记录，与本地验证分开归属。

该轮源码 `8528eedf` 与文档 `8e16e170` 已通过正常提交和推送 hook，并推送到 `main`。最终 SHA 为 `8e16e170770ae73fe5ac5aa9760dce463120a919`；交付收据记录本地 HEAD、origin/main 与查询到的远端 main 一致，工作区干净。[CI 47585162740](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47585162740) 的 attempt 1、push/main 已 completed / success，两端冻结安装、独立 `bun audit`、合同与十条静态命令成功。下载产物确认 Linux main 为 374 文件、3,215 passed / 3 skipped / 3,218 total，Next 为 369 文件、3,148 passed / 3 skipped / 3,151 total；与此前 Windows 本地结果分别登记。

## 2026-12-06 构建 Git 元数据的执行边界与目录来源

两端构建配置原先通过 shell 同步查询 Git，未显式设置 timeout / maxBuffer，并继承进程 cwd；SW version 从传入目录读取 package.json，却没有将该目录交给 Git。现在各应用使用本地 `build/vite/gitMetadata.ts`，通过 `execFileSync('git', args)` 传入参数数组，设置解析后的应用目录、UTF-8、逐查询 2 秒 timeout、16 KiB maxBuffer、隐藏 Windows 窗口以及忽略 stdin / stderr。Vite 从配置文件的 `import.meta.url` 得到 `CONFIG_ROOT`，同时传给 build hash 与 SW version helper；新 helper 纳入各自 `tsconfig.vitest.json`。

成功输出仍只 trim，成功空串不触发 fallback；build hash 失败仍返回 `unknown`，SW hash / commit count 分别保持原时间片 / `0` 回退。每次调用重新查询，失败后的下一次可以恢复。package 文件缺失或 JSON 错误仍先抛出，版本格式与缺失 / 空版本默认值保持不变。

| 检查                     | 实际结果与边界                                                                                                                                                                                                                                                                      |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 旧实现 focused red-v1    | 两端各一文件，12 passed / 3 failed / 15 total，exit 1；三个断言失败覆盖参数数组、有限查询选项和显式 cwd。                                                                                                                                                                           |
| 修复后五文件 regression  | main green-v2 与 Next green-v1 各 72/72，exit 0、无跳过，覆盖 SW version、build hash、artifact-output、dev-server-guard 与 screenshot-mock。main green-v1 的 71 passed / 1 failed 保留：完整配置加载超过独立 30 秒，原样串行重跑通过，根因未确立。                                  |
| 构建配置类型检查         | 两端 `tsconfig.node.json` 的 baseline-v1 与 green-v1 均 exit 0。Vitest 类型项目仍 exit 1：原始 baseline 为 main 419 / Next 389；各剔除新增 spec 在 helper 创建前的一条瞬时 TS2307 后，与 green 的 418 / 388 个完整诊断块及顺序一致，没有新增，不计为类型项目通过。                  |
| 真实跨目录配置探针       | 两端 exit 0。仓库外 cwd 没有 package.json，ambient Git 均 status 128；Vite 默认 bundle loader 加载各自绝对配置，build hash / SW version 与应用根的真实 Git 和 package 一致，进程 cwd 未变。                                                                                         |
| main full preliminary-v1 | failed / exit 1。合同、格式、类型、严格 lint 通过；unit 在 1,200,000ms 命令上限后 timed-out，回执 duration 1,205,074ms，后六条命令未执行。尾部列出配置归属文件 11 failed、clean 文件 1 failed，没有完整套件汇总，不登记全套件数量或断言根因。                                       |
| main full preliminary-v2 | failed / exit 1。合同与前三条静态命令通过，unit 718,740ms、exit 1，未触发命令上限；376 文件中 375 passed / 1 failed，3,241 passed / 1 failed / 1 skipped / 3,243 total。唯一失败为 `dev-server-guard.spec.ts:39` 的 `resolveConfig({}, 'serve')` 超过独立 30 秒；后六条命令未执行。 |
| Next full preliminary-v1 | passed / exit 0。合同与十条静态命令、构建、安全及预算全部通过；371 文件全通过，3,174 passed / 2 skipped / 3,176 total。unit 回执 581,176ms，Vitest duration 578.08 秒，二者口径不同。                                                                                               |

本地双应用 full 并非全部通过，不再为该 30 秒配置加载失败盲目重跑或修改既有 loader、断言及超时，main 原因仍待调查。源码提交为 `800efd2aa5de42e28b744fd16733c6d35f7a1862`，文档为 `ecdb2406f2a5bf762ad27438e77cc850bec9d822`。首次 push 因两端 `sw-cache-version.spec.ts:59` 的中文注释被 main 严格 lint 阻断，exit 1，证据保留在 `output/migration/build-git-metadata/delivery-v1/`。仅翻译这两处注释后形成最终提交 `dadfffeb31056ae521735df9a0a12f8a63aa7a4e`，正常 hooks 与 push 均通过，当时本地、tracking 与独立远端 main 一致且工作区干净。

该最终 SHA 的 [CI 47597599129](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47597599129) completed / success；两端冻结安装、独立 audit、合同与十条完整静态命令均成功。下载的 Linux main 回执为 376 文件、3,240 passed / 3 skipped / 3,243 total，Next 为 371 文件、3,173 passed / 3 skipped / 3,176 total；两端 `sw-cache-version` 15 项、`build-hash` 10 项和 `dev-server-guard` 6 项明确通过。最终证据位于 `output/migration/build-git-metadata/delivery-v2/` 的 `delivery-receipt.json`、`ci-run.json` 与 `final-git-state.json`。P2-04 实施与静态交付已完成，不改记本地 main 失败，也不扩大为原生 OS 超时、整个 Vite build 的 cwd 独立、产品性能或生产验收。

证据位于 `output/migration/build-git-metadata/`。本轮三次 full 的两应用共 34 项选定输入快照及 before / after 一致；较早 Node baseline 选 32 项。config-root 探针另记每子进程 5 项输入与运行时观察。选定输入不是完整执行依赖闭包，临时 cwd 的运行时记录不证明该目录当前仍存在；后改三文档单独检查，不回填 full 快照。本地 full 的逐命令 20 分钟 override 未改变 runner 默认值，也没有执行新的冻结安装、独立依赖 audit、浏览器或生产阶段。跳过只按各自汇总登记。

2 秒是每次 Git 查询的 timeout 配置；同步 API 发出终止信号后仍等待子进程退出，不是绝对墙钟保证。mock `ETIMEDOUT` 仅验证配置和回退，不是原生 OS timeout 验证。本修复不声称解决历史或本轮 30 秒配置加载超时。跨目录探针只验证元数据接线：`loadEnv` 仍用 `process.cwd()`，SW plugin 仍用 `resolvedConfig.root`；继承的 Git 环境未清理，仍可影响目录归属。没有整个 Vite build 与 cwd 无关、产品性能、浏览器或生产验收结论。

## 2026-12-06 媒体 miss 有界副本与维护终态（preliminary）

本轮两端 `cacheFirstMedia` 的可缓存网络 miss 已接入客户端驱动 tap。真实 `handleFetch` 在策略第一次 await 前同步登记 `waitUntil` lifetime；登记成功后，响应交付不再等待完整正文或缓存持久化。未知长度正文由客户端消费驱动收集，已知长度响应也走同一 admission 边界。无 hook 或同步登记抛错时保留原 awaited `manageMediaCache` fallback；原 awaited 响应 promise 已保活，不将缺少独立 waitUntil 直接改记为旧生命周期缺陷。根图片 stream / Next 视频 stream 路由差异保留。

每个 Worker 最多一个 tap，没有队列；busy 时直接返回原响应，不取得 reader 或保留额外正文。tap 的交付流设置 `highWaterMark: 0`，只有客户端需求才读取原流。两端 `MEDIA_CACHE_TAP_LIMITS` 为 16 MiB、256 块和从收集开始计算的 15 秒绝对截止；有效已知长度超过字节预算时直接绕过。每块仅复制对应 view 的精确字节；超出字节 / 块预算或达到截止时只放弃副本并结束该次可选收集，在线正文继续转发。客户端取消则放弃副本并将取消传给原 reader；流读取错误仍交付客户端。上述限制不是整个进程内存上限，收集截止也不是存储操作上限。

仅 EOF 后构建缓存候选并开始持久化，依次等待 Cache.put、metadata 写事务、stats 只读事务和 limits 淘汰事务及其 Cache.delete。进入持久化后清除收集 timer，slot 与登记 lifetime 等待实际持久化结算，拒绝立即挂接处理；没有超时 race 或提前释放正在持久化的 slot。可选存储失败不会让已交付的在线正文失败。收集因预算或截止提前结束后可接纳下一次 tap，旧在线流仍可继续转发；客户端取消会传播至原 reader。单 slot 约束的是可选收集 / 持久化，不是所有在线流。

tap 使用 `new Response` 重建交付响应与缓存候选，保留 status、statusText、headers 和转发正文；原 `type`、`url`、`redirected` 无法随构造器保留。这些元数据不宣称透明。原型的浏览器观察也不能代替产品调用方对这些属性的验收。

两端 `getMediaMetaStats` 现在等待 readonly transaction 的 `complete` / `abort`，游标 EOF 或 error 不提前返回；错误仍降级为 `null`，但只在终态后降级。`enforceMediaLimits` 已提为各应用本地模块，事务监听先于 objectStore / index / cursor 操作安装；request / transaction error 只记录首错，不 `preventDefault()`。同步 setup 或 cursor handler 异常尝试 abort 后继续等真实终态，包含 abort 自身抛错与原错误为 `undefined` 的情况。开库或创建事务失败没有存活事务可等待，直接按既有错误路径结束。

每个启动的 Cache.delete 都立即安装成功 / 失败处理，事务终态后继续等全部删除结算，避免首个拒绝导致其余删除尚在进行时提前返回。Cache.delete 的 `false` 与拒绝仍被容忍，metadata 仍先删、每轮最多尝试 50 次淘汰；不提供跨 IndexedDB / Cache Storage 原子性、孤儿修复或单轮必然降至限额的保证。`idbGet` / `idbGetAll` 与 `clearAllCaches` 的独立等待语义不属于本轮修改。

| 检查                        | 当前草稿记录与边界                                                                                                                                  |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 旧 miss 定向 red            | 两端各 2 passed / 2 failed / 4 total；旧实现的交付 promise 在可读正文或 held 持久化条件下仍 pending。此失败记录保留。                               |
| main 中间八文件回归         | 196 passed / 1 failed / 197 total。unknown-length 生命周期夹具仅等待 nextTurn，未等待真实 Blob 持久化需要的后续 turn；该轮保持失败。                |
| 夹具修订后 main tap / fetch | 两文件 54/54 passed。夹具改为等待已登记 lifetime，产品收集截止、断言目标和持久化等待边界不因该失败放宽。此两文件结果不替代最终九文件或完整套件。    |
| Next 中间八文件回归         | 191/191 passed；最终九文件结果独立登记。                                                                                                            |
| 应用类型                    | 两端 app type-check 通过；不代表 Vitest 测试项目类型检查通过。                                                                                      |
| 最终两端九文件回归          | main 231/231、Next 225/225，均通过；此定向结果不替代完整套件。                                                                                      |
| 本轮 TypeScript ESLint      | 两端共 18 份 TypeScript 文件零警告通过。                                                                                                            |
| Vitest 测试项目类型         | main exit 2、288 条诊断；Next exit 2、256 条诊断。再次筛查两端本轮各五份 SW 生产文件及四份测试文件均无匹配；整个测试项目仍未通过类型检查。          |
| main 完整门禁 v1            | 沙箱内 exit 1；379 文件中 377 passed / 2 failed，3,302 passed / 12 failed / 1 skipped / 3,315 total。具体失败与独立重试见下文。                     |
| main 完整门禁 v2            | 沙箱外 unit 为 379 文件通过、3,314 passed / 1 skipped / 3,315 total；后续 text-style 失败，完整门禁仍为 exit 1。                                    |
| main 独立补充检查           | text-style、frontend-patterns、build、build-security 与 bundle-budget 五条原命令全部 exit 0；不改记 main-v2 完整 runner 失败或拼接为 full passed。  |
| Next 完整门禁 v1            | 沙箱外 passed / exit 0；合同与全部十项静态命令通过，含构建、安全和预算。374 文件全部通过，3,246 passed / 2 skipped / 3,248 total；unit 385,360 ms。 |
| 产品浏览器                  | v1 / v2 均 0 passed / 1 failed、success=false、cleanupIssues 0；v3 静态准备与语法检查完成，两次自动审批超时均未启动。                               |
| 文档检查与交付              | 三份文档的格式、docsanitization 与文本风格检查通过。两笔实现提交已完成，文档提交、推送、远端 SHA 与对应 CI 按独立交付回执登记。                     |

上述 Vitest 类型检查按本轮实际环境登记；不与不同环境或版本的历史诊断数计算改善比例。生产应用类型检查通过和本轮文件无匹配，均不代表整个 Vitest 测试项目类型全绿。

main 完整门禁 v1 的 unit 命令在 551,707 ms 后退出 1，没有触发逐命令 600,000 ms 超时。unit 的两份失败文件为 `clean.spec.ts` 与 `vitest-tsconfig-isolation.spec.ts`：前者在调用产品清理命令前创建目录联接时出现 `EPERM`；后者 11 项转换均已通过正文 marker 断言，但 `tsconfigFilePaths` 返回空数组。相关临时路径含沙箱目录标记。随后在沙箱外保持源码、wrapper、参数与断言原样重跑这两份文件，14/14 passed、exit 0。此结果支持沙箱环境关联，没有证明某个路径字符的单独因果。原失败在 `output/validation/20261206-media-cache-miss/main-v1/` 保留，独立重试记录在 `output/migration/media-cache-miss/focused/main-environment-retry-v1.{json,log}`。

main 完整门禁 v2 在沙箱外执行，合同、format、应用 / Functions / Worker 类型检查、严格 lint、unit 与复杂度预算通过。unit 命令 exit 0、310,531 ms，379 文件全部通过，3,314 passed / 1 skipped / 3,315 total。随后 text-style 因本段文档的禁用措辞失败，完整门禁仍为 exit 1；patterns、build、security 与 bundle-budget 未执行，不将 unit 通过改记为完整门禁通过。回执在 `output/validation/20261206-media-cache-miss/main-v2/`；对应措辞已修订，后续检查另记。

Next 完整门禁 v1 已在沙箱外完成，`prepush-full` passed / exit 0。合同与全部十项静态命令通过，包括 unit、build、security 与 bundle-budget；374 文件全部通过，3,246 passed / 2 skipped / 3,248 total。unit 命令耗时 385,360 ms，Vitest 报告 384.45 秒，完整静态阶段耗时 455,261 ms；这些是不同计时范围，不登记为整轮或产品延迟。回执位于 `apps/next/output/validation/20261206-media-cache-miss/next-v1/`，摘要生成于 `2026-12-06T04:27:47.519Z`。该轮选择并完成合同与完整本地静态两个阶段；浏览器、受控站点和生产阶段未选择、未执行，不补记 main 通过或产品验收。此次后续文档补录需独立检查，不追认为该轮已检查的输入。

产品浏览器 v1 的 runId 为 `0d1aace4-48a7-4122-bbf4-5d69b87fca52`，结果位于 `output/migration/media-cache-miss/product-browser-v1/runs/0d1aace4-48a7-4122-bbf4-5d69b87fca52/results.json`。在线真实 img、Cache 中 93 字节正文的 SHA / metadata 与 waitUntil fulfilled 检查通过；离线没有新 FetchEvent，freshid / x-cached-at 断言失败，整轮 0 passed / 1 failed、success=false、cleanupIssues 0。同页媒体内存复用只是怀疑，尚非已证根因。

产品浏览器 v2 的 runId 为 `16eff7d0-2aaa-41c5-a0a6-a33f40566681`，结果位于 `output/migration/media-cache-miss/product-browser-v2/runs/16eff7d0-2aaa-41c5-a0a6-a33f40566681/results.json`。在线导航后的全新 document / controller、同 Worker 与离线负对照检查通过，随后约 10.2 秒报 `Real image consumer timed out`，stack 位于 offline consume；缺少离线事件与 state 诊断，尚不能归因。整轮 0 passed / 1 failed、success=false、cleanupIssues 0，不能登记为产品验收通过。

产品浏览器 v3 已在 `output/migration/media-cache-miss/product-browser-v3/` 完成静态准备与三份脚本语法检查，增加离线失败现场、真实 FetchEvent / waitUntil 状态和 native Cache / IDB 快照，不改变原消费者、断言或时限。两次沙箱外执行请求均因自动审批等待超时而未启动，没有新的 run 或浏览器结果。此未执行记录与 v1 / v2 的实际失败分别保留，不能登记为产品浏览器通过。

原型与产品验证分开登记。首次 `Socket ECONNRESET`、两次审批等待超时未启动、注册失败 runId `16915c82-d056-4904-8d32-395842663775` 的零场景与 5 项 cleanupIssues 均保留。后续独立原型 browser-v2（`fcd0f4c4-e6a1-45ea-bda2-9252bfb9a6b7`）和 browser-v3（`7c528b0c-0716-47e0-b643-e1f0363f8d90`）各 12 项断言通过，但离线负例的 `respondWith` 拒绝产生未处理拒绝报告，整体均 success=false，不能只按断言数量登记成功。

browser-v4 将该离线负例的 harness 处理改为返回 `Response.error()`，保留客户端离线 fetch 失败语义；runId `08310e1d-2da6-4ffd-95d7-9cba7e5732fd` 为 12/12、success=true，无未处理拒绝或 cleanupIssues。三轮结果位于 `output/migration/media-response-path/tap-prototype/browser-v{2,3,4}/results.json`；这是独立原型的真实浏览器回执，未导入两端产品策略，不建立产品真实 SW、产品性能或发布验收。产品 focused 证据另在 `output/migration/media-cache-miss/` 登记，不将原型通过改记为本轮产品浏览器通过。

main 独立补充检查回执为 `output/validation/20261206-media-cache-miss/main-supplement-v1/receipt.json`。`bun run audit:repo --only=text-style`、`bun run audit:repo --only=frontend-patterns`、`bun run build`、`bun run build:security-check`、`bun run check:bundle-budget` 均 exit 0，依次耗时 1,279 / 399 / 14,265 / 110 / 99 ms。此补充不是完整 `prepush-full` 重跑，main-v2 仍为 exit 1，不将局部结果拼接成完整通过。

实现已拆分为 `28c50350`（`fix(sw):等待媒体维护事务与缓存删除完成`，10 文件）与 `19de4498`（`perf(sw):按客户端读取缓存受限媒体副本`，12 文件，包含本项中文路线与验证记录）。三份文档的格式、docsanitization 与文本风格检查通过。本段记录提交前验证；最终文档提交、推送、远端 SHA 与对应 CI 以 `output/migration/media-cache-miss/delivery-v1/delivery-receipt.json` 的实际回执另行登记。产品浏览器 v3 尚未执行，历史各轮 full / CI 与本轮结果分开归因。没有新增设备时延或性能收益结论，P1-06 整项、受控站点与生产验收仍未完成。

媒体 miss 交付已完成：`28c50350`、`19de4498` 与文档 `452d9c0e` 经正常提交、推送 hook 后推送到 `main`，最终 SHA 为 `452d9c0ebb5499635505bda9305202362fa76c41`。[CI 47612374778](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47612374778) 已 completed / success；Static(main) `145964720144` 与 Static(next) `145964720298` 的冻结安装、独立 audit 与完整 `prepush-full` 均成功。此最终 SHA 的远端证据不改记历史 main-v2 本地失败，也不构成产品浏览器或性能验收；实际交付回执路径保持上段记录。

## 2026-12-06 搜索与评论测试夹具类型修复

两应用各修改六份 spec，没有本轮生产代码、依赖或类型配置改动。`SearchPage` 将默认状态创建与 overrides 合并分开，消除 `SearchState` 循环推导；`useSearchPageState` 的 mock 直接使用 Vue ref，移除手写品牌和空值占位。两种评论 Card 夹具使用领域类型并补齐必需字段，等待取消的 mock 使用 `Promise.withResolvers`；Form 的 Textarea stub 使用 `defineComponent`，图片验证 mock 使用服务签名。`null` 缩略图及显式缺省字段仍用于原防御测试，类型断言仅位于这些畸形输入边界。原测试声明、断言及取消监听均保留。

| 检查                         | main                              | Next                              |
| ---------------------------- | --------------------------------- | --------------------------------- |
| 本轮修改前完整测试类型检查   | exit 1，288 条诊断                | exit 1，256 条诊断                |
| 中间 after 检查              | exit 2，263 条诊断                | exit 2，231 条诊断                |
| 最终 types-final-v2          | exit 2，262 条诊断                | exit 2，230 条诊断                |
| 最终六文件运行测试           | 67/67 passed，无失败、跳过或 todo | 67/67 passed，无失败、跳过或 todo |
| 相关六文件 ESLint / Prettier | 零警告 / 通过                     | 零警告 / 通过                     |

诊断按文件路径、TS 错误代码和完整多行消息组成多重集，忽略诊断头的行列位移。修改前到最终每应用消除 26 条、无新增，其他诊断内容保持一致，所选六份 spec 无剩余诊断。中间 after 各新增一条 `CommentCard` 的 TS2379：夹具字段修正后，`attachTo: undefined` 暴露严格可选参数错误；现改为仅挂载到 body 时传入该键，原挂载和清理行为保留。中间结果继续保留，不回填成通过。

证据位于各应用的 `output/migration/vitest-type-debt/20261206-v1/`：`*-before.{json,log}`、`*-after.{json,log}`、`*-final-checks-v2.json` 与 `*-selected-focused-final-v2.json`；完整规范化比较为根目录的 `diagnostic-comparison-final-v2.json`。最终回执记录 Node 26.14.0、TypeScript 6.0.3、vue-tsc 3.3.14、Vitest 5.1.2，以及各自 Vue 版本；每应用所选 11 项输入前后一致。选择不是完整依赖闭包；修改前回执未保存当时工具版本或配置哈希，不能单凭回执独立证明这些历史指纹。这里只比较本轮实际日志，不与不同环境的历史诊断数量计算改善比例。

完整 Vitest 类型项目仍失败，`typecheck.enabled`、strict、include 与 exclude 均未调整。相关测试、格式与 lint 不能替代完整测试类型通过；本轮本地未重跑 `prepush-full`，最终提交、推送 hook 与对应 CI 另按 `output/migration/vitest-type-debt/20261206-v1/delivery-receipt.json` 实际结果登记。

本轮继续原样请求 product-browser-v3 两次，均因自动审批等待超时而未启动，记录于 `output/migration/media-cache-miss/product-browser-v3/start-attempts-20261206-continuation-v1.json`。没有新 runId 或浏览器通过结果。静态审查确认 Worker 与页面使用不同的离线 CDP API，负对照还需核对实际失败时机，页面可见性需现场观察；这些均未确立失败原因。P1-06、真实设备性能与产品验收继续保持未完成。

搜索与评论三笔提交已正常推送到 `add7f485f5280dd1a4294e3d6d72c732f0f20391`，独立远端 main 核对一致，交付时工作区干净。[CI 47616425154](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47616425154) 已 completed / success：Static(main) `145977481917` 与 Static(next) `145977481602` 各自冻结安装、独立 audit 和完整 `prepush-full` 成功。此最终 SHA 的远端检查不改记本地完整测试类型失败，也不构成产品浏览器或性能验收。

## 2026-12-06 首页、UI 与内容模型测试类型修复

第二批 P2-05 实际修改 main 11 份、Next 9 份 spec，没有生产代码、配置或依赖改动。首页 mock 补充 DOM 类型、用属性容器捕获延迟回调，QuickNav 提供完整 observer / entry，帖子预览夹具用 `satisfies PostListItem` 补齐必需字段。UI 的挂载 helper 使用组件公开 props，播放 mock 使用原生媒体签名，Turnstile render 参数引用现有 Window API；该 API 自身仍是宽泛选项类型，既有 callback 断言未因此增强。journal 的原 UUIDv7 文本经真实校验函数进入领域类型，显式 undefined / null / 换行标签及空白 URL 等防御输入保留。

根应用两个首页 srcset 用例现在直接调用真实零参数 API，分别验证 null / undefined；移除被 JavaScript 忽略的旧候选 URL 和各两条重复政策断言。详情的两组媒体用例也迁移当前公开 API，删除已失效的 resolver 参数和死 fixture，以及一条 `expect(calls).toEqual([])`；stream、fallback、null 和 placeholder 输出断言保留。相应用例准确改名。Next 的图片与详情 resolver 接口及原断言继续保留，没有为消除诊断扩大生产签名。

| 检查                        | main                                   | Next                                   |
| --------------------------- | -------------------------------------- | -------------------------------------- |
| 修改前完整测试类型检查      | exit 1，262 条诊断                     | exit 1，230 条诊断                     |
| 修改后完整测试类型检查      | exit 2，191 条诊断                     | exit 2，182 条诊断                     |
| 定向运行测试                | 11 文件，143/143 passed，无跳过或 todo | 10 文件，136/136 passed，无跳过或 todo |
| 所选 spec ESLint / 格式检查 | 零警告 / 通过                          | 零警告 / 通过                          |
| 诊断变化                    | 消除 71 条，无新增                     | 消除 48 条，无新增                     |

完整多行消息以文件、TS 错误代码及消息组成多重集，仅忽略诊断头的行列位移。其他诊断多重集完全相同，所选 spec 无剩余诊断。Next 未修改的 `homeImagePolicy.spec.ts` 仍参与上述定向测试、lint、格式与零诊断核对；Next 不存在 `models-copy.spec.ts`，未新增该文件。首次 Next 基线预检误列此文件，编译器未启动；单独保留 `next-before-start-failure.json`，修正清单后才采集表中实际基线。

证据位于各应用 `output/migration/vitest-type-debt/20261206-v2/`：`*-before.json`、`*-before-types.log`、`*-after-v1.json`、`*-after-v1-focused.json` 及各命令日志；完整比较为根应用 `diagnostic-comparison-v1.json`。前后回执均记录 Node、TypeScript、vue-tsc、Vitest、Vue 实际版本。main 18 项、Next 17 项所选输入的各次检查起止快照一致，所选配置、manifest、锁文件与 wrapper 在修改前后相同；快照不证明期间没有瞬态修改，这些选择也不构成完整依赖闭包。

完整 Vitest 类型项目仍失败，未调整 strict、include、exclude 或 `typecheck.enabled`。本轮本地执行上述定向检查，未重跑本地 `prepush-full`；正常提交、推送 hook、提交输入归属和最终 SHA 的双应用 CI，按 `output/migration/vitest-type-debt/20261206-v2/delivery-receipt.json` 的实际结果另行登记。没有新的产品浏览器、设备性能、受控站点或生产验收结果；P2-05 与 P1-06 仍未完成。

第二轮四笔提交已正常推送到 `8e11c0ef80dcf7db450e7cbdc7b0fb1ecbe95554`，独立远端 main 核对一致，交付时工作区干净。[CI 47619084222](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47619084222) 已 completed / success：Static(main) `145985835175` 与 Static(next) `145985835288` 各自冻结安装、独立 audit 和完整 `prepush-full` 成功。这不改记完整测试类型失败，也不构成产品浏览器或性能验收。

## 2026-12-06 设备、收藏、平台与路由测试类型修复

第三批 P2-05 修改两应用各 17 份 spec，没有生产代码、配置或依赖改动。设备与收藏的合法 ID 经真实 `assertUuidV7String` 进入领域类型；设备组件使用 `Device`，journal 收藏工厂引用 `FavoriteResponse['post_id']`。原请求 URL / payload、幂等键、取消、晚到请求、账号切换、缓存恢复与会话隔离断言保留。feedback 每端三项显式 `{ skipErrorToast: undefined }` 及一处带恶意 getter 的对象均保留，仅在这些非法输入处从明确的 `UndefinedFeedbackInput` 向公开 feedback 类型局部过渡；未扩大生产接口或 invoke helper，getter 未被读取及旧服务调用参数数量的断言继续执行。

平台 mock 使用原生 idle 回调签名、完整 `IdleDeadline` 和同步返回的 `ViewTransition`；全局替身配套恢复，延迟 resolver 改用属性容器，缺省 enabled 属性不传入。定时、取消、dispose、图片解码去重与 SW 更新动作的原有断言和时序保留。路由夹具补齐必需字段并提供 redirect 的 from 参数，保留 undefined / null / placeholder / 数组等坏 ID；Profile 从组件公开 props 收窄原有九个 section，未减少参数化场景。字典初始仍仅含 en，zh-CN / ja 延迟加载与替换场景保留；正则捕获缺失时明确抛错，动态属性改用索引访问。两端标题等既有产品差异保留。

| 检查                        | main                                   | Next                                   |
| --------------------------- | -------------------------------------- | -------------------------------------- |
| 修改前完整测试类型检查      | exit 1，191 条诊断                     | exit 1，182 条诊断                     |
| 修改后完整测试类型检查      | exit 2，138 条诊断                     | exit 2，129 条诊断                     |
| 定向运行测试                | 17 文件，142/142 passed，无跳过或 todo | 17 文件，142/142 passed，无跳过或 todo |
| 所选 spec ESLint / 格式检查 | 零警告 / 通过                          | 零警告 / 通过                          |
| 诊断变化                    | 消除 53 条，无新增                     | 消除 53 条，无新增                     |

完整多行诊断按文件、TS 错误代码和消息组成多重集，仅忽略诊断头行列位移。所选 spec 无剩余诊断，其他诊断多重集完全相同。证据位于各应用 `output/migration/vitest-type-debt/20261206-v3/`：`*-before.json`、`*-before-types.log`、`*-after-v1.json`、`*-after-v1-focused.json` 及各命令日志，根目录 `diagnostic-comparison-v1.json` 保存完整比较。两端均为 Node 26.14.0、TypeScript 6.0.3、vue-tsc 3.3.14、Vitest 5.1.2；Vue 分别为 main 3.5.47、Next 3.6.0-rc.18。每端 24 项所选输入在各次检查起止快照一致，所选配置、manifest、锁文件和 wrapper 前后相同；这些不是完整依赖闭包，起止快照也不证明期间没有瞬态修改。

完整 Vitest 类型项目仍失败，strict、include、exclude 与 `typecheck.enabled` 未调整。本轮本地执行上述定向检查，未重跑本地 `prepush-full`；正常提交和推送 hook、提交输入归属、远端 SHA 与最终双应用 CI 按 `output/migration/vitest-type-debt/20261206-v3/delivery-receipt.json` 的实际结果另行登记。没有新增产品浏览器、设备性能、受控站点或生产验收；P2-05 与 P1-06 仍未完成。

第三轮四笔提交已正常推送到 `80431b7d6aeec62ed23a75925e7f2c4568041b4c`，远端 main 核对一致，交付时工作区干净。[CI 47622738329](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47622738329) completed / success；Static(main) `145997250285` 与 Static(next) `145997250636` 各自冻结安装、独立 audit 和完整 `prepush-full` 成功。该结果不改记完整测试类型失败，也不构成产品浏览器或性能验收。

## 2026-12-06 认证、组件、journal 与离线测试类型修复

第四批 P2-05 修改 main 43 份、Next 38 份 spec，以及两端 `vitest.setup.ts`，没有生产代码、配置或依赖改动。认证 mock 对齐真实 user、signal、错误与 passkey 签名，延迟 resolver 保持在原 mock 内创建；组件测试使用实际控件 ID、原 ref 和 DOM 类型。journal 保留多语言切换前后的对象、节点与焦点身份断言，observer 夹具补齐原生字段，只读 ref 从同一可写源引用更新。两端产品差异、全部原断言、场景与异步顺序保留。

PostCard 的 `description: null`、预览自身含 undefined 的缩略图、首页 `pointerY: undefined` 及 post-copy 的 `textOrigin: undefined` 均保留原运行时对象和值，仅使用局部 `Omit` 契约视图。settings 通过具名旧快照类型保留同一代理对象及显式 `appearancePreset = undefined`。setup 使用 `Buffer.isEncoding` 收窄字符串后调用 `Buffer.toString`；不可识别的编码使用默认解码。未新增 any、忽略指令或双重 unknown 断言。

| 检查                               | main                                   | Next                                   |
| ---------------------------------- | -------------------------------------- | -------------------------------------- |
| 修改前完整测试类型检查（独立缓存） | exit 2，138 条诊断                     | exit 2，129 条诊断                     |
| 修改后完整测试类型检查（独立缓存） | exit 2，75 条诊断                      | exit 2，75 条诊断                      |
| 定向运行测试                       | 43 文件，417/417 passed，无跳过或 todo | 38 文件，364/364 passed，无跳过或 todo |
| 所选 spec 与 setup ESLint / 格式   | 零警告 / 通过                          | 零警告 / 通过                          |
| 诊断变化                           | 消除 63 条，含 setup 1 条；无新增      | 消除 54 条，含 setup 1 条；无新增      |

最初沿用项目缓存的 before 检查均 exit 1，诊断数量仍为 138 / 129。随后保持所选输入不变，以不存在的独立 `tsBuildInfoFile` 取得表中冷基线，前后检查也分别使用新缓存。main 暖冷消息只有 `client-report` 的 category union 顺序不同，Next 原 log 哈希相同；该差异不计为修复收益。`baseline-cache-comparison-v1.json` 保留此对照，实际收益只比较冷前与冷后。

证据位于各应用 `output/migration/vitest-type-debt/20261206-v4/`：原 `*-before.json`、`*-before-cold-v1.json`、`*-after-v1.json`、完整日志及定向 JSON。根目录 `diagnostic-comparison-v2.json` 以文件、TS 代码及完整多行消息作多重集比较，只忽略诊断头行列；拒绝漏记无定位 TS 报错，并核对前后清单、包版本、四种 after 命令和实际测试文件、每条测试结果。所选 spec 与 setup 无剩余诊断，其他诊断完全相同。main 50 项、Next 45 项所选输入的每次起止快照一致，所选配置、manifest、锁文件和 wrapper 前后相同；快照不构成完整依赖闭包，也不证明期间没有瞬态修改。

首次文档检查的格式与脱敏通过，text-style 因一处禁用措辞 exit 1；失败保留于 `docs-checks-v1.json`，措辞已修订，后续检查使用独立回执。

完整 Vitest 类型项目仍失败，strict、include、exclude 与 `typecheck.enabled` 未调整；剩余两端各 75 条为后续 Functions、审计脚本与脚本测试类型工作。本轮本地未重跑 `prepush-full`；正常提交和推送 hook、提交输入归属、远端 SHA 与最终双应用 CI 按该轮 `delivery-receipt.json` 的实际结果另行登记。没有新的产品浏览器、设备性能、受控站点或生产验收，P2-05 与 P1-06 仍未完成。

第四轮五笔提交已正常推送至 `389afd342c2630c7b4030a81cb8200e69dd9513c`。[CI 47628152407](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47628152407) completed / success，两端冻结安装、独立 audit 与完整 `prepush-full` 成功；该轮完整测试类型仍失败。实际结果见 `output/migration/vitest-type-debt/20261206-v4/delivery-receipt.json`。

## 2026-12-06 脚本契约、Functions 与测试类型门禁

第五批 P2-05 为两端各 12 个 JS / MJS 模块补充相邻声明，共 24 份，描述真实参数、结果及可选字段。审计脚本补齐严格结果类型与正则捕获等收窄；Functions 使用模块内 Cloudflare 类型引用隔离浏览器全局，完整测试项目补齐实际依赖的 Functions 源码。未排除测试或放宽严格选项。两应用新增 `type-check:tests` 并接入总 `type-check`，测试配置关闭仅检查直接依赖变化的假设。

| 检查                                    | main                                       | Next                                       |
| --------------------------------------- | ------------------------------------------ | ------------------------------------------ |
| 完整测试类型 `before-v1`，独立新缓存    | exit 2，75 条诊断                          | exit 2，75 条诊断                          |
| 最终完整测试类型 `after-v2`，独立新缓存 | exit 0，零诊断                             | exit 0，零诊断                             |
| `type-check:tests` 真实负例             | exit 2，报告预期 TS2322                    | exit 2，报告预期 TS2322                    |
| 快照外链新增回归 red                    | 2 failed / 2 passed                        | 2 failed / 2 passed                        |
| 首轮 27 文件 `focused-v1`               | 213 passed / 11 failed / 224 total，exit 1 | 206 passed / 11 failed / 217 total，exit 1 |
| 正常权限同命令 `focused-v2-approved`    | 27 文件，224/224 passed，exit 0，无跳过    | 27 文件，217/217 passed，exit 0，无跳过    |
| 快照外链 green，纳入上述定向运行        | 4/4 passed                                 | 4/4 passed                                 |
| ESLint，33 份代码文件含两份 `.d.mts`    | exit 0，零警告                             | exit 0，零警告                             |
| Prettier，35 份代码及配置变更文件       | exit 0                                     | exit 0                                     |

前后完整类型检查均使用各自不存在的独立 `tsBuildInfoFile`，各次所选输入的起止快照一致。负例临时加入字符串赋给 number 的测试文件，经实际 `bun run type-check:tests` 报告 TS2322 并退出 2；两端临时文件均已清理，所选控制输入哈希未变。该负例验证命令能拒绝测试类型错误，不计作产品回归失败。

外链契约复核发现 `platform: ['youtube']` 因键转换进入结果，`target_post_id: [合法 UUIDv7]` 通过正则转换后在 `.toLowerCase()` 抛错。每端新增两项回归，保留原两项：非字符串平台被跳过，非字符串目标仅省略目标字段，合法链接及其他字段保留。真实 red 均为 2 failed / 2 passed，两端 JS 补字符串守卫后，green 均为 4/4 passed。

首轮定向运行的两端 11 项失败均来自配置隔离回归，Oxc 的 `tsconfigFilePaths` 返回空数组，原始失败继续保留。随后在正常权限下执行同一命令，分别通过全部 224 / 217 项；没有修改断言、超时或减少所选 27 份测试文件，不据此断言首轮失败的环境根因。

证据保留在各应用 `output/migration/vitest-type-debt/20261206-v5/` 的 `*-before-v1.json`、`*-after-v2.json`、`*-type-gate-negative-v1.json`、`*-snapshots-red-results.json`、`*-focused-v1.json`、`*-focused-v2-approved.json` 及对应测试 JSON 和日志，均不随源码提交。所选输入不是完整依赖闭包，起止快照不证明期间没有瞬态修改。

本轮六笔提交经正常提交与推送 hook 推送至 `bb4b5320cc59f7412425e5c4bd5dbfd4f0e7250b`。交付时本地、tracking 与独立远端 main 一致，工作区干净。[CI 47632074980](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47632074980) completed / success：Static(main) `146026687102` 与 Static(next) `146026687429` 各自冻结安装、独立 audit 与完整 `prepush-full` 均成功。交付回执为 `output/migration/vitest-type-debt/20261206-v5/delivery-receipt.json`，CI 原始读回为同目录 `ci-run-47632074980-final.json`。P2-05 完整测试类型清零与持续门禁目标已完成；该轮没有新增产品浏览器、设备性能、受控站点或生产验收，P1-06 继续未完成。

## 2026-12-06 产品媒体浏览器 v3 与 v4

两轮均实际执行项目内隔离 harness，使用 Chrome/157.0.8103.50、各自临时 profile、回环合成 PNG / WebM 与默认拒绝的外部代理。Worker 导入两端实际 `src/sw/fetch.ts` 依赖图，以真实 `<img>` / `<video>` 消费响应，并核对原生 Cache Storage、IndexedDB、同步 `waitUntil` 和同 Worker 的新 FetchEvent。它不覆盖完整应用安装 / precache 或产品 UI，也不建立真实设备性能、206 Range 或其他浏览器结论。

| 运行                                       | 实际结果                                     | 失败与边界                                                                   |
| ------------------------------------------ | -------------------------------------------- | ---------------------------------------------------------------------------- |
| v3，`206a65dc-ed50-4b08-9aff-0b20e0734ff6` | 0 passed / 1 failed，exit 1，0 cleanupIssues | 首个 main 普通 PNG 的离线 `decode()` 超时，后续场景未执行                    |
| v4，`3a815e11-6442-439e-b760-f7aa7b961ec3` | 3 passed / 1 failed，exit 1，0 cleanupIssues | Next API stream 视频离线出现一条 Worker 未处理拒绝，场景末尾的后续核对未执行 |

v3 中，在线正文、93 字节 Cache SHA、metadata 大小与 lifetime 均通过。离线负对照约 2 ms 收到真实 `503 Offline`，未触发四秒 Abort；媒体出现 id=5 的新 FetchEvent，命中 200 缓存并保留精确 `X-Cached-At`。真实图片约 2 ms load、complete=true、尺寸 2×2，资源时序记录 93 字节；但 hidden 页面中的 decode promise 到 10,003.8 ms 仍 pending。没有媒体或负对照回源，离线期间仍见 Worker 脚本更新 GET，不能表述为整个浏览器零网络。在线同为 hidden 却成功 decode，页面可见性仍是待复核因素。

v4 的 fixtures 与 Worker wrapper 没有改动，仅在每次消费前以有界 `bringToFront()` 切到前台、记录前后可见性并断言 visible。原 image.decode、10 秒消费者 / 12 秒外层 / 45 秒场景时限、两套离线 API 及所有断言保留。main 普通 PNG、main API stream 图片和 Next 普通 WebM 均完成在线与离线真实消费，缓存正文 SHA / metadata、waitUntil 和新 FetchEvent 核对通过。视频请求带 `Range: bytes=0-`，夹具有意返回完整 200，不能登记 206 处理通过。

第四项 Next API stream 视频在线正常播放，Cache 与 metadata 为 null，没有 waitUntil，符合当前直连路径。离线真实视频报告 code=4 / decoded=false，新 FetchEvent id=10、destination=video、Range=bytes=0-；responseError 与 Next Worker 自身的一条未处理拒绝同在 `1796549789901`，均为 `TypeError: Failed to fetch`。原未处理拒绝断言保留并判失败，没有吞掉异常或改为 `Response.error()`。main Worker 自身的未处理拒绝数组为空；每页 CDP listener 没有按 registration / source 过滤，其 main / next 标签不能作为两个 Worker 均出错的证据。

回执位于 `output/migration/media-cache-miss/product-browser-v3/runs/206a65dc-ed50-4b08-9aff-0b20e0734ff6/results.json` 与 `product-browser-v4/runs/3a815e11-6442-439e-b760-f7aa7b961ec3/results.json`。v1 / v2 的失败及此前审批等待未启动记录均保留；本轮不改记它们。v4 未处理拒绝尚不能归因于产品、观察 wrapper 或原生 SW / 浏览器内部 Promise。后续先记录 `event.promise` 身份、观察链标签及 reason stack，再用同浏览器、真实视频及原离线条件运行独立原生 `respondWith(fetch(request))` 对照。v5 尚未创建或运行；前三项通过和零清理问题不关闭 P1-06。

## 2026-12-06 CSS 优先级例外的实际作用域

本轮仅修改两应用各一份 `scripts/audit/css.ts` 和 `src/__tests__/scripts/css-audit.spec.ts`。旧倒扫将已闭合的 reduced-motion 块当作后续祖先，导致普通声明漏报；注释、自定义属性和 at-rule 整行跳过也会漏掉同行优先级。实现改为保留位置的词法扫描与真实父级栈，按标记位置判断例外，媒体条件保守判定 reduce，并保留路径兼容例外与每源行一条报告。其余 px、vh 和架构规则未调整。

| 检查                       | main                           | Next                           |
| -------------------------- | ------------------------------ | ------------------------------ |
| 原实现 + scope 回归 red-v1 | 12 passed / 14 failed，exit 1  | 12 passed / 14 failed，exit 1  |
| scope 修复 green-v1        | 26/26 passed，exit 0           | 26/26 passed，exit 0           |
| 字符串边界 red-v2          | 27 passed / 2 failed，exit 1   | 27 passed / 2 failed，exit 1   |
| 最终 green-v2              | 29/29 passed，exit 0           | 29/29 passed，exit 0           |
| 两份代码 ESLint / 格式     | 零警告 / exit 0                | 零警告 / exit 0                |
| 完整测试项目类型检查       | exit 0                         | exit 0                         |
| 实际仓库 CSS 审计前后      | 782 → 784 errors，295 warnings | 764 → 766 errors，292 warnings |

回归通过公开 `cssAudit.run` 断言完整结果，覆盖块闭合、嵌套与同一行出入，继承 scope、AND / OR / comma / NOT，大小写、多行头、注释、引号、转义、url 内部字面括号、优先级 token、自定义属性及 Vue 多 style 块原行号。第二组 red 确认字符串掩为空白会错误豁免 `reduce "x"` 并把 `! "x" important` 当作优先级；最终用字符串起始占位保留 token 存在，另覆盖引号内 `"reduce"`。每对红绿使用相同 spec，原有断言保留。

真实仓库每端各新增且仅新增 `src/features/journal/styles/presentation-motion.css:156` 的 `--tilt-x: 0deg !important` 和 `:157` 的 `--tilt-y: 0deg !important`，没有删除问题。两项位于 `.site-body[data-motion='reduced'] [data-tilt]`，由此前自定义属性整行跳过造成漏报；它们不在 CSS reduced-motion 媒体块内。原有第 151–153 行报告不属本次新增。完整仓库 CSS 审计仍 failed；取证 runner exit 0 仅表示运行完成，不能登记样式审计通过。

两应用各自 `output/migration/css-scope/20261206/` 保留 `*-red/green-tests-v1/v2.json`、`*-lint/format/types-v2.json`、`*-baseline-v1-audit.json`、`*-repository-v2-audit.json` 与 `final-v2-summary.json`。日志与源码哈希、红绿 spec 身份和最终 source snapshot 已复核；选定输入不构成完整依赖闭包。本轮未改应用样式、依赖或规则预算，也未重跑本地完整 `prepush-full`。正常提交、推送 hook 与最终 SHA 的完整 CI 按该目录 `delivery-receipt.json` 实际登记，定向结果与完整 CI 分别归属。后续新增 tilt 规则治理须验证动作切换时的内联清理和排队帧行为。

## 2026-12-06 Tilt 变量优先级与运行时清理

两端 `presentation-motion.css` 仅移除 `.site-body[data-motion='reduced'] [data-tilt]` 中 `--tilt-x/y` 的 `!important`，保留 `0deg`。仓库唯一写入者仍为既有 `viewport-motion.js`；preference 在更新 body 属性及 runtime 状态后同步发出事件，清除 tilt、light 与 magnet 内联变量，已排队的帧重新检查目标和模式。生产 runtime、其他动画声明、媒体例外和规则预算未改。

两份 `viewport-motion.spec.js` 保留原四项 scroll 测试，新增六项真实 preference / viewport 集成回归：设置请求、auto 系统变化与匹配 storage key 分别触发同步清理；stored reduced 与 auto + 系统 reduce 冷启动拒绝 pointer；旧帧执行前快速 reduced → full 也不能恢复旧值。测试先写出六个非零内联值，再断言同步清空、flush 后不回写、reduced 不入队，以及 full 下仅新 pointer 恢复。新增回归在既有 runtime 上通过，不记作运行时缺陷的 red / green。

| 检查                                           | Main                                         | Next                                         |
| ---------------------------------------------- | -------------------------------------------- | -------------------------------------------- |
| 最终 viewport 回归                             | 10/10，exit 0                                | 10/10，exit 0                                |
| viewport、motion 与 CSS audit 三文件           | 48/48，exit 0                                | 48/48，exit 0                                |
| 定向 ESLint、格式、完整 `tsconfig.vitest.json` | 全部 exit 0                                  | 全部 exit 0                                  |
| 真实仓库 CSS 审计                              | 784 → 782 errors，295 warnings 不变，仍 fail | 766 → 764 errors，292 warnings 不变，仍 fail |

审计精确差集各端仅删除第 156–157 行的两个 tilt 优先级问题，无新增；审计 runner exit 0 只代表完成。各端证据位于 `output/migration/tilt-motion/20261206/`，包含 `*-viewport-motion-v2.json`、`*-focused-v1.json`、`*-focused-tests-v1.json`、`*-lint/format/types-v1.json`、`*-baseline-v1-audit.json` 及 `*-after-v1-audit.json`。

Chromium 157.0.8103.50 使用两端真实 `motion.js` / `viewport-motion.js` 和 `index.css`、`theme-layouts.css` 依赖图，在受控 DOM 中核验 cover-deck / next-stage-planes 的计算变量与继承关系。修改前 `before-dc771051-6f2b-4cf5-917e-73f7e711a2b1` 与修改后 `after-276fc1ce-d7b8-42ee-a79f-8e950f76ce89` 各 16 passed / 0 failed，均无 pageerror 或 cleanup issue；前者优先级为 important、后者为空。两轮夹具哈希一致，输入仅两份 CSS 有预期变化，修改后快照与当前源码吻合。

浏览器覆盖同步清理、待执行帧、恢复 full、新 pointer、冷启动 reduced / auto、原生 media change 与原生跨标签 storage。它使用合成 PointerEvent 和手动帧队列，没有运行 `createJournalRuntime` 或完整 Vue 页面，不能证明原生 rAF 时序、所有固定基底 transform、生产 UI 或设备性能。首次沙箱内启动 `before-bceb9fca-4f04-49ae-8ff9-7483f8b08b7e` 为 TargetCloseError / failed / 0 cases，保留原记录；沙箱外既有 Chromium 的成功结果另行归属。原始记录位于主应用证据目录 `browser-runs/<run>/results.json`，输入快照同目录保留。

两端首次 `full-v1` 在沙箱内均因单元命令达到既有 600,000 ms 时限而退出 1；合同、格式、类型与严格 lint 通过，后续构建未执行，原失败保留。Main 独立清理测试对照中，沙箱内 2/3 通过，唯一失败为创建 external junction 夹具时的 `symlink EPERM`；原命令在沙箱外 3/3 通过。这仅确认该夹具的环境限制，不能将完整套件超时全部归因于沙箱。

两端随后在沙箱外按原命令、原时限运行 `full-v2`，均为 `prepush-full` passed / exit 0，合同与全部十项静态命令通过，包含单元、构建、安全、复杂度及资源预算。Main 的 380 个文件全部通过，3,351 passed / 1 skipped / 3,352 total，单元命令 490,760 ms；Next 的 375 个文件全部通过，3,283 passed / 2 skipped / 3,285 total，单元命令 508,186 ms。JS 为 1.76 / 1.74 MiB，CSS 为 732.4 / 759.4 KiB，首页初始资源均为 6 / 8。完整回执分别在 `output/validation/20261206-193341/` 和 `apps/next/output/validation/20261206-193342/`，各端迁移证据目录保留 `*-full-v1.json`、`*-full-v2.json` 及完整日志。

这些本地完整运行基于 `26b30a6e5a02b34c0be2b5e8a1666219efe13dcf` 与本批七个工作区改动，四份 CSS / spec 的前后哈希相同；本段后补文档另行检查。正常提交和推送 hooks、最终 SHA CI 将以本批 `delivery-receipt.json` 的实际结果登记。定向测试、受控 DOM 与完整静态结果均不代表受控部署或生产验收；既有 CSS 债务和 P1-06 产品浏览器失败继续开放。

## 2026-12-06 媒体 stream 原生网络旁路

本批基于 `7cc1c6c4dd43b5380bf6b53b4de5e0eb3c4ade60`，修改两端 stream 分派和三份回归，共六份代码 / spec。Main 已匹配媒体 stream 时，仅无 Range / Authorization / Cookie 头的 GET 图片继续使用既有 `cacheFirstMedia`；其他请求同步返回，将处理交回浏览器。头是否存在决定旁路，空值及普通偏好 Cookie 也包含在内。Next 已匹配视频 stream 时全部同步返回。两端 URL 正则和导航优先级保留，Main 可缓存图片仍保留 MIME 限制、`allowPlaceholder: false`、`requireImageResponse: true` 及同步 lifetime 登记。

旁路不调用 `respondWith`、`fetch`、`waitUntil` 或缓存 / IDB 路径，不取消拒绝事件，也不以 `Response.error()` 或合成 503 改变旁路结果。浏览器仍报告真实在线 / 离线网络结果。此前 `respondWith(fetch(request))` 的诊断按原结果保留，不能把直接放行的后续结果回填为旧实现通过。

产品 v5 与独立对照均使用 Chromium 157.0.8103.50。产品 v5 run `1137d7d6-7153-4bca-a7e7-4815c5657abe` 为 3 passed / 1 failed、cleanupIssues 0、success=false、exit 1：Main 普通 PNG、Main API stream 图片、Next 普通 WebM 通过；Next stream 视频离线按预期失败，另有未处理 TypeError。该事件的 preload、响应和 observer Promise 分别标记为 53、54、55；未处理 Promise 为 56、无标签。响应拒绝与未处理拒绝引用同一 Error（`reasonDetail.id: 1`），但这不能确立两者 Promise 身份相同。Main Worker 自身未处理拒绝列表为空，重复 CDP 页面标签不代表两个 Worker 同时失败。

以下独立对照各用独立 profile、origin、Worker 和 fixture，保留真实视频、可见页面、新 document、同 Worker、两种 CDP 离线 API、负对照及原时限。它们用于定位固定 Chromium 下的行为，不是修改后产品验收。

| 对照与 runId                                                           | 实际结果与边界                                                                                                                                                                                             |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `native-fetch-pure` / `595ca902-511f-490a-abbb-b2bb05c8da36`           | 0 passed / 1 failed，cleanup 0，exit 1。无产品导入、wrapper、response observer、preload 或 handled 读取，仅 `respondWith(fetch(event.request))`，probe / video 仍各有一个未处理 TypeError。                |
| `native-fetch-late-handled` / `790f208f-1725-4955-b19c-ea7070b37f6c`   | 0 passed / 1 failed，cleanup 0，exit 1。原两个 TypeError 保留；读取 handled 后另增两个 NetworkError，只有新增拒绝与 handled Promise 匹配，不能据此解释原 TypeError。                                       |
| `product-native-event` / `c0660661-6ce3-47e0-8d5c-700dd18e81f5`        | 0 cases，cleanup 1，success=false，exit 1。夹具 top-level await 被 Service Worker 禁止而注册失败，尚未执行产品场景。                                                                                       |
| `product-native-event` / `124ca8bb-a2eb-440e-9e32-34c50a732326`        | 修复夹具后 0 passed / 1 failed，cleanup 0，exit 1。真实 Next handler 直接接原生 FetchEvent，无 wrapper / preload / handled / response observer，仍有一个未处理 TypeError；不能直接定性为浏览器缺陷。       |
| `browser-native-pass-through` / `890e5c52-f4e7-49cb-8788-bf8d6d5682e6` | 1 passed / 0 failed，但 browser.close 超过 8 秒，cleanup 1、success=false、exit 1，整轮未通过。                                                                                                            |
| `browser-native-pass-through` / `05fe4c42-1f5b-480e-b471-8fed7a4f9157` | 1 passed / 0 failed，cleanup 0、success=true、exit 0。监听器直接返回，第二监听器记录真实 `dispatchFellThrough`；在线完整 200 视频播放、离线网络 / 视频真实失败，Worker 无未处理拒绝，未写 SW cache / IDB。 |

本批生产行为的静态验证如下。red 与 green 使用相同回归，均无 skip / todo；每条命令回执的 13 项选定输入 before / after 哈希一致，该选择不是完整依赖闭包。

| 检查                                       | Main                          | Next                         |
| ------------------------------------------ | ----------------------------- | ---------------------------- |
| 定向 red v1：旧实现与新回归                | 34 passed / 14 failed，exit 1 | 19 passed / 8 failed，exit 1 |
| 定向 green v1                              | 48/48，exit 0                 | 27/27，exit 0                |
| SW regression v1：实际六文件               | 188/188，exit 0               | 167/167，exit 0              |
| SW regression v2：实际九文件               | 248/248，exit 0               | 227/227，exit 0              |
| 本批代码 / spec ESLint，`--max-warnings=0` | 四文件，exit 0                | 两文件，exit 0               |

v1 命令列出的 `navigation.spec.ts`、`idbConnection.spec.ts` 和 `idbSchema.spec.ts` 路径不存在，所以实际只执行六文件；不把该轮记作九文件通过。v2 使用实际存在的 fetch、runtime、strategies、navigation-redirect、mediaCacheTap、mediaCacheLimits、idb、idbWrite 和 idbDurability 九份回归。

定向报告和命令回执位于 `output/migration/stream-pass-through/20261206/` 及 `apps/next/output/migration/stream-pass-through/20261206/`，包括 `*-focused-red/green-v1.json`、对应 `*-tests-v1.json`、`*-sw-regression-v1/v2.json` 与 `*-lint-v1.json`。产品 v5 的原始结果在 `output/migration/media-cache-miss/product-browser-v5/runs/<runId>/results.json`；独立对照在同级 `product-browser-native-controls/runs/<runId>/results.json`，目录 README 说明夹具与操作边界。

修改后产品 browser-v6 首轮 `9edc5d11-ed92-40a0-996b-87d117ccff1f` 为 9 passed / 0 failed，但旁路验收尚未排除 handler 同步抛错后第二监听器仍执行的情况。补充 `!record.dispatchError` 及最终 Worker 记录检查后，独立第二轮 `4a5bf050-efd5-42e3-ab8e-4a0b0ae9c322` 仍为 9 passed / 0 failed、cleanupIssues 0、browserDiagnostics / nodeUnhandled 均为空、选定源码输入前后稳定、success=true、exit 0。两轮原始结果分别保留在 `output/migration/media-cache-miss/product-browser-v6/runs/<runId>/results.json`，不回填首轮断言。

v6 通过真实 `<img>` / `<video>` 保留原四类媒体的在线、缓存和离线合同，并补 Main 非图片 stream 视频在线播放与离线真实失败。可缓存媒体核对完整 Cache 字节 / 哈希、metadata、同步登记且 fulfilled 的 lifetime、新 document 与同 Worker；旁路由第二原生监听器证明同一 FetchEvent 真实传播，并要求零响应接管、零 lifetime、无缓存 / metadata、无同步分派错误或未处理拒绝。两种 stream 脚本请求独立核对 Range / If-Range / marker、206 状态、Content-Range / Content-Length 与正文哈希；Next 另核对 416 空正文及合成 Authorization、`credentials: include` / `omit` 的服务器所见 Cookie 差异。离线请求保留双 CDP 离线、负对照、新 FetchEvent、真实失败与无离线回源检查。

两端随后各自执行完整 `prepush-full`，合同自检与十条静态命令均 passed / exit 0：格式、完整类型、严格 lint、完整单测、复杂度、text-style、frontend-patterns、生产构建、构建安全与包体预算。Main 为 380 文件、3,374 passed / 1 skipped / 3,375 total；Next 为 375 文件、3,291 passed / 2 skipped / 3,293 total。完整静态阶段分别耗时 563,590 / 548,472 ms；每条命令仍使用 600,000 ms 时限。回执为两应用各自的 `output/migration/stream-pass-through/20261206/*-full-v1.json`，详细产物为各自 `output/validation/20261206-stream-pass-through/{main,next}-full-v1/`。两轮均基于上述前置 HEAD 与九文件工作区修改，13 项选定输入及 Git 窗口前后一致；这不是完整依赖闭包或已提交 SHA 的验证。单测保留既有负例日志与 Vue / router 等警告，不声明零警告；完整检查后追加的文档另行执行格式、敏感信息与文本风格检查。

| 包体指标       | Main 实测 / 预算  | Next 实测 / 预算  |
| -------------- | ----------------- | ----------------- |
| JS 总量        | 1.76 / 1.86 MiB   | 1.74 / 1.86 MiB   |
| CSS 总量       | 732.4 / 933.6 KiB | 759.4 / 933.6 KiB |
| 图片总量       | 1.91 / 2.82 MiB   | 1.85 / 2.82 MiB   |
| 最大 JS chunk  | 139.4 / 249.9 KiB | 139.4 / 249.9 KiB |
| 最大 CSS chunk | 166.4 / 375.0 KiB | 166.4 / 375.0 KiB |
| 首页初始资源数 | 6 / 8             | 6 / 8             |

206 / 416 是脚本 HTTP 合同，视频场景仍使用完整 200，不代表部分视频播放、跳转或 Range 缓存验收。原生存储观察会读取 IDB，不能据此声称产品零 IDB API 调用；不声称禁用 HTTP cache。完整静态模式未执行浏览器、受控站点或生产阶段，也不包含独立 `bun audit`；产品 v6 的浏览器结果独立归属。本批提交、正常提交 / 推送 hooks、远端 main 核对与最终 SHA 的 CI 以 `output/migration/stream-pass-through/20261206/delivery-receipt.json` 的实际终态另行登记。该受控浏览器验证不覆盖完整 UI、完整应用 install / precache、生产部署、其他浏览器或设备性能；P1-06 整项仍开放。

## 2026-12-06 生产 SW 安装与离线浏览器入口

`bun run test:sw:browser` 从当前源码分别构建 Main 与 `apps/next` 的生产 `sw.js`，默认串行验证两端；`bun run test:sw:browser --app main` 或 `--app next` 可选单端。脚本直接导入、无参数或 `--help` 时不构建、监听端口或启动浏览器。每次使用独立 UUID 输出到 `output/sw-browser/<runId>/`，保留构建命令、dist 资源摘要、原生生命周期、消费者时序、CDP 网络与异常、夹具请求、清理和源码指纹。

浏览器通过回环白名单 origin 与闭合代理读取本轮构建的原始资源，不包装生产 SW、不注入 Worker 观察代码或产品 RPC，也不加载完整 Vue 应用。原生注册 scope 为 `/`、`updateViaCache: none`。检查旧 `hmrchan-` 缓存删除与无关缓存保留、navigation preload 开启，以及六项 precache 的状态、完整字节与 SHA256。Main 的两张 sitting 图标与 Next 的 photo 图标分别按自身生产清单验收。

| 运行                                   | 实际结果                                                                                                                                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `21831fb8-63ad-4dba-b241-d87420a634f4` | 两端构建通过，沙箱内 Chrome 在连接初始化时关闭，未进入浏览器场景；各 2 项 cleanup issue，未确认浏览器退出，保留 profile，整体失败。夹具资源归零。                                                      |
| `eb972d8e-2f3b-4923-b0f3-5e063df91818` | 获准环境两端安装请求完成，但 controller / activated 等待超时，各 1 passed / 1 failed；无运行时异常或清理问题，整体失败。旧观察器仅监听 controllerchange，随后补 active.statechange，保留原时限与断言。 |
| `67664d81-3159-41a4-b608-5e6ecc0ed200` | Chrome/157.0.8103.50；两端各 12 passed / 0 failed，success=true，命令 exit 0；运行时异常、夹具 I/O 错误和 cleanup issue 均为 0，所拥有资源归零且 profile 已删除。                                      |

最终运行基于 `main@2de27ded480569a0e45bd3c465e86248759c7bbb` 与本批七份工具 / 测试改动。2,423 个跟踪或未忽略源码输入的前后 SHA256、HEAD 与 porcelain 状态一致；不覆盖被忽略的环境文件和依赖目录，也不是已提交 SHA 的完整依赖闭包。后补文档与提交后的检查分别归属。原始记录在上述各 run 的 `results.json` 及 `{main,next}/results.json`，历史失败不回填为通过。

可缓存路线验收 PNG 完整 93 字节与哈希、合法 X-Cached-At、v5 IDB 的绝对 URL / size / cachedAt / lastAccess，并要求第二次读取不回源；Main 图片 stream 与 Next 普通 WebM 分别由可见真实 `<img>` decode、`<video>` play / ended 验证。新 document 保持同一个生产 Worker 后，page 与精确 Worker target 各自切换离线，负对照必须返回产品的 503 / `Offline`。缓存图片和相应媒体仍可消费，`/login` 返回本轮 dist 的完整 offline.html。两端离线前后 origin 请求数均为 13 → 13。

视频 stream 在线必须完整 200 播放，精确 page requestId 的响应为 `fromServiceWorker=false`，没有 Worker fetch；离线必须有真实媒体 error 和非取消的 CDP loadingFailed，不能出现合成 response。两端实际错误均为 `net::ERR_INTERNET_DISCONNECTED`，没有对应缓存或 metadata。PNG miss / hit / offline 脚本响应同时要求 `fromServiceWorker=true`，形成归属对照。夹具不提供 206 / 416，本轮不验收部分视频或跳转。

| 单次 PNG 脚本采样，毫秒            |   Main |   Next |
| ---------------------------------- | -----: | -----: |
| headers − start                    |  11.70 |  15.00 |
| firstChunk − start                 |  12.00 |  15.60 |
| EOF − start                        |  58.80 |  52.70 |
| 首个成功存储快照的读取起点 − start | 135.50 | 114.20 |
| hit EOF − start                    |   2.90 |   2.90 |

环境为 Node 26.14.0、无节流回环、固定 PNG / WebM，媒体两次写入间隔 40ms、无 Content-Length。上表各端只有一个样本，使用各自 document 的 performance.now；CDP 与服务器时钟不相减。缓存观察在消费与 CDP 完成检查后进行；`readMediaState.observedAt` 在读取 Cache 正文 / 哈希及 IDB readonly 事务之前取值，表格登记首个最终校验成功快照的读取起点，不能当作快照读取完成、内部维护或 FetchEvent lifetime 的完成时刻。该采样不代表设备延迟或前后性能收益。page 与 Worker 禁 HTTP cache 均在消费者运行前收到确认；Worker 监听在 target 创建后接入，不保证覆盖最早 install 请求，不能声称启动全过程已先禁缓存或 Runtime 监听无遗漏。安装阶段使用新 profile 和 no-store 静态资源。

夹具的七项 Node 集成测试通过，覆盖原字节、两次流写入、白名单 / 凭据 / 协议拒绝、幂等关闭、资源归零及 I/O 错误保留。工具语法、无运行副作用的导入 / 帮助命令、严格 ESLint 通过。

本轮两端各运行一次 `prepush-full`。Main 的合同、格式、完整类型、严格 lint、完整单测与复杂度通过，随后 text-style 被本段一处措辞拦下，整体 failed / exit 1，完整静态阶段 669,410 ms；修正文档后独立执行 text-style、frontend-patterns、生产构建、构建安全与包体预算，五项全部 passed / exit 0。Next 的合同与十条静态命令均 passed / exit 0，完整静态阶段 677,628 ms。每条命令保留 600,000 ms 时限，不覆盖 Main 首次失败。

| 本地单元结果 | 通过文件 | passed | skipped | total |
| ------------ | -------: | -----: | ------: | ----: |
| Main         |      381 |  3,381 |       1 | 3,382 |
| Next         |      375 |  3,291 |       2 | 3,293 |

两端复杂度与包体预算通过。JS 为 Main 1.76 / 1.86 MiB、Next 1.74 / 1.86 MiB；CSS 为 Main 732.4 / 933.6 KiB、Next 759.4 / 933.6 KiB；首页初始资源均为 6 / 8。详细 full 回执分别在两应用各自的 `output/validation/20261206-sw-browser/{main,next}-full-v1/`，Main 补跑在 `output/migration/sw-browser/20261206/main-remaining-v1.json`，所选十份工具 / 测试与文档输入的补跑前后哈希一致。

两次 full 使用上述前置 HEAD 与本批工作区工具 / 测试，运行期间补充文档，工具源码未改；不将其记为最终文档或已提交 SHA 的验证。单测保留既有负例日志与 Vue / router 等警告。后补文档另行检查；本地完整静态模式不含浏览器、冻结安装、独立依赖审计、受控部署或生产验收。正常 hooks、提交与推送，以及最终 SHA CI 按 `output/migration/sw-browser/20261206/delivery-receipt.json` 的实际结果另行登记。此入口补充真实生产 SW 生命周期与离线 shell 证据，不替代完整 UI、实际 API、账号、受控部署、生产或设备性能验收；P1-06 整项仍开放。

## 2026-12-07 异步公共快照请求竞态

前置提交为 `e79fe1b2ad37799c3a627c411f388e82eb37ee6b`。两端日程、作者目录、保留的 Community 组件与 discussions store 在公共快照读取后再次检查取消信号和请求标识。日程慢写快照后不再替新请求选择日期；作者目录在缓存写入前同步提交卡片、游标及来源，写入完成后拒绝过期请求继续写公共快照。Main 与 Next 的既有分页差异保留。

| 范围              | 修复前有效 red，每端 | 修复后定向结果                                          |
| ----------------- | -------------------- | ------------------------------------------------------- |
| 日程              | 5 failed / 20 passed | Main、Next 各 25/25                                     |
| 作者生命周期      | 6 failed / 3 passed  | 新增各 9/9；含既有作者与详情测试 Main 16/16、Next 22/22 |
| Community 组件    | 12 failed / 6 passed | 各 18/18，含既有 Styles 2 项                            |
| discussions store | 7 failed / 6 passed  | 各 13/13                                                |

日程通过真实 memory router 切换月份，断言旧快照不能覆盖新事件、错误、日期或当前 skeleton；skeleton 同时取决于事件数量，不单独代表内部 loading 值。作者使用真实 KeepAlive 的停用与重新激活，验证离页后返回及慢缓存写入时的正常分页。Community 通过组件 DOM 搜索、清空及加载更多操作验证旧请求，其中分页无 signal 的场景单独检查 token。store 回归覆盖列表及评论 append 被 reset 替代、详情请求替代和独立的外部 abort。

作者和讨论详情有当前路由入口，讨论详情调用 store 的 detail 方法。`/schedule` 当前加载 `JournalPage`；`SchedulePage` 经 `/schedule/:id` 挂载并执行 calendar 请求，新增测试为该组件建立 memory-router 列表映射，不验证当前 Journal 日历列表整条路由。`/community` 首页也加载 `JournalPage`，本批 `CommunityPage` 仅是保留组件回归；store list 只由该组件调用。当前 `DiscussionCommentList` 直接调用 service，未使用本批 store comments 方法；后者是 store 契约测试，不是已确认的当前评论 UI 故障。

有效失败证据分别为 `output/migration/snapshot-races/20261207/` 下的 `schedule-*-red-v2`、两应用各自的 `authors/red-v3`、`community-red-v1` 与 `discussions/{main,next}/red-v1`。修复后分别保留 green 与静态检查回执。作者最早 red 含缺失 observer 的 fixture 错误，日程首次 red 的慢写控制也曾需修正路由；这些历史结果保留，以最终无此 fixture 错误的 red 记录上述失败数。Community green 后仅格式化 spec，最终字节由后续完整单测覆盖。

完整本地门禁使用上述前置 HEAD 与本批工作区输入，两端合同自检均通过，实际结果分别登记：

| 轮次         | 完整静态结果 | 单元结果                                             | 单元命令耗时 |
| ------------ | ------------ | ---------------------------------------------------- | ------------ |
| Main full-v1 | failed       | 600,000 ms 时限触发超时，无最终单元汇总              | 605,032 ms   |
| Main full-v2 | passed       | 383 文件通过，3,418 passed / 1 skipped / 3,419 total | 335,017 ms   |
| Next full-v1 | passed       | 377 文件通过，3,328 passed / 2 skipped / 3,330 total | 324,233 ms   |

Main v1 的 format、type-check 与 lint 通过，unit 回执 `timedOut=true`，后六项未执行；原失败保留。Main v2 在正常权限下按原命令、断言与时限重跑，合同和十条静态命令全部通过，完整静态阶段 409,894 ms；Next v1 同样完整通过，静态阶段 388,344 ms。两次成功均包括构建、安全与包体预算，不将各次局部结果拼接。回执分别位于根应用 `output/validation/20261207-snapshot-races/main-full-{v1,v2}/` 与摄影版 `apps/next/output/validation/20261207-snapshot-races/next-full-v1/`。

16 份源码与测试的 SHA256 在完整验证后与 `output/migration/snapshot-races/20261207/delivery-inputs.json` 一致；后补文档另做格式、脱敏及文本风格检查。这些 full 属于提交前工作区验证，不冒充最终提交 SHA 的 CI。首次日程提交因沙箱内 MSYS `NtCreateDirectoryObject` 权限错误而未进入 hooks，原日志保留；正常权限下原 hooks 重试成功。

本批六笔提交已通过正常提交和推送 hooks，并推送至 `main@a6edb98b1fcf7962b429da4b5cba34ddb973330e`；交付时工作区干净，本地、tracking 与独立远端 main 一致。[CI 47677593740](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47677593740) 已 completed / success，两应用各自冻结安装、独立 audit 与完整 `prepush-full` 成功。实际提交、命令、CI job / step 与清理回执位于该目录 `delivery-receipt.json`。查询额外 artifacts 时遇到公共 IP API 限流，未下载重复副本；这不改变已保存的 run / job 终态。

以上是单元、组件与本地静态门禁，未执行本批真实浏览器、实际 API 或部署验收，也不含冻结安装或独立依赖审计；不据此登记性能收益或所有异步请求均无竞态。

## 2026-12-07 播放器取消手势

本批基于 `main@a6edb98b1fcf7962b429da4b5cba34ddb973330e`，分别修改根应用和 `apps/next` 的 `useVideoGestures.ts`，新增各自的 composable 回归。原实现将 `pointercancel` / `touchcancel` 按正常松开处理，并在第二次按下时立即识别双击；取消接触会误切换播放、污染后续点击，第二次接触尚未完成也会提前全屏。

现在仅在正常松开时结算单击或双击，取消与超过拖动阈值会切断双击关联。取消第二次接触仍保留第一次已完成单击的原定计时；取消前后两个独立合法单击各自结算。容器替换和卸载会移除旧监听、清除全部待处理计时器并重置接触状态。公开回调、延迟和拖动调节规则保留。

两端各 30 项新回归在旧实现上为 14 failed / 16 passed，均为行为断言失败；修复后与现有播放器 29 项一起，各 59/59 通过。覆盖 Pointer 与 Touch 回退的取消、取消后点击、首次单击保留、三个拖动方向、控件排除、容器替换和卸载。Touch 回退测试真正删除 `PointerEvent` 属性并在 finally 恢复；这组受控 DOM 测试不代替浏览器的原生输入验证。证据位于各应用自身的 `output/migration/video-gesture-cancel/20261207/`，保留 red / green 日志与退出码。

独立 Chromium run `ad202a6c-cd93-479f-b36e-d7e771358891` 两端各 5/5、success=true、exit 0，使用各应用本地 Vue / compiler 配对（3.5.47 与 3.6.0-rc.18）及 Vite `write:false` 构建真实 `VideoPlayer`、click-outside 和 i18n。固定 WebM 由闭合本机 fixture 提供，原生媒体与全屏方法通过观察 wrapper 原样调用。单击真实播放、双击全屏、原生触摸取消、取消后一次合法点击、首次单击加第二次取消均通过。后三项各实际观察到一次 `isTrusted=true` 的 `pointercancel` 和 `touchcancel`，且产品取消监听确实收到该事件。

Chrome 为 `157.0.8103.50`。每个场景从无用户激活的全新页面开始，观察读取使用 CDP `Runtime.evaluate` 的 `userGesture:false`，未启用绕过全屏激活的参数。双击断言第二次按下时未全屏，原生请求在第二次可信 `pointerup` 产品监听返回前同步调用，Promise fulfilled，且 `document.fullscreenElement` 确为播放器。两端 2,134 / 2,135 项实际 transformed 输入的前后哈希一致，六份冻结源码 / spec 也一致；这不等于完整应用或构建工具依赖闭包。运行时异常与成功轮清理问题均为 0，自有浏览器退出后 profile 已删除、fixture 资源归零。完整证据在根应用上述目录的 `browser-ad202a6c-cd93-479f-b36e-d7e771358891/`。

首次沙箱 run `38e2275b-a51d-4474-ac69-a6dd1434f785` 两端构建成功，但 Chrome 启动 `TargetCloseError`，未执行场景；原失败及后续独立清理回执保留。Main full-v1 的合同、格式和完整类型通过，随后注释语言检查拒绝新增中文注释，unit / build 及后续命令未执行，整体仍 failed。两端实现和新 spec 的对应注释已改为英文，行为与断言未变；后续完整门禁、正常 hooks、分批提交推送和最终 SHA CI 按本批 `delivery-receipt.json` 的实际结果登记。

随后串行执行的 Main full-v2 与 Next full-v1 均完整 passed / exit 0，合同与各十项静态命令通过。Main 为 384 文件、3,448 passed / 1 skipped / 3,449 total，单元命令 340,589 ms；Next 为 378 文件、3,358 passed / 2 skipped / 3,360 total，单元命令 316,707 ms。既有条件跳过保留；两端严格类型、lint、复杂度、文案、前端模式、构建安全与包体预算通过，未放宽门禁。前后 27 项选定源码、测试、配置和文档输入哈希一致，见 `full-window-v3.json` 与 `full-window-v3-after.json`；这不是完整依赖闭包。结果文档后补检查单独记录，完整门禁未对后补文档重新执行。

完整回执分别在根应用 `output/validation/20261207-video-gesture-cancel/main-full-v2/` 与摄影版 `apps/next/output/validation/20261207-video-gesture-cancel/next-full-v1/`。首轮失败 profile 经精确 run marker 的正常权限进程查询确认为零占用后清除，附 `cleanup-followup.json`；四份原始失败报告与退出码哈希未变。提交、推送、最终 SHA CI 与本轮构建缓存清理继续按交付回执核对，保留历史失败和必要成功证据。

该浏览器入口没有加载完整 router / bootstrap / SW，不访问真实 API，不覆盖 Touch 回退浏览器、其他浏览器、真实手机、完整页面布局、性能比较或生产验收。无 PointerEvent 环境的兼容 mouse 事件序列尚未验证，保留为后续独立候选。

## 2026-12-07 Journal 搜索结果替换的焦点交接

两端实际 `/explore` 页头搜索中，聚焦重试按钮后按 Enter，loading 内容会移除该按钮，旧实现使焦点落到 `BODY`。本批在替换搜索结果区域前，仅当该区域包含当前焦点时，将焦点交回稳定搜索输入并使用 `preventScroll`。loading、成功结果、缓存命中和错误结果共用此交接；用户已移到 Close 时，异步完成不抢回焦点。请求取消、过期结果保护、缓存、语言刷新和 HTML escaping 保持既有语义。

两应用各一份 `JournalDialogLanguage.spec.ts` 的初始真实 red 为 8 passed / 5 failed / 13 total；最终 green-v2 各 14/14，无失败或跳过。新增回归覆盖重试成功与再次失败、loading 中语言变化、滚动位置、Close 焦点、区域外触发、缓存结果替换和关闭后的延迟完成。原 red 的关闭测试标题随后校准为“不恢复搜索焦点”，初始失败记录仍保留原名称。

| 完整运行              | 实际结果                                                                                          | 单元命令包装耗时   |
| --------------------- | ------------------------------------------------------------------------------------------------- | ------------------ |
| Main full-v1、full-v2 | 各在 `test:unit` 的 600000ms 时限处失败；此前合同、格式、完整类型与严格 lint 通过，后续命令未执行 | 600399ms、600483ms |
| Next full-v1          | 同样在全量单测 600000ms 时限处失败，后续命令未执行                                                | 600756ms           |
| Main full-v3          | 合同与十项静态命令完整通过；384 文件，3,455 passed / 1 skipped / 3,456 total                      | 495472ms           |
| Next full-v2          | 合同与十项静态命令完整通过；378 文件，3,365 passed / 2 skipped / 3,367 total                      | 569103ms           |

最终两次完整运行仅在命令环境设置 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000`，项目默认时限、测试断言与跳过条件均未修改。成功运行的单元命令均在原 10 分钟内结束；串行 Main full-v2 也曾超时，根因尚未确立，不归因为双端并发。完整回执分别位于 `output/validation/20261207-journal-search-focus/main-full-v3/` 和 `apps/next/output/validation/20261207-journal-search-focus/next-full-v2/`。原始失败保留，不拼接局部通过。两端构建、安全与包体预算均通过，预算未放宽。

Chromium `157.0.8103.50` 加载两端完整入口、router、Vue 树与样式，以公开合成 API 完成旧版 / 修复版对照。最终 run 为 `output/migration/journal-search-focus/20261207/browser-run-2026-12-06T22-43-46-584Z/`：每端 baseline 7 场景、93 断言，其中 5 处预期焦点失败；green 各 7 场景、88/88 断言通过，harness error 均为 0。旧版在记录焦点丢失后，明确用点击输入恢复焦点，再检查独立操作；修复版不使用该恢复步骤。覆盖真实 Tab / Shift+Tab / Enter、pending 与完成后的焦点、区域外重试、Close 转移、成功 / 错误和 Escape 关闭。原生搜索输入先用 Escape 清空非空查询，再用第二次 Escape 关闭；Close 持焦时一次 Escape 关闭。

四阶段的页面异常、未知 API 和拦截错误均为 0。HTTP 400 / 403 的合成失败仍产生控制台资源消息，5 条认证 POST 被阻断；deny proxy 拒绝 204 条浏览器后台请求，并记录 1 条已处理的 socket reset。摄影版另有 14 个内联 SVG 纹理 data URL 被通用 origin 规则拦截，故截图只用于焦点复核，不登记完整视觉基线。该验证使用回环开发应用并绕过 SW，不覆盖真实 API、账号、生产站点、移动端、读屏器、其他浏览器或设备性能。

浏览器首轮四阶段均在 Vite runner 配置加载处失败，各 0 case / 0 assertion；native 的两次审批等待超时均未启动。后续 native v1 暴露 Escape 与旧版恢复步骤的脚本假设错误，v2 在阶段开始前遇到未处理的 deny-proxy socket reset，均保留原始状态；v3 修正 harness 后通过。Ego 隔离 space 已结束；临时独立 profile 用于项目 Puppeteer 回退，没有操作用户已有 profile。

被测工作区为前置 `d8aea5b7` 加四份未提交源码 / spec。`source-inputs-v1.json` 与 `source-inputs-after-full.json` 对账四份选定输入的原始字节和 SHA-256 一致，不代表完整依赖闭包。文档在 full 结束后补写，另做格式、脱敏与文本审计；提交后输入归属以 `committed-inputs-v1.json` 登记。两端定向证据位于各自 `output/migration/journal-search-focus/20261207/`，浏览器汇总为根目录同批 `browser-summary-v3.json`。

四次已退出浏览器运行的 profile 和专用 Vite 缓存已清理，逻辑大小合计 116947843 bytes；保留基线、harness、输入、失败、报告与截图，逐次实际磁盘读数见 `browser-cleanup-summary.json`。ReFS 逻辑大小不等于独占物理释放量。构建及正常 hooks 后缓存的清理、main 提交推送与最终 SHA 双应用 CI，按本批 `delivery-receipt.json` 的实际结果登记。

上一批播放器手势修复已正常推送至 `d8aea5b7edf77950eecc9f94f0c775d001366a14`，[CI 47690372336](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47690372336) 两应用冻结安装、独立 audit 与完整静态门禁成功；其构建缓存清理回执保存在 `output/cleanup/20261207-video-gesture-cancel/receipt-v3.json`。该历史结果不代替本批 CI。

## 2026-12-07 作者目录身份文本与窄屏布局

本批从 `main@ce884a782cd4587085c7fb2b7959aaa36f43ccae` 开始，仅修改两端 `AuthorCard.vue` 和摄影版 Journal `idol-details.css`。名字与账号允许自然换行及长连续文本断行；摄影版 Fluent 的两列特化限制到宽度大于 560 的视口，窄屏沿用单列规则。两端视觉差异、现有简介摘要及其他主题的列数规则保留。

真实 `/authors` 使用完整应用入口、Vue / router / bootstrap / styles，loopback Vite、公开合成作者 API 和临时 Chromium profile；SW 被绕过，没有使用 live 账号或生产 API。矩阵为两端 × apple-native / material-expressive / fluent-workspace / carbon-index × 三配置，共 24 组：1365×900 标准字号，390×844 大字号，320×640 大字号并原生 reduced motion。记录实际主题、明暗、字号、Journal 动效状态、真实作者内容、DOM 文本范围与卡片 / 视口几何。内联 SVG 数据资源允许加载；本批未计算选中文本对比度。

| 布局记录                           | 阅读版         | 摄影版                              |
| ---------------------------------- | -------------- | ----------------------------------- |
| 旧版身份裁切配置                   | 12/12          | 11/12                               |
| 旧版身份越出卡片配置               | 0/12           | 1/12，Fluent 320 宽两列、单卡 136px |
| 最终身份裁切 / 卡片越界 / 视口越界 | 各 0/12        | 各 0/12                             |
| 最终断言                           | 144/144，12 组 | 144/144，12 组                      |

选定布局基线为 `baseline-2026-12-06T23-26-34-166Z`，两端各 96/96 前置断言、0 harness error，但原浏览器关闭超时使整轮 `success=false`。随后独立 OS 查询确认 PID 已不存在、profile users 为空，并完成实际清理；原失败不改记成功。该基线的原生 reduce media 已生效，但 Journal 仍为 full，只用作布局基线。首次沙箱浏览器启动失败、首轮正常权限运行的导航超时 / API 断言抢跑 / profile watcher EBUSY 分别保留。

中间 `green-2026-12-06T23-42-18-947Z` 的 24 组布局问题均为 0，但每端四项动效断言失败：harness 写入原始 auto，产品读取 JSON 字符串。仅修正夹具偏好写法后的最终 `green-2026-12-06T23-46-19-013Z` 为 `success=true`、exit 0，每端 144/144，0 harness error、page error、unknown API、interception error 或 Vite error。窄屏四主题的原生 reduce 与 Journal reduced / auto 均通过。所选源码与 Journal CSS 起止哈希一致，两个 Vite server、deny proxy 已关闭，浏览器以 OS PID 不存在确认退出，cleanupIssues 为 0。

人工查看了最终摄影版 Fluent 窄屏、摄影版 Fluent 桌面与阅读版 Apple 390 宽三张 viewport，未逐张人工复核全部截图。大字号偏好已应用，但部分旧字体不随之缩放，阅读版作者名仍为 22px。几何断言覆盖身份文本、卡片和视口边界、标题与页头间距，不覆盖全部固定底部导航遮挡、读屏器、live API、生产、多浏览器、真机或性能比较。

既有 `AuthorCard.spec.ts` 每端各 3/3、exit 0，三份源码格式检查通过。Main full-v1 在沙箱内保留 failed / exit 1：384 文件中 382 passed / 2 failed，3,443 passed / 12 failed / 1 skipped；unit 命令 850747ms，没有触发本轮 1200000ms 时限，后六条静态命令未执行。`clean.spec.ts` 在调用产品命令前创建目录联接报 EPERM，11 项配置隔离转换返回空 `tsconfigFilePaths`。正常权限下原样独立重跑两份文件 14/14，支持环境关联，不确立某个路径字符的单独因果。

Main full-v2 在正常权限下完整通过合同与十条静态命令，384 文件全部通过，3,455 passed / 1 skipped / 3,456 total；unit 命令 519452ms，静态阶段 630565ms。保留既有断言、跳过条件、预算与默认 runner 设置，本轮仅使用命令环境 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000`。完整回执在根 `output/validation/20261207-authors-layout/main-full-{v1,v2}/`，摄影版独立结果在 `apps/next/output/validation/20261207-authors-layout/next-full-v1/`；只运行合同和完整静态阶段，浏览器布局证据独立归属。

摄影版 Next full-v1 随后完整 passed / exit 0，合同与十条静态命令均通过，378 文件全部通过，3,365 passed / 2 skipped / 3,367 total；unit 命令 617865ms，静态阶段 893839ms，包含构建、安全与包体预算。该 unit 超过默认十分钟、低于本轮显式二十分钟时限，不改记为默认时限内通过。三份选定源码在两端完整门禁后与 before 快照完全一致，见 `source-inputs-after-full.json` 与 `full-summary-v1.json`。文档在 Main full 完成、Next full 启动后补写，独立检查不追溯扩大完整门禁输入。

本批证据根为 `output/migration/authors-layout/20261207/`，浏览器聚合使用显式 JavaScript 数组计数，见 `browser-summary-v1.json`。三份选定源码的 full 前后与提交 blob 哈希按独立回执对账，不构成完整依赖闭包；后补文档检查独立登记。五轮已结束浏览器的 profile / Vite 缓存实际删除 132368363 逻辑 bytes；随后删除 88 张中间或重复 viewport 图、12052010 bytes，保留 55 张必要图片及全部原始 JSON / harness / 源码快照。最近截图清理的 I: 可用空间为 730879778816 → 730869145600 bytes；ReFS 逻辑大小不代表独占物理释放，读数包含其他活动。每轮原始清理回执与 `screenshot-cleanup-v1.json` 保留。

此前搜索焦点提交已到达 `ce884a78`，[CI 47714044185](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47714044185) 双端冻结安装、独立 audit 与完整门禁成功；它不作为本批 CI。作者布局的正常 hooks、拆分提交、main 推送、最终 SHA 双端 CI 及构建 / 工具缓存清理按本批 `delivery-receipt.json` 的实际终态登记。

## 2026-12-07 搜索框可见选项键盘导航

本批起于 `main@d5d36726b16d6c5fe816521a0755c78fdcdb6b58`，仅修改两端 `SearchBar.vue` 与对应 spec。历史最多显示五条，旧方向键却按全部历史加候选项计数；输入搜索词时隐藏的历史仍优先被选择，watch 又将它写回输入。现统一按当前可见历史或候选项循环高亮，保持输入与焦点，由 Enter 确认高亮文本；未高亮时提交原输入。loading 不选择旧项，清空和关闭重置高亮与待防抖关键词。输入法组合键及旧式 229 键码不导航、不确认或关闭。每实例生成独立 listbox / option ID，并建立 combobox 与 active descendant 关联，选项不加入 Tab 顺序，清除历史按钮位于 listbox 外。

初始同组 red 两端各 6 passed / 9 failed / 15 total；修复后各 15/15。随后补充历史项 Enter 确认、同一应用多个搜索框 ID 关联与旧式输入法确认键，共各 18/18、exit 0。补充三项没有单独旧版 red，不将它们回填至原 15 项结果。四份改动文件的定向严格 ESLint 通过；完整门禁使用下方独立结果。

完整 `/search` 浏览器采用两应用实际 Vue / router / bootstrap / styles、loopback Vite、合成公开 API、临时 Chromium profile、SW bypass 与 deny proxy。两端各四主题 × 三配置，共 24 组：1365×900 标准字号、390×844 大字号、320×640 大字号并原生 reduced motion 和 Journal reduced / auto。验证长连续查询、帖子与作者筛选、四张 compact 作者卡、方向键 / Enter / Escape、真实 URL 和输入焦点。compact 卡本就不显示账号，记录其姓名完整、username 缺席，不与非 compact 目录卡混算。

| 运行                          | 阅读版                            | 摄影版                 | 实际边界                                                                                     |
| ----------------------------- | --------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------- |
| 初轮 baseline `01-10-34-442Z` | 48/48 前置断言，12 harness errors | 同左                   | 脚本误读不存在的 compact username，未到达键盘场景；整轮失败                                  |
| 选定 baseline `01-14-20-024Z` | 76 passed / 92 failed，168 total  | 同左                   | 复现 Down 把 nor 改成隐藏 history 并提交，Up 选择未显示的第八项；整体失败                    |
| 中间 green `01-24-42-274Z`    | 158 passed / 10 failed            | 157 passed / 11 failed | 失败均为 Escape 后在 leave transition 完成前读取旧 DOM；ARIA 已关闭且 active descendant 已清 |
| 最终 green `01-28-41-279Z`    | 168/168，12 组                    | 168/168，12 组         | success=true、exit 0，所有原断言通过                                                         |

运行目录前缀均为 `baseline-2026-12-07T` 或 `green-2026-12-07T`。选定 baseline 每端另有八项 API 预期失败：匿名 bootstrap 的 `POST /api/v1/auth/session:resolve` 已被夹具本地拒绝，未访问真实 API。v3 仅允许这一种被拒记录，其他非 GET / HEAD 仍阻断并使断言失败；没有放行写请求。v4 对 Escape 增加实际弹层移除等待，保持关闭断言。各原始失败报告、harness 版本及旧源码快照均保留，不改记成功。

最终两端页面异常、未知 API、拦截错误、Vite error 和 harness error 均为 0；长查询、控件与 compact 身份没有横向溢出、卡片越界或文本裁切。选定源码和 Journal CSS 起止哈希一致，两个 Vite server 与 deny proxy 已关闭，浏览器以 OS PID 不存在确认退出，cleanupIssues 为 0。人工查看最终摄影版 Fluent 320 候选项列表、阅读版 Apple 桌面长查询、阅读版 Material 390 作者结果三张图；其余没有逐张人工审核。几何与键盘断言不代表颜色对比度、读屏器、全部固定底部导航遮挡、真实设备、多浏览器、live API、真实 SW 生命周期、性能前后比较或生产验收。

四轮已结束浏览器的 profile / Vite 缓存实际清理 132986369 逻辑 bytes；两轮中间失败精简 92 张重复图、8795180 bytes。保留选定基线 72 张、最终 72 张及每轮中间失败两张代表图，共 148 张；全部原始 JSON / harness / 源码快照保留。截图清理时 I: 可用 734215802880 → 734214377472 bytes，包含同期其他活动；ReFS 逻辑大小不等于独占物理释放。逐轮清理回执与 `screenshot-cleanup-v1.json` 保存实际路径、保留理由和读数。完整门禁、提交归属、正常 hooks、最终 main SHA 双端 CI 与构建缓存清理按本批 `delivery-receipt.json` 实际终态登记。

两端本轮独立 prepush-full 均 passed / exit 0，合同与十条静态命令全部通过。Main 为 384 文件、3470 passed / 1 skipped / 3471 total，unit 命令 517264ms、完整静态阶段 657683ms；Next 为 378 文件、3380 passed / 2 skipped / 3382 total，unit 命令 564364ms、完整静态阶段 671564ms。均包含格式、四类类型、严格 lint、单元、复杂度、文本 / 模式、构建、安全与包体预算。沿用本轮显式 VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000，未修改默认时限、断言、预算或跳过条件；超过默认十分钟的实际时长不登记为默认时限内通过。两端完整结果在各自 output/validation/20261207-search-interaction/ 下的 main-full-v1 与 next-full-v4；完整门禁不包含部署或生产验收。

Next full-v1 和 full-v2 均完成格式、类型、严格 lint，但未生成最终 summary 或退出回执。v1 的历史 OS 查询确认无对应 runtime；本聊天接续 v2 时，沙箱 Get-Process 查询 node / bun / esbuild 返回零进程，详细 Win32_Process 查询不可用，两次审批请求均超时。两轮均登记为 interrupted / incomplete，保留原始日志与已完成命令产物，原因未确定；不拼接为 full passed，也不据缺失退出码推断超时。沙箱 next-full-v3 实际 failed / exit 1：376 文件通过、2 文件失败，3368 passed / 12 failed / 2 skipped / 3382 total。失败为一个 junction 创建权限错误与十一个临时目录配置归属断言，后者具体根因未确定；完整失败报告保留。随后获准使用正常权限运行 next-full-v4，保持相同选定输入、断言、预算、跳过与时限，以上通过数字仅来自实际 v4 报告。

两端均完成后，四份改动 Vue / spec 及八份 manifest / 锁 / Vite / 测试配置共 12 项原始字节与 full 前快照一致，见 source-inputs-after-full.json 和 full-summary-v1.json；它们不是完整依赖闭包。三份文档在两个 full 完成后补写并独立检查，不追溯计入该 full 输入窗口。独立只读审查未发现本批行为阻断项；loading 或空候选项时 aria-expanded 为 true 而 listbox 不存在的语义边界继续开放，未声称完整组合框或读屏器验收。

## 2026-12-07 两应用持久化性能基线

本轮先补齐 `test:perf --baseline` 的持久化、样本有效性与运行时清理，再在同一台 Windows x64 / i5-13600K / 20 逻辑 CPU / 约 32 GiB 内存机器上串行运行两应用。Bun 为 1.4.5、外部 Node 为 26.14.0，Lighthouse 为 13.6.0；完整浏览器版本、实际 UA、限速和审计配置保存在各自原始记录。桌面为 1350×940、DPR 1、CPU×1，移动为 412×823、DPR 1.75、CPU×4，均为模拟限速。每次导航清空站点存储和 HTTP 缓存，使用固定本地只读数据、默认 `design` 搜索，不使用真实 API 或外部 DNS。采样期间没有并行运行本项目构建或测试。

阅读版原始记录为 `.lighthouse/fixtures/baseline-1SuwHP/baseline.json`，摄影版为 `apps/next/.lighthouse/fixtures/baseline-Y3RBnM/baseline.json`；均 `complete` / exit 0，各 18 个唯一 attempt 与有效 sample，覆盖三页面 × 两设备 × 三轮，共 36 个。每份完整 LHR 在校验前落盘，保留原始浮点指标；下表仅显示到 0.001ms。传输字节每组三轮完全一致。

| 应用 / 页面 / 设备       | FCP 中位数（最小–最大，ms） |      LCP 中位数（最小–最大，ms） | 传输字节 |
| ------------------------ | --------------------------: | -------------------------------: | -------: |
| 阅读 / home / desktop    |  213.306（186.009–238.000） |       213.306（186.009–238.000） |  535,460 |
| 阅读 / home / mobile     |  712.831（698.597–713.327） |       712.831（698.597–713.327） |  535,460 |
| 阅读 / explore / desktop |  193.526（185.780–196.201） | 1,208.257（1,193.707–1,236.227） |  562,534 |
| 阅读 / explore / mobile  |  710.665（705.186–729.839） | 5,554.534（5,465.962–5,564.529） |  562,534 |
| 阅读 / search / desktop  |  188.339（181.349–193.390） |       188.339（181.349–193.390） |  505,652 |
| 阅读 / search / mobile   |  706.338（704.923–712.524） |       706.338（704.923–712.524） |  505,652 |
| 摄影 / home / desktop    |  186.230（183.434–212.572） | 1,165.292（1,107.859–1,181.133） |  491,385 |
| 摄影 / home / mobile     |  685.241（626.614–688.621） | 5,169.932（5,164.232–5,194.824） |  491,385 |
| 摄影 / explore / desktop |  189.326（187.286–216.819） | 1,175.600（1,151.498–1,181.213） |  517,522 |
| 摄影 / explore / mobile  |  702.276（624.855–708.249） | 5,118.674（5,109.419–5,183.988） |  517,522 |
| 摄影 / search / desktop  |  189.672（185.916–191.744） |       189.672（185.916–191.744） |  478,976 |
| 摄影 / search / mobile   |  695.373（632.155–698.959） |       695.373（632.155–698.959） |  478,976 |

有效性检查核对实际导航 URL、唯一页面归属、固定帖子集合（home 6 / explore 8 / search 4）、当前首页封面 ID，以及视口内主媒体的 URL、加载状态和尺寸。屏幕外和 inert 媒体不参与，不滚动、不补发图片请求。必需文档、脚本、样式、API 和已观察主媒体须完成并成功，未知 API 使采样失败。只有精确同源、无 query、已完成的 Fetch/XHR `/api/v1/auth/session:resolve` 405 可以登记为只读夹具拒绝；本轮实际两端均没有使用该例外。独立复核从原始 LHR 重建样本和统计，没有发现回执内部矛盾。

两端均归属 `64befdb3355b1bc738da2a5d59811bc9928bf64b` 加记录中的工作区修改，不能只用该提交号复现。阅读版 1,189 项选定源码 / 配置 / env 哈希及 364 项构建文件、摄影版 1,169 / 357 项，采样前后分别完全一致；env 内容不落盘，清单也不是完整安装依赖闭包。Chrome / preview 根 PID 已停止、端口已关闭，四个自有临时目录均已删除；根 PID 与端口检查不能证明所有脱离的后代进程状态。原始基线保留，不能纳入普通缓存清理。

工具定向单元为主任务 46/46、两端各内容与夹具 92/92、运行时 19/19，相关严格 lint、格式及完整测试项目类型检查通过。首次主任务定向运行的一项过严调用次数断言已调整，原 45 passed / 1 failed 回执保留，不回填为通过。完整门禁、正常 hooks、拆分提交、最终 main SHA 的双应用 CI 与构建缓存清理以 `output/migration/performance-baseline/20261207/delivery-receipt.json` 的实际终态登记。

两端随后串行完成 `prepush-full`，均 `passed`：阅读版 388 个文件、3563 passed / 1 skipped / 3564 total；摄影版 382 个文件、3473 passed / 2 skipped / 3475 total。四部分类型检查、严格 lint、复杂度、仓库审计、构建、安全检查及包体预算全部通过，没有放宽预算或断言。阅读版 JS / CSS / 图片为 1,849,455 / 749,929 / 2,000,451 bytes，摄影版为 1,826,565 / 777,627 / 1,935,705 bytes；两端最大 JS 为 142,795 bytes、最大 CSS 为 170,389 bytes，首页初始资源均 6/8。全量验证后再次逐项核对 1,189 / 1,169 项选定输入，字节与各自基线一致；本段文档在验证后补写并单独检查，不追溯扩展该验证输入窗口。原始门禁回执分别保存在 `output/validation/20261207-performance-baseline/main-full-v1/` 和 `apps/next/output/validation/20261207-performance-baseline/next-full-v1/`。

本轮建立当前合成冷缓存基线，没有实施产品性能优化，也没有前后收益结论。移动探索页及摄影首页约 5 秒的 LCP 是后续检查实际 LCP 元素、资源依赖和呈现时序的线索；不同产品页面不作胜负比较。移动模拟、本地夹具和静态门禁不替代真机、真实 API、完整离线或生产验收。

## 2026-12-07 Git 工具的 UTF-8 输出

两端独立依赖树将 tinyexec 1.3.1 override 到 1.4.0，采用首个包含上游[流式解码修复](https://github.com/tinylibs/tinyexec/pull/186)的稳定版。lint-staged 17.6.0 与 Vitest 5.1.2 均实际解析到本端新依赖。旧实现分别解码每个 Buffer，跨块多字节 UTF-8 会损坏。同一份 unstaged diff 两次跨块解码结果不一致时，lint-staged 会将其误判为任务修改并额外暂存文件。

每端永久回归通过 lint-staged 实际依赖启动真实 Node 子进程，以 ACK 握手将 `中文😀\0跨块🚀\n` 的 22 个字节逐个写入两条输出流。1.3.1 下完整原始 Buffer 正确、解码字符串失败；1.4.0 下两端各 1/1 通过。原 red v1 与 green v2 JSON 保留在各应用的 `output/migration/lint-staged-utf8/20261207/`。两端格式、严格 ESLint 与完整测试项目类型检查均通过。

另在两个合成仓库中，通过正常 pre-commit hook 执行各端实际 lint-staged CLI。提交均只含指定文本文件，两份大型中文 / emoji 文档字节不变且保持未暂存。两端冻结安装均 no changes，独立 audit 均 `{}` / exit 0。本项修复工具输出；完整门禁、输入归属、正常提交推送、最终 SHA CI 与清理按 `output/migration/lint-staged-utf8/20261207/delivery-receipt.json` 实际结果登记。

## 2026-12-07 原生 IndexedDB 升级阻塞

生产 SW 浏览器入口增强现有首次 PNG miss：先确认数据库不存在，由页面创建并持有原生空 v4 连接。PNG 须读至 EOF、完整 93 bytes 与 SHA-256 匹配，恰好一条成功的 worker-owned page request，origin 仅访问一次。锁内仅观察 Cache Storage，核对完整正文且不打开 IDB。原生 `versionchange 4→5` 证明生产 open 已到达仍持有的旧连接；随后才显式关闭，再验 v5 完整元数据及既有 cache hit。

Run `3599a62d-b4a9-42f7-b1ce-9be0ce59ac04` 在 Chrome 157.0.8103.50 上两端各 12/12、success=true、exit 0。首次释放原因均为 explicit，watchdog、异常 close 与已记录夹具错误均为零，源码指纹前后一致。原生 install / precache、main image-stream / Next WebM、fresh-document offline、负对照及导航 fallback 保持通过，离线 origin 计数均为 13 → 13。运行时诊断与清理问题为零，夹具资源归零，自有 profile 已删除。原始报告保留于 `output/sw-browser/<runId>/`。

本项只补测试覆盖，没有修改产品代码。合成空旧库不代表历史数据迁移或对象存储事务竞争；页面事件不证明 worker `onblocked` 已调度。时间戳只在同文档内比较，不要求 versionchange 与 EOF 的先后；Cache 观察时间是读取开始，不是 digest 完成或 worker lifetime 终点。清理入口在 open 前安装并处理迟到回调，但保存的 cleanup 快照不能证明更晚回调的最终状态。本轮不登记设备性能、完整 UI 或生产验收，P1-06 仍开放。

## 2026-12-07 摄影首页的 LCP 定位

摄影版单次移动诊断将真实 LCP 关联到 `img.idol-photo-field`，不是以可见主媒体断言代替 LCP 节点。园景图仅一条成功请求，初始及最终优先级均为 Low，未观察到优先级变更。Lighthouse 模拟 LCP 为 5,369.122 ms；本地 trace 的 LCP 为 696.174 ms，四阶段分别为 TTFB 7.767、资源加载延迟 625.480、加载时长 3.286、渲染延迟 59.641 ms。这两套时间域不能混算。

同机当前控制组 `apps/next/.lighthouse/fixtures/baseline-jvV0pd/baseline.json` 完整通过 18 样本、输入稳定、停机及清理检查。仅将装饰图 low 改为 high 的候选确实使六次首页请求全部变为 High，但未确立 LCP 改善；该轮在 18 次采样后因临时 profile 清理 `EBUSY` 退出失败，不能记为完整通过。候选已撤回，原始失败记录 `baseline-tEjzjV/baseline.json` 保持不变；残留目录另经归属、链接及进程检查后清理。

原始 trace 保存的生成脚本将两组同步样式 / 布局定位到 `usePhotoMasonry` 读取 `document.fonts.ready` 的表达式，合计 148.488 ms 本地耗时。现在空图库在初始化观察器、监听与字体 Promise 之前返回，异步卡片到达或图库重建后由现有 watcher 初始化。定向回归先复现 2 failed / 5 passed，修复后 7/7，通过无卡片时不创建测量观察器、不读取字体 Promise，以及异步内容、视图切换、图片加载、尺寸变化与卸载后迟到通知的断言。

首次候选单次诊断的内容、网络、输入和停机检查有效，但清理时 Chrome `lockfile` 在 `lstat` 后消失，`realpath` 返回 `ENOENT`，整轮保持 `failed`。原始失败报告保留在 `lcp-home-diagnostic-20261207/empty-gallery-guard/diagnostic.json`，残留 profile 经独立检查后清理。该 trace 的字体栈只剩 60.304 ms，但早期布局转到选择指示器的 `getBoundingClientRect()`；LCP 前主线程、主 frame 的样式 / 布局合计从 299.420 ms 变为 321.007 ms，不能将字体栈减少的耗时算作收益。两份单次 trace 与模拟指标分开记录。

修复清理竞态后，完整候选 `apps/next/.lighthouse/fixtures/baseline-hJ7D9k/baseline.json` 通过 18/18 样本、输入稳定、停机和清理检查。同机、运行时、工具、构建环境、设备 profile 与前置 HEAD 相同；1,170 项选定输入中四项变化是图库实现 / 测试与清理工具 / 测试，后两项不进入产品包。LCP 模拟结果如下，单位 ms，括号内为三轮范围：

| 页面 / 预设 |               控制中位数（范围） |               候选中位数（范围） |
| ----------- | -------------------------------: | -------------------------------: |
| 首页 / 桌面 | 1,166.307（1,165.984–1,210.994） | 1,180.456（1,073.414–1,184.955） |
| 首页 / 移动 | 5,161.584（5,141.994–5,381.416） | 5,011.135（4,978.093–5,035.622） |
| 探索 / 桌面 | 1,177.850（1,176.749–1,185.958） | 1,168.062（1,158.806–1,172.508） |
| 探索 / 移动 | 5,131.881（5,115.269–5,138.362） | 5,120.713（5,120.398–5,121.142） |
| 搜索 / 桌面 |       185.916（182.621–186.173） |       185.480（183.426–185.956） |
| 搜索 / 移动 |       696.090（685.925–701.182） |       698.689（696.905–699.369） |

六次首页图片仍各一条成功 Low 请求。候选首页传输为 490,184 bytes，较控制增加 14 bytes；完整原始 FCP、LCP、字节及范围均保留。采用此改动的依据是空图库减少初始化开销；三轮固定数据的模拟采样不证明稳定 LCP 收益、真实设备表现或生产验收。原始控制诊断保留于 `apps/next/.lighthouse/fixtures/lcp-home-diagnostic-20261207/diagnostic.json`，完整交付状态见 `output/migration/performance-discovery/20261207/delivery-receipt.json`。

两应用的性能清理工具最多重试五次，等待依次为 100 / 200 / 300 / 400 / 500 ms：仅 Windows `EBUSY`，以及各平台自有目录树检查期间的 `ENOENT` 可重试。每次重走停机回执、归属、父目录 / 目标身份与树 / 链接检查，不使用 force。真实 cwd 占用与 `lstat` 后真实删除文件均先复现失败，修复后两端各 28/28；持续失败、重试期间替换身份或插入 junction、以及 `rm` 返回 `ENOENT` 仍拒绝清理，不将错误改记成功。

## 2026-12-07 Journal 路由身份

真实 router 的默认匹配接受大小写和尾斜杠，Journal 的 Page、Shell 与加载状态原先按精确 `route.path` 判断，导致 `/Schedule/`、`/COMMUNITY/`、`/EXPLORE/` 和 `/PROFILE/FAVORITES/` 命中正确记录后仍出现首页、错误布局或缺少当前导航。两应用现在按真实 route name 识别 Journal 页面；账户区域依据 matched `/profile` 父记录并排除收藏页，账户 RouterLink 使用精确激活 class 和内置 `aria-current`。DEV 参数原样保留，Next 的作者桌面入口、移动额外菜单与底部 dock 差异保留；既有 `/authors/` 前缀后备未收紧，不扩展为所有未知 URL 都不激活作者入口。

组件测试复用真实 records、重定向和嵌套结构，仅替换页面组件并使用 memory history，不继承全局鉴权守卫。Page 身份用例加载真实 edition，覆盖大小写、尾斜杠、query/hash、收藏重定向、同实例切换、未知记录与原始 DEV 参数。Shell / 账户测试覆盖收藏→安全→未知→收藏、devices 重定向及唯一 current 标记；原语言切换、八秒 slow timer、分页与详情返回回归保留。手动挂载未知记录的 Page 只验证其内部 home fallback，不表示生产 404 会展示首页。

产品修改前，根应用三文件为 45 failed / 40 passed，Next 为 37 failed / 58 passed，均为对应行为断言失败。初次五文件 green 分别为 145 passed / 1 skipped 与 148 passed / 2 skipped；Next 条件断言 lint 修正后的两文件复验为 65/65。根应用 `main-full-v1` 因新增测试对 `get()` 结果调用 `exists()` 报 TS2339，`main-full-v2` 因两处条件断言违反既有 lint 失败；产品应用类型检查通过，失败记录保持原状态。

沙箱内 `main-full-v3` 与 Next `next-full-v1` 的修改后路由测试均通过，但完整单元各有三文件、17 项失败：junction 创建出现 `EPERM`，临时目录配置归属断言也失败，后者根因尚未确定。根应用为 3,628 passed / 17 failed / 1 skipped，Next 为 3,540 passed / 17 failed / 2 skipped；单元后的六条静态命令未执行，两轮整体保持 failed。随后通过正规权限流程在沙箱外运行 `main-full-v4` 与 `next-full-v2`，源码、断言、跳过、预算与逐命令 1,200,000ms 时限不变。完整门禁、正常 hooks、提交和最终 SHA 双端 CI 见本批实际回执。

后续两端完整门禁均 passed / exit 0，合同与每端十条静态命令通过。根应用为 390 文件、3,645 passed / 1 skipped / 3,646 total，单元命令 572,902ms、静态阶段 695,074ms；Next 为 384 文件、3,557 passed / 2 skipped / 3,559 total，单元命令 603,071ms、静态阶段 710,688ms。Next 单元超过默认十分钟、低于本轮显式二十分钟，不登记为默认时限内通过。构建、安全与原包体预算均通过，18 项选定源码 / 测试原始字节哈希与快照一致，并非完整依赖闭包；后补文档单独验证。

完整 dev bootstrap 与真实 router 的公开页面浏览器场景共 16/16，根应用 7 项、Next 9 项：两种实际 CSS 视口 1366 / 390 × 900 中分别直达日程、社区和探索，检查页面身份、导航、query/hash、日期选中及横向溢出；另验证移动菜单键盘打开，以及 Next 作者在桌面 / 更多菜单高亮、未加入底部 dock。Journal 使用 reference fixture；本地后端未启动，auth bootstrap 与 Next authors 请求出现 `ECONNREFUSED`，作者内容使用既有公共回退，仅验收导航。人工未做本批外观截图验收，不包含登录、真实 API、读屏器、真机、性能或生产验收。

首轮浏览器脚本只等 Page 根可见，在异步 edition 挂载前读取选中日期而失败，后续 DOM 诊断确认日期正常。最终脚本等待真实 edition / 日期，逐次导航后设置并断言实际视口；早期设置的 1366 宽度在导航后实际为 1087，不计入最终通过。合成 hash 目标不存在时保留原 scrollBehavior 警告，hash 保留断言不等于锚点滚动验收。浏览器空间与两个自有开发服务已关闭；原始失败、最终断言与环境边界保存在 `output/validation/20261207-journal-route-identity/`，Next 定向及完整门禁在自身同名 `output/validation/` 下，唯一交付回执为根目录该批的 `delivery-receipt.json`。

## 2026-12-07 联系表单焦点与固定底栏

根应用稳定基线 `stable-baseline.json` 共 22 个状态，4 个控件本体及焦点轮廓与固定底栏重叠，另有 2 个下方裁切。390 × 844 主题控件本体 / 轮廓分别被遮约 9.61 / 13.61px，320 × 640 称呼控件分别约 34.16 / 38.16px，重叠区域命中底栏。6rem 的文档留白仍使轮廓被遮约 4px；7rem 手机矩阵通过，但 800px 多行控件只滚到 caret。较大的单侧滚动边距试验也未消除该边界问题。Next 已有 6rem 留白，390px 原生聚焦同样不能完整显示多行控件，原始失败均保留。

根应用仅在既有 800px 底栏范围设置 `scroll-padding-block-end: calc(7rem + env(safe-area-inset-bottom))`。Next 保留其 59rem / 6rem 规则。两端联系页 textarea 采用 `scroll-margin-block: 0.5rem`，可见焦点出现后在下一动画帧执行 nearest / instant 滚动；执行前复核节点仍连接、仍是当前焦点且仍匹配 `:focus-visible`。三个新增页面测试覆盖延后滚动、没有可见焦点时不调度，以及移焦 / 卸载后不滚动。加原提交行为共每端 7 项；四语言真实联系页保留草稿、DOM、焦点和 caret 的集成测试保留，jsdom 中恢复原 descriptor 的 API mock 不进入产品代码。该判断依据浏览器可见焦点状态，输入设备类型不作为过滤条件；触摸行为未验收。

最终浏览器结果为相同选定产品输入的独立聚合：`final-acceptance.json` 中两端各 176 个核心状态，`boundary-acceptance-v4.json` 中主端 44 项，以及 `boundary-next-acceptance-v5.json` 中 Next 44 项。`final-acceptance-v5.json` 校验 40 个唯一配置、每组 6 次正向 / 5 次反向原生 Tab、共 440 状态，没有重复或缺失且所有行为断言通过；运行后 20 份选定产品 / 依赖 / harness 输入哈希一致，并非完整依赖闭包。核心矩阵包含两端各四主题、standard / large、390 × 844 与 320 × 640；边界包含根 800 / 802、Next 944 / 946 × 844，以及每端两组显式 reduced motion。

每状态确认真实 origin、`/contact`、edition / variant、当前控件、可见轮廓、实际 innerWidth / innerHeight、文档横向溢出、底栏和顶部 / 底部裁切，并等待几何稳定及文档 scrollend。桌面断点仍采用 mobile CDP 视口模式，表示 CSS 断点行为而非桌面设备验收。801px 请求在本机 125% 显示设置下实际 innerWidth 为 802，最终采用并断言 802 / 946；没有将错位视口计入通过。减少动画为显式应用设置与媒体模拟，不覆盖 auto 跟随系统设置。

早期 `mobile:false` 重置视口、801px 取整、完整构建触发开发服务器热更新，以及 Next 首个状态前脚本等待超时，均保留原 failed 报告。Next 诊断确认页面及表单已加载，重载原空间中的原页面后补跑 44 项成功；主端已通过结果复用，未覆盖原报告。CSS-only、无效边距和 Next 对照失败也分别保留，不能把聚合结果称为某一原整轮成功。

随后鼠标 / footer 补充检查未完成：`footer-pointer-v3.json` 留下 Main 的 14 个键盘 footer 状态和 1 个 390 × 844 鼠标 textarea 状态，320 × 640 点击准备被元素拦截后失败；v4 仅引用这 15 项，在重载超时前没有新增测量。`pointer-diagnostic-v1.json` 的实际宽度为 1074，底栏未显示，不能据此解释或排除手机视口的点击拦截。这些报告继续保持 failed，不计入 440 项表单焦点聚合，也不构成双端鼠标 / footer 验收。

完整门禁 v1 的两端所有测试断言通过，但真实联系页语言切换测试聚焦 textarea 时，jsdom 未实现 `scrollIntoView`，产生未处理异常；单元后的命令未执行，整体保持 failed。补齐测试 API mock 后的 v2 在正规沙箱外权限下通过合同与每端十条静态命令。根应用 390 文件、3,648 passed / 1 skipped / 3,649 total，Vitest 651.97 秒、单元命令 655,180ms、静态阶段 806,267ms；Next 384 文件、3,560 passed / 2 skipped / 3,562 total，Vitest 656.38 秒、单元命令 657,795ms、静态阶段 811,663ms。两端单元均超过默认十分钟，低于本轮显式 1,200,000ms；断言、既有跳过及原预算未放宽。构建、安全及包体预算通过，独立依赖审计另行记录，`prepush-full` 不包含 `bun audit`。

证据根为 `output/validation/20261207-contact-dock/`，Next 定向与完整门禁位于自身同名目录。唯一交付回执为根目录的 `delivery-receipt.json`，记录静态失败 / 成功、浏览器来源、后补文档检查、正常提交 hooks、推送、最终 SHA 双端 CI 和清理。文档在 full 后追加，格式、文档净化与文本检查独立登记。本批只覆盖本地浅色 zh-CN Chromium，safe-area 为零，后端未启动；没有本批外观截图验收、真实设备软键盘 / 触摸、读屏器、对比度、其他浏览器、真实 API 或生产验收。

## 2026-12-07 P2-01 PostCard 展示边界

基于已交付的 `4c1d9545`，两端独立提取 `PostCard.vue` 的响应式展示计算与平台图标映射到本地 `post-card/usePostCardPresentation.ts`。按复杂度检查器的物理行数口径，主端 1,023 → 952，Next 1,057 → 990；新模块分别 99 / 100 行，两处 PostCard 登记例外删除，其余复杂度与包体预算不放宽。整个 props 对象传入提取模块，翻译在 computed 内调用，保留帖子、显示开关与语言更新。主端 `?? null`、Next 可选字段，以及各自媒体、比例、时间和布局语义保留。

两端分别新增三条真实组件回归，并在原实现与提取后各运行一次 PostCard / postCardModel 定向测试。主端每次 2 文件、20/20，Next 每次 2 文件、19/19；断言帖子替换后的作者、标题、标签、平台回退，摘要 / 内容开关，以及仅媒体卡片的无障碍名称随语言和 subject 回退更新。Next 还覆盖同一语言操作文案动态更新。测试使用真实 i18n，不以独立纯模型断言替代组件接线验证。两端复杂度检查与主端定向 ESLint 通过。

2026-12-08 两端完整本地 `prepush-full` 均通过合同自检与 10 条静态命令，runner 输出 `passed` / exit 0。主端 390 个文件、3,651 passed / 1 skipped / 3,652 total；Next 384 个文件、3,563 passed / 2 skipped / 3,565 total。单元命令实际耗时 584,929ms 与 583,324ms（Vitest 581.58s / 581.40s）；每条静态命令的显式超时上限为 1,200,000ms，runner 原有 600,000ms 默认值未修改。两端格式、完整应用 / Functions / Worker / 测试类型链、严格 lint、复杂度预算、文本 / 前端模式审计、构建、安全检查和包体预算均逐项 passed。选定源码 / 配置 / runner 的 19 项输入在完整门禁前后 SHA-256 一致；该集合不是完整依赖闭包。`prepush-full` 按设计跳过 hook、浏览器、受控站点及生产阶段；这不替代随后正常 Git hooks 和最终 SHA 的远端 CI。完整本地报告分别保留于本批 root 与 `apps/next/output/validation/` 目录。未在本批运行浏览器或生产验收，没有性能前后测量；原联系页聚合的覆盖边界不扩展为本批 PostCard 外观验收。

双端独立只读审查未发现展示逻辑或组件接线回归；审查只覆盖所选四个文件 / 应用，不构成浏览器、读屏器或完整可访问名称验收。完整静态门禁、后补文档检查、正常 hooks、拆分提交、最终 SHA 的双应用远端 CI 及本轮清理，以 `output/validation/20261207-post-card-presentation/delivery-receipt.json` 最终状态为准。

## 2026-12-08 P1-16 活动快看与站内详情

本批基于 `f27ecbbde583b730c1f8fbeeebbc19ca6d93af56`，仅修改两端 Journal 活动逻辑和对应回归。快看新增指向 `/schedule/:id` 的真实站内链接，保留当前 query，普通点击经 router 导航；Ctrl / Meta / Shift / Alt、中键及已取消事件保留原生语义。原活动外链改称“活动页面”，保留新标签和 `noopener noreferrer`。语言切换更新标签而不重建 anchor；成功切页沿用 Shell 的关闭流程，导航被取消时快看和焦点保持。

两端新增 Language 回归在旧实现上各 10 failed / 10 passed / 20 total，原始 `focused-red.json` 保留；修复后 Language 与 ScheduleReturn 各 24/24。两份新增 Navigation spec 各 1/1，真实挂载 Shell、JournalPage、SchedulePage 和 runtime：先由 guard 取消导航，确认原路由、筛选、对话框、标题和焦点不变且未请求详情；移除 guard 后确认独立详情 API 标题、来源日、对话框关闭和返回日历。真实源码审查未发现本批引入的可复现问题，审查结果不替代运行验证。

本地完整 dev 应用使用公开合成只读 API。两端从日历打开快看，以原生 Tab / Enter 进入详情，文档 token 不变，且详情 API 标题不同于日历标题；确认来源日 `2026-11-11`、对话框关闭、原 query 项保留，面包屑返回后 11 日选中。既有浏览状态会补充 `date` / `view`，返回参数还会按活动源日期规范化，不能据此宣称任意传入日期都原样返回。主端 Ctrl 点击打开正确新标签并保留原快看，初次详情等待超时后另行观察到内容，显式 reload 通过；Next 通过 `window.history.back()` / `forward()` 及详情 reload 验证。没有把 History API 结果记为原生历史快捷键通过。

实际桌面视口为 1096 × 988，手机 CSS 视口为 390 × 844。主端浅色、Next 深色的四张快看截图均已人工查看；手机快看与全部操作没有横向溢出。Next Runtime 事件缓冲未记录异常，仅限该次采集窗口。`browser.json` 保留四项历史失败：整串 query 比较忽略既有参数补充、主端 Ctrl 新标签首次等待超时、无效 `Alt+Left` 键名，以及 `Alt+ArrowLeft` 未触发导航。更正后的独立结果没有覆盖原失败。本批未覆盖真实鉴权、外部导航、触摸设备、读屏器、颜色对比度、非零 safe-area、其他浏览器、生产或性能前后比较。

两端完整 `prepush-full` 均 passed / exit 0，合同自检及每端十条静态命令逐项通过。主端 391 文件、3,662 passed / 1 skipped / 3,663 total，Vitest 639.35 秒、单元命令 640,266ms、静态阶段 820,751ms；Next 385 文件、3,574 passed / 2 skipped / 3,576 total，Vitest 641.25 秒、单元命令 642,079ms、静态阶段 824,831ms。两端单元超过默认十分钟，低于本轮逐命令显式 1,200,000ms，runner 默认值、断言、既有跳过和预算均未修改。格式、四部分类型链、严格 lint、复杂度、文本 / 前端模式、生产构建、构建安全与包体预算全部通过；完整门禁不包含 `bun audit`、浏览器、受控站点或生产阶段。

20 份选定源码 / 测试 / 配置 / runner 输入在完整门禁前后 SHA-256 一致，该集合不是完整依赖闭包。原始完整报告保留在根应用的 `output/validation/20261208-journal-event-detail/main-full-v1/` 与 Next 自身同名证据根的 `next-full-v1/`。两端 red、根 `browser.json` 和四张截图保留；验收服务退出 0 后核实 PID 55664 与 5186 / 5187 监听均不存在，16 份临时 helper 已删除。后补文档检查、正常提交与推送 hooks、最终 SHA 双端 CI 及后续构建缓存清理，按根证据目录唯一 `delivery-receipt.json` 的实际结果登记。

后续交付已完成：`aebb7852` 修复与 `94048f5d` 文档提交均保留正常 hooks，推送后本地与远端 main 对账一致。[CI 47883615659](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47883615659) 对应 `94048f5d1aed0139cd27d54848a5be1fd1b89348`，两应用冻结安装、独立 `bun audit`、完整静态门禁逐项成功。正常本机权限核实服务及端口退出后，清理两端六个闲置 `dist`、Vite 和 TypeScript 增量目录，共 33,299,770 逻辑字节；不将该逻辑大小或磁盘 free 差值称为 ReFS 独占物理释放量。唯一回执已完成，原失败和全部必要证据保留。

## 2026-12-08 P1-17 活动提醒选中态对比度

本批基于 `94048f5d1aed0139cd27d54848a5be1fd1b89348`，产品改动仅为删除 Next `dialogs.css` 中三行固定选中文字颜色。活动快看背景仍为主题 `--ink`，选中文字回到已有 `--paper`。同一通用选择器的另一消费者是动态详情收藏按钮，它由 `idol-details.css` 更高优先级规则提供 `--accent / --on-accent`，原配色保持；画廊收藏使用 outline 按钮，不在本次选择器范围。

完整 dev 应用和合成只读 API 的真实 Chromium 计算颜色记录于 `output/validation/20261208-reminder-contrast/browser.json`。先实测 Next 四主题 × 明暗 × 未选中 / 已选中 16 项，再测未改动根应用的 16 项对照，最后以同一入口采集 Next 修复后的 16 项；首次 Fluent 浅色的额外两项原始复现也保留。文字为 12.8px / 600，使用普通文字 4.5:1 标准；按 WCAG 相对亮度公式计算，逐项保留实际前景、背景、字体、SVG 色、状态、焦点、视口以及 opacity / filter / blend 祖先链。只有背景为不透明 RGB、没有背景图及其他合成影响时接受该计算。

| Next 选中态主题 | 修复前浅色 | 修复前深色 | 修复后浅色 | 修复后深色 |
| --------------- | ---------- | ---------- | ---------- | ---------- |
| Apple           | 1.10:1     | 14.11:1    | 16.83:1    | 14.39:1    |
| Material        | 1.09:1     | 13.04:1    | 16.39:1    | 12.85:1    |
| Fluent          | 1.01:1     | 14.29:1    | 15.24:1    | 13.17:1    |
| Carbon          | 1.18:1     | 13.97:1    | 18.10:1    | 14.11:1    |

Next 修复后 16 项均符合上述合成规则并达到 4.5:1。根应用 16 项原始对照中，14 项符合规则并通过；Apple 浅色未选中 / 已选中两项的祖先 opacity 分别为 0.968983 / 0.997238，仍处于过渡合成中，原始前景 / 背景计算值保留但不计为对比度验收通过，须静止后补测或另做完整合成计算。前后比较使用原生 Enter 切换选中并移开指针后读取样式，桌面实际视口为 1087 × 975。修复前 Fluent 浅色截图已查看，原始失败测量保留。后续补充交互、截图、独立 Next 完整门禁、两应用正常 hooks、最终 SHA 双端远端 CI 和按占用核实的清理，均登记在该目录唯一 `delivery-receipt.json`。根应用产品源码没有改动，其上一批完整基线继续适用；不能将根应用复用基线写成本批重新执行完整 runner。范围限本地合成数据，不覆盖真实账号、生产、读屏器、真机、其他浏览器或完整 WCAG 合规验收。

Fluent 明暗模式补充各四项：关闭重开后的选中悬停、原生 Tab / Shift+Tab 返回提醒的焦点、重载后的选中静止状态，以及原生 Enter 取消持久化提醒。八项颜色均达到 4.5:1，键盘焦点可见；明暗分别为 15.24:1 与 13.17:1。另在实际 390 × 844 CSS 视口测得选中态 15.24:1，对话框宽约 358.4px、scrollWidth 与 clientWidth 均为 357px，全部操作和提醒文字无横向裁切。修复前桌面、修复后桌面和修复后手机三张截图均已查看。动态入口使用内置公开参考数据，并仅在本地 Pinia 中置入该合成动态的收藏成员关系；从真实预览打开详情后，明暗选中态的实际前景 / 背景均等于专用 `on-accent / accent`，没有验证账号或收藏 API 操作。

首个夹具服务提前退出、首次依赖预构建导航超时、p1 连续输入无响应和一次沙箱 bootstrap 连接失败均保留于回执；未将这些补充失败记为通过。同一空间改用 p2，并通过支持的正常本机权限连接完成独立补验。测量结束后两端合成活动提醒已通过真实界面取消；没有清空浏览器存储或用户数据。

Next 完整门禁 v1 在默认 Windows agent 沙箱内失败：合同、格式、完整类型链和严格 lint 通过；单元为 382 文件通过 / 3 文件失败，3,557 passed / 17 failed / 2 skipped / 3,576 total。六项失败来自 clean / performance-runtime 的链接夹具 `EPERM`，另十一项为 Oxc 隔离配置路径返回空数组。单元命令耗时 1,194,826ms，主动退出 1，没有触及本轮显式 1,200,000ms 超时；后续六项静态命令未执行，不能把本轮记为完整通过。原始 `next-full-v1/` 保留。正常本机权限下以同一命令、同一时限启动独立 `next-full-v2/`，没有修改产品、测试断言或跳过条件；重跑前十一份选定输入哈希一致，该集合不是完整依赖闭包。

Next v2 完整门禁最终 `passed` / exit 0：合同与十条静态命令全部通过，385 个测试文件、3,574 passed / 2 skipped / 3,576 total，Vitest 耗时 680.82 秒。原先失败的链接夹具与 Oxc 隔离配置断言均在原样重跑中通过；该结果只支持执行环境差异，不进一步推断具体底层原因。完整门禁后十一份选定输入哈希仍一致。根应用产品源码和配置未改，本批复用 `output/validation/20261208-journal-event-detail/main-full-v1/summary.json` 完整基线，最终新提交仍需核验双应用远端 CI。

## 2026-12-08 P1-18 画廊方向键事件边界

本批基于 `ce1bd309ef9b3585cdeebf551f30b6f9b57c3313`。两端实际动态详情的大图画廊均会处理带修饰键的左右箭头，也会在目标控件先调用 `preventDefault()` 后继续换图并重新设置焦点。仅在两端 `useJournalDialogs` 的既有 document 监听器中增加 `defaultPrevented` 与 Alt / Ctrl / Meta / Shift 检查；普通左右翻图、首尾循环及两端产品布局保持原契约。

两端真实 red 各为 20 passed / 9 failed / 29 total、无跳过，九项准确对应四修饰键 × 两方向，以及目标控件取消后仍冒泡的事件。修复后各 29/29 通过；普通左右与双向环绕同时检查图片、计数、缩略图选中状态、方向按钮焦点及事件取消，关闭或替换画廊后的箭头保持可用。事件从已聚焦按钮发送并设置 `bubbles: true, cancelable: true`。此单元宿主模拟对话框，不作为原生 Tab / Escape 的证明。两端定向 ESLint 零警告及格式检查通过。

完整本地 dev 应用使用 GET-only 合成 API 和两张 900 × 1200 图片。实际 Chromium 视口为 1087 × 975；两端各保留三条修复前原生按键记录，其中普通右键正常，Shift+左键和目标先取消的右键均复现缺陷。修复后各 12 项通过：普通左右与环绕、缩略图同步、Shift+左键不换图、不抢焦点且不取消事件、尊重目标取消、Tab / Shift+Tab、缩略图 Enter、Escape 关闭并恢复页面入口，以及关闭后的箭头。按键均记录 `isTrusted`，两张画廊焦点截图已查看。浏览器未逐一发送其余系统修饰键组合，其八组合边界由定向单元回归验证，不据此宣称浏览器历史快捷键已验收。

同一浏览器在每次脚本内设置并核实 390 × 844 视口，摄影版菜单五项、阅读版目录四项原生键盘对照通过。另复现阅读版当前 `/explore` 目录链接经 Enter 激活后，URL 不变但焦点立即落到 body，过渡结束仍未恢复；下一次 Tab 到达搜索框。此独立缺陷登记待下一批处理，本批没有修改菜单源码。

原始证据为 `output/validation/20261208-gallery-keyboard/browser.json`，定向 red / green 分别在两端同名批次目录。首次入口定位超时、摄影版同名按钮歧义、误用摄影版 aria-label 定位阅读版入口，以及根应用 Escape 焦点断言误将文字名称当作 aria-label，均显式保留；最后一项经同页快照和实际 activeElement 文字核实后更正，原始判定仍在记录内。夹具共记录 31 条 GET / 200 和五条被只读规则拒绝的 `auth/session:resolve` POST / 405；没有执行真实会话操作。服务通过 stdin 正常退出，PID 与监听端口随后核实已不存在。终端另记录源码 HMR 期间一次 `journal-dialogs` 注入 warning，不把新导航后的行为通过写成零浏览器诊断。

完整双端门禁、选定输入核对、正常 hooks、逻辑拆分提交、main 推送、最终 SHA 双端 CI 与在用核实后的清理，统一登记于该目录唯一 `delivery-receipt.json`。本地合成数据和 Chromium 检查不覆盖真实账号、生产、读屏器、真机、其他浏览器或完整 WCAG 验收。

阅读版 `main-full-v1` 的合同与十条静态命令全部通过：391 个文件，3,673 passed / 1 skipped / 3,674 total，Vitest 耗时 594.19 秒。摄影版独立 `next-full-v1` 同样全部通过：385 个文件，3,585 passed / 2 skipped / 3,587 total，Vitest 耗时 631.41 秒。两端构建、安全与包体预算通过，完整门禁后十六份选定输入哈希均一致。各命令时限显式为 1,200,000ms，断言及跳过条件没有放宽；runner 记录前置 HEAD 加工作区修改，不把它写成干净提交上的运行。文档最后更新在完整运行之外另做格式、文本及脱敏检查，选定源 / 配置输入核对不代表完整依赖闭包。

## 2026-12-08 P1-19 移动目录链接焦点恢复

本批基于 `c38c734f99bc719ed3954f86d0d47d9467d3b914`，处理 P1-18 已在真实 390 × 844 浏览器复现的阅读版目录缺陷：当前页链接经 Enter 激活后，目录关闭并解锁，但聚焦链接被移除，焦点落到 body。阅读版 `useJournalDirectory` 导出已有 `closeMenu`，Shell 的主目录及账号链接统一调用 `closeMenu(true)`；同步关闭和 `inert` 生效后，焦点立即恢复到仍挂载的目录入口。菜单外焦点、指针、桌面断点和路由 watcher 继续使用各自原有关闭路径。

回归移除了导航测试中整个目录组合函数的 mock，使用真实 Shell、RouterLink、memory router 与目录逻辑，保留页面和 runtime 的轻量宿主。新增当前 `/explore`、当前 `/profile` 账号入口、`/explore` 到 `/schedule` 及菜单外焦点四项。修复前 49 项中 46 passed / 3 failed / 0 skipped，三个失败均为链接关闭后的焦点；同页 runtime 无额外调用，跨页真实导航且 `transition` / `mount` 各一次。修复后 49/49，通过即时、Vue 更新后及路由稳定后三个焦点时点，定向 lint 零警告及格式检查通过。jsdom 用聚焦链接后实际 click 验证接线，原生 Enter 由浏览器另验。

完整阅读版 dev 应用在核实的 390 × 844 Chromium 下通过十项原生检查：Enter 展开并保留可见入口焦点、Tab 到当前链接、同页 Enter 的即时及过渡后恢复、关闭后 Tab 进入搜索、Tab 到日程、跨页 Enter 导航与焦点恢复、Escape、Shift+Tab 回入口保持展开，以及离开目录后保留目标焦点直到过渡结束。键盘与菜单链接 click 均记录 `isTrusted`；账号同页入口由上述真实 Shell 回归覆盖，没有真实账号浏览器验收。摄影版独立导航组件没有修改，保留上一批五项移动菜单对照与完整门禁基线，新提交另验双应用远端 CI。

截图调用及按工具指南的一次重试均超时，原始错误与当时有效焦点状态保留于 `output/validation/20261208-directory-focus/browser.json`；本批不声称截图视觉验收。后续脚本在同一现有页面完成全部行为检查，没有更改行为断言。只读合成 API 禁止代理转发，提供动态与空日程；服务的 exec stdin 已关闭，无法正常输入 stop，核实 PID 后使用 `Stop-Process` 结束。因未执行正常退出回调，夹具请求总数与退出报告不可得，不推断请求均成功；此工具生命周期限制按唯一 `delivery-receipt.json` 登记，并核查进程和端口释放。

阅读版 `main-full-v1` 为 `passed` / exit 0，合同与十条静态命令全部通过：391 个文件，3,677 passed / 1 skipped / 3,678 total，Vitest 耗时 548.67 秒；构建、安全与包体预算均通过。完整门禁记录前置 HEAD 加工作区修改，源码提交 hook 后十三份选定输入仍全一致；文档最后更新在完整运行之外单独检查。摄影版没有产品修改，复用 P1-18 的完整本地基线，最终新 SHA 仍核验双应用远端 CI。

选定输入哈希、正常 hooks、逻辑拆分提交、main 推送、最终 SHA 双应用 CI 与清理结果统一登记于该批唯一回执。选定输入不是完整依赖闭包，文档另做格式、文本和脱敏检查。本批本地合成检查不覆盖生产、真实账号、读屏器、真机、其他浏览器或完整 WCAG 验收。

## 2026-12-08 Explore 首图加载与 LCP

两端移动诊断均将实际 LCP 定位到首帖的 `/journal/himeri-garden.webp`，原图使用 lazy / auto。阅读版首卡已经排除 reveal，追踪中的卡片动画属于第二帖；阅读版原图在该次追踪中优先级升高时，下载已经完成，没有独立证据支持添加 high。原始请求在布局与 IntersectionObserver 计算后发起；API 网络完成早于 renderer 消费响应，不能据此推定图片已插入 DOM。观察时域的约 610ms 与 Lighthouse 模拟 LCP 的约五秒分开报告。

候选只让 Explore 首帖图片使用 eager，fetch priority 保持 auto。阅读版其他卡片和收藏保留默认 lazy；摄影版首页、收藏、索引行不推广，原选中预览继续 eager / high。首帖为文字时不提升第二帖，分页追加不改变首帖身份，筛选 / 排序后按新的首项更新属性。把已有节点改回 lazy 不代表取消已经开始的请求。

每端先完成对照，再串行完成候选，各三页面 × 两设备 × 三轮、18/18，均 complete / exit 0，输入和构建前后稳定、运行时停止与所属临时目录清理通过。阅读版为 `.lighthouse/fixtures/baseline-4MG4wi/baseline.json` → `baseline-W4qVgY/baseline.json`；摄影版为 `apps/next/.lighthouse/fixtures/baseline-p08HwH/baseline.json` → `baseline-Fp5dQZ/baseline.json`，后者沿用各端相同父目录。四份记录的原始样本和统计经独立重算一致。

下表单位为 ms，格式为中位数（最小–最大），箭头为对照 → 候选。字节每组三轮一致，故其最小值与最大值等于表中数值。

| 应用 / 页面 / 设备       |                                        FCP 对照 → 候选 |                                              LCP 对照 → 候选 | 传输字节对照 → 候选 |
| ------------------------ | -----------------------------------------------------: | -----------------------------------------------------------: | ------------------: |
| 阅读 / home / desktop    | 191.120（190.923–192.628）→ 193.771（189.327–218.000） |       191.120（190.923–192.628）→ 193.771（189.327–218.000） |     534452 → 534471 |
| 阅读 / home / mobile     | 711.861（700.255–716.388）→ 717.396（710.050–720.328） |       711.861（700.255–716.388）→ 717.396（710.050–720.328） |     534452 → 534471 |
| 阅读 / explore / desktop | 193.280（191.879–195.902）→ 190.997（189.991–215.660） | 1222.963（1215.149–1230.691）→ 1210.611（1197.818–1244.942） |     561525 → 561575 |
| 阅读 / explore / mobile  | 714.021（624.027–718.092）→ 704.967（623.452–715.448） | 5567.898（5551.516–5569.203）→ 5471.239（5467.439–5492.611） |     561525 → 561575 |
| 阅读 / search / desktop  | 193.241（190.068–193.249）→ 191.672（191.402–194.348） |       193.241（190.068–193.249）→ 191.672（191.402–194.348） |     504773 → 504764 |
| 阅读 / search / mobile   | 712.807（698.535–718.753）→ 714.874（705.335–720.367） |       712.807（698.535–718.753）→ 714.874（705.335–720.367） |     504773 → 504764 |
| 摄影 / home / desktop    | 184.476（183.227–213.105）→ 187.176（183.081–208.000） | 1124.550（1067.854–1135.117）→ 1157.636（1111.418–1535.000） |     490399 → 490436 |
| 摄影 / home / mobile     | 687.480（686.951–688.436）→ 683.396（674.846–684.236） | 4959.170（4889.600–5009.883）→ 4992.456（4961.390–4998.069） |     490399 → 490436 |
| 摄影 / explore / desktop | 184.074（182.875–184.103）→ 184.508（176.773–212.573） | 1153.866（1131.691–1154.401）→ 1164.295（1148.535–1178.891） |     516534 → 516593 |
| 摄影 / explore / mobile  | 690.834（687.926–696.007）→ 668.254（617.411–685.896） | 5112.621（5109.598–5113.660）→ 5079.577（5078.693–5103.329） |     516534 → 516593 |
| 摄影 / search / desktop  | 185.193（182.331–215.432）→ 180.460（173.985–186.262） |       185.193（182.331–215.432）→ 180.460（173.985–186.262） |     478111 → 478126 |
| 摄影 / search / mobile   | 690.092（685.261–703.887）→ 675.102（668.200–682.285） |       690.092（685.261–703.887）→ 675.102（668.200–682.285） |     478111 → 478126 |

每端对照 / 候选的机器、Bun / Node / 工具、完整设备 profile、缓存策略、固定数据、构建环境和起始 `e22b007b` 均一致。阅读版 Vue / compiler 为 3.5.47，摄影版为 3.6.0-rc.18；仅各端内部做前后比较。选定输入分别 1195 → 1196、1174 → 1175 项，各只有两个产品组件及一个新增 spec 不同；输入集合不是完整安装依赖闭包。候选采样后仅为摄影版 spec 增加显式断言，四份产品文件保持原字节，完整门禁包含该最终断言。构建文件数分别保持 364 / 357，总量增加 115 / 144 bytes。移动 Explore 每轮总请求仍为 97 / 94，同源图片请求为 8 / 7、均 200，图片路径集合前后相同。

保留 eager-only 的依据是已确认的首帖 LCP 图片不再使用懒加载。模拟移动 Explore LCP 中位数分别减少 96.659ms / 1.736% 和 33.044ms / 0.646%，桌面区间重叠。摄影首页桌面首轮有效的 1535ms 样本原样保留，该页中位数增加 33.086ms；没有追踪证据解释原因，不声称所有页面无回退。摄影搜索移动端同时减少 14.991ms，也提示运行间波动。三轮先对照后候选没有随机交叉、未记录实时系统负载，不能建立稳定收益、因果节省或真实手机 / 线上效果。候选单次追踪中阅读版图片在后续 59.415ms 布局前下载完成；摄影版请求仍接近布局结束，不将跨导航时间差算成收益。

主端首次控制因 Chrome crash handler 提前结束、0 样本而 failed；第二次虽然 18 项有效，但 profile 清理 EBUSY，整轮仍 failed。原始 `baseline-A4FuWs`、`baseline-dKG93Z` 与错误日志保留，未合并或升级状态；后续独立核实进程 / 端口及路径后才清理所属遗留目录。原始四组诊断、完整对照 / 候选、定向 red / green、后续完整门禁、正常 hooks、逻辑提交、main 推送、最终 SHA 双应用 CI 与清理统一由 `output/validation/20261208-explore-lcp/delivery-receipt.json` 索引。

定向 red 主端 2 passed / 3 failed、摄影版 3 passed / 3 failed；策略回归及既有状态 / 图片回归 green 为 28/28、27/27，均无跳过。两端真实 Browse、卡片和 JournalImage 覆盖节点身份、分页、顺序替换、文字首帖、收藏及默认调用，摄影版另验索引行和选中预览边界。严格 lint 与格式通过；首次摄影版 lint 未识别 helper 内断言，增加默认图库无 eager 图的显式断言后通过，未关闭规则。完整静态门禁与最终交付按唯一回执分别登记，不用本地测量代替生产或视觉验收。

最终六份源码 / 测试的本地 `prepush-full` 均为 passed / exit 0：阅读版 392 文件、3,682 passed / 1 skipped / 3,683 total；摄影版 386 文件、3,591 passed / 2 skipped / 3,593 total。两端合同自检与各 10 项静态命令全部通过，含 app / Functions / worker / tests 类型检查、严格 lint、完整单元、构建、安全和包体预算。两端单元命令分别为 577,855 / 694,573ms，Vitest 为 576.98 / 693.50 秒；本轮显式设置 `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000`，未改变默认超时、断言或预算。前后选定 20 项源码 / 测试、manifest / lock、类型与运行器配置的 SHA-256 一致，范围不是完整依赖闭包。上述完整运行早于本节文档追加；文档另作格式、文本风格与 sanitization 检查。hook、浏览器、受控与生产阶段不在该模式执行范围，实际交付状态以唯一回执为准。

## 2026-12-08 首次安装后的离线启动

本批回执为 `output/validation/20261208-first-offline/delivery-receipt.json`。两端实际生产 Vue `/explore` 在全新回环端口首次在线成功，随后于同一文档自然注册、激活并取得 SW controller；没有手动注册、补取资源或第二次在线重载。原实现两端只缓存六项 HTML / manifest / 图标 / offline 资源。停止源站并独立确认进程消失、TCP 拒绝连接后，首次离线重载的 HTML 由 SW 返回 200，但入口 JS 与五项 CSS 返回 503，Vue 未挂载，显示已有离线启动恢复提示。对照证据为 `main-v2/` 与 `next/`，不能描述为白屏。

构建从本次 Vite manifest 的八个明确根收集 `imports` 与 CSS：入口、Journal Shell / Page、Toast、本版 Explore 组件和三份非英文语言包；不遍历 `dynamicImports`。去重排序后的同一清单注入 SW，并输出 `dist/sw-startup-assets.json`；缺失根、依赖或输出文件会使构建失败。启动资源成为必需 precache，404、HTML 回退、错误 MIME、禁止缓存响应或写入失败拒绝安装；现有 `no-store` / `private` / `Set-Cookie` 保护保留。

第一轮候选 `main-v5/` 已能挂载，但未预缓存的延迟模块失败触发旧 chunk 恢复，实际记录两次文档导航，整轮判为失败并保留。修复将在线状态加入现有 `createChunkReloadGuard`：明确离线时禁止自动重载，恢复在线后仍允许原恢复策略，离页和 session 保护保留。两端守卫各 16/16，覆盖离线 resume、恢复联网与离页状态；不吞掉延迟请求的原始错误。

最终候选阅读版 `main-v6/`、摄影版 `next-v2/` 各以全新端口重新执行首次在线与自然激活。所有初始页面响应均 `no-store`、页面 HTTP cache 禁用；只有 SW 安装的 JS/CSS fetch 使用 `public, max-age=0, must-revalidate`，逐项校验 CacheStorage 正文与当前 dist 哈希一致。停止源站后，首次离线 `/explore` 各只有一项 Document 200，所有请求到的启动 JS/CSS 均 200 且 `fromServiceWorker=true`。两端实际中文 Browse 组件均挂载，前台连续 30 秒 `timeOrigin` 不变，无模块失败或 bootstrap 恢复提示。

| 候选   | 必需启动 JS/CSS | 未压缩构建字节 | 静态缓存总项 | 离线请求到的启动资源 |
| ------ | --------------: | -------------: | -----------: | -------------------: |
| 阅读版 |              83 |      1,279,575 |           89 |                   81 |
| 摄影版 |              82 |      1,282,241 |           88 |                   80 |

这些字节是新增启动缓存范围的 raw 文件合计，不是网络传输或性能收益。首次帖子请求发生于接管前，未因此自动补存；离线页面显示正常数据错误与可用“重试”，没有验收离线帖子内容。未预缓存的延迟模块、manifest / favicon 请求仍可失败，30 秒结果不代表所有路由、所有语言的浏览器实测、真实手机或生产验收。

定向 SW 回归阅读版 200/200、摄影版 172/172，新增 fixture header 回归 7/7；构建产物回归各 8/8。新增 startup 回归在旧实现两端各 9/9 失败，原 red 保留。正式 `test:sw:browser` 的 run `cde36a05-5ae9-46cc-b5b7-c27a9d62c7e3` 两端各 12/12，源码窗口稳定，诊断及清理问题为零；精确缓存集合为原六项加本次生成资源，仍验证原生媒体与鉴权导航分流，未放宽断言。它不加载完整 Vue UI，不能替代上述实际页面实验。

本地 `prepush-full` 的格式、app / Functions / worker / tests 类型及严格 lint 通过，但单元阶段两端均失败：阅读版 390 文件通过、3 文件失败，3,682 passed / 17 failed / 1 skipped；摄影版 384 文件通过、3 文件失败，3,591 passed / 17 failed / 2 skipped。六项 junction 夹具受沙箱 `EPERM` 阻断，另十一项配置发现断言收到空路径；后者不能仅据此确定根因。原始 `full-v1` 报告保留，后续命令未由该 runner 执行。获准环境整轮重跑的审批各连续两次超时，命令未启动，不记为策略拒绝或通过。剩余检查单独执行；正常 hooks、最终提交归属、远端双应用完整 CI 和清理以本批回执的实际结果为准，不沿用上一轮成功覆盖这些本地失败。

随后在获准环境中原样复核三份失败文件 `clean`、`performance-runtime` 和 `vitest-tsconfig-isolation`，两端各 42/42，无失败或跳过；这支持执行环境差异，不唯一确定空路径的底层原因，也不将原整轮结果改为通过。两端各自独立补跑的七条命令全部通过：复杂度、文本风格、前端模式、构建、构建安全、包体预算和依赖 audit；`bun audit --json` 均为 exit 0、`{}`，预算未放宽。独立复审从真实 manifest 重算启动闭包与生成清单完全相符，确认两版 Browse 与延迟加载边界保留。浏览器空间已结束，网络及 HTTP cache 设置已恢复。

早期无 PTY helper 在导航前退出，以及两个 helper 的响应头隔离条件失败均保留。前者不是产品启动失败；后两者不用于候选通过，未观测到明确 install rejection 的记录也不补写为已拒绝。

## 2026-12-08 Vue 预发布依赖声明复核

两应用八个选定直接包的 manifest、lock 和安装版本一致，消费者从自身 owner 解析本应用 Vue，活动 `vue/compiler-sfc` 与运行时配对。官方稳定 / RC 标签仍为 `3.5.47` / `3.6.0-rc.18`。默认 npm semver 下，摄影版的 vue-i18n `^3.0.0`、Pinia `^3.5.11`、motion-v `>=3.0.0` 不接受该 RC；Router 与 Vite 插件的范围显式接受。官方较新 i18n / motion-v 的 peer 未解决这一边界，没有对应运行缺陷依据，故保留精确配对。逐包版本、范围及来源见[技术栈记录](stack-policy.md#2026-12-08--vue-预发布-peer-复核)。

本轮只读复核与文档修改，不安装依赖或刷新锁。复用首次离线批相同依赖输入的两端独立 audit `{}` / exit 0；这不等于本轮重新执行 audit，也不证明 RC 运行兼容。一次收集脚本因 motion-v 未导出 `package.json` 子路径退出，随后读取明确的应用安装目录并按该 owner 解析 Vue 完成复核；没有修改包或隐藏原失败。文档格式、净化、文本风格、正常 hooks 与最终 SHA 双端 CI 均在 `output/validation/20261208-rc-peer-review/delivery-receipt.json` 单独登记，不扩大到全树 peer、真实 API、浏览器或生产验收。

## 2026-12-08 日程详情生命周期提取

两端分别将详情请求、取消、快照恢复、重试及返回导航提取为本地 `useScheduleRouteDetail`。路由监听仍在原位置连接，返回被阻止时只重启被中断的读取，缓存读写等待后的 identity 检查与卸载取消保持原语义。页面实测均从 1,508 降至 1,394 行，复杂度上限各收紧 114 行，新模块各 172 行，日历与详情仍沿用共享 source 状态。

新增七项集成回归覆盖 503 的缓存 / 兜底详情、日期、元数据与返回后的 source 行为，同 id 重试的旧成功 / 失败响应，以及详情同步月份后日历迟到完成；已有 404 用例补充不得读缓存或兜底。Next 原实现基线与提取后均为日程页 32/32、导航副作用 4/4；主端候选七文件 83/83，包含 Journal 入口、返回、日期、模型和 API 合同。独立只读审查确认请求函数与 watcher 顺序等价。

本批完整静态门禁、选定输入稳定性、正常 hooks、最终 SHA 的远端双端 CI 及清理以 `output/validation/20261208-schedule-route-detail/delivery-receipt.json` 为准。该回执保留实际失败与未执行阶段；本批不增加浏览器、真实 API、生产验收或性能收益结论。

## 2026-12-08 P1-21 评论区认证返回来源

两端帖子与讨论评论框的登录 / 注册入口改为在点击时携带当前 `route.fullPath`。实际登录页隐藏顶部认证标签，其底部注册链接和注册页底部登录链接原先也使用裸路径；现在两者都保留已规范化的 `redirectTo`，默认首页目标仍省略查询参数。页面布局、鉴权响应优先级、普通注册后先登录的约定与会话处理保持原样。

每端组件原实现为 4 failed / 13 passed，修复后 17/17；登录和注册分别验证两次点击，第二次更新来源 query / hash。扩展的真实旅程保留生产 router、真实认证 store、认证页及两类评论组件，仅简化目的详情页外壳并替换网络为普通合成响应；成功响应没有 `return_to`。原实现两端各 6 failed / 9 passed：登录及普通邮箱注册后登录回到首页，底部互切丢失来源。最终两端三文件各 32/32，覆盖完整查询值 / 锚点、可用评论编辑器、实际 DOM 发码 / 注册 / 登录、两方向底部互切和内存 router 历史返回。

首次夹具的 UUIDv4 被生产 UUIDv7 路由校验拦截；后续夹具修正邮箱域名与真实底部链接选择器。首次候选最终 URL 仅因 `%20` 与 `+` 的既有等价规范化而不符，最终断言采用规范化完整路径，并独立核对 query / hash；原始失败均保留。完整门禁、选定输入归属、正常 hooks、最终 SHA 双端 CI 与产物清理按唯一 `output/validation/20261208-comment-auth-return/delivery-receipt.json` 登记。没有真实 API、邮件发送、外部提供商、原生浏览器历史快捷键、真机、生产或性能验收。

## 2026-12-08 P2-07 联系表单失败后的键盘焦点

两端完整本地联系页的原生键盘基线确认：提交期间禁用 fieldset / 按钮后焦点落到 body，失败后草稿保留但下一 Tab 跳到 `security.txt` 联系渠道，Shift+Tab 可回发送并发起第二次请求。网络仅将 `contactService.sendMessage` 换成受控 deferred 合成失败，没有发送真实联系消息。候选捕获提交前聚焦的表单控件，在失败后 Vue 完成重新启用且窗口仍聚焦、当前焦点仍为 body 时恢复；提交期间的指针、按键、其他焦点、窗口失焦或卸载取消恢复，成功也不恢复。

初始 red 各 4 failed / 12 passed / 16 total；首轮候选与语言切换各 35/35。之后拆分成功和卸载用例，消除 `vitest/no-conditional-expect`，最终联系页各 17/17，加 `AppRouteLocale` 各 36/36；定向 ESLint 与格式检查通过。回归覆盖按钮 / 主题输入与 rejected / declined 组合、重试、四种主动离开、成功和卸载。jsdom 用例显式模拟 Chromium 禁用后的 blur，不能替代原生键盘验收。独立只读审查未发现阻断性回归。

首次阅读版浏览器候选在三项原生键盘检查后中断，标题点击断言强制要求 `BODY`；原始失败与随后两次未执行的自动审批超时继续保留。恢复时独立确认旧浏览器空间已关闭，再为同一目标创建专用空间，完整重跑两端各五项，共 10/10 通过：失败后恢复可见发送焦点、原生 Enter 再次提交并处理服务拒绝、主题输入隐式 Enter、指针取消恢复、原生 Tab 主动离开。标题点击的实际焦点为 `MAIN#main-content`，失败后仍是同一元素，原输入框的恢复调用数为零；因此原 `BODY` 断言过严。Tab 后的联系渠道链接也保持焦点。专用空间与两台自有开发服务均已关闭。

首次完整门禁在沙箱内各有 17 项失败：6 项涉及目录 junction 的 `EPERM`，11 项为 tsconfig 路径收到空数组；原始失败报告保留。相同四份选定源码与测试输入的获准重跑，两端合同自检和十条完整静态命令全部通过；阅读版 393 文件、3,726 passed / 1 skipped，摄影版 387 文件、3,635 passed / 2 skipped。生产构建、构建安全和资源预算均通过，每命令时限显式为 1,200,000ms。后补文档另行格式及脱敏检查，不追溯计入此前完整门禁；浏览器、受控站点与生产阶段未被该模式选中。

修复以 `16881502` 正常提交和推送，[该 SHA 的 CI 48003957815](https://github.com/domidoremi/hmrchan-frontend/actions/runs/48003957815) 双应用成功。唯一回执 `output/validation/20261208-contact-retry-focus/delivery-receipt.json` 保留原始 red / green、lint 失败、浏览器中断与审批超时，并分别记录完整门禁、完整浏览器补验、四份选定输入的归属、正常 hooks、最终 SHA 双端 CI 和清理状态；后补文档独立检查，选定文件哈希不代表完整依赖闭包。未验真实联系服务、实际邮件、读屏器、其他浏览器、真机、生产或性能收益。

## 2026-12-08 首页模块拆分实验：未采用

从 `d3684dde` 开始，分别为阅读版和摄影版采集首页、Explore、搜索的桌面与移动冷导航对照，再把本版 Home 从 JournalPage 的静态依赖改为现有异步模块边界。候选同时显式保留本版 Home 的启动预缓存入口，并处理数据先返回、Home 晚挂载时收藏观察器漏接卡片的问题。两端各自对照与候选均完成 18/18，共 72 个有效样本；同端完整 attribution / profile 相同，各次选定源码、配置和构建输入前后稳定。采样串行运行，不与本项目测试或构建竞争。

下表为模拟 LCP 的三轮中位数（范围），单位 ms；字节为每次导航采样窗口的 `transferSize` 合计，两设备一致。FCP、原始网络、选定输入与全部精度保存在本批唯一回执及其索引的原始 LHR 中。

| 应用 / 页面 / 设备       |                         LCP 对照 |                         LCP 候选 | 传输字节对照 → 候选 |
| ------------------------ | -------------------------------: | -------------------------------: | ------------------: |
| 阅读 / home / desktop    |       181.299（180.142–208.000） | 1,113.761（1,112.743–1,490.000） |     534496 → 528320 |
| 阅读 / home / mobile     |       680.096（664.792–680.948） |       666.424（663.469–671.764） |     534496 → 528320 |
| 阅读 / explore / desktop | 1,177.390（1,176.335–1,185.065） | 1,207.065（1,205.546–1,211.608） |     561600 → 535469 |
| 阅读 / explore / mobile  | 5,450.937（5,385.958–5,527.359） | 5,219.233（5,217.236–5,286.793） |     561600 → 535469 |
| 阅读 / search / desktop  |       177.758（175.648–178.873） |       177.069（176.682–208.799） |     504786 → 505634 |
| 阅读 / search / mobile   |       664.510（615.519–673.287） |       667.717（657.445–675.683） |     504786 → 505634 |
| 摄影 / home / desktop    | 1,111.969（1,110.690–1,540.000） | 1,244.997（1,240.468–1,745.000） |     490433 → 489908 |
| 摄影 / home / mobile     | 4,921.099（4,918.735–4,926.798） | 5,227.942（5,223.976–5,249.264） |     490433 → 489908 |
| 摄影 / explore / desktop | 1,129.846（1,123.893–1,157.340） | 1,195.581（1,185.948–1,197.763） |     516594 → 504069 |
| 摄影 / explore / mobile  | 5,075.498（5,068.511–5,083.452） | 5,059.126（4,925.433–5,073.641） |     516594 → 504069 |
| 摄影 / search / desktop  |       173.909（171.791–174.676） |       175.161（170.715–209.089） |     478114 → 478960 |
| 摄影 / search / mobile   |       650.619（646.945–654.958） |       617.313（615.670–658.658） |     478114 → 478960 |

Explore 每次导航分别少传 26,131 / 12,525 B，但阅读首页桌面 LCP 范围完全分离，摄影首页移动范围也完全分离且增加；摄影首页桌面中位数增加，范围仍重叠。候选未满足首页无未解决退化的保留条件，六份实验源码 / 测试已撤回，本批仅交付测量文档。没有追加预取机制或放宽内容、资源和预算断言。完整基线和可重新应用的 `rejected-candidate.patch` 留在本地证据中，后续可独立诊断，不把未采用方案记为性能改进。

请求时间与模拟指标分开解释。例如阅读版 Home 的实际 posts 网络启动中位数从 334.857 降至 254.780ms，首屏媒体从 462.208 变为 500.014ms，后者范围重叠；Explore 则分别为 posts 246.751 → 229.637ms、首图 266.222 → 251.979ms（桌面）。这些实采时间不能与模拟 LCP 相减或串联。原始基线没有 LCP 节点，内容 observation 的主图不证明 LCP 身份；下一次定位须先确认实际元素与候选变化，不能据此归因于图片、动画或新模块链。

两端实际网络表均未记录 worker / SW 请求。摄影版每个样本仅有一个零传输的 data SVG memory 条目，其余资源为 `cache=none`；这不验证离线预缓存，也不证明整个会话少传字节。三轮对照后再采候选，没有随机交叉或实时负载记录，合成数据与模拟设备不代表真实手机、API 或线上收益。

阅读版候选首次 Chrome crash server 启动失败，0 样本且停机最初未确认，整轮保持 failed。独立查询确认所属进程及端口退出后，原样获准重跑才得到完整候选；失败记录与 Chrome 错误日志保留。候选定向检查阅读版为 143 passed / 1 既有 skipped，摄影版为 132 passed / 2 既有 skipped，新增各四项回归与类型、lint、格式通过。摄影版原始证据仅在子任务工具输出中，没有补造持久化测试报告。未为已拒绝候选执行完整门禁、实际预缓存闭包或完整 UI 离线验收；恢复后的产品源码与起始提交一致，文档独立检查、正常 hooks、提交推送、最终 SHA 双端 CI 与清理由 `output/validation/20261208-home-module-loading/delivery-receipt.json` 分别登记。

## 2026-12-08 公共快照有效期与首页离线恢复

两端 `publicSnapshotCache` 原先直接返回热内存记录，未再次检查原始 `cached_at`。因此，默认七天到期前 1ms 从 IDB 提升的记录，可继续在五分钟内存驻留内被读取；较短 TTL 的读取还会删除仍满足默认 TTL 的共享 IDB 记录。真实修复前回归为阅读版 17 项中 7 failed / 10 passed，摄影版 12 项中 6 failed / 6 passed，失败均发生在这些行为断言。

修复对两层记录统一按 `age >= ttl` 拒绝返回，将 TTL 作为本次读取的最大年龄，短 TTL miss 不删除共享快照。等待 IDB 时同键写入的新内存记录优先返回，避免旧读取覆盖仍驻留的新值；没有新增写队列或跨 tab 一致性保证。默认七天、五分钟内存驻留、深拷贝、显式删除与容量修剪保持原契约。修复后阅读版快照 17 项及帖子缓存消费者 4 项，共 21/21；摄影版补齐同键并发写与内存驻留结束后的重载用例，快照 14 项加消费者 4 项，共 18/18。两端定向严格 lint 与格式检查通过。

另以 `401dfeeb` 的未经包装完整生产应用，分别在回环端口 43173 / 43174 验证真实首页。服务端使用已有公开合成夹具，不拦截浏览器响应或修改 Cache-Control；浏览器关闭 HTTP cache，等待原生 SW 自然取得 controller，并在线重载相同 `/?month=2026-11`，确认三个日程、四条讨论及带时间戳的 posts 缓存。随后正常停止本端预览，独立确认端口拒绝和所属 PID 退出，再刷新同一 URL。两端 Vue 均重新挂载，Document 与 posts 均由 SW 返回 200，捕获的首六个文章入口与在线一致；日程和讨论的旧条目为零，各显示可重试错误。未知资源探针经 SW 得到 503，`navigator.onLine` 仍为 true：这验证源站不可达，不等同于浏览器网络模拟或系统断网。

重新启动相同构建后，真实点击一次日程“重试”，两端各自均在同一文档中恢复原三个日程、四条讨论并清除错误。原脚本错误假设生产挂载 ID、全页错误数量、文章入口总数及未知请求的拒绝形式，后续又多点了一次已不存在的讨论重试按钮；原始采集与失败说明保留，校正只影响证据判定。摄影版首轮脚本方法名错误与一次沙箱 bootstrap 连接失败也保留，不计为产品断言失败。两端预览已停止，专用浏览器空间已关闭。

首页尚未缓存日程和讨论，完整已读内容离线恢复继续开放。本批不扩大缓存范围：当前客户端包含 Cookie 凭据，`skipAuth` 不构成匿名请求，讨论还包含 `is_liked`；既有 store 的快照不能据此作为 Journal 新共享快照的安全约定。完整应用实测使用独立合成数据，未覆盖真实 API、认证用户、生产、其他浏览器、设备、整站离线或性能收益。

两端完整门禁 v1 各有 17 项既有工具夹具失败：6 项 junction 创建被沙箱拒绝，11 项临时 TypeScript 配置归属检查未得到预期路径，原始记录保留。获准在正常权限下原样重跑后，v2 均完成全部 `prepush-full` 阶段：阅读版 394 个文件、3,743 passed / 1 skipped；摄影版 388 个文件、3,649 passed / 2 skipped。格式、类型、严格 lint、复杂度、仓库审计、构建、构建安全与包体预算全部通过。选定源码、配置和锁文件哈希复核一致；门禁在未提交工作树上运行，后补文档独立复核，最终提交仍需准确 SHA 的远端 CI。

本批唯一回执为 `output/validation/20261208-journal-offline/delivery-receipt.json`，索引真实 red / green、浏览器在线 / 源站不可达 / 重试恢复、选定输入与构建哈希，以及后续两端完整门禁、正常 hooks、main 提交推送、准确 SHA 远端 CI 与清理状态；未完成项目不标为通过。选定文件哈希不代表完整依赖闭包，浏览器基线早于 TTL 修复，不能用它替代修复后完整静态门禁或发布验收。

## 2026-12-08 lint-staged 部分暂存恢复

两端从 lint-staged 17.6.0 升至 17.7.0，采用[官方恢复修复](https://raw.githubusercontent.com/lint-staged/lint-staged/v17.7.0/CHANGELOG.md)：隐藏部分暂存文件时保留补丁上下文，三方恢复后还原任务完成时的 index，避免未暂存内容被连带提交。Git 文件清单改为 NUL 分隔 stdin，本批不据此宣称性能收益。现有 Node 26.14.0 满足 `>=22.22.1`，两端 tinyexec override 继续固定 1.4.0。

每端新增三项真实 Git 回归，仅在各自 `.codex-temp` 的独立合成仓库中运行本应用实际安装的 lint-staged。文件名含中文、空格与方括号；任务只看到暂存内容，分别在前方增两行、删两行或将表达式换行，精确核对 HEAD、index、工作区与 `MM` 状态。17.6.0 的正式 red 两端各为 3 failed / 0 passed，失败均为草稿恢复位置错误；HEAD 和 index 正确，三项均未走三方恢复。探索阶段错误的 fallback 预期与兼容用例记录仍保留，不把它们记作产品修复证据。

17.7.0 的首轮 green 两端各 4/4，包含既有 UTF-8 回归；增行和删行直接应用补丁，换行自然进入 `git apply --3way`，index 不含草稿且工作区位置正确。随后把该恢复路径加入明确断言，最终 v2 两端仍各 4/4。每项结束均检查并删除自有 fixture，定向严格 lint 与格式通过。真实主仓库的配置发现与 ESLint / 格式任务另由正常 hooks 核验，不以函数任务替代。

两端独立冻结安装均 no changes，`bun audit --json` 均 `{}` / exit 0。manifest 与锁文件仅更新 lint-staged 及其 string-argv 0.3.2 → 0.4.0；yaml 没有版本或 optional 声明变化。按 ESM 条件从各自 lint-staged 入口解析 string-argv 0.4.0、tinyexec 1.4.0 与 yaml 2.9.1。string-argv 新版剥离单词内部引号并合并相邻片段，现有普通 Node 任务不依赖旧行为；未新增通用 shell 或 CLI 参数解析保证。

两端修改后工作区的 `prepush-full` 均通过：根应用 3,746 项通过、1 项既有条件跳过（共 3,747 项），Next 3,652 项通过、2 项既有条件跳过（共 3,654 项）。每端的合同自检与十条静态命令全部通过。报告中的提交 SHA 是基线 `2d40f76f19bc31491639c4e382dfde3824e2441b`；这些结果验证的是提交前工作区改动，不是最终 SHA 的干净检出。证据位于 `output/validation/20261208-lint-staged-restore/main-full-v1/summary.json` 与 `apps/next/output/validation/20261208-lint-staged-restore/next-full-v1/summary.json`。

唯一回执 `output/validation/20261208-lint-staged-restore/delivery-receipt.json` 记录 red / green、安装、独立审阅、完整门禁、正常 main 提交推送、准确 SHA 双端远端 CI 与清理。根应用首次安装的临时目录 EBADF 及将 Bun 锁文件交给无匹配 parser 的格式命令均保留；后者未执行后续测试。此批不改变产品渲染或缓存，也不代表浏览器、生产或性能验收。

## 2026-12-08 日程详情首次日历请求

日程页初次以详情路由进入时，月份 watcher 曾先请求 URL 月份，再由详情成功响应同步到活动实际日期，取消并重发一次日历查询。使用六月 URL、七月详情的测试将预期一次请求改成单次，并在两端都复现旧代码实际发出的两次请求（该断言每端 1 failed / 31 skipped）。两端各自的 `useScheduleRouteDetail` 现在向页面报告初次详情请求是否尚未完成；`SchedulePage.vue` 暂缓仅首次直达详情时的日历请求，等实时 / 快照 / fallback / 错误 / not-found 分支结束后用同步后的月份查询。普通日程页仍立即读取；月度变更的请求取消和迟到响应隔离保持不变。Next 的 Agenda、planner、详情壳与恢复语义未和主应用合并。

修改后的 `SchedulePage.spec.ts` 每端 33/33 通过，覆盖六月 URL 到七月详情只发一次有效日历请求、手动重试不在 watcher 外注册清理、随后月份变更仍取消旧请求、迟到响应不覆盖路由状态，以及详情 404 后仍读取 URL 月份。取消逻辑由同步月份 watcher 注册，日历请求函数接收可选 `AbortSignal`。目标页现为 1,394 行，两端 complexity budget 与实测行数一致；格式、复杂度和严格 lint 检查通过。真实 API、浏览器 / 生产验收及实际耗时尚未测试；请求数量改善仅由 mock 集成路径证实，不作产品性能结论。本批完整门禁、hooks、提交、准确 SHA CI 与清理由 `output/validation/20261208-calendar-initial-fetch/delivery-receipt.json` 跟踪。

两端工作树上的完整 `prepush-full` 均通过：根应用 395 个测试文件，3,747 项通过、1 项既有跳过；Next 389 个文件，3,653 项通过、2 项跳过。每端十项静态命令均通过，包括类型、严格 lint、复杂度、审计、构建、构建安全与 bundle budget。根应用沙箱内完整重跑保留在 `output/validation/20261208-222220/summary.md`：17 项工具夹具因不能创建 Windows 链接或解析临时 tsconfig 路径失败；受影响三个套件在沙箱外 42/42 通过，随后完整门禁也在不削弱检查的前提下通过。更早一次捕获到的测试类型断言错误保留在 `output/validation/20261208-222051/summary.md`，并已在成功门禁前修正。完整门禁摘要：`output/validation/20261208-224520/summary.md` 与 `apps/next/output/validation/20261208-225316/summary.md`。浏览器、生产和最终远端 SHA 检查仍单独登记。

## 2026-12-04 本地核验

Node 26.14.0 / Bun 1.4.5、Vue 3.5.47 / Vite 8.4.1 / Vitest 5.1.2 下，冻结安装、`prepush-full` 和构建安全与包体检查通过。367 个测试文件通过，2,991 项通过、1 项按现有条件跳过。`bun audit` 检查 657 个包，未报告漏洞。上述结果不包含 GitHub 托管运行、浏览器发布门禁或生产验收。

构建与未用代码审计的回退测试各自清除并恢复 `VITE_CLIENT_CONTRACT_VERSION`。在父进程显式设置该变量时复测，两份测试文件共 6 项通过；应用的环境优先级未改动。

构建工具配置 `tsconfig.node.json` 补齐实际导入后通过严格类型检查。完整 `tsconfig.vitest.json` 当时仍退出 `2`；在同一源码上对照升级前的 `package.json` 和 `bun.lock`，升级前后均为 277 条诊断，归一化工作路径后诊断一致。这是 2026-12-04 的既有测试类型债务，与运行测试及应用类型检查分开，不计为通过。后续 Functions include 修复未启用 Vitest 的 `typecheck.enabled`，也未将该债务改记为通过或应用类型错误的豁免。

## 结果状态

- `passed`：所有必需阶段成功完成
- `failed`：必需阶段失败或被意外跳过
- `incomplete`：已执行阶段通过，但仍缺少部署后的生产证据

## 输入

`candidate` 必须提供 `CONTROLLED_BASE_URL`。`production` 使用公开 `BASE_URL`，并通过环境变量接收受控目标与发布凭据。

```text
BASE_URL
CONTROLLED_BASE_URL
PRIMARY_USERNAME
PRIMARY_PASSWORD
SECONDARY_EMAIL_MODE=user-assisted
ARTIFACT_DIR                 # 可选
QA_PREFIX                    # 可选
BUN_EXECUTABLE               # 可选
```

凭据仅通过进程环境传入。受跟踪的 `.env` 文件和命令示例只保留占位符。

## 验证证据

每次运行写入：

- `summary.json`
- `summary.md`
- `stages/*.json`
- 命令尾部日志

Artifact 序列化会脱敏凭据类键和值。控制台仅按文件、行号和规则名定位失败项，不打印匹配到的敏感文本。

`bun run clean:dry-run` 列出可清理的构建输出及工具缓存；`bun run clean` 删除同一白名单中的目标。清理前检查每个目标的真实路径，拒绝指向项目外部的链接。命令保留文档、测试、`output/validation/`、Lighthouse / 覆盖率等报告、未知临时目录和 `.wrangler/state/`；只有 `.wrangler/tmp/` 属于清理目标。报告归档和本地状态重置需要单独选择目标。

## 环境失败

本地浏览器门禁依赖 Docker Desktop、本地后端栈、兼容 Pages 的预览服务和本地审计桥。依赖缺失会在证据中记录为失败或环境阻塞，fallback 结果不能计为发布通过。

## 发布判定

1. 发布变更推送前执行 `prepush-full`
2. 对受控部署执行 `candidate`
3. 通过既有平台部署 `main`
4. 对已部署站点执行 `production`
5. 仅在 `production` 报告 `passed` 时接受发布

Runner 实现与阶段合同位于 [`scripts/validate-release.mjs`](../../scripts/validate-release.mjs) 和 [`scripts/lib/validate-release.js`](../../scripts/lib/validate-release.js)。

## 专用账号自动化

可使用显式的 `LOCAL_AUDIT_SCOPED_QA_SESSION=true` 为浏览器验收准备单个专用测试访客。必须同时提供精确的 `LOCAL_AUDIT_SCOPED_ORIGINS` 白名单及 `qa-` 开头、邮箱为 `@local-smoke.invalid` 的已建测试账号。可在本地忽略配置中保存随机的 48 位十六进制 `LOCAL_AUDIT_SCOPED_FINGERPRINT`，复用同一测试设备。

此模式只设置该测试访客的短期缓存，并以账号和设备记录校验复用权限；不扫描其他访客，不清空限流，不改变后端全局配置。浏览器请求按现有限速排队；HTTP 响应和页面断言保持真实。它验证账号与页面操作，不代表真实 Turnstile 验证已通过。注册、验证邮箱和密码重置仍需真实收信。默认关闭。

`LOCAL_AUDIT_SCOPED_NAVIGATION_INTERVAL_MS` 可调整专用账号验收的导航间隔，默认 6500 毫秒，范围为 6500–60000 毫秒。受控站点和生产扫描可使用 15000 毫秒，在现有请求限流下依次访问页面。该设置只调整测试访问节奏。

## 本地性能审计

`bun run test:perf` 默认用本机合成数据和桌面配置（1350 × 940）审计首页、探索和 `/search?q=design`。它只启动回环预览，不启用 API 代理或 Docker 桥，不会覆盖 `dist`。临时构建退出时清理，HTML 和 JSON 报告写入 `.lighthouse/fixtures/`。

Lighthouse 必须在当次导航中看到预期内容。空搜索结果和未加载的页面会使命令返回非零；目录里的旧报告不能作为本次通过的证明。合成数据的分数不代表实际 API、移动端或部署后的表现，也不计入发布验收。

要记录可比较的本机基线，在每个应用目录运行 `bun run test:perf --baseline`。三个页面分别使用 Lighthouse 桌面和移动预设，各采样三次，每应用 18 次。每次导航前清理临时 Chrome profile 的站点存储及 HTTP 缓存，不覆盖常规报告；三轮交替设备顺序。命令先创建 `.lighthouse/fixtures/baseline-*/baseline.json`，逐次保存完整原始 LHR、有效样本、实际配置、机器 / 工具版本、选定输入及构建哈希、三轮中位数 / 范围与清理状态。URL、夹具内容、可见主图、必要网络、指标、配置或输入稳定性不符均失败；失败记录与已完成样本保留，不能把不同运行的局部结果拼接为通过。

只有完整 18 样本、输入稳定且运行时关闭与自有目录清理通过，记录才为 `complete`。成功输出的 `PERF_BASELINE` 包含记录路径、profile、样本与统计，原始精度仍以 JSON 为准。不能确认启动进程归属或停止状态时保留临时目录，人工复核后处理。基线 JSON 是证据，应保留；源码 / 配置哈希不是完整依赖闭包。在相同机器、浏览器、固定数据、缓存与审计配置下比较；移动预设是实验室模拟，此命令不接受真实 API 模式。

需要在获准环境使用已配置的 API 时，显式设置 `PERF_API_MODE=live` 再运行 `bun run test:perf`。`PERF_SEARCH_QUERY` 默认为 `design`，可改成在该环境确有结果的搜索词。这个模式沿用常规构建、预览配置和 `.lighthouse/` 报告目录。
