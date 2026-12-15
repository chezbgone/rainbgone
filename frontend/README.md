# sv

## Tests

Run `npm test` for the regression suite or `npm run test:watch` during development.
Vitest runs TypeScript tests in Node; component tests opt into jsdom with a file-level
environment comment and use Svelte Testing Library. Tests use fixtures and mocked
network calls, so no backend, API keys, or live providers are required.

On pushes and pull requests, CI runs `npm run lint` (Prettier), `npm test`,
`npm run check` (Svelte and TypeScript), and `npm run build` (production build).

Everything you need to build a Svelte project, powered by [`sv`](https://github.com/sveltejs/cli).

## Creating a project

If you're seeing this, you've probably already done this step. Congrats!

```bash
# create a new project in the current directory
npx sv create

# create a new project in my-app
npx sv create my-app
```

## Developing

Once you've created a project and installed dependencies with `npm install` (or `pnpm install` or `yarn`), start a development server:

```bash
npm run dev

# or start the server and open the app in a new browser tab
npm run dev -- --open
```

## Building

To create a production version of your app:

```bash
npm run build
```

You can preview the production build with `npm run preview`.

> To deploy your app, you may need to install an [adapter](https://svelte.dev/docs/kit/adapters) for your target environment.
