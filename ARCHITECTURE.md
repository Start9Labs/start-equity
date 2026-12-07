# Architecture

| Directory | What                                                                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine/` | The domain, as a pure TypeScript package: OCF types, the ledger fold, vesting, a synthetic reference company. No Angular, no Node APIs, no I/O. |
| `server/` | Express backend (TypeScript, Node 24). Serves the API under `/_api/*` and the built frontend everywhere else.                                   |
| `web/`    | Angular + Taiga UI frontend. Loads the OCF package through `ApiService` and computes every view with the engine in the browser.                 |

`server/` and `web/` both take `engine/` as a `file:../engine` dependency, so one implementation of the cap table math runs in the browser and on the server.

## The engine

The data model is the [Open Cap Format](https://github.com/Open-Cap-Table-Coalition/Open-Cap-Format-OCF): a `Package` is an OCF package in memory — the issuer, stakeholders, stock classes, plans, vesting terms, valuations and documents, plus an append-only list of transactions. `engine/schema/ocf/` holds the vendored schemas (`npm run vendor` refreshes them from a tag) and `src/ocf/generated.ts` the TypeScript types generated from them (`npm run generate`; CI fails if it is stale). `src/ocf/index.ts` is the curated surface: the object and transaction unions the rest of the engine uses.

Nothing stores a balance. `snapshot(package, asOf)` folds every transaction dated on or before `asOf` — issuances first within a day, so same-day transfers and balance securities resolve — into per-security state (outstanding, status, what was transferred, cancelled, repurchased or exercised), then aggregates holdings per stakeholder, per stock class and per plan, issuer- and class-level authorization, and totals. Fully diluted is as-converted stock plus unexercised awards plus warrants plus the unallocated pool; convertible investment amounts are reported beside it by currency, not added to it or to one another. Security relationships must resolve with the right kind and conserve transfer and balance quantities; exercises and releases preserve their source plan. Missing references, duplicate ledger ids, non-positive security quantities, incomplete explicit vesting schedules and warrants whose quantity is unknown are errors: the fold refuses to guess.

Vesting evaluates OCF `VestingTerms` — the condition graph of start, absolute, relative and event triggers — or an issuance's explicit `vestings`, into a dated schedule that sums to the security's quantity under its allocation type, and `vestedAsOf` reads it at a date. A cancellation or repurchase stops the clock on that security. Every quantity, price and ratio is a `decimal.js` value; OCF `Numeric` strings go in and come out.

`src/fixture/reference-company.ts` is Example Robotics, Inc.: an invented company whose history covers SAFEs at two caps converting at a priced round into per-cap preferred classes, founders' stock and an option grant on a cliff schedule, an RSA on bespoke tranches, a secondary sale, and two departures. It is the engine's test matrix, validated against the vendored schemas, and the frontend's demo data.

### Pulley import

`src/import/pulley/` turns Pulley's "All time" cap table workbook and its Stakeholders export into a `Package`. It reads an I/O-free `Workbook` — sheets of rows of cells, numbers as the decimal text of the stored value — so the `.xlsx` decoding lives with the caller. Columns are found by header text; one stock sheet per class (`<prefix>-<class>`), one sheet per plan, `Convertibles`, and the `Summary`, `Ownership` and `Voting Ownership` reports.

The export names vesting schedules without defining them, and leaves out what OCF requires and Pulley never asks for (formation date, class seniority, votes, a plan's cancellation behaviour), so `PulleySettings` carries them; schedules become `VestingTerms` whose every portion is an exact fraction of the grant. `corrections` replace single cells the operator has checked, such as an implausible date; a `CellError` names its cell and what a correction must be (text, a date, or one of a fixed set of values). Pulley retires a whole certificate on a repurchase or transfer and issues a new one for what is left: the `Source`, `Transferred To` and `Converted From` columns link them, the new certificate becomes the transaction's balance or resulting security, and it is dated with that transaction (`adjustments` lists each date moved).

`reconcile` then folds the ledger as of the export's date and sets it beside every figure Pulley reports as a value: per class, per stakeholder and class, per plan, per security outstanding and vested, votes, pool. Pulley writes its totals as formulas without stored results, so those are not read; a formula that is a bare constant (`=(200000)`) is. The import ties out when every check matches.

## The frontend

`ApiService` is abstract; `LiveApiService` calls the server's `/_api` over `fetch` (`tuiProvide(ApiService, LiveApiService)` in `app.config.ts`). `SessionService` asks the server once per page load whether a session exists; the shell's route matches only with one, and sends anyone else to `/sign-in` carrying the page they asked for. `CapTableService` holds the loaded package (undefined while loading, null before the first save, when the shell shows an empty state pointing admins to the import), whether an import is in progress (the shell then shows a notice on every other page), the as-of date (the `asOf` query parameter, preserved across navigation), and `snapshot` as a `computed` over both — every page reads that one signal. Routes: `/cap-table` (totals, and holdings by stakeholder with fully diluted and voting percentages), `/stakeholders` (the directory, including people who hold nothing now) and `/stakeholders/:id`, `/securities` and `/securities/:id` (history and vesting schedule), `/stock-classes`, `/plans`, `/import` (in the menu only before the first cap table or while an import is in progress). Tables self-label their cells for the mobile layout.

`/import` is a wizard: Exports, Company, Securities, Vesting, Corrections, Review. `routes/import/decode.ts` reads each `.xlsx` with exceljs, loaded only on that page, into the engine's `Workbook`; `surveyPulley` names the classes, plans and schedules the settings must describe; `importPulley` reruns on every edit, and a `CellError` offers a correction for the cell it names, as a select or a date picker when it says so. `ImportService` keeps the import in progress (`ImportDraft`: the decoded workbooks, the answers, the corrections and the current step) and saves it to the server half a second after each change, so it survives a reload, another browser or days away. Import is enabled only when every check matches; it saves the package and ends the import in one request. Removing or replacing either export clears corrections made against the former pair. The importer is the engine's `./import/pulley` export, kept out of the root export like the fixture so it stays out of the initial bundle.

## The server

`server/src/app.ts` is the API; `index.ts` serves it with the built frontend; `admin.ts` is the CLI that sets a user's password from stdin. Everything lives in one SQLite file, `start-equity.db`, under `DATA_DIR` (`node:sqlite`, WAL, foreign keys), migrated by the numbered `server/migrations/*.sql` against `PRAGMA user_version`.

- **Users and sessions.** Passwords are scrypt hashes; a role is `admin` or `viewer`. Signing in sets an HttpOnly, `SameSite=Strict` cookie named `start_equity_session` (services that share a hostname share cookies, so the name is the app's own) holding a random token whose SHA-256 the `session` table keeps for seven days. Failed sign-ins are throttled per address, setting a password signs that user out everywhere, and a write whose `Origin` names another host is refused.
- **The cap table.** `package_version` keeps every saved OCF package whole, with a note and its author; the latest is the cap table. An admin saves with `PUT /_api/package`, which folds the package with the engine first and refuses one it cannot compute; a viewer can only read. `GET /_api/package` also says whether an import is in progress, and who started it.
- **The import in progress.** `import_draft` is a singleton: the wizard's `ImportDraft` as opaque JSON, with who started it and who changed it last. Admins read, replace and clear it at `/_api/import`. A mutation needs the last observed `importRevision`, even when the draft is empty. A stale revision returns `409` without changing the draft or cap table. A `PUT /_api/package` with `importRevision` clears that draft in the same transaction as the save.

## Theme

Light and dark, from one token sheet: `web/src/theme.scss` overrides the `--tui-*` tokens under `:root, [tuiTheme='light']` and `[tuiTheme='dark']`. Taiga's `TUI_DARK_MODE` signal picks the theme — it follows the OS preference until `set()` pins a choice in localStorage, and `reset()` follows the OS again.

The tokens, the shell (`components/shell.ts`) and the `.g-table` design in `web/src/styles.scss` follow StartTunnel's. The header and aside stay dark in both themes. The Hanken Grotesk font is bundled in `web/src/assets/fonts/` under its OFL licence.

## Request flow

```
reverse proxy → start-equity (:3000)
                  ├─ /_api/* → Express routes
                  └─ /*      → web/dist/web/browser, index.html for client-side routes
```

## Build

The Dockerfile builds `engine/`, `web/` and `server/` on the build host's architecture, then assembles a `node:24-alpine` runtime image per target platform (amd64, arm64) holding the engine's `dist` and production `node_modules`, `server/build` with its production `node_modules`, and `web/dist/web/browser`. CI pushes it to `ghcr.io/start9labs/start-equity`: `:latest` from `master`, and `:<version>` from a `v<version>` tag. The runtime sets `DATA_DIR=/data`, a directory the `node` user owns.

In development the engine compiles to `dist/` under `tsc --watch`, the server runs its TypeScript directly (`node --watch src/index.ts`, so the code is limited to what Node's type stripping accepts — `erasableSyntaxOnly`), and `ng serve` proxies `/_api` to it.
