# Architecture

rainbgone is a weather forecast app with a Go HTTP backend and a SvelteKit frontend. The backend handles weather and geocoding provider calls, reached via an `/api` proxy; the frontend also calls some providers directly from the browser (e.g. the LibreWXR radar overlay).

## Runtime Layout

```text
.
├── main.go                  # Starts the Go backend
├── server/                  # Backend routes, provider calls, cache, config
├── frontend/                # SvelteKit app
├── Dockerfile               # Backend development image
├── frontend/Dockerfile      # Frontend development image
└── compose.dev.yaml         # Local two-service development stack
```

## Backend

`main.go` calls `server.Start()`. `server.Start()` binds the backend to port `8080` and serves the mux from `server.NewMux()`.

Current backend routes are registered in `server/server.go`:

| Route | Handler | Purpose |
| --- | --- | --- |
| `/geocode` | `GeocodeHandler` | Convert an address into one geocoded result. |
| `/forecast` | `ForecastHandler` | Fetch forecast data and attach a reverse-geocoded formatted address. |
| `/temperature-map` | `temperatureMapHandler` | Return the GeoMet temperature tile URL template as JSON (`tileUrl`). |
| `/temperature-map/labels` | `temperatureLabelsHandler` | Return GeoMet city temperatures in Celsius for a particular model run and forecast hour. |

The backend uses the standard library `net/http` package. All four routes accept GET and HEAD and return 405 for other methods. The server allows 5 seconds for request headers, 10 seconds for the entire request read, 30 seconds for writes including handler time, and 60 seconds between requests on an idle connection.

## Configuration

`server/config.go` loads `.env` with `godotenv.Read()` when `server.Start()` runs. Importing the package for tests does not read configuration. Startup fails if the file is unreadable or if `PIRATE_WEATHER_KEY` is missing or blank after trimming whitespace.

Current backend config fields:

| Env var | Used by | Purpose |
| --- | --- | --- |
| `PIRATE_WEATHER_KEY` | `server/forecast.go` | Pirate Weather API key. |

The frontend proxy target is configured separately:

| Env var | Used by | Purpose |
| --- | --- | --- |
| `API_PROXY_TARGET` | `frontend/src/hooks.server.ts` | Runtime SvelteKit server proxy target. |
| `VITE_API_PROXY_TARGET` | `frontend/src/hooks.server.ts` | Fallback proxy target when `API_PROXY_TARGET` is unset. |
| `PUBLIC_LIBREWXR_BASE_URL` | `frontend/src/lib/Map/Map.svelte` | LibreWXR radar base URL. Public (`$env/dynamic/public`), read in the browser. Defaults to `https://api.librewxr.net`. Override to use a self-hosted instance. |

Both frontend proxy variables default to `http://localhost:8080`.

## Forecast Flow

The main forecast page is `frontend/src/routes/[lat=number],[lng=number]/+page.server.ts`.

1. The page receives `lat` and `lng` route params.
2. The SvelteKit server load uses `frontend/src/lib/Forecast/load-forecast.server.ts` to fetch `/api/forecast?lat=...&lng=...` and pass the address to the layout as `formattedAddress`.
3. `frontend/src/hooks.server.ts` proxies `/api/forecast` to the Go backend `/forecast`.
4. `ForecastHandler` requires finite `lat` and `lng` values within inclusive ranges of −90 to 90 and −180 to 180 respectively. Invalid coordinates return 400 before any provider calls.
5. `ForecastHandler` starts the Pirate Weather forecast and Nominatim reverse geocode concurrently. The best-effort Time Machine backfill starts as soon as the forecast provides the location's timezone, even if reverse geocoding is still pending. A failed forecast cancels its reverse lookup.
6. Before caching a successful Pirate Weather response, the backend checks the timezone, current conditions, block summaries, timestamps, and data used to draw the forecast. Hourly and daily series must contain entries. The minute series may be empty. Optional measurements such as wind speed, visibility, and humidity may be absent or null. The overview and detail readouts show `N/A` for unavailable values. Upstream HTTP errors or malformed payloads return a generic `502` and are retried on the next request.
7. The reverse geocode result is added as `formatted_address`. If reverse geocoding fails or returns no address, the forecast is still served with latitude and longitude as the label.
8. The backend builds `hourlyFromMidnight` by prepending the contiguous run of Time Machine hours immediately before the regular forecast. It walks backward from the first forecast timestamp in 3,600-second steps, stopping at the first gap. This keeps chart positions and the scrubber aligned across missing hours and daylight-saving changes. If the preceding hour is unavailable, the timeline starts at the current forecast hour. The original `hourly` series stays intact for radar selection and the next 24 hours strip.
9. The merged JSON response is returned to the frontend.

