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

The Git pre-push hook runs `hook --quiet`. It does not run the full unit suite, build, Docker, browser automation, or production checks.

GitHub Actions runs a frozen-lockfile install, a separate `bun audit`, and `prepush-full` for pushes and pull requests to `main` and `next`. Node comes from `.node-version`; Bun is pinned to `1.4.5`, and unit tests use one worker. Validation evidence is uploaded on success or failure and retained for seven days. The workflow performs no deployment or production access and does not replace `candidate` / `production` validation.

## 2026-12-04 Local Verification

Frozen installation, isolated `prepush-full`, build security, and bundle budgets passed with Node 26.14.0 / Bun 1.4.5 and Vue 3.6.0-rc.18 / Vite 8.4.1 / Vitest 5.1.2. All 362 test files passed: 2,933 tests passed and two were skipped by existing conditions. `bun audit` found no vulnerabilities in 659 packages. These results do not include a GitHub-hosted run, browser release gates, or production acceptance.

The build and dead-code audit fallback tests unset and restore `VITE_CLIENT_CONTRACT_VERSION`. All six tests across the two files passed with that variable explicitly set in the parent process; application environment precedence is unchanged.

The strict build-tool check for `tsconfig.node.json` passed after adding files that were already imported. The full `tsconfig.vitest.json` check still exits `2`: the same source with the pre-upgrade `package.json` and `bun.lock` reported the same 245 diagnostics after normalizing workspace paths. This existing test-type debt is separate from runtime tests and application type checks and is not counted as a pass.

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
