# Contributing to mw-taskos

Thank you for considering contributing to this MoonWitness repository!

## Quick Start

1. Fork the repository
2. Create a feature branch: `git checkout -b feat/your-feature`
3. Install dependencies: `bun install --frozen-lockfile`
4. Make your changes
5. Run verification:
   - `bun run typecheck`
   - `bun run lint`
   - `bun run test` (or `bun test`)
   - `bun run build`
6. Submit a pull request

### Note on UI Assets & Hermetic Builds
- Building the embedded UI (`bun run ui:build`) requires the sibling package `../../mw-design/packages/ui`.
- Standalone checkouts without sibling repositories use the committed embedded UI assets fallback in `src/server/generated/embedded-ui.ts`. Verification and tests run hermetically without requiring `mw-design`.

## Commit Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat:` — new feature
- `fix:` — bug fix
- `docs:` — documentation only
- `chore:` — maintenance, build, deps
- `refactor:` — code change without behavior change
- `test:` — adding or fixing tests

## Code Quality

All changes must pass the repository's verification commands (see README.md Quick start / Verify sections).

## Reporting Issues

Use the GitHub issue tracker. Include:
- Steps to reproduce
- Expected vs actual behavior
- Environment details

## Security

For security issues, see [SECURITY.md](SECURITY.md) or email the maintainers directly.