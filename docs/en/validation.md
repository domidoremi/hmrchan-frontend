# Release Validation

[简体中文](../zh-CN/validation.md) · [Back to English README](README.md)

`validate:release` is the release decision entry point. Every mode writes structured evidence under `output/validation/<timestamp>/`; generated evidence stays untracked.

Application type checking is a zero-error gate. The historical
`scripts/check-app-type-budget.mjs` filename is retained for compatibility, but
compiler diagnostics are no longer accepted under an error budget. `build`
explicitly checks `tsconfig.app.json`; checking the empty solution config without
build mode does not check its referenced projects. A Vite-only compilation is not
a passing release build.

## Commands

```bash
bun run validate:release --mode hook --quiet
bun run validate:release --mode prepush-full --quiet
bun run validate:release --mode local --quiet
bun run validate:release --mode candidate
bun run validate:release --mode production
```

`prepush` remains an alias of `hook`. The default mode is `local`.

## Modes

| Mode              | Required stages                                                            | Result contract                                  |
| ----------------- | -------------------------------------------------------------------------- | ------------------------------------------------ |
| `hook`, `prepush` | Contract checks, formatting, type-check, strict lint, focused runner tests | Push gate                                        |
| `prepush-full`    | Full static gates, unit tests, build, build security check, bundle budget  | Strengthened push gate                           |
| `local`           | Full static gates and local browser gates                                  | `incomplete` until deployed checks run           |
| `candidate`       | Local gates, controlled-site gates, production preflight                   | `incomplete` until production regression runs    |
| `production`      | Candidate stages and production deep regression                            | Only a fully passing run yields release `passed` |

The Git pre-push hook enters the root application and `apps/next` separately and runs `hook --quiet` for each. Either application's failure blocks the push. This mode does not run the full unit suite, build, Docker, browser automation, or production checks.

GitHub Actions runs only for pushes and pull requests to `main`. Its matrix installs and checks the root application and `apps/next` independently, using each application's own dependencies and lockfile for frozen installation, `bun audit`, and `prepush-full`. Both applications use the root `.node-version`; Bun is pinned to `1.4.5`, and unit tests use one worker. Each application's validation evidence is uploaded separately on success or failure and retained for seven days. The workflow performs no deployment or production access and does not replace `candidate` / `production` validation.

## 2026-12-05 Remote Root Application Baseline

[Actions 47433016060](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47433016060) completed successfully for `6c3d71f849e2711dbc9805f6fd6dbc63c15c2722`, including frozen installation, `bun audit`, and `prepush-full`. This commit predates the Next import and establishes the root application's baseline. Final checks and CI for both applications after the import are tracked separately in the [optimization roadmap](../zh-CN/optimization-roadmap.md).

## 2026-12-05 Post-import Local Verification

The actual root application and `apps/next` directories each passed 83/83 Service Worker strategy tests, 23/23 navigation tests, and 5/5 runtime tests: 111/111 tests across three files per application. The API cache has a 100-entry limit and a 24-hour offline window. A worker-local queue covers complete writes, FIFO trimming, and invalidation. Regressions cover concurrent capacity, held lookups followed by invalidation or refresh, maintenance failures, and complete query / Vary keys. Successful maintenance establishes the limit; storage failure isolates the current worker's API namespace. Cross-worker transactions and persistent distrust markers are outside this implementation.

During the import stage, before the security dependency update, both applications' independent `bun audit --json` commands exited 0 and returned `{}`. Each application's 43 direct dependencies matched its manifest, lockfile, and installed versions at that time; no ordinary or optional dependency edges were missing. Node `26.14.0` and Bun `1.4.5` met the constraints, and all four manifest / lockfile hashes remained unchanged during that stage. Historical evidence remains untracked under `output/validation/20261205-optimization/targeted-final/` and `dependency-final/`. The later advisory block and security update are recorded separately; this historical scan does not establish the current dependency state.

During the import stage, the root application completed the entire `prepush-full` runner in `final-main-approved` with exit 0: the contract self-check and all ten static commands passed. All 369 test files passed, with 3,086 tests passed and one existing conditional skip; unit tests took 370.51 seconds. Build, security, and bundle budgets passed: JS 1.76 MiB, CSS 732.4 KiB, images 1.91 MiB, and 6 / 8 home initial assets. The original sandboxed `final-main` run remains failed because creating the external junction fixture at `clean.spec.ts:90` raised `EPERM`. The approved environment completed a full rerun without changing product cleanup logic or skipping assertions. Evidence is in `output/validation/20261205-optimization/final-main-approved/summary.json`.

