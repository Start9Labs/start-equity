# Contributing & agent guide

How to work in this repo, for humans and AI agents alike. `ARCHITECTURE.md` says how it's built; `README.md` says what it is.

## Documentation

- `README.md` — what this is
- `ARCHITECTURE.md` — how it's built
- `AGENTS.md` — this file: setup, conventions, operating rules

`CLAUDE.md` imports this file. **Keep these current:** when you change project structure, conventions, build process, or product context, update the relevant file in the same change; don't defer.

## Prerequisites

- Node 24
- Docker, to build the image or run the compose stack
- For frontend work, a clone of [`start-technologies`](https://github.com/Start9Labs/start-technologies) as a sibling of this repo: `.claude/skills/start9-frontend` is a symlink into it and carries the house style for every Angular + Taiga UI component here. It dangles harmlessly without the sibling.

## Setup

```sh
npm ci                   # root: prettier, husky, lint-staged
npm ci --prefix server
npm ci --prefix web
npm run dev              # server on :3000 with --watch, ng serve on :4200 proxying /_api
```

`npm run check` runs Prettier and type-checks both projects; `npm test` runs the server's `node:test` suites. CI runs both on every push and pull request.

## Branch, commit, PR

- Default branch `master`. While the repo is private, commit straight to it; signed commits are required. Once public, changes land by pull request, and external contributors fork.
- Commits: lowercase imperative one-liners.
- A push to `master` builds and pushes `ghcr.io/start9labs/start-equity:latest`.

## Operating rules

- **Frontend: the `start9-frontend` skill is the standard, not neighbouring code.** Read it before writing a component, and verify every Taiga API against the docs.
- **Prettier is enforced by the pre-commit hook.** Never `git commit --no-verify`; fix the formatting.
- **Fixtures are synthetic.** Never commit a real cap table export, or any real person's or company's ownership data, under any path.
- **Money, prices and share quantities are decimal strings, never floats.** OCF encodes them as strings; keep them that way from the database to the template.
- **Never commit `.env`.** Document every variable in `.env.sample`.
