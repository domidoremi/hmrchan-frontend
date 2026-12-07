import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView, type RouteRecordRaw } from 'vue-router'
import appRouter from '@/router'

const RouteOutlet = defineComponent({ render: () => h(RouterView) })

function stubRoute(record: RouteRecordRaw): RouteRecordRaw {
  const stubbed = { ...record }
  if ('component' in stubbed) stubbed.component = RouteOutlet
  if ('components' in stubbed && stubbed.components) {
    stubbed.components = Object.fromEntries(
      Object.keys(stubbed.components).map((name) => [name, RouteOutlet])
    )
  }
  if (stubbed.children) stubbed.children = stubbed.children.map(stubRoute)
  return stubbed
}

export async function journalRouterAt(path: string) {
  // Reuse the production matcher and redirects without mounting pages or inheriting auth guards.
  const router = createRouter({
    ...appRouter.options,
    history: createMemoryHistory(),
    routes: appRouter.options.routes.map(stubRoute),
    scrollBehavior: () => false,
  })
  const preview = appRouter.getRoutes().find((record) => record.path === '/__journal/:page')
  if (preview) {
    router.addRoute({ path: preview.path, meta: preview.meta, component: RouteOutlet })
  }
  await router.push(path)
  await router.isReady()
  return router
}
