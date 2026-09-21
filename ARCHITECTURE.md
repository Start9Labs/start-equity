# Architecture

| Directory | What                                                                                                          |
| --------- | ------------------------------------------------------------------------------------------------------------- |
| `server/` | Express backend (TypeScript, Node 24). Serves the API under `/_api/*` and the built frontend everywhere else. |
| `web/`    | Angular + Taiga UI frontend.                                                                                  |

## Theme

Light and dark, from one token sheet: `web/src/theme.scss` overrides the `--tui-*` tokens under `:root, [tuiTheme='light']` and `[tuiTheme='dark']`. Taiga's `TUI_DARK_MODE` signal picks the theme — it follows the OS preference until `set()` pins a choice in localStorage, and `reset()` follows the OS again.

## Request flow

```
reverse proxy → start-equity (:3000)
                  ├─ /_api/* → Express routes
                  └─ /*      → web/dist/web/browser, index.html for client-side routes
```

## Build

The Dockerfile builds `web/` and `server/` on the build host's architecture, then assembles a `node:24-alpine` runtime image per target platform (amd64, arm64) holding `server/build`, its production `node_modules`, and `web/dist/web/browser`. CI pushes it to `ghcr.io/start9labs/start-equity`.

In development the server runs its TypeScript directly (`node --watch src/index.ts`, so the code is limited to what Node's type stripping accepts — `erasableSyntaxOnly`), and `ng serve` proxies `/_api` to it.
