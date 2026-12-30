# MomiChan

[简体中文](README.md) · [English](docs/en/README.md) · [在线体验](https://momichan.com/)

MomiChan 是面向籾山ひめり粉丝的内容社区，汇集动态、写真、日程与讨论，首页采用章节式阅读布局。

本仓库保留 `main` 和 `next` 两条长期分支。`main` 根目录为章节式阅读版本，以写真浏览为主的 Next 版本位于 [`apps/next`](apps/next/README.md)，两者分别安装依赖、构建与验证。`next` 分支继续以独立根目录结构维护 Next 应用，不以嵌套目录替代该分支。

## 功能

- 动态、图片与视频浏览，支持筛选和搜索。
- 作者资料、活动日历、社区讨论与个人收藏。
- 原生简约、Material 3、Fluent 2、Carbon 四套主题，支持亮色与暗色模式。
- 简体中文、繁体中文、英语和日语，支持字号调整、减弱动效与 PWA 安装。

基于 Vue 3、TypeScript、Vite 和 Pinia。

## 本地开发

使用 Node.js 26.14.0 和 Bun 1.4.5，版本配置见 [`mise.toml`](mise.toml)。

```bash
git clone --branch main https://github.com/domidoremi/hmrchan-frontend.git
cd hmrchan-frontend
bun install --frozen-lockfile
```

将 [`.env.example`](.env.example) 复制为 `.env.development`。另行启动[配套后端](https://github.com/domidoremi/hmrchan-backend)，默认地址为 `http://127.0.0.1:8000`，可通过 `VITE_API_BASE_URL` 修改。

```bash
bun run dev
```

访问终端输出的本地地址。

Next 使用独立的 Vue RC 与编译器配对。在仓库根目录另行安装其锁文件，再启动独立端口：

```bash
bun install --cwd apps/next --frozen-lockfile
bun run dev:next
```

Next 的环境变量位于 `apps/next`，构建输出为 `apps/next/dist/`。两套应用均使用根目录的 Node / Bun 版本配置；不使用 workspace 依赖提升。

## 常用命令

| 命令                  | 用途             |
| --------------------- | ---------------- |
| `bun run type-check`  | 类型检查         |
| `bun run lint:strict` | 代码检查         |
| `bun run test:unit`   | 单元测试         |
| `bun run build`       | 构建至 `dist/`   |
| `bun run preview`     | 本地预览构建产物 |

根目录的现有命令检查主应用；Next 对应入口为 `type-check:next`、`test:unit:next`、`build:next`、`preview:next`、`audit:next` 和 `validate:next`。`validate:next` 执行 Next 的完整静态门禁。提交检查自动使用各应用的配置，推送 hook 和 `main` 的 CI 分别检查两套应用。

API、Gateway 和旧上传代理直接透传响应流，SSE 与媒体无需等待响应结束。上游连接失败时，仅 `GET` / `HEAD` 自动回退；写请求返回失败，浏览器也不会在 nonce 重放错误后重新提交。写入结果不明确时，应先核对服务端状态。旧 `/discussions/:id` 通知链接会跳转至 `/community/discussions/:id`，保留查询参数和锚点。

在依赖已准备好的环境中，可单独运行这些回归测试（不启动服务）：

```bash
node node_modules/vitest/vitest.mjs run --maxWorkers=1 src/edge/__tests__/proxyResponse.spec.ts src/edge/__tests__/internalApiGatewayWorker.spec.ts functions/api/__tests__/proxy.spec.ts src/api/__tests__/client.spec.ts src/router/__tests__/routeSecurityPolicy.spec.ts
```

## 文档

- [前端架构](docs/zh-CN/architecture.md)
- [主题与显示偏好](docs/zh-CN/appearance-presets.md)
- [验证与部署](docs/zh-CN/validation.md)
- [持续优化路线图](docs/zh-CN/optimization-roadmap.md)

## 说明

本项目由粉丝维护，与艺人及所属机构无隶属关系。照片及其他媒体内容的权利归各自权利方所有。
