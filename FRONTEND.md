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
- A detail page shows its object in one info card (`components/info-card.ts`) below its header:
  every field of the object's edit form (`objectFields` for its kind, `issuanceFields` for a
  security), an unset one as "—", in groups under subheadings, and first the selected date's
  computed figures as an "As of <date>" group. A holder's card shows only the fields their view
  carries, so their stakeholder card omits email, issuer-assigned ID and 10% ownership through
  family or entities.
- No click waits in silence. The bar at the top of the window (`app.ts`) covers navigation. A button
  that sends a request shows `[loading]`. When a menu item or the answer to a confirmation sends it,
  the button that opened the menu or confirmation shows it instead: `ActionService.run(key, …)`, the
  action wrapper, shows any failure, and that button binds `[loading]="actions.pending(key)"`.
  A key names the action first and the target ID, if any, second.
- A page opens at its top, and Back returns to where it was (`withInMemoryScrolling` in
  `app.config.ts`). A navigation that only changes the current page's query passes
  `scroll: 'manual'` to `router.navigate`; `routerLink` has no such input.
- A page a holder can open carries `data: { holder: true }` in `app.routes.ts`, which preloads its
  script for them (`services/preloading.ts`). Staff preload every page.
- Heavy libraries load on demand: `await import('exceljs')`, `await import('fflate')`.
- Engine features only lazy pages use are subpath exports, never re-exported from the engine's
  root index: `@start-equity/engine/round`, `/closing`, `/report`, `/repurchase`,
  `/option-terms` and `/agreement-fields`. Anything the root index re-exports lands in the initial bundle, since
  root services import it. Root code reaches a subpath with `await import(…)` or `import type`.
- A form shows each value the engine refuses under its field. The engine says why each field's
  value is refused; the form derives those problems from its value signal, and each input binds
  its own with `[tuiValidator]="problems().key | tuiMapper: validator"` (`engineValidator`) above
  a `<tui-error>`, even when the check reads only that field. Taiga displays the error once the
  field is touched; submit marks every control touched and stops while any field problem remains.
  Checks of several values together, or of the ledger, stay in a notification above the form's
  actions and never repeat a message a field already shows.
- A field message reads "<Field label> is required" or "<Field label> must be …", with the
  field's visible label; a further sentence may follow. Validators that aren't the engine's
  (`required`, `email`, `minLength`, `pattern` in `components/validators.ts`) take the label;
  never a component-wide `required: 'Required'`.
- Textfields default to size `s` (`app.config.ts`); only a `tuiForm="m"` raises them. A labelled
  textfield outside a `tuiForm` therefore takes the skill's size-`s` label pattern.
- A select uses the device's native picker on phones, where a long option would not fit the
  field: `@if (isMobile)` (`inject(WA_IS_MOBILE)`) renders `<select tuiSelect [items]>` with the
  same control and `[tuiValidator]` bindings, `@else` the `<input tuiSelect>`, and a separate
  `@if (!isMobile)` holds the `*tuiDropdown` list. `[stringify]` and `[identityMatcher]` stay on
  the `tui-textfield`, which serves both. Each block keeps one root element, or the textfield
  can't project it into its `input`/`select` slot. A list with user-defined labels must check
  `hasDistinctOptionLabels` before using the native picker. Taiga uses the label as the browser
  option value, so duplicate or empty labels keep the dropdown on phones too. A combo box keeps
  the dropdown for typeahead.
- A list table's text cell holds its value in a `tuiFade` element (the cell's link, or a `span`) on
  one line. `.g-table` caps how wide the value asks its column to be at 18rem, and the value fills
  whatever width the column gets, so text fades and scrolls sideways only when the column is
  narrower than it. A column that must wrap uses `g-wrap` instead, with the same cap even for
  unbroken text: the Securities table's Kind, Holder and Plan, the cap table's Stakeholder,
  Activity's What and Details, and the Reason and What changed of a security's Changes.
  Numeric cells (`g-num`) and values marked `g-nowrap` (such as dates) also stay on one line.
  A `td` ignores `max-inline-size`, so the cap can't sit on the cell itself.