During the import stage, the Next application also completed the entire `prepush-full` runner in `final-next-approved` with exit 0: its contract self-check and all ten static commands passed. All 364 test files passed, with 3,024 tests passed and two existing conditional skips; unit tests took 346.13 seconds. Build, security, and bundle budgets passed: JS 1.73 MiB, CSS 759.4 KiB, images 1.85 MiB, and 6 / 8 home initial assets. Evidence is in `apps/next/output/validation/20261205-optimization/final-next-approved/summary.json`. The skips come from the existing archive conditions in each application's parameterized journal tests: the root gallery URL case and the Next list URL and gallery arrow-key cases run for archive and skip for editorial. No new skips replaced regression validation.

The capacity implementation is committed as `dbb4dcc2318b7d17f76fc8f8c410263c649fa34a`. Both complete runners recorded the preceding HEAD `0474d66116c7cb82bdb0da74a726ad4a90900558`, while the six capacity files were still uncommitted. SHA-256 evidence in `api-cap-source-inputs.json`, `api-cap-inputs-recheck.json`, and `api-cap-committed-inputs.json` under the root application's `output/validation/20261205-optimization/` confirms that the tested worktree bytes match all six raw blobs in the capacity commit. These full runs tested the worktree before that commit; they were not runs of a clean commit.

The actual Next development application also passed 16/16 scenarios in 23.132 seconds using Chromium / Puppeteer, a fresh browser context, and synthetic public data. Coverage includes search, history navigation, direct detail entry and SPA post switching after a denied storage getter, photo gallery / filters / index / lightbox, and mobile entry points. The 77 fixture requests produced no unknown API paths or interception errors. Puppeteer page errors and initial / final cookie counts were zero. Three auth POST console messages came from the all-non-GET blocking rule, and one came from deliberately denied storage; each is classified in the evidence. All 16 screenshots are present, and the gallery, second lightbox image, mobile menu, and search screenshots received visual review. The development-server terminal separately recorded one Vite-forwarded ResizeObserver diagnostic. It remains pending investigation; zero page errors does not mean zero browser diagnostics. Evidence is under `output/validation/20261205-optimization/browser-next/runs/2026-12-04T23-25-32-266Z/evidence.json` and `browser-next/final-run-terminal.log`.

The browser only accessed the local development application; external HTTP and every non-GET request were blocked. This run does not cover a real API, authenticated accounts, production, or the Service Worker lifecycle. Both complete local runners passed independently during the import stage. Subsequent commits, main pushes, and each CI run are recorded below. Local results and static CI do not replace `candidate` / `production` release acceptance.

## 2026-12-05 Post-import CI and Subsequent Updates

