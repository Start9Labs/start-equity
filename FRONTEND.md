# FRONTEND.md — start-equity

Facts the `start9-frontend` skill needs about the `web/` app. Setup and operating rules are in
[`AGENTS.md`](AGENTS.md); the theme, shell and table design are in
[ARCHITECTURE § The frontend](ARCHITECTURE.md#the-frontend).

## Change detection

Zoneless.

## Theme

Light and dark from `web/src/theme.scss`; `TUI_DARK_MODE` follows the OS until the shell's
toggle pins a choice.

## i18n

None; strings are English literals.

## Backend

Components reach data through the abstract `ApiService` (`web/src/app/services/api.service.ts`).
`app.config.ts` provides `MockApiService`, backed by the engine's reference company; the
server's `/_api` serves only `/_api/health` so far. The cap table math is the engine's, run in
the browser; a component never models equity.

## Verify

From the repo root: `npm run check`, `npm test`.

## Rules

- Floating cards sit on `--tui-background-base-alt` with their shadow dropped
  (`[tuiCardLarge] { --tui-shadow-medium: none }` in `web/src/styles.scss`); a darker light
  `base-alt` carries the contrast.
- Heavy importers load on demand: `await import('exceljs')`, and the Pulley importer has its
  own subpath export, `@start-equity/engine/import/pulley`.
