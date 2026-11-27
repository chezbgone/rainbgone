# Rainbgone

Rainbgone is a weather forecast app with a Go backend and a SvelteKit frontend.

## Run locally

You’ll need Docker with Compose and a [Pirate Weather API key](https://pirateweather.net/).

Add this line to `.env` at the repository root and replace the placeholder with your key.

```dotenv
PIRATE_WEATHER_KEY=your_key_here
```

Run the startup script from the same directory to start both services.

```bash
./docker-dev.sh
```

Open [http://localhost:5173](http://localhost:5173). The Go backend listens on port `8080`.
