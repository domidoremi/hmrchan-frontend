# Next application import

This application was imported from commit `3ec98e68f1d98f0440d3d62457ef734886cfc4af`
of `https://github.com/domidoremi/hmrchan-frontend.git`. The source edition is named
Next and uses Vue. Its application root in the main repository is `apps/next`.

The [import manifest](import-manifest.json) records the Git blob ID and SHA-256
hash of every imported source file, all exclusions, and every application boundary
adaptation. The original Next worktree and source commit remain unchanged.

## Import scope

The import contains 1,153 tracked source files from `src`, `public`, `build`,
`functions`, `workers`, `scripts`, and the selected application configuration files.
The 30 excluded files contain repository CI, hooks, commit tooling, documentation,
toolchain, or editor settings. The main repository owns those responsibilities.

The application retains its own package manifest, lockfile, compiler, dependencies,
Vite configuration, Cloudflare configuration, and public tracked environment
configuration. Private environment files, dependencies, Git metadata, and generated
outputs are absent from the import.

## Application boundary adaptations

- Remove the nested package's `prepare` and `commit:cn` scripts because Git tooling
  is owned by the main repository.
- Use app-local ESLint and Prettier executables for staged files so the shared Git
  hook checks this application with its own dependencies and configuration.
- Preserve the existing adjacent backend environment fallback and add a fallback
  beside the nearest Git repository root. This supports the nested application
  without copying or publishing local environment files.
- Collect release evidence relative to the application directory, scoped to that
  directory, with NUL-separated Git paths. This includes committed, staged,
  unstaged, and untracked files without including the sibling application.
- Add isolated fixtures for nested repository boundaries and application-scoped
  Git evidence, including Unicode and space-containing filenames.

The staged-file hook also normalized formatting in two imported tool scripts;
the manifest records their source and final hashes. All imported CSS, Vue
components, and public assets retain their original bytes.
Runtime reliability changes are applied separately after this import.

## Validation

Preparation checked all imported Git blob IDs, JavaScript syntax, formatting of
adapted files, and isolated backend and Git boundary fixtures. Dependency
installation, type checking, full tests, build, and tracked-file audits run from
the final application directory after the import is placed in the main repository.
