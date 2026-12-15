# Contributing & agent guide

How to work in this repo, for humans and AI agents alike. `ARCHITECTURE.md` says how it's built; `README.md` says what it is.

## Documentation

- `README.md` — what this is
- `ARCHITECTURE.md` — how it's built; it cites the ledger's rules rather than restating them
- `engine/LEDGER.md` — the ledger's rules, numbered: what the fold computes and refuses, and what an append or modification may not change
- `AGENTS.md` — this file: setup, conventions, operating rules
- `FRONTEND.md` — the `web/` app's facts for the `start9-frontend` skill

`CLAUDE.md` imports this file. **Keep these current:** when you change project structure, conventions, build process, or product context, update the relevant file in the same change; don't defer.

## Prerequisites

- Node 24
- Docker, to build the image or run the compose stack
- For frontend work, a clone of [`start-technologies`](https://github.com/Start9Labs/start-technologies) as a sibling of this repo: `.claude/skills/start9-frontend` is a symlink into it and carries the house style for every Angular + Taiga UI component here. It dangles harmlessly without the sibling.

## Setup

```sh
npm ci                   # root: prettier, husky, lint-staged
npm ci --prefix engine
npm ci --prefix server
npm ci --prefix web
npm run dev              # engine under tsc --watch, server on :3000 with --watch, ng serve on :4200 proxying /_api
cd server && echo 'a long password' | node src/admin.ts admin   # the dev admin, kept in server/data
```

`npm run check` runs Prettier, builds the engine and type-checks all three packages; `npm test` runs the engine, server and frontend `node:test` suites. CI runs both on every push and pull request, fails if `engine/src/ocf/generated.ts` is out of date, and runs OCF-Tools over the reference company's export (ARCHITECTURE § The engine).

## Branch, commit, PR

- Default branch `master`. While the repo is private, commit straight to it; signed commits are required. Once public, changes land by pull request, and external contributors fork.
- Commits: lowercase imperative one-liners.
- A push to `master` builds and pushes `ghcr.io/start9labs/start-equity:latest`; pushing a `v<version>` tag pushes `:<version>`, the image a package pins. Tag the version in the root `package.json`.

## Working with a real export

A real cap table export never enters the repo, a fixture, CI, or an agent's context. To share one safely, run the two scripts under `scripts/pulley/` yourself:

```sh
node scripts/pulley/inspect.mjs export.xlsx manifest.json          # the workbook's shape, no values
node scripts/pulley/obfuscate.mjs export.xlsx map.json shared.xlsx [pseudonyms.json] # pseudonymized copy
```

`inspect` writes sheet names, header rows, and per-column kinds, formats, formulas and masked value shapes; header rows are the only cells copied verbatim, so read the manifest before sharing it. `obfuscate` takes a map of which columns are names, emails, phones, addresses, tax ids or free text and rewrites them with consistent pseudonyms, keeping quantities, prices and dates; it leaves the real-to-fake table beside the original. Pass the same table to every export of one company, so a person keeps one pseudonym across them.

## Operating rules

- **Work in the order engine → frontend → server.** A capability exists in `engine/` first, with a test against the reference company; the frontend consumes it through `ApiService`; the server persists it last. Never model equity in a component or a route handler.
- **The engine is framework-free.** No Angular, no Node APIs, no I/O, no floats: `engine/tsconfig.json` sets `lib` to ES2023 alone and `types` to none, and that is the rule, not an oversight.
- **A change to what the ledger computes, refuses or allows starts in `engine/LEDGER.md`.** Check the change against every rule it touches before writing code, rewrite or add the rule in the same change, and name the rule in the test that covers it.
- **The engine never returns a plausible wrong number.** An input it can't compute exactly throws `EngineError`. If a supported transaction type misbehaves for some shape of data, fix it or make that shape an error before the change lands — never document it as a limitation.
- **Never edit `engine/src/ocf/generated.ts`.** Change the vendored schema (`npm run vendor -- <tag>` in `engine/`) and run `npm run generate`; the file carries the coalition's notice and CI diffs it.
- **Frontend: the `start9-frontend` skill is the standard, not neighbouring code.** Read it and [`FRONTEND.md`](FRONTEND.md) before writing a component, and verify every Taiga API against the docs.
- **Prettier is enforced by the pre-commit hook.** Never `git commit --no-verify`; fix the formatting.
- **Fixtures are synthetic.** Never commit a real cap table export, or any real person's or company's ownership data, under any path.
- **Money, prices and share quantities are decimal strings, never floats.** OCF encodes them as strings; keep them that way from the database to the template.
- **Never commit `.env`.** Document every variable in `.env.sample`.
- **A schema change is a new numbered file in `server/migrations/`; a data change that needs the engine is a numbered step in `server/src/db.ts`, in the same sequence.** Never edit one that has shipped: installs record the last one they applied in `PRAGMA user_version`.
