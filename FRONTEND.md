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

Components reach data through the abstract `ApiService` (`web/src/app/services/api.service.ts`);
`app.config.ts` provides `LiveApiService`, which calls the server's `/_api` with the session
cookie. The engine runs in the browser for the full cap table and on the server for the
holder view. A component never models equity.

## Verify

From the repo root: `npm run check`, `npm test`.

## Rules

- Floating cards sit on `--tui-background-base-alt` with their shadow dropped
  (`[tuiCardLarge] { --tui-shadow-medium: none }` in `web/src/styles.scss`); a darker light
  `base-alt` carries the contrast.
- Heavy libraries load on demand: `await import('exceljs')`, `await import('fflate')`.
- Engine features only lazy pages use are subpath exports, never re-exported from the engine's
  root index: `@start-equity/engine/round`, `/closing`, `/report`, `/repurchase`, `/option-terms`
  and `/import/pulley`. Anything the root index re-exports lands in the initial bundle, since
  root services import it. Root code reaches a subpath with `await import(…)` or `import type`.
- Textfields default to size `s` (`app.config.ts`); only a `tuiForm="m"` raises them. A labelled
  textfield outside a `tuiForm` therefore takes the skill's size-`s` label pattern.
- A list table's text cell holds its value in a `tuiFade` element (the cell's link, or a `span`) on
  one line. `.g-table` caps how wide the value asks its column to be at 18rem, and the value fills
  whatever width the column gets, so text fades and scrolls sideways only when the column is
  narrower than it. A column that must wrap uses `g-wrap` instead, with the same cap even for
  unbroken text: the Securities table's Kind, Holder and Plan, the cap table's Stakeholder,
  Activity's What and Details, and the attachment links in Plans and Valuations. Attachment
  links wrap as one cell value, not separate flex items. Numeric cells (`g-num`) and values
  marked `g-nowrap` (such as dates) also stay on one line. A `td` ignores `max-inline-size`,
  so the cap can't sit on the cell itself.
