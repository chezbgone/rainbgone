# Repository Guidelines

These guidelines cover development and validation for the rainbgone repository.

## Project

rainbgone is a weather app with two runtimes: a Go HTTP backend (`server/`, started by `main.go`) and a SvelteKit frontend (`frontend/`). Read `@docs/architecture.md` before changing forecast, geocoding, map, config, Docker, or API behavior.

## Code Quality

- Before finishing a change, review the diff for duplicated logic, unclear ownership, and unnecessary complexity. Fix concrete issues in the feature you’re changing.
- Reuse existing patterns and helpers. Extract a component or module when it has a clear responsibility and makes the code easier to understand, change, or test.
- Preserve existing behavior outside the requested change. Check relevant edge cases and failure paths through the feature’s normal entry point.
- Run the narrowest relevant checks. Add a regression test when existing coverage misses a specific failure the change could introduce or reintroduce.

## Commands

Backend:
```sh
go run .
go test -race ./...
go vet ./...
```

Frontend:
```sh
cd frontend
npm run dev       # Vite dev server
npm run check     # TypeScript + Svelte type check
npm test          # Vitest regression suite (no live providers)
npm run test:watch
npm run lint      # Prettier format check
npm run format    # Apply Prettier formatting
npm run build
```

Full dev stack (both services):
```sh
docker compose -f compose.dev.yaml up --build
```

## Validation

Run the narrowest relevant check for the files changed:

- Frontend TypeScript/Svelte changes: `cd frontend && npm run check`
- Formatting-only frontend changes: `cd frontend && npm run lint`
- Docker/runtime changes: validate compose syntax or build the touched service

Backend tests use the standard library and fake HTTP transports; frontend tests use Vitest and Svelte Testing Library. No API keys or live services are needed. CI runs both suites on pushes and pull requests. If the user asks to skip validation, state that it was skipped.

## Configuration

The Go backend loads `.env` with `godotenv.Read()` when `server.Start()` runs — it will **panic** on startup if `.env` is missing or unreadable. Importing the package does not load secrets. Current keys: `PIRATE_WEATHER_KEY`.

The SvelteKit proxy uses `API_PROXY_TARGET` first, then `VITE_API_PROXY_TARGET`, and falls back to `http://localhost:8080` if both are unset.

`PUBLIC_LIBREWXR_BASE_URL` (read in the browser via `$env/dynamic/public`, default `https://api.librewxr.net`) sets the LibreWXR radar base URL — override it to use a self-hosted instance.

When adding, renaming, or removing a config key, update the code that reads it (`server/config.go` for backend keys) and `docs/architecture.md`. Update the Docker environment for affected services as needed.

## Secrets

Never print, quote, commit, or embed secrets from `.env` or provider-generated files (e.g., `style.json` may contain embedded MapTiler keys). If checking whether an env var is set, report only whether it is set — not its value.

## Frontend Code Style

Prettier is configured with non-default settings:
- Indentation: **tabs** (not spaces)
- Quotes: **single**
- Trailing commas: **none**
- Print width: **100**

TypeScript strict mode is enabled.

## API Routes

Register backend routes in `server/server.go`. When a proxied `/api/...` path or its public methods change, update the allowlist or method checks in `frontend/src/hooks.server.ts` as needed. Update affected frontend call sites and `docs/architecture.md` in the same change.

## Commits

Use `type: short description`. Body is optional — only include one if it adds meaningful context beyond the subject line. Types in use: `feat`, `fix`, `refactor`, `perf`, `build`, `docs`, `test`.

## Map and Tile Changes

The map feature lives in `frontend/src/lib/Map/`. `LazyMap.svelte` loads the **MapLibre GL JS** component as its placeholder approaches the viewport. The basemap is **OpenFreeMap vector tiles** (`tiles.openfreemap.org`, no API key), styled by `temp_base_style.json` / `precip_base_style.json` (Mapbox-GL style spec). `raster-overlay.ts` manages weather overlays as separate runtime raster sources and layers.

- **Layer selection and timeline.** The map defaults to Radar when `precipitationSoon` is true and Temperature otherwise. The dropdown in `MapControls.svelte` overrides that default. The shared timeline steps through available frames and shows the timestamp of the frame on the map.
- **Radar overlay.** `map-frames.ts` gets frame metadata from the configured **LibreWXR** API. The browser fetches radar tiles directly from the host returned in that metadata. Keep the CC-BY attribution.
- **Temperature overlay.** `/api/temperature-map` returns the **GeoMet** WMS tile URL template with the palette and interpolation settings. The browser fetches forecast metadata and tiles directly from GeoMet. Keep the Environment and Climate Change Canada attribution.
- **Interaction gating:** the map starts `pointer-events: none` and only goes interactive while its focusable parent is focused (`group-focus-within:pointer-events-auto`), so hovering doesn't hijack page scroll. Preserve this and the `onpointerdown` focus shim (iOS) if you restructure the markup.
- Do **not** put a Tailwind positioning utility (e.g. `absolute`) on MapLibre's container `<div>`. MapLibre adds a `maplibregl-map` class (`position: relative`) at equal specificity, which wins and collapses the canvas. Keep layout positioning on a parent wrapper and give MapLibre its own inner element.
- Do not commit provider-generated style files with embedded API keys (e.g. an exported MapTiler `style.json`).
