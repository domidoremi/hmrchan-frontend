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

Git pre-push hook 执行 `hook --quiet`，不运行全量单测、构建、Docker、浏览器自动化或生产验证。

GitHub Actions 对 `main` 和 `next` 的推送及合并请求依次执行冻结锁文件安装、独立的 `bun audit` 和 `prepush-full`。Node 版本读取 `.node-version`，Bun 固定为 `1.4.5`；单测使用单 worker。验证证据无论成功或失败均上传并保留 7 天。此工作流不执行部署及生产访问，不能替代 `candidate` / `production`。

## 2026-12-04 本地核验

Node 26.14.0 / Bun 1.4.5、Vue 3.6.0-rc.18 / Vite 8.4.1 / Vitest 5.1.2 下，冻结安装、隔离运行的 `prepush-full` 和构建安全与包体检查通过。362 个测试文件通过，2,933 项通过、2 项按现有条件跳过。`bun audit` 检查 659 个包，未报告漏洞。上述结果不包含 GitHub 托管运行、浏览器发布门禁或生产验收。

构建与未用代码审计的回退测试各自清除并恢复 `VITE_CLIENT_CONTRACT_VERSION`。在父进程显式设置该变量时复测，两份测试文件共 6 项通过；应用的环境优先级未改动。

构建工具配置 `tsconfig.node.json` 补齐实际导入后通过严格类型检查。完整 `tsconfig.vitest.json` 仍退出 `2`；在同一源码上对照升级前的 `package.json` 和 `bun.lock`，升级前后均为 245 条诊断，归一化工作路径后诊断一致。这是现有测试类型债务，与运行测试及应用类型检查分开，不计为通过。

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
