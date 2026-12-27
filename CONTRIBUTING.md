# Contributing to hushrule

Thanks for considering a contribution. This document covers local setup, the branch and commit conventions, and how to open a pull request.

## Setup

Requirements: Node.js 22.18 or newer and npm.

```sh
git clone https://github.com/UjwalAKrishna/hushrule.git
cd hushrule
npm ci
```

Before opening a pull request, run the same checks CI runs:

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run check:offline
npx playwright install chromium
npm run test:e2e
```

All must pass. The Firefox test (`npm run test:firefox`) needs geckodriver and also runs in CI.

## Branches

Branch from `develop` and use one of these prefixes, followed by a short kebab-case description:

- `feat/` for new behaviour
- `fix/` for bug fixes
- `core/` for foundational repository and tooling work
- `docs/` for documentation changes
- `chore/` for maintenance that does not change behaviour
- `refactor/` for internal restructuring without behaviour changes

Example: `fix/regex-redirect-captures`.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short imperative summary>
```

- Keep each commit to one logical change.
- Use a lower-case subject with no trailing full stop.
- Add a body only when the reason for the change is not obvious from the subject.

Examples:

```
feat(import): read cookie modifiers
fix(match): treat a port as part of the host filter
docs(readme): explain page access
```

## Pull requests

- Open pull requests against `develop`, not `main`.
- Keep pull requests focused. Split unrelated changes into separate pull requests.
- Describe what changed and how you tested it. The pull request template lists the expected sections.
- Make sure CI passes on Linux, macOS and Windows before requesting review.

## Scope

hushrule is intentionally small. Features outside [SPEC.md](SPEC.md) are unlikely to be accepted, and nothing that contacts a server will be. Open an issue to discuss a proposal before writing code.

A change to the permissions or the content security policy in `scripts/manifest.mjs` needs its own pull request that explains why.

## Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
