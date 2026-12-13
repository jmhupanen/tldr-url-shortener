# Working on TLDR

## Project layout

- `app.mjs` configures Express, starts the MongoDB connection, and mounts the API, static files, and page routes in that order. Keep the catch-all `/:id` route after static files.
- `routes/shorten.mjs` handles link creation, URL normalization, duplicate lookup, and IP geolocation. Its router is mounted at `/api`.
- `routes/index.mjs` loads dotenv, parses shortcut configuration, serves the home page, and resolves redirects.
- `config/db.mjs` connects to MongoDB. `models/Url.mjs` defines the stored document.
- `index.html` contains the UI, styles, and browser JavaScript. Files in `public/` are served at the site root. There is no frontend build step.

## Making changes

Use ES modules with explicit `.mjs` extensions for local server imports. Follow the surrounding two-space indentation and single quotes in server code. Use npm and keep `package-lock.json` in sync with dependency changes.

Keep the browser and API in sync. The form posts `origUrl` and builds the short link from `location.origin` and the response's `id`. Preserve existing links when changing ID generation or the schema. Update the README when changing setup, environment variables, or API behavior.

Use the [local setup](README.md#run-locally) with a development database. Keep credentials and private shortcuts out of commits, examples, and Docker build contexts. The app reads `CUSTOM_KEYWORDS` from the environment. It does not load `custom-keywords.json`.

## Verification

Run `node --check path/to/file.mjs` for each changed server module. The repository has no lint script or automated test suite. `npm test` is a placeholder that exits with status 1.

For runtime changes, start `npm run dev` and wait for the database connection. Check the affected behavior and report what you verified.

1. Shorten `https://example.com` in the UI. Copy the link and verify it opens the destination.
2. Submit `https://example.com/` through the API and confirm the same ID comes back.
3. Post `{"origUrl":"invalid"}` directly to `/api/shorten` and expect HTTP 400. The browser validates input before sending it.
4. Verify an unused path redirects to `/`. Restart the server to clear the 10-minute redirect cache when retesting changed targets.
5. For shortcut changes, check both the empty configuration and a configured channel when a test key is available.

Creating a link writes to MongoDB and calls an external IP lookup service. Use public example URLs for manual checks. Pushes to `master` trigger a Fly.io deployment.
