# 技术栈升级记录（2026-11-11，版本核验于 11-10 UTC）

43 个直接依赖已逐项核对 npm 官方 dist-tags。Node 官方发布索引的最新稳定版为 26.13.0，Bun 为 1.4.4，保持当前引擎。Vite 仍为 8.3.7；新增稳定发布更新为 Lucide Vue 1.71.0、Workers 类型 5.20261110.1、ESLint Vue 10.12.1、Knip 6.45.0、Puppeteer 25.17.0 和 Wrangler 4.160.0。上述版本精确锁定，两个站点分别生成 bun.lock。

主站使用 Vue / compiler-sfc 3.5.45；Next 的独立测试线使用精确锁定的 3.6.0-rc.14。GSAP 4 beta、Lenis 2 dev、I18n 12 alpha 和 Prettier 4 alpha 没有本轮必要收益，继续使用稳定版本。Next 并不表示 Next.js 框架；两站均使用 Vue / Vite。

## TypeScript 兼容性

TypeScript 7.0.2 原生编译器已通过 `@typescript/native` 别名用于 Functions 与内部 Worker。`typescript` 6.0.3 保留给 Vue SFC 检查和 ESLint：当前 vue-tsc 3.3.14 调用旧 `typescript/lib/tsc` 和 JavaScript 编译器 API，TS7 的 npm 包不提供兼容的原始 API。不能通过替换版本号跳过 SFC 类型检查。后续 Vue language-tools 与 typescript-eslint 支持新 API 后再统一。

## 加载与维护

Puppeteer 25.17.0 的实际安装包锁定 Chrome 157.0.8103.50；本地浏览器检查使用配套构建，正式域名沿用独立普通 Chrome 验收。普通 Chrome 需记录实际版本并独立验收。Wrangler 的最低 Node 22.12 要求由当前 Node 26.13 满足；现有运行时 compatibility_date 保持原有显式配置。

Lucide 1.71 已包含默认插槽修复，删除对应旧补丁；ESM 上下文文件改为 context.mjs，保留与 CJS 相同的组件上下文保护，并对目标文件缺失或实现变化明确报错。两种模块格式均验证无上下文调用、注入颜色/尺寸以及图标标题插槽。Next 的诊断通过 vue/server-renderer 使用与 RC 匹配的渲染器，避免误用测试工具提升到顶层的稳定版依赖。

- 全局 CSS 保留统一 layer 顺序；关于、搜索专属规则跟随页面加载，账号规则随共享账号布局加载，覆盖直接打开的通知、设置和安全子页。
- 各站 Journal 样式入口只引入自身版式；公共基础、主题、浮层、业务页面样式保留。
- 浏览、日程、社区为异步组件，首页避免同步下载这些页面的组件逻辑。
- Journal 动效偏好、时长和视口调度拆成独立模块。系统减少动效作为首次默认值，显式设置会保存；新增节点增量观察，滚动几何读取先于样式写入。
- Archive 键盘合约：上下/Home/End 选记录，Enter 打开，右方向键进入预览，Escape 返回列表；筛选摘要可逐项清除。
- Editorial 目录定位真实章节并移动焦点，当前章节由可见性观察器维护。

## 验证与来源

升级需要完整静态门禁、真实浏览器交互与主题矩阵、动效及性能对比。预发布不是稳定版；若出现未解决的运行时回归，Next 回退至 3.5.45 并记录原因。

