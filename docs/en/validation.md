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

Both applications' independent `bun audit --json` commands exited 0 and returned `{}`. Each application's 43 direct dependencies match its manifest, lockfile, and installed versions; no ordinary or optional dependency edges were missing. Node `26.14.0` and Bun `1.4.5` meet the existing constraints, and all four manifest / lockfile hashes remained unchanged. Evidence remains untracked under `output/validation/20261205-optimization/targeted-final/` and `dependency-final/`.

The root application completed the entire `prepush-full` runner in `final-main-approved` with exit 0: the contract self-check and all ten static commands passed. All 369 test files passed, with 3,086 tests passed and one existing conditional skip; unit tests took 370.51 seconds. Build, security, and bundle budgets passed: JS 1.76 MiB, CSS 732.4 KiB, images 1.91 MiB, and 6 / 8 home initial assets. The original sandboxed `final-main` run remains failed because creating the external junction fixture at `clean.spec.ts:90` raised `EPERM`. The approved environment completed a full rerun without changing product cleanup logic or skipping assertions. Evidence is in `output/validation/20261205-optimization/final-main-approved/summary.json`.

The Next application also completed the entire `prepush-full` runner in `final-next-approved` with exit 0: its contract self-check and all ten static commands passed. All 364 test files passed, with 3,024 tests passed and two existing conditional skips; unit tests took 346.13 seconds. Build, security, and bundle budgets passed: JS 1.73 MiB, CSS 759.4 KiB, images 1.85 MiB, and 6 / 8 home initial assets. Evidence is in `apps/next/output/validation/20261205-optimization/final-next-approved/summary.json`. The skips come from the existing archive conditions in each application's parameterized journal tests: the root gallery URL case and the Next list URL and gallery arrow-key cases run for archive and skip for editorial. No new skips replaced regression validation.

The capacity implementation is committed as `dbb4dcc2318b7d17f76fc8f8c410263c649fa34a`. Both complete runners recorded the preceding HEAD `0474d66116c7cb82bdb0da74a726ad4a90900558`, while the six capacity files were still uncommitted. SHA-256 evidence in `api-cap-source-inputs.json`, `api-cap-inputs-recheck.json`, and `api-cap-committed-inputs.json` under the root application's `output/validation/20261205-optimization/` confirms that the tested worktree bytes match all six raw blobs in the capacity commit. These full runs tested the worktree before that commit; they were not runs of a clean commit.

The actual Next development application also passed 16/16 scenarios in 23.132 seconds using Chromium / Puppeteer, a fresh browser context, and synthetic public data. Coverage includes search, history navigation, direct detail entry and SPA post switching after a denied storage getter, photo gallery / filters / index / lightbox, and mobile entry points. The 77 fixture requests produced no unknown API paths or interception errors. Puppeteer page errors and initial / final cookie counts were zero. Three auth POST console messages came from the all-non-GET blocking rule, and one came from deliberately denied storage; each is classified in the evidence. All 16 screenshots are present, and the gallery, second lightbox image, mobile menu, and search screenshots received visual review. The development-server terminal separately recorded one Vite-forwarded ResizeObserver diagnostic. It remains pending investigation; zero page errors does not mean zero browser diagnostics. Evidence is under `output/validation/20261205-optimization/browser-next/runs/2026-12-04T23-25-32-266Z/evidence.json` and `browser-next/final-run-terminal.log`.

The browser only accessed the local development application; external HTTP and every non-GET request were blocked. This run does not cover a real API, authenticated accounts, production, or the Service Worker lifecycle. Both complete local runners have passed independently. The final main push and post-import remote CI for both applications still require actual results. These local results do not establish `candidate` / `production` release acceptance.

## 2026-12-04 Local Verification

Frozen installation, `prepush-full`, build security, and bundle budgets passed with Node 26.14.0 / Bun 1.4.5 and Vue 3.5.47 / Vite 8.4.1 / Vitest 5.1.2. All 367 test files passed: 2,991 tests passed and one was skipped by an existing condition. `bun audit` found no vulnerabilities in 657 packages. These results do not include a GitHub-hosted run, browser release gates, or production acceptance.

The build and dead-code audit fallback tests unset and restore `VITE_CLIENT_CONTRACT_VERSION`. All six tests across the two files passed with that variable explicitly set in the parent process; application environment precedence is unchanged.

The strict build-tool check for `tsconfig.node.json` passed after adding files that were already imported. The full `tsconfig.vitest.json` check still exits `2`: the same source with the pre-upgrade `package.json` and `bun.lock` reported the same 277 diagnostics after normalizing workspace paths. This existing test-type debt is separate from runtime tests and application type checks and is not counted as a pass.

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