The backend rejects Pirate Weather responses over 4 MiB before parsing or caching. An oversized forecast returns 502. Oversized Time Machine data is skipped.

Both responses are cached for one minute by coordinates. The Time Machine key also includes the requested local midnight as a Unix timestamp so yesterday’s history cannot be reused after midnight. Malformed historical rows are skipped and the response is left uncached for retry.

The overview and details loaders return a load timestamp. When the tab becomes visible, the layout reloads the active forecast page if its data is at least one minute old. Repeated visibility changes share an in-flight refresh. Other pages and pending navigations skip the refresh. If coordinates stay the same, the map keeps its camera and remains mounted.

The forecast response also carries the provider's `timezone` string. The frontend formats every displayed time and computes local date keys against this zone (`frontend/src/lib/common/time.ts`, via `Intl.DateTimeFormat({ timeZone })`), not the browser's, so displayed clock times and day boundaries reflect the forecast location.

The overview shows the forecast's Pirate Weather alerts between the current measurements and temperature. Opening a headline reveals the provider's description and an official link when available. Expiration is checked at load, at the next expiration, and immediately on return to a visible tab in case the browser suspended timers. The overview refresh also picks up new and changed alerts. Pirate Weather uses `-999` for alerts without a known expiration.

Both the main page's daily rows and the details loader use `frontend/src/lib/common/hourly.ts` to select entries by local calendar date and append a closing hourly tick. This keeps rows aligned when morning backfill is missing and on 23- or 25-hour daylight-saving days.

The daily temperature bars put both labels at the center when the forecast has a single temperature. The next-hour precipitation chart describes the peak rate and timing for screen readers. Its canvas uses rounded backing dimensions at the device pixel ratio. Animation pauses outside the viewport and in hidden tabs. Reduced motion keeps the plot static while forecast updates still redraw it.

## Geocoding Flow

Address routes are handled by `frontend/src/routes/[address]/+page.server.ts`.

1. The page receives an address route param.
2. The SvelteKit server load fetches `/api/geocode?address=...`.
3. `frontend/src/hooks.server.ts` proxies `/api/geocode` to the Go backend `/geocode`.
4. `GeocodeHandler` calls Nominatim search and returns the first result.
5. The frontend redirects to `/{lat},{lng}` with HTTP 303. A blank address returns 400, an empty result list returns 404, and a provider failure or invalid response returns 502. The address route shows search guidance in the shared layout on failure.

The backend rejects Nominatim responses over 256 KiB before parsing or caching. Oversized searches return 502 and oversized reverse lookups use the coordinate fallback.

Reverse geocoding happens inside the forecast route so coordinate-based pages can still show a formatted location. It is best-effort: outages, locations without a result, and empty addresses fall back to a coordinate label without blocking weather data. Successful searches are cached by trimmed address and reverse lookups by latitude and longitude for 24 hours. Empty search results and provider failures are retried on the next request.

Search and reverse cache misses share one process-wide Nominatim limit of one request start per second. The five-second geocoding deadline includes time spent waiting for a slot. The client rejects redirects so they cannot bypass the limit.

## Details Page Flow

Daily details live under `frontend/src/routes/details/[lat=number],[lng=number]/[date]/`.