| Run and source                                                                                                                                                 | Actual result                                                                                                                                                                                                                                              | Scope                                                                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Post-import [47451642908](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47451642908), `b417c70699e63eebb751fe83b48a5b60fd2c5966`                 | Failure; root full pass: 369 files, 3,084 passed / 3 skipped, unit duration 183.89 seconds; Next failed                                                                                                                                                    | All 364 Next files were blocked during setup transformation before assertions ran; these were not 364 failed behavior assertions                                                                                                                              |
| Configuration fix [47500055925](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47500055925), `16d4b779823761fc5ed02e95d70b8f43698df10a`           | Failure; attempt 1, push/main, record updated at `2026-12-05T08:37:49Z`; both frozen installs succeeded and both independent audits exited 1                                                                                                               | Both `prepush-full` steps were skipped; this run provides no test, build, or budget results                                                                                                                                                                   |
| Subsequent update [47509274412](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47509274412), `7494d39b86632bb3df3b4720be2df047e10c5a35`           | Completed with failure; attempt 1, push/main, record updated at `2026-12-05T10:29:28Z`; both frozen installs and independent audits succeeded. Root full pass: 371 files, 3,112 passed / 3 skipped / 3,115 total, unit duration 184.25 seconds             | Next setup passed, but five Functions test files failed during transformation; 361 files passed, with 2,946 passed / 3 skipped / 2,949 total, unit duration 185.64 seconds. Commands after unit tests did not run                                             |
| Functions configuration fix [47516452668](https://github.com/domidoremi/hmrchan-frontend/actions/runs/47516452668), `6df64f389330a843d0edfe7783339ac1006559fb` | Completed / success; push/main, created at `2026-12-05T11:49:50Z`; Static(main) `145662971032` and Static(next) `145662971202` both succeeded, including both applications' frozen install, independent bun audit, prepush-full, and artifact upload steps | Root passed all 371 files: 3,122 passed / 3 skipped / 3,125 total, unit duration 186.17 seconds. Next passed all 366 files: 3,061 passed / 3 skipped / 3,064 total, unit duration 221.93 seconds. Static CI does not replace browser or production acceptance |

The Next setup file was outside its application's referenced TypeScript projects. In a clean nested installation, resolution reached the parent configuration and could not load `@tsconfig/node26/tsconfig.json`. Fix `16d4b779` includes `vitest.setup.ts` in both applications' `tsconfig.vitest.json` files and adds nested-configuration isolation regressions using Vite's actual transformer. The second CI run stopped at audit before executing the fixed full runner. First-run evidence is under `output/validation/20261205-optimization/remote/47451642908/main/` and `next/`; second-run evidence is under `output/migration/ci-tsconfig-isolation/ci-47500055925/`.

In the third run, `47509274412`, setup transformed successfully. The remaining five Functions test files reported `TSCONFIG_ERROR` while loading the parent configuration's `@tsconfig/node26/tsconfig.json`; behavior assertions in those suites had not started. This differs from the first run's 364 files blocked by setup. Focused, local full-gate, and new CI results for the follow-up fix are recorded separately below without rewriting that failure. Artifacts are under `output/migration/ci-tsconfig-isolation/ci-47509274412/artifacts/`. Next's formatting, types, and strict lint passed, followed by unit exit 1. The remaining complexity, text, frontend-pattern, build, security, and budget commands did not run; local v3 results do not fill those gaps.

Vitest discovered the Functions tests, but they did not belong to the application's referenced TypeScript projects. The nearest production `functions/tsconfig.json` excluded tests, allowing automatic configuration discovery to leave the child application and resolve the parent's Node configuration. Both applications now include `functions/**/__tests__/**/*.ts` in their own `tsconfig.vitest.json` and extend the existing configuration-isolation regression to 11 cases: one setup file, five previously failing Functions specs, and five production sources. Each case uses a fresh temporary parent / child directory with real configurations and sources, copies the Node preset only to the child, asserts that the parent has no `node_modules`, and uses the public `transformWithOxc` with `tsconfig: true` for automatic discovery. Assertions check the generated code marker and exact `tsconfigFilePaths`.

Each real red run reported five failed / six passed / 11 total with no skips. All five failures reproduced `TSCONFIG_ERROR` for the missing parent `@tsconfig/node26/tsconfig.json`; setup and all five production-source checks passed. After the fix, each application's six actual test files passed 116 / 116 tests with no failures, skips, or todo: isolation 11, middleware nine, sitemap three, telemetry four, API proxy 84, and uploads proxy five. The JSON suite count of 12 does not mean 12 files. Exact owner assertions place the five Functions specs in the child Vitest configuration and keep production `_middleware.ts`, `sitemap.xml.ts`, `_shared/telemetry.ts`, `api/[[path]].ts`, and `uploads/[[path]].ts` in the child Functions configuration. All four red / green JSON records are under `output/migration/ci-tsconfig-isolation/functions-followup/`.

Production Functions retain ES2022 / `@cloudflare/workers-types`, exclude `__tests__`, spec, and test files, and add no DOM, Node, or Vitest types. Automatic transformation neither executes the supplied source's import graph nor performs TypeScript type checking; runtime behavior in the six selected files is covered separately by the green test records. Vitest still has `typecheck.enabled: false`; neither this include fix nor the subsequent full gates establish a passing test-project type check.

New CI `47516452668` artifacts are under `output/migration/ci-tsconfig-isolation/functions-followup/ci-47516452668/artifacts/`, with root in `web-validation-main-47516452668-1/20261205-115013/` and Next in `web-validation-next-47516452668-1/20261205-115011/`. Both summaries report `prepush-full` / passed and record `main` at repair commit `6df64f389330a843d0edfe7783339ac1006559fb`. The two selected stages, contract self-check and local-static, completed 2/2; all ten commands in each application passed with exit 0. Browser, controlled, and production stages were unselected and skipped, so this is not a release pass. The summaries contain no independent input fingerprints or dirty fields; empty `changedFiles` does not prove a clean worktree. Unit-command wrapper durations were 186,578ms and 222,388ms, distinct from the Vitest durations above. Each application's three skipped cases are test counts, not file counts; local skip counts are not reused to explain this run.

This remote run's logs confirm one skipped case each in root's `JournalPageBrowseIntegration.spec.ts`, `root-app-boundary.spec.ts`, and `auth-surface.spec.ts`; Next has two in journal and one in auth-surface. The logs give file-level skip counts without individual case names. In the current source, the root journal gallery URL, Next list URL, and gallery arrow-key cases run only for archive, matching that distribution. The sole auth-surface skip gate is the status-0 `rg --version` probe, supporting an unsuccessful probe without establishing a missing rg installation from unrecorded status / errno. The similar rg gate in root-app-boundary is consistent with the evidence, but that file also has a Bun gate. Without individual logs or probe values, its skipped case cannot be uniquely identified.

This CI's frozen installations reported root 606 and Next 618 packages installed. Independent `bun audit` checked 657 and 659 packages respectively, with no vulnerabilities found. The CI's own budget output passed for both applications: root / Next JS 1.76 / 1.74 MiB, CSS 732.4 / 759.4 KiB, and images 1.91 / 1.85 MiB. Both reported a largest chunk / CSS of 166.4 KiB, largest JS of 139.4 KiB, and six home initial assets. Shared budgets were JS 1.86 MiB, CSS 933.6 KiB, images 2.82 MiB, largest JS 249.9 KiB, largest CSS 375.0 KiB, and eight home initial assets; the overall largest-chunk item has no budget. These values come from this run's logs and command artifacts rather than earlier local receipts. Displayed precision is not used to infer raw bytes or product performance gains.

Each second-run audit reported a moderate record for vue-i18n, @intlify/core-base, and @intlify/shared 11.4.19. All three package records refer to the same [GHSA-786j-gfwp-vhm5](https://github.com/intlify/vue-i18n/security/advisories/GHSA-786j-gfwp-vhm5). The affected v11 range is `>=11.1.10 <11.4.22`; 11.4.22 is the first fixed version. No feed-propagation sequence is inferred from the earlier `{}` and later failures. Static review did not establish all server-side exploit conditions in this project; that does not prove production is entirely unaffected.

Both applications exact-pin vue-i18n 11.4.22, together with updates to four intlify packages; Vue / compiler-sfc remain root `3.5.47` and Next `3.6.0-rc.18`. Their lockfiles remove the old nested source-map record. Active owner-resolution checks confirm each message-compiler reuses its application's top-level transitive source-map-js 1.3.0; Next's stale nested 1.2.2 was reversibly quarantined and independently checked. No source-map direct dependency or relaxed override was added; frozen installation alone does not prove an active stale copy is gone. The review is `output/migration/ci-tsconfig-isolation/i18n-dependency-review.md`. Next's RC version is outside vue-i18n's official peer `^3.0.0` under default semver prerelease matching; passing installation and resolution do not establish strict peer satisfaction or runtime compatibility acceptance.

After the update, both independent `bun audit --json` commands exited 0 and returned `{}`; evidence is `output/migration/ci-tsconfig-isolation/dependency-v3/audit-main.json` and `audit-next.json`. Bun 1.4.5 frozen installation reported root `731 installs across 778 packages` and Next `763 installs across 790 packages`, both with `no changes`. Corresponding `frozen-main` / `frozen-next` stdout and stderr files are in the same directory. These are installation-check counts, not direct dependency counts, and do not negate the preceding security manifest / lockfile updates. Neither `audit:repo` nor the import-stage scans replace these new independent audits. After both installs, all ten raw / LF-normalized input SHAs still matched the v3 manifest.

P1-07 uses the existing optional local / session helpers to isolate the two player preference stores. Each application has 27 composable cases plus six helper cases: actual red runs each reported nine failed / 24 passed, and green runs each reported 33 passed with no failures or skips. All nine red failures came from expected behavior assertions; the four JSON files are under `output/migration/preferences-storage-isolation/`. Existing default settings, keys, shared refs, public APIs, the single deep watcher, exclusion of brightness from local saves, and synchronous remove / subsequent-tick writeback during reset are preserved. `JSON.stringify` failures retain the existing outer failure behavior; no real-browser storage or HMR acceptance is claimed.

| Complete local run    | Actual result                                                                                                                  | Later stages                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| v1, both applications | Strict lint failed on `vitest/no-conditional-expect` in the spec                                                               | Unit tests and builds did not run. An unconditional comparison of the complete remove-call list strengthened the assertion; original failures remain recorded.               |
| v2 root               | Passed; 371 files, 3,114 passed / 1 skipped / 3,115 total, unit duration 849.24 seconds                                        | Build, security, and budgets passed                                                                                                                                          |
| v2 Next               | Failed; 365 passed / 1 failed among 366 files; 3,051 passed / 1 failed / 2 skipped / 3,054 total, unit duration 856.07 seconds | The sole failure was the retired facade source-scan case exceeding 10,000ms, reporting 11,029ms (root: 9,781ms); subsequent build, security, and budget commands did not run |
| v3 root               | Passed; 371 files, 3,114 passed / 1 skipped / 3,115 total, unit duration 396.42 seconds                                        | Contract and all ten static commands, build, security, and budgets passed                                                                                                    |
| v3 Next               | Passed; 366 files, 3,052 passed / 2 skipped / 3,054 total, unit duration 324.30 seconds                                        | Contract and all ten static commands, build, security, and budgets passed                                                                                                    |
| Functions v1 root     | Passed; 371 files, 3,124 passed / 1 skipped / 3,125 total, unit duration 199.95 seconds                                        | Contract self-check and all ten static commands passed with exit 0, including app / production Functions / worker types, build, security, and budgets                        |
| Functions v1 Next     | Passed; 366 files, 3,062 passed / 2 skipped / 3,064 total, unit duration 213.63 seconds                                        | Contract self-check and all ten static commands passed with exit 0, including app / production Functions / worker types, build, security, and budgets                        |

The root v3 budget display matches v2: JS 1.76 MiB / 1.86 MiB, CSS 732.4 KiB / 933.6 KiB, images 1.91 MiB / 2.82 MiB, largest JS 139.4 KiB / 249.9 KiB, and largest CSS 166.4 KiB / 375.0 KiB. Next v3 reports JS 1.74 MiB, CSS 759.4 KiB, images 1.85 MiB, largest JS 139.4 KiB, and largest CSS 166.4 KiB. Both applications have 6 / 8 home initial assets and passed all budgets; the import-stage Next JS 1.73 MiB remains historical. The v3 full-run evidence is under `output/validation/20261205-optimization/security-preferences-main-v3/` and `apps/next/output/validation/20261205-optimization/security-preferences-next-v3/`. v2 logs are not reused as new evidence.

Both Functions v1 `prepush-full` runs passed, with separate evidence under `output/validation/20261205-optimization/functions-tsconfig-main-v1/` and `apps/next/output/validation/20261205-optimization/functions-tsconfig-next-v1/`. All ten commands actually ran and passed in each application: formatting, types, strict lint, unit tests, complexity, text and frontend-pattern audits, build, build security, and bundle budgets. The type-check chain was `type-check:app && type-check:functions && type-check:worker`, with native `tsc` for production Functions and the worker; the complete chain exited 0 with no application diagnostics. It does not check `tsconfig.vitest.json`, and a passing build-security check does not establish a new independent `bun audit`.

Unit-command wrapper durations were root 200,615ms and Next 214,521ms, distinct from the Vitest durations above; Next's command ran from `2026-12-05T11:22:42.229Z` to `2026-12-05T11:26:16.750Z`. The complete 11-case isolation file took root 220ms and Next 163ms; these are neither individual transformation-case timings nor product performance gains. This run's displayed root / Next bundle values were JS 1.76 / 1.74 MiB, CSS 732.4 / 759.4 KiB, and images 1.91 / 1.85 MiB. Both applications reported a largest chunk / CSS of 166.4 KiB, largest JS of 139.4 KiB, and six home initial assets. Shared budgets were JS 1.86 MiB, CSS 933.6 KiB, images 2.82 MiB, largest JS 249.9 KiB, largest CSS 375.0 KiB, and eight home initial assets; all passed. No raw byte counts are inferred from formatted values.

Both v2 summaries recorded preceding HEAD `16d4b779823761fc5ed02e95d70b8f43698df10a` plus eight uncommitted inputs listed in `output/migration/ci-tsconfig-isolation/security-preferences-v2-inputs.json`. v3 also recorded HEAD 16d4 plus ten uncommitted inputs, listed in `security-preferences-v3-inputs.json` and `security-preferences-v3-recheck-ordinal.json` in the same directory. Two earlier helper rechecks produced false mismatches through culture-sensitive BOM comparison; final exact-code-unit detection corrected them, retained the earlier records, and found no input drift. After committing, `security-preferences-v3-committed-inputs.json` confirmed that all ten expected, worktree, and final committed-blob raw / LF-normalized hashes matched, with final HEAD `7494d39b86632bb3df3b4720be2df047e10c5a35`, branch `main`, and a clean tracked worktree. This establishes commit attribution; the original full runs remain pre-commit worktree runs.

Both Functions v1 summaries recorded branch `main` and HEAD `7494d39b86632bb3df3b4720be2df047e10c5a35`. The corresponding runs' seven uncommitted tracked inputs are recorded in `functions-followup/inputs-v1.json` at `2026-12-05T20:17:12.1249664+09:00`. Its seven dirtyPaths comprise the four configuration / regression repair files and three formal documents. The nine-file raw / LF snapshot additionally includes two unchanged production Functions configurations; it does not mean nine modified files. The later `committed-inputs-v1.json` confirms all nine validation inputs matched and maps the four repair files plus two production configurations to six committed blobs matching the LF inputs. The three documents were absent from the repair commit and have null blob fields; the record does not establish that all nine files were committed. This mapping establishes attribution for the repair inputs; the original full runs remain pre-commit worktree runs.

After the source-scan adjustment, the approved sequential targeted `auth-bootstrap` files each passed all 19 tests. The individual scan case's `assertionResults.duration` values are 472.7423ms in `scan-targeted-main-approved.json` in the same directory and 3377.9529ms in `apps/next/output/migration/ci-tsconfig-isolation/scan-targeted-next-approved.json`. The root v3 stdout's 281ms is the entire 19-test file in another run; Next's retained 400-line v3 tail has no timing for that file. These different runs and measurement scopes do not establish end-to-end or product performance gains.

The first remote root run's three skips are separate from the local single skip. The journal gallery URL case runs for archive and skips for editorial. The real-rg auth-surface case did not meet the `rg --version` status-0 condition. root-app-boundary reported one further conditional skip; the same rg condition is supported by the available evidence, but that file also has a Bun condition and the default log did not name the skipped case. Probe errno was not retained, so neither a missing installation nor `ENOENT` is established. Passing fallback cases do not prove the real-rg integration ran. Each subsequent run requires its own review.

All three logical commits and their commit hooks completed successfully: `58d15c727afc2c6935e374581124308cbbd2a6b8` (fix(deps): security dependencies), `0c4e532a5c508ead41d1270660874d0d1da4b431` (fix(player): preference isolation), and `7494d39b86632bb3df3b4720be2df047e10c5a35` (perf(test): reduce repeated file queries in both source scans). `pull --rebase` made no changes; push exited 0 and advanced origin main from `16d4b779` to `7494d39b`. Both pre-push contract checks and all seven static / focused commands passed. Evidence is root `output/validation/20261205-192419/` and Next `apps/next/output/validation/20261205-192442/`. These hooks do not equal the full unit suite or build; the CI row above records the current remote full-run state.

The four-file Functions fix is committed as `6df64f389330a843d0edfe7783339ac1006559fb`, and its commit hook passed. `git pull --rebase --autostash` restored autostash `038502d8`; main was already up to date, and all nine raw / LF inputs still matched after restoration. Push exited 0 and advanced origin main from `7494d39b` to `6df64f38`. Both pre-push contract checks and all seven static / focused commands per application passed, with evidence under `output/validation/20261205-204858/` and `apps/next/output/validation/20261205-204923/`. These hooks do not run the full unit suite or build. The new remote state is recorded independently for `47516452668`; the earlier CI failure remains retained.

P1-06 remains limited to 84 controlled Bun samples and 12 lifecycle prototype groups. The first real SW harness run exited 1 with `Socket ECONNRESET` and produced no results; its initial terminal log is retained. Static harness revisions are complete, but two subsequent elevated rerun requests timed out in automatic approval before CreateProcess and never started. These were approval timeouts, not risk rejections; neither produced a new run or results. There is no real SW browser pass, and product changes and unknown-length stream bounds remain incomplete. P1-08's subsequent targeted browser runs also did not execute because approval waits timed out twice; the ResizeObserver cause and fix remain unestablished, and repeated blind retries are avoided. Local results, commits, pushes, and static CI do not replace real API, account, deployment-root, or `candidate` / `production` acceptance.

## 2026-12-05 P2-01 Detail Document Formatting Boundary

Root and `apps/next` each extract eight existing pure functions unchanged into their local `src/edge/detailDocumentFormatting.ts`. Identity checks and independent static review passed: declarations only gain `export`; the remaining resolver code and application-specific branding, images, and preload behavior are preserved. The resolvers decrease from 1,272 / 1,292 to 1,199 / 1,219 lines, reducing each by 73; each new module has 82 lines. Corresponding `maxLines` limits tighten from 1,300 to 1,199 / 1,219, with other budgets unchanged. Both applications passed 43 focused tests each (35 formatting and eight resolver cases, including a complete UTC schedule-window assertion), plus type, non-fixing ESLint, formatting, and complexity checks.

| Local validation               | Actual result and scope                                                                                                                                                                                                                                                                                                               |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Root full v1                   | Two of 372 files failed; 12 failed / 3,147 passed / one skipped out of 3,160 tests. One junction `EPERM` and eleven empty-path-list assertions failed; the latter's root cause remains unconfirmed. Complexity / build and later commands did not run after unit failure.                                                             |
| Root full v2-approved          | All 372 files passed; 3,159 passed / one skipped. Contract and all ten static commands passed, including build, security, and budgets, using the original fixture inputs. This rerun does not establish a source fix or the v1 root cause.                                                                                            |
| Next full v1-approved          | Unit reached its ten-minute limit. The 246 file-completion lines are not final suite statistics; the fixture file showed two failures among 38 tests, without a complete summary. Complexity / build and later commands did not run.                                                                                                  |
| Next focused fixture diagnosis | One failed / 37 passed; the only failure was the middleware integration reaching its ten-second timeout. This result remains distinct from the two failures in the full run.                                                                                                                                                          |
| Separate fixture fix           | `3d100377` changes only two test files, setting local 30-second limits for three Vite integrations in each application; its hook passed. Both applications passed all 38 focused tests, non-fixing ESLint, and Prettier. Raw hashes were unchanged across the commit.                                                                 |
| Next full v2-approved          | Passed / exit 0; all 367 files passed, with 3,097 passed / two skipped / 3,099 total tests. Contract and all ten static commands passed, including build, security, and budgets. The 20-minute limit per static command came from the `VALIDATION_STATIC_COMMAND_TIMEOUT_MS=1200000` environment override; the default was unchanged. |

Root full evidence is `output/validation/20261205-detail-formatting-main-v1/` and `output/validation/20261205-detail-formatting-main-v2-approved/`. Next evidence is `apps/next/output/validation/20261205-detail-formatting-next-v1-approved/` and `apps/next/output/validation/20261205-detail-formatting-next-v2-approved/`. The Next diagnosis is `20261205-detail-formatting-next-fixture-diagnostic-v1.json` in that validation directory. Focused fixture-fix evidence is `output/validation/20261205-vite-fixture-timeouts-main-v1.json` and the corresponding Next `20261205-vite-fixture-timeouts-next-v1.json`. This Next v2 run's budget output passed: JS 1.74 MiB, CSS 759.4 KiB, images 1.85 MiB, largest JS 139.4 KiB, largest CSS 166.4 KiB, and six home initial resources against a limit of eight. Formatted values do not establish exact bytes or performance gains.

Input and identity records are in `output/migration/detail-formatting-extraction/`. `inputs-before-v1.json` / `inputs-after-v1.json` record ten dirty P2 files and 28 selected inputs on preceding HEAD `9804a33`, with matching recorded hashes. `inputs-before-v2.json` / `inputs-after-v2.json` use fixture commit `3d100377` as their baseline: the ten P2 files are unchanged, and the 30 unique selected inputs include both fixture files, with matching before / after hashes and fingerprint. Identity and independent review evidence is `extraction-identity-v1.json` and `REVIEW-P2-01.md`. Root has no repeated local full on the new fixture inputs; its evidence combines the original-fixture full and the new-fixture focused run, without establishing a full pass on the new HEAD.

The ten-file P2 change is committed separately as `43801e47903b5e8c661be716ca065df1893aa87f`, with both applications' commit hooks passing. On clean `main` immediately after that commit and before documentation edits, `committed-inputs-v2.json` records a passing mapper: the preceding commit is `3d100377`, and worktree / committed-blob checks passed for all 30 unique selected inputs. This establishes input attribution; the full runs still executed before commit, on their respective preceding HEADs plus dirty P2 files. Thirty snapshot files do not mean thirty files in this commit. Push and complete CI runs for both applications on the final commit remain pending; the earlier Functions CI does not replace this iteration's validation.

This work establishes a maintenance boundary, without claiming all P2-01 work complete or product performance gains. Both resolvers retain their soft-limit exceptions. App / production Functions / worker type checks remain separate from Vitest test-project type checking; existing type debt, RC peer limits, P1-06 / P1-08, browser, and production acceptance boundaries retain their recorded scope. Build security does not equal a new independent dependency audit.

## 2026-12-04 Local Verification

Frozen installation, `prepush-full`, build security, and bundle budgets passed with Node 26.14.0 / Bun 1.4.5 and Vue 3.5.47 / Vite 8.4.1 / Vitest 5.1.2. All 367 test files passed: 2,991 tests passed and one was skipped by an existing condition. `bun audit` found no vulnerabilities in 657 packages. These results do not include a GitHub-hosted run, browser release gates, or production acceptance.

The build and dead-code audit fallback tests unset and restore `VITE_CLIENT_CONTRACT_VERSION`. All six tests across the two files passed with that variable explicitly set in the parent process; application environment precedence is unchanged.

The strict build-tool check for `tsconfig.node.json` passed after adding files that were already imported. At that time, the full `tsconfig.vitest.json` check still exited `2`: the same source with the pre-upgrade `package.json` and `bun.lock` reported the same 277 diagnostics after normalizing workspace paths. This existing test-type debt was recorded on 2026-12-04, is separate from runtime tests and application type checks, and is not counted as a pass. The later Functions include fix did not enable Vitest's `typecheck.enabled`, mark this debt as passed, or turn it into a waiver for application type errors.

## Result States

- `passed`: every required stage completed successfully
- `failed`: a required stage failed or was skipped unexpectedly
- `incomplete`: executed stages passed while deployed production evidence is still absent

## Inputs

`candidate` requires `CONTROLLED_BASE_URL`. `production` uses the public `BASE_URL` and requires the controlled target plus release credentials supplied through environment variables.

```text
BASE_URL
CONTROLLED_BASE_URL
PRIMARY_USERNAME
PRIMARY_PASSWORD
SECONDARY_EMAIL_MODE=user-assisted
ARTIFACT_DIR                 # optional
QA_PREFIX                    # optional
BUN_EXECUTABLE               # optional
```

Credentials remain in the process environment only. Tracked `.env` files and command examples contain placeholders.

## Evidence

Each run writes:

- `summary.json`
- `summary.md`
- `stages/*.json`
- Command tail logs

Artifact serialization redacts credential-like keys and values. Console output identifies a failed rule by file, line, and rule name without printing matched secret text.

`bun run clean:dry-run` lists eligible build output and tool caches; `bun run clean` removes the same whitelist. Every target's real path is checked first, and links outside the project are rejected. Documents, tests, `output/validation/`, Lighthouse and coverage reports, unknown temporary directories, and `.wrangler/state/` are retained; only `.wrangler/tmp/` is eligible. Choose report archival and local-state reset targets separately.

## Environment Failures

Local browser gates require Docker Desktop, the local backend stack, a Pages-compatible preview, and the local audit bridge. Missing dependencies produce a failed or environment-blocked result in the evidence. Fallback output never counts as a release pass.

Docker service names such as `identity-api` resolve inside the Docker network,
not necessarily from a host-based preview. For a running Docker backend without
published API ports, enable the existing temporary localhost bridge in the
validation process:

```text
LOCAL_AUDIT_AUTO_API_BRIDGE=true
VITE_DISABLE_PREVIEW_PROXY=false
LOCAL_AUDIT_AUTO_CLIENT_TRUST=false
LOCAL_AUDIT_CLEAR_RATE_LIMITS=false
```

The last two settings prevent the helper from granting backend trust or clearing
rate-limit state. The bridge is removed when the preview stops. Do not use a live
deployment's accounts or alter its security state for smoke tests. Authenticated
release checks still require a seeded non-MFA test account and available sample
post/discussion data; enabling the bridge does not satisfy those requirements.

## Release Decision

1. Run `prepush-full` before pushing a release change
2. Run `candidate` against a controlled deployment
3. Deploy `main` through the configured platform
4. Run `production` against the deployed site
5. Accept the release only when `production` reports `passed`

Runner implementation and stage contracts live in [`scripts/validate-release.mjs`](../../scripts/validate-release.mjs) and [`scripts/lib/validate-release.js`](../../scripts/lib/validate-release.js).

## Local performance audit

`bun run test:perf` audits home, explore, and `/search?q=design` with synthetic data at the desktop viewport (1350 × 940). The preview listens on loopback, with no API proxy or Docker bridge. The temporary build leaves `dist` untouched and is removed when the audit exits. HTML and JSON reports are written to `.lighthouse/fixtures/`.

Lighthouse must see the expected content in the audited navigation. Empty search results and pages that fail to load their content cause a nonzero exit. Reports left over from an earlier run do not prove the current run passed. Fixture scores do not measure live API, mobile, or deployed performance and do not count towards release validation.

Run `bun run test:perf --baseline` for three fresh navigations per page on each of Lighthouse's desktop and mobile presets (18 samples). It uses the same fixtures and content check, clears origin storage and the HTTP cache in a disposable Chrome profile before each navigation, and leaves the regular reports untouched. On success, the `PERF_BASELINE` line contains JSON with the effective profiles and each sample's first contentful paint (FCP), largest contentful paint (LCP), and transferred bytes. Compare medians and ranges on the same machine, with the same browser and fixture settings. The mobile preset is a lab simulation. Live API mode is unavailable for this command.

To use the configured API in an authorized environment, set `PERF_API_MODE=live` before running `bun run test:perf`. `PERF_SEARCH_QUERY` defaults to `design`; set it to a term that returns results in that environment. Live mode retains the regular build, preview settings, and `.lighthouse/` report location.
