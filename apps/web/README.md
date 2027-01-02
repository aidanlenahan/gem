# GEM web app

The React app and PWA for [GEM](../../README.md). Setup is in the main README.

| Path | Contents |
|---|---|
| `src/pages/` | One file per route, with larger pages split into folders |
| `src/components/` | Shared UI |
| `src/hooks/` | Data fetching (TanStack Query), chat and device hooks |
| `src/stores/` | Zustand stores |
| `src/lib/` | API client, socket, push and other helpers |
| `src/sw.ts` | Service worker |
| `e2e/` | Playwright tests (`e2e/staging/` runs against staging) |

```sh
npm run dev        # dev server on :5173
npm run test       # unit tests
npm run test:e2e   # Playwright tests
```