The server load (`frontend/src/routes/details/[lat=number],[lng=number]/[date]/+page.server.ts`) fetches the same `/api/forecast` response as the main forecast page, finds the requested daily forecast by local date, and selects that day's hourly entries from `hourlyFromMidnight` by filtering on local calendar date (`formatDateKey(h.time, timezone) === date`) rather than slicing by fixed index math — the Time Machine backfill is best-effort (see Forecast Flow), so a degraded/failing backfill can leave the series short or starting later than midnight, and date-filtering lets each day render whatever hours it actually has instead of every day sliding off its boundary in lockstep. The boundary is then closed with the real next hour when the series has one, or a synthesized `last.time + 3600` entry otherwise (giving `Stripes` the closing tick it needs to draw the day's last hour). The load also returns previous/next detail links when adjacent days exist.

The overview and detail routes use the same forecast loader and expose `formattedAddress` to the root layout. The overview passes the route coordinates directly to the forecast component. The layout uses an empty search field when page data has no address.

The details scrubber supports dragging, touch taps and keyboard selection. Arrow keys select adjacent hourly ticks, and Home and End select the first and last ticks. Keyboard selection scrolls the marker into view. The slider announces the forecast location's local time and zone. Its sibling charts describe the available range of each series, including apparent temperature. Keyboard changes and reduced-motion pointer changes bypass the spring animation.

## Map Flow

The map feature lives in `frontend/src/lib/Map/`. `Map.svelte` owns the active layer and selected and displayed frames. `MapControls.svelte` renders the layer dropdown and timeline. `map-frames.ts` loads provider metadata and `raster-overlay.ts` stages raster sources, handles their readiness and cleanup, and applies basemap changes. `temperature-cities.ts` selects city labels, caches their values in the browser, and renders them in MapLibre.

Current map behavior:

1. `LazyMap.svelte` renders a map-sized placeholder during SSR. In the browser, an `IntersectionObserver` starts the dynamic import of `Map.svelte` when the placeholder is visible or within 300 px above or below the viewport. Browsers without observer support start the import on mount. Once loaded, the map stays mounted when scrolled out of view, preserving the camera, layer and timeline.
2. MapLibre GL JS initializes a map from one of two Mapbox-GL style-spec documents in the map directory, `temp_base_style.json` and `precip_base_style.json`.
3. Each style draws the basemap from **OpenFreeMap** vector tiles (`tiles.openfreemap.org/planet`, no API key) — water, roads, borders, and place data for city labels. There is no raster background layer.
4. `Forecast.svelte` derives `precipitationSoon` from the next 12 hours of forecast data. It defaults the map to Radar when true and Temperature otherwise. The layer dropdown overrides that choice while the map component is mounted. Switching cancels any pending overlay request and stages the selected overlay in the same MapLibre instance. Once its tiles are ready, a style diff applies the selected basemap and keeps the staged tiles and camera. If a switch fails, the dropdown and timeline return to the layer still on the map.
5. In Radar mode, `map-frames.ts` fetches observed and forecast radar frames from `{PUBLIC_LIBREWXR_BASE_URL}/public/weather-maps.json` (default `https://api.librewxr.net`). The map starts on the latest observation and renders selected frames in the Dark Sky color scheme. The metadata gives the browser the tile host, including when a self-hosted instance is configured.
6. In Temperature mode, `map-frames.ts` fetches `/api/temperature-map` for a **GeoMet** WMS URL template and gets the layer's forecast times from GeoMet's WMS capabilities. The timeline starts at GeoMet's default time and includes available times through the following 24 hours. Tile requests set `TIME` for the selected frame and `DIM_REFERENCE_TIME` for the model run. MapLibre fills in the Web Mercator bounds and requests interpolated 256 px PNG tiles directly from GeoMet. The URL includes a custom `SLD_BODY` palette. GeoMet assigns one color per temperature interval after spatial interpolation. The palette uses 0.5 °C steps from 5 °C through 35 °C, where its colors change fastest, with coarser steps elsewhere. The runtime raster layer sits below the basemap outlines and requests imagery through source zoom 10 to reduce pixelation when zooming in. The model has a 15 km grid.
7. Previous and next buttons step through each layer's available frames. The center readout shows the displayed frame's time in the forecast location's time zone. While tiles load or if a frame fails, the map keeps showing the previous frame and its timestamp. Each metadata request has a five-second deadline. Temperature uses the default tiles from the backend template if the GeoMet capabilities request fails or times out. The basemap remains available when a weather overlay cannot load.
8. The Temperature map draws city names directly from ranked OpenFreeMap city points. Zoom determines which ranks qualify, and MapLibre uses rank to resolve overlapping labels. After the viewport settles, the browser looks up temperatures for the city names rendered in view. It caches values by OpenFreeMap city ID, model run, and forecast hour for the life of the map, so slight changes in tile coordinates across zoom levels can reuse the same reading. When a tile provides no ID, the browser keys the lookup by coordinates. Cache misses are sent in batches of up to 12 points to `GET /api/temperature-map/labels` with RFC 3339 `run` and `time` parameters and repeated `point=lat,lng` parameters. The backend returns a `celsius` array in request order, using `null` for unavailable values. The map converts available values to rounded Fahrenheit for the displayed frame. While values are missing or the fallback tiles have no pinned forecast time, the city names remain visible.

