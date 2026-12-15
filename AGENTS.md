# Repository Guidelines

These guidelines cover development and validation for the rainbgone repository.

## Project

rainbgone is a weather app with two runtimes: a Go HTTP backend (`server/`, started by `main.go`) and a SvelteKit frontend (`frontend/`). Read [the architecture guide](docs/architecture.md) before changing forecast, geocoding, map, config, Docker, or API behavior.

## Code Quality

- Before finishing a change, review the diff for duplicated logic, unclear ownership, and unnecessary complexity. Fix concrete issues in the feature you’re changing.
- Reuse existing patterns and helpers. Extract a component or module when it has a clear responsibility and makes the code easier to understand, change, or test.
- Preserve existing behavior outside the requested change. Check relevant edge cases and failure paths through the feature’s normal entry point.

## Commands

- Start the backend from the repository root with `go run .`.
- Start the frontend with `cd frontend && npm run dev`. From `frontend/`, use `npm run test:watch` for watch mode and `npm run format` to apply Prettier.
- Start both services with `docker compose -f compose.dev.yaml up --build`.

## Validation

For behavior changes, run the affected tests and add a regression test for any uncovered failure. Both suites run without API keys or live providers. If the user asks to skip validation, say which checks were skipped.

- **Backend** — Run `go test -race ./...` and `go vet ./...` from the repository root.
- **Frontend** — From `frontend/`, run `npm run check` for TypeScript or Svelte changes. For behavior changes, run `npm test -- <test-file>` for the affected tests or `npm test` for the full suite. Use `npm run lint` for formatting-only changes and `npm run build` for build changes.
- **Docker** — Validate the development stack with `docker compose -f compose.dev.yaml config --quiet` or build the affected service.

## Configuration

The Go backend loads `.env` with `godotenv.Read()` when `server.Start()` runs — startup panics if the file is missing or unreadable or if `PIRATE_WEATHER_KEY` is missing or blank. Importing the package does not load secrets.

The SvelteKit proxy uses `API_PROXY_TARGET` first, then `VITE_API_PROXY_TARGET`, and falls back to `http://localhost:8080` if both are unset.

`PUBLIC_LIBREWXR_BASE_URL` (read in the browser via `$env/dynamic/public`, default `https://api.librewxr.net`) sets the LibreWXR radar base URL — override it to use a self-hosted instance.

When adding, renaming, or removing a config key, update the code that reads it (`server/config.go` for backend keys) and `docs/architecture.md`. Update the Docker environment for affected services as needed.

## Secrets

Never print, quote, commit, or embed secrets from `.env` or provider-generated files (e.g., `style.json` may contain embedded MapTiler keys). If checking whether an env var is set, report only whether it is set — not its value.

## Frontend Code Style

Follow [the frontend Prettier configuration](frontend/.prettierrc). TypeScript strict mode is enabled.

## API Routes

Register backend routes in `server/server.go`. When a proxied `/api/...` path or its public methods change, update the allowlist or method checks in `frontend/src/hooks.server.ts` as needed. Update affected frontend call sites and `docs/architecture.md` in the same change.

## Commits

Use `type: short description`. Body is optional — only include one if it adds meaningful context beyond the subject line. Types in use: `feat`, `fix`, `refactor`, `perf`, `build`, `docs`, `test`.

## Map and Tile Changes

Read [Map Flow](docs/architecture.md#map-flow) for loading, layer selection, playback, and provider behavior in `frontend/src/lib/Map/`.

- Preserve the LibreWXR CC-BY and Environment and Climate Change Canada attributions.
- Keep pointer events disabled until the focusable parent has focus within it. Preserve the `onpointerdown` focus shim for iOS so the map does not intercept page scrolling on hover.
- Position the wrapper and give MapLibre its own inner element. A Tailwind positioning utility such as `absolute` on the map container can conflict with MapLibre's `position: relative` and collapse the canvas.
