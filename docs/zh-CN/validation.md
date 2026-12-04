# 发布验证

[返回中文 README](../../README.md) · [English](../en/validation.md)

`validate:release` 是发布判定入口。各模式均在 `output/validation/<timestamp>/` 写入结构化证据，生成内容保持未跟踪状态。

应用类型检查必须零错误。`scripts/check-app-type-budget.mjs` 保留原文件名，但不再容许一定数量的错误；`build` 明确检查 `tsconfig.app.json`，仅运行 Vite 或对空的根配置执行非构建模式检查不算通过。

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

两应用各自的 `bun audit --json` 均退出 0 且返回 `{}`，各 43 个直接依赖与 manifest、锁文件、实际安装一致，普通和可选依赖边未发现缺失。Node `26.14.0` 与 Bun `1.4.5` 满足现有约束；本轮四份 manifest / 锁文件哈希未变。证据位于 `output/validation/20261205-optimization/targeted-final/` 与 `dependency-final/`，保持不跟踪。

根应用 `final-main-approved` 的 `prepush-full` 整次退出 0，contract 自检和 10 项静态命令均通过。369 个测试文件全通过，3,086 项通过、1 项既有条件跳过，单元耗时 370.51 秒。构建、安全与预算通过：JS 1.76 MiB、CSS 732.4 KiB、图片 1.91 MiB，首页初始资源 6 / 8。原沙箱 `final-main` 因 `clean.spec.ts:90` 创建 external junction 夹具出现 `EPERM` 而失败，仍保留失败状态；获准环境完成了整次重跑，没有修改产品清理逻辑或跳过断言。完整回执位于 `output/validation/20261205-optimization/final-main-approved/summary.json`。

摄影版 `final-next-approved` 的 `prepush-full` 也整次退出 0，contract 自检和 10 项静态命令均通过。364 个测试文件全通过，3,024 项通过、2 项既有条件跳过，单元耗时 346.13 秒。构建、安全与预算通过：JS 1.73 MiB、CSS 759.4 KiB、图片 1.85 MiB，首页初始资源 6 / 8。回执位于 `apps/next/output/validation/20261205-optimization/final-next-approved/summary.json`。两应用的跳过均来自各自 journal 参数化用例的既有 archive 条件：根应用 gallery URL 1 项、摄影版 list URL 和图库方向键 2 项均在 archive 运行、在 editorial 跳过；没有用新增跳过代替回归验证。

容量实现已提交为 `dbb4dcc2318b7d17f76fc8f8c410263c649fa34a`。两个完整 runner 当时记录的 HEAD 均为前置提交 `0474d66116c7cb82bdb0da74a726ad4a90900558`，容量六个文件尚未提交；`api-cap-source-inputs.json`、`api-cap-inputs-recheck.json` 与 `api-cap-committed-inputs.json` 记录的 SHA-256 确认被测工作区字节与容量提交的六份原始 blob 一致，证据位于根应用 `output/validation/20261205-optimization/`。这些是提交前工作区的完整运行，不是干净提交上的运行。

Next 实际开发应用另以 Chromium / Puppeteer、全新浏览器上下文及公开合成数据完成 16/16 场景，耗时 23.132 秒，覆盖搜索、历史导航、存储 getter 拒绝后的详情直达及 SPA 换帖、摄影图库 / 筛选 / 索引 / 灯箱与移动入口。77 个 fixture 请求中没有未知 API 或拦截错误，Puppeteer pageerror、初始与最终 cookie 均为 0。3 条 auth POST 因非 GET 请求规则被阻断，另 1 条 console 来自主动注入的存储拒绝，均逐条分类。16 张截图齐全，图库、第二张灯箱、移动菜单与搜索截图已视觉复核。终端另记录 1 条 Vite 转发的 ResizeObserver 提示，保留待查，不将 pageerror 为 0 写成没有浏览器诊断。证据位于 `output/validation/20261205-optimization/browser-next/runs/2026-12-04T23-25-32-266Z/evidence.json` 与 `browser-next/final-run-terminal.log`。

浏览器仅访问回环开发应用，外部 HTTP 与所有非 GET 请求均被阻断，不覆盖真实 API、登录账号、生产站点或 SW 生命周期。迁入后的两个完整本地 runner 已分别通过；最终 main 推送与双应用远端 CI 尚待实际回执。以上本地结果不计为 `candidate` / `production` 发布验收通过。

## 2026-12-04 本地核验

Node 26.14.0 / Bun 1.4.5、Vue 3.5.47 / Vite 8.4.1 / Vitest 5.1.2 下，冻结安装、`prepush-full` 和构建安全与包体检查通过。367 个测试文件通过，2,991 项通过、1 项按现有条件跳过。`bun audit` 检查 657 个包，未报告漏洞。上述结果不包含 GitHub 托管运行、浏览器发布门禁或生产验收。

构建与未用代码审计的回退测试各自清除并恢复 `VITE_CLIENT_CONTRACT_VERSION`。在父进程显式设置该变量时复测，两份测试文件共 6 项通过；应用的环境优先级未改动。

构建工具配置 `tsconfig.node.json` 补齐实际导入后通过严格类型检查。完整 `tsconfig.vitest.json` 仍退出 `2`；在同一源码上对照升级前的 `package.json` 和 `bun.lock`，升级前后均为 277 条诊断，归一化工作路径后诊断一致。这是现有测试类型债务，与运行测试及应用类型检查分开，不计为通过。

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

要记录可比较的本机基线，运行 `bun run test:perf --baseline`。三个页面分别使用 Lighthouse 桌面和移动预设，各采样三次，共 18 次。它沿用相同的合成数据和内容检查，每次导航前清理临时 Chrome 资料中的站点存储及 HTTP 缓存，不覆盖常规报告。成功时，`PERF_BASELINE` 行的 JSON 包含实际审计配置及每次采样的首次内容绘制（FCP）、最大内容绘制（LCP）和传输字节数。在相同机器、浏览器和数据条件下比较中位数与范围。移动预设是实验室模拟；此命令不接受真实 API 模式。

需要在获准环境使用已配置的 API 时，显式设置 `PERF_API_MODE=live` 再运行 `bun run test:perf`。`PERF_SEARCH_QUERY` 默认为 `design`，可改成在该环境确有结果的搜索词。这个模式沿用常规构建、预览配置和 `.lighthouse/` 报告目录。
