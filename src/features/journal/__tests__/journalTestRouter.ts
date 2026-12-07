import { defineComponent, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView, type RouteRecordRaw } from 'vue-router'
import appRouter from '@/router'

const RouteView = defineComponent({ render: () => h(RouterView) })

function withoutPageComponents(record: RouteRecordRaw): RouteRecordRaw {
  return {
    ...record,
    ...('component' in record ? { component: RouteView } : {}),
    ...('components' in record && record.components
      ? {
          components: Object.fromEntries(
            Object.keys(record.components).map((key) => [key, RouteView])
          ),
        }
      : {}),
    ...(record.children ? { children: record.children.map(withoutPageComponents) } : {}),
  } as RouteRecordRaw
}

// Reuse the real matcher, names, redirects, and nesting without mounting legacy pages.
// Global guards on appRouter are deliberately outside this component test helper.
export async function journalRouterAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: appRouter.options.routes.map(withoutPageComponents),
  })
  const fixture = appRouter.getRoutes().find((record) => record.path === '/__journal/:page')
  if (fixture) {
    router.addRoute({ path: fixture.path, component: RouteView, meta: fixture.meta })
  }
  await router.push(path)
  await router.isReady()
  return router
}
