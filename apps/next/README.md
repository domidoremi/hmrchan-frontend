# Next application

This Vue / Vite edition focuses on photo browsing. It is maintained on `main`
beside the root reading edition, with an independent package manifest, lockfile,
compiler, dependencies, public resources, and build output.

From the repository root:

```bash
bun install --cwd apps/next --frozen-lockfile
bun run dev:next
bun run type-check:next
bun run test:unit:next
bun run build:next
bun run validate:next
```

The development entry uses port `5174`; the preview entry uses `4174`. The app's
environment files are local to this directory. Configure its API URL using
`.env.example` and the [root development instructions](../../README.md).

Commands run within this application use its own `node_modules`, configuration,
and `output/validation` directory. The root owns Git hooks, runtime versions, and
the CI matrix. Both apps are validated independently without dependency hoisting.

The [import record](.migration/README.md) and
[manifest](.migration/import-manifest.json) identify the original source and
initial file hashes. Subsequent changes are recorded by main's Git history.
The `next` branch also remains maintained as a standalone application at the
repository root. Both `main` and `next` are long-lived branches; the nested app
does not replace the standalone branch or switch an existing deployment's
branch or project root.