The map is **non-interactive until clicked**: the container starts `pointer-events: none` (wheel/touch pass through to the page), and a focusable parent (`group`, `tabindex="-1"`, with an `onpointerdown` focus shim for iOS) flips it to `auto` via `group-focus-within` while focused. Clicking out reverts it.

> Map container note: MapLibre adds a `maplibregl-map` class (`position: relative`) to its container element. Do not also put a Tailwind `absolute`/positioning utility on that same element — the classes have equal specificity and MapLibre's wins, collapsing the canvas. Keep layout positioning on a parent wrapper and give MapLibre its own inner `<div>` (see `Map.svelte`).

## External Services

| Service | Code | Notes |
| --- | --- | --- |
| Pirate Weather | `server/forecast.go` | Forecast source. Uses `extend=hourly`. Also calls the Time Machine endpoint (`timemachine.pirateweather.net`) to backfill today's elapsed hours for `hourlyFromMidnight`. Both use `PIRATE_WEATHER_KEY`. |
| Nominatim | `server/geocode.go` | Search and reverse geocoding. Sets `User-Agent: rainbgone/1.0`. |
| OpenFreeMap | map style JSON files | Vector basemap tiles + glyphs (roads, borders, water, city labels). No API key required. |
| LibreWXR | `frontend/src/lib/Map/map-frames.ts` | Radar overlay (RainViewer-compatible). Public `api.librewxr.net`, no API key, CC-BY (attribution required). Loaded when Radar is selected. |
| MSC GeoMet | `server/temperature_map.go`, `server/temperature_labels.go`, `frontend/src/lib/Map/map-frames.ts` | Global 2 m air temperature from ECCC's GDPS model. Browser requests forecast metadata and tiles directly from `geo.meteo.gc.ca`. The server samples city points with WMS GetFeatureInfo, validates both returned times, and shares concurrent lookups. The layer links to the [ECCC attribution licence](https://eccc-msc.github.io/open-data/licence/readme_en/). |

## Caching

All caches use `server/cache.go`. For forecast, Time Machine, and both geocoding endpoints, concurrent misses for the same key share one provider call. Each handler stops waiting when its request is canceled. The last caller to leave cancels outstanding work. Each Pirate Weather call has a ten-second deadline and each Nominatim call has a five-second deadline, measured from the first miss.

| Cache | Key | TTL |
| --- | --- | --- |
| Forecast | `lat,lng` | 1 minute |
| Time Machine | `lat,lng,localMidnightUnix` | 1 minute |
| Forward geocode | trimmed address | 24 hours |
| Reverse geocode | `lat,lng` | 24 hours |
| Temperature city samples | city coordinates, model run, forecast hour | 24 hours |

Caches default to a 256-entry limit. The temperature sample cache allows up to 2,048 entries. Each cache is also capped at 16 MiB of keys and response bodies. Reads remove expired entries; writes prune expired entries and evict the earliest-expiring entries until both limits fit. Entries exceeding the cache budget are skipped. Provider response limits apply before caching. Memory remains bounded even when expired locations are never requested again. The cache is in memory only. It is not shared across processes or persisted across restarts.