- [Vue 发布策略](https://vuejs.org/about/releases)
- [Vue 编译器版本](https://vuejs.org/guide/scaling-up/tooling)
- [TypeScript 原生编译器](https://github.com/microsoft/typescript-go)
- [Node 官方发布索引](https://nodejs.org/dist/index.json)

## 2026-11-12 02:33 +08:00 · 当前升级追加记录

以上内容保留原核验时点。2026-11-11 18:32 UTC 的新官方查询重新取得 42 个不同 npm 包的 dist-tags，覆盖每站 43 条直接依赖声明（TypeScript 的 API 包与原生 CLI 别名共用一个官方包）。Main 的 Vue / compiler-sfc 3.5.45 对应 latest；Next 的 3.6.0-rc.14 对应 rc。除已有 TypeScript JavaScript API 兼容例外和 Next 的两条 Vue RC 外，当前实际安装的直接依赖均与这次官方 latest 一致。当前 Vite 为 8.3.8、Lucide Vue 为 1.72.0、Knip 为 6.45.1、Prettier 为 3.10.0。预发布可用性并不构成自动采用的理由，既有稳定选择与 TypeScript 例外继续适用。

Node 官方索引当前最新稳定发布为 26.13.1，发布日期为 2026-11-10，security 标记为 true。已匹配官方 SHASUMS 并安装 Windows x64 构建，实际版本探测成功；两站 mise.toml、.node-version 和 engines.node 均使用 26.13.1 / >=26.13.1 <27。Wrangler 4.160.1 已在两站通过正常 Bun 安装，patch-lucide 与 Husky 均执行，安装和实际版本探测均 exit 0。各站其余 42 条直接依赖的安装版本和 metadata SHA 保持；锁只改变 Wrangler 声明、Wrangler 与 Miniflare 三行，没有新增或删除包。官方传递依赖 Miniflare 为 5.20261110.1-beta，workerd 1.20261110.1 保持原记录。

Bun 保持 1.4.4。2026-11-11 18:32 UTC 的 owner API latest 请求仍返回 403，原失败没有修改；18:33 UTC 的独立 owner 公共 releases/latest 请求返回真实 302，指向 bun-v1.4.4，目标发布页为 200 且标记 Latest。因此当前版本另有公共发布入口的最新版本证据，不将 API 403 写成通过。

新 Node 上的七个局部候选格式检查和两站各 12 个离线导航重定向用例已通过，前后源码、配置与锁绑定一致。这一结果仅覆盖格式和单元测试；当前组合的完整门禁、严格类型、构建、原生导航、保存交互、布局动效与性能仍须各自的新执行回执，不能继承旧构建通过。

## 2026-11-12 22:17 +08:00 · 新发布版本续接

本次官方 npm 快照覆盖 42 个包、每站 43 条直接依赖，取得完整元数据。新稳定发布采用 Workers 类型 5.20261112.1、Node tsconfig 26.0.2、Vue Vite 插件 6.0.11、Prettier 3.10.1、Wrangler 4.161.0；主站 Vue 与 compiler-sfc 保持稳定版 3.5.45。Next 延续既有 RC 测试线，两包同步更新至官方 rc 标签 3.6.0-rc.15，不能将它标为稳定版。

两站均通过正常 Bun 1.4.4 安装，patch-lucide 与 Husky 正常执行。43 条声明、锁记录与实际安装版本逐项一致；更新的传递依赖由正常锁文件记录。TypeScript JavaScript API 6.0.3 与独立 CLI 7.0.2 的既有兼容安排保留。

Node 官方索引在本次查询确认 26.13.1；Bun owner API 仍返回 403，独立公共 latest HEAD 返回 302、指向 bun-v1.4.4。该公共响应不改写 API 原失败。

筛选清除与焦点恢复已单独提交。新依赖上的完整静态门禁、正常构建、公开 QA 交互与性能验证属于后续独立执行范围，本段不预先记为通过。

## 2026-11-14 00:06 +08:00 · 开发依赖稳定补丁

本次官方 npm 快照完整取得 42 个包的元数据，覆盖每站 43 条直接依赖。采用 jsdom 31.0.1 与 Workers 类型 5.20261113.1，正常 Bun 安装生成锁文件并执行既有安装脚本。主站 Vue / compiler-sfc 继续使用稳定版 3.5.45，Next 保持单独的 3.6.0-rc.15 测试线；TypeScript JavaScript API 6.0.3 与独立 CLI 7.0.2 的兼容安排继续适用。

jsdom 补丁影响 DOM 测试环境，Workers 类型更新影响 Functions 与内部 Worker 的类型检查。两者均须在新提交上重新执行完整静态门禁和正常构建，浏览器与发布结果分别登记。该版本记录不声明性能收益，也不把尚未执行的真实账号或设备检查记为通过。

## 2026-11-24 · Vue 补丁与净化器更新

本次只更新有兼容依据的前端运行时与 HTML 净化器，没有为了追新扩大依赖升级范围：

- 主站 `vue` 与 `@vue/compiler-sfc` 从 `3.5.45` 同步升至 `3.5.46`。截至 2026-11-24，npm `latest` 均为 `3.5.46`；保持同一补丁版本，延续主站稳定通道。
- Next 的 `vue` 与 `@vue/compiler-sfc` 从 `3.6.0-rc.15` 同步升至 `3.6.0-rc.16`。npm `rc` 标签指向 `3.6.0-rc.16`；它仍是预发布测试通道，不作为稳定版描述。升级过程中曾短暂选到稳定线，最终版本、锁文件与安装包均已恢复并核对为 RC 配对版本。
- 两站 `dompurify` 从 `3.4.17` 升至 `3.5.0`，与 npm `latest` 一致。保留项目 HTML 净化边界；相关净化回归、完整测试和依赖审计均在最终依赖上重新执行。
- Node 保持 `26.13.1`，Bun 保持 `1.4.4`，Vite 保持 `8.3.8`。没有将这些未因本轮兼容或功能需求而需变更的工具强行升级。
- npm tag 快照见[依赖版本记录](../../../hmrchan-frontend-next/output/validation/20261124-theme-depth-final/dependency-tags-final.json)。最终两站完整单测、应用/函数/worker 类型、Vue SFC 严格类型、严格 lint、格式、复杂度、`bun audit` 和生产构建均通过。`bun audit` 分别检查 `621` 与 `623` 个包，没有报告漏洞。
- 每站生产输出静态预渲染 `10` 个 HTML 页面；`110` 个 SHA-384 SRI 资源覆盖 `11` 个 HTML，生产安全检查通过。预算门禁未放宽：主站 JS `1.73 MiB`、CSS `791.7 KiB`，图片距预算上限仅余 `328` 字节；Next JS `1.70 MiB`、CSS `830.7 KiB`、图片 `1.85 MiB`，首页初始资源均为 `6/8`。详见[完整验证日志](../../../hmrchan-frontend-next/output/validation/20261124-theme-depth-final/)。
- 本地无头 Chromium 的短时 RAF 采样只用于发现问题，不代表手机实测、生产 Lighthouse 或基准性能承诺。相关边界与用户待验收状态记录在[本轮 UI/UX 验收记录](uiux-acceptance.md)。

## 2026-12-04 · 运行时、构建工具与依赖安全更新

本轮先核对 [Node 官方发布索引](https://nodejs.org/dist/index.json)、[Bun 官方发布](https://github.com/oven-sh/bun/releases/tag/bun-v1.4.5)和 npm 元数据，再按兼容关系升级。Node 统一为 `26.14.0`，Bun 为 `1.4.5`，与 `.node-version`、`mise.toml`、引擎约束和 CI 一致。主站 `vue` / `@vue/compiler-sfc` 配对使用稳定版 `3.5.47`；Next 保留独立 RC 测试线，两包为 `3.6.0-rc.18`。Vue Router `5.6.1` 的 peer 范围明确包含 Vue `^3.6.0-0`。DOMPurify 为 `3.5.1`，Vite 为 `8.4.1`，Vitest / Istanbul 覆盖率插件配对为 `5.1.2`，Workers 类型为 `5.20261202.1`，Wrangler 为 `4.171.0`。TypeScript JavaScript API `6.0.3` 与原生 CLI `7.0.2` 的兼容安排保留；Lucide 现有补丁和动画依赖没有扩大到未经验证的新主版本。

审计发现原锁中的工具依赖命中 7 条公告。按实际父依赖链定向刷新 `cross-spawn` 至 `7.1.2`、`glob` 至 `14.0.7`、`minimatch` 至 `11.0.10`、`ws` 至 `8.23.1`，没有执行全树 `--latest`。`typescript-estree` 的 `^10.2.2`、`editorconfig` 的 `~10.2.4` 仍需既有 minimatch 跨主版本 override，`js-beautify` 的 `glob ^13.0.6` 仍需既有 glob override；本轮只把这三条约束更新至修复版本，其他依赖通过正常锁解析更新。后续父包支持修复版本时应移除相应 override。冻结安装与 `bun audit` 已在两站重新执行，主站检查 `657` 个包、Next 检查 `659` 个包，均未报告漏洞。该结果描述当前锁的公告扫描，不能替代运行时安全测试。

GitHub Actions 的冻结安装、独立依赖审计、完整本地门禁和证据保留策略，以及清理命令的缓存白名单，见[验证说明](validation.md)。本轮官方版本、peer、引擎和公告依据保留在 [2026-12-04 验证目录](../../output/validation/20261204-web-maintenance/)。本地构建与单测回执独立记录；CI 尚未推送执行，浏览器与生产验收不继承历史结果。

## 2026-12-08 · Vue 预发布 peer 复核

本轮核对官方 npm 元数据、两应用 manifest / lock 与实际安装解析。Vue 官方 [dist-tags](https://registry.npmjs.org/-/package/vue/dist-tags) 仍为稳定版 `3.5.47`、RC `3.6.0-rc.18`；[RC 发布页](https://github.com/vuejs/core/releases/tag/v3.6.0-rc.18) 仍标记 Pre-release。阅读版继续成对使用 Vue / compiler-sfc `3.5.47`，摄影版继续精确锁定 `3.6.0-rc.18`。八个选定直接包的声明、锁和安装结果一致；消费者均解析到自身应用的 Vue，Vite 实际使用的 `vue/compiler-sfc` 与本版运行时配对。

以下范围与各安装包的官方 metadata 一致，结论使用默认 npm semver 预发布规则，不开启 `includePrerelease`：

| 消费者                                                                   | 当前版本 | 官方 Vue peer                       | 阅读版稳定版 | 摄影版 RC |
| ------------------------------------------------------------------------ | -------- | ----------------------------------- | ------------ | --------- |
| [vue-i18n](https://registry.npmjs.org/vue-i18n/11.4.22)                  | 11.4.22  | `^3.0.0`                            | 满足         | 不满足    |
| [Pinia](https://registry.npmjs.org/pinia/4.1.0)                          | 4.1.0    | `^3.5.11`                           | 满足         | 不满足    |
| [Vue Router](https://registry.npmjs.org/vue-router/5.6.1)                | 5.6.1    | `^3.5.34 \|\| ^3.6.0-0 \|\| ^4.0.0` | 满足         | 满足      |
| [motion-v](https://registry.npmjs.org/motion-v/2.12.0)                   | 2.12.0   | `>=3.0.0`                           | 满足         | 不满足    |
| [Vue Vite 插件](https://registry.npmjs.org/%40vitejs%2Fplugin-vue/6.1.1) | 6.1.1    | `^3.2.25 \|\| ^3.6.0-rc.15`         | 满足         | 满足      |
| [vue-tsc](https://registry.npmjs.org/vue-tsc/3.3.14)                     | 3.3.14   | 未声明 Vue peer                     | 不适用       | 不适用    |

普通稳定范围默认排除 RC，即使是 `>=3.0.0`；规则见 [node-semver 预发布说明](https://github.com/npm/node-semver#prerelease-tags)。摄影版三项声明边界不等于已复现运行故障，安装或 audit 成功也不证明严格 peer 满足。`vue-tsc` 的 TypeScript peer 为 `>=5.0.0`，当前 JavaScript API `6.0.3` 满足，原生 CLI 的既有安排保留。

本次官方 latest 中，vue-i18n `11.4.26`、motion-v `2.13.0` 仍使用上述 Vue peer，Pinia 仍为 `4.1.0`，单独升级这些消费者不能消除 RC 边界。当前没有对应运行缺陷依据，故保留现有精确配对，不刷新锁文件。后续若要求所有直接消费者严格满足默认 peer，应单独评估成对稳定版及摄影版实际工作流；[Vue 发布政策](https://vuejs.org/about/releases#pre-releases) 的预发布用途和生产适用性仍须分别判断。

嵌套工具依赖可以合法共存：language-core 使用自己的 compiler-dom，测试工具提升的 server-renderer 也不代表产品使用该版本。Next 的 Vue 自身解析 RC 渲染器，不能按顶层包版本推断活动编译器错误。上述检查覆盖选定包与 owner 解析，不是整个依赖树或运行兼容验收。本批唯一回执为 `output/validation/20261208-rc-peer-review/delivery-receipt.json`；两端未改锁，复用前一批相同依赖输入的独立 audit `{}` / exit 0，正常 hooks 和最终 SHA 双端 CI 单独登记。