## Tests

Run `go test -race ./...` and `go vet ./...` from the repository root. Backend tests replace provider HTTP transports with controlled responses and dummy configuration; they never need `.env` or live API access. `.github/workflows/test.yml` runs these checks on pushes and pull requests.

From `frontend/`, run `npm test` (or `npm run test:watch`). Vitest defaults to Node. Svelte component tests use jsdom and Svelte Testing Library. The map provider tests use jsdom for XML parsing and call the loaders directly. Raster lifecycle tests exercise the layer operations without mounting the toolbar. Network calls are mocked. CI also runs `npm run lint` (Prettier), `npm run check`, and `npm run build`.

Weather provider URLs contain an API key. Network failures are converted to safe errors before they can reach logs, and forecast failures return generic public errors.

## Frontend Routes

| Route | File | Purpose |
| --- | --- | --- |
| `/` | `frontend/src/routes/+page.server.ts` | Redirects to Seattle coordinates. |
| `/about` | `frontend/src/routes/about/+page.svelte` | Search tips and weather data sources. |
| `/{address}` | `frontend/src/routes/[address]/+page.server.ts` | Geocodes an address and redirects to coordinates. |
| `/{lat},{lng}` | `frontend/src/routes/[lat=number],[lng=number]/` | Main forecast page. |
| `/details/{lat},{lng}/{date}` | `frontend/src/routes/details/[lat=number],[lng=number]/[date]/` | Daily forecast detail page. |

## API Proxy

The frontend uses `/api/...` for backend calls.

`frontend/src/hooks.server.ts` handles the proxy in both Vite development and the production SvelteKit server. The allowlist is `/api/forecast`, `/api/geocode`, `/api/temperature-map`, and `/api/temperature-map/labels`, using GET or HEAD. Unknown API paths return 404 and unsupported methods return 405. The handler assigns the path and query to the configured backend URL without permitting a path to replace its origin, forwards only the Accept header, and does not follow redirects. Connection failures return a generic 502.

The handler strips the `/api` prefix before forwarding to the Go backend. For example:

```text
/api/forecast?lat=47.6062&lng=-122.3321
```

forwards to:

```text
http://localhost:8080/forecast?lat=47.6062&lng=-122.3321
```

## Docker

Run `./docker-dev.sh` from the repository root to start both services with `compose.dev.yaml`.

- The backend image provides the Go toolchain and downloaded modules. On each
  start, `go run .` compiles the source mounted at `/src` and starts the backend
  on port `8080`. Restart the backend to pick up Go source changes.
- The frontend runs `npm ci` on each start to keep the `frontend-node-modules`
  volume in sync with the lockfile. Vite serves the app on port `5173` and the
  SvelteKit proxy forwards API requests to `http://backend:8080`.

The personal deployment at `rainbgone.chezbg.one` is configured in the
[chezbg-one deployment repo](https://github.com/chezbgone/chezbg-one). It builds
from a source commit and provides the backend `.env` and frontend settings at
runtime. For other hosts, build the Go binary with `go build .` and build the
frontend with `npm ci` and `npm run build` in `frontend/`. Run `node build`
with the production dependencies installed, and set `API_PROXY_TARGET` to
the Go server URL.

## Change Guidance

When changing backend API routes:

1. Update `server/server.go`.
2. Update affected frontend `/api/...` call sites.
3. Update `frontend/src/hooks.server.ts` only if the proxy contract changes.
4. Update this document.

When changing map layers:

1. Keep base geography/background tiles and weather overlays separate in the mental model and in route naming.
2. Verify provider tile URLs and zoom bounds before hard-coding layer IDs.
3. Confirm temperature and precipitation background variants both still render base geography.
4. Do not commit provider-generated style files that contain embedded API keys.
5. Render future weather observations, forecasts, radar, precipitation, or temperature data as a separate overlay above the background tiles.

When changing config:

1. Update `server/config.go` or frontend env usage.
2. Update Docker compose environment where needed.
3. Update `AGENTS.md` and this document.
