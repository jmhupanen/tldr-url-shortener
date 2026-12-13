# TLDR URL shortener

TLDR turns a long URL into a five-character link such as `http://localhost:3333/aB3_x`. Paste a URL into the web page or call the API. Submitting the same normalized URL again returns the existing link.

The Express server stores links in MongoDB. Optional YouTube shortcuts let a named path point to a channel's latest video.

## Run locally

Use Node.js 24.2 or newer in the 24.x line (the Dockerfile default), npm, and a running MongoDB instance. From the repository root, install dependencies with `npm ci`.

Create a `.env` file in the repository root. This example uses a local MongoDB database and disables YouTube shortcuts.

```dotenv
MONGO_URI=mongodb://127.0.0.1:27017/tldr
CUSTOM_KEYWORDS='{"youtube":{"keywords":[]}}'
PORT=3333
```

- Set `MONGO_URI` to your own connection string if MongoDB runs elsewhere.
- Omit `CUSTOM_KEYWORDS` or leave it empty to disable shortcuts. When set, supply JSON with a `youtube.keywords` array.
- `PORT` defaults to `3333`.

Run `npm run dev` for automatic restarts or `npm start` to run once. Wait for `Connected to database`, then open [localhost:3333](http://localhost:3333). Paste a full URL including `https://`, shorten it, and open the resulting link.

## Development checks

Run `npm run lint` for Biome checks and `npm run format:check` to check formatting. Use `npm run format` to apply Prettier to the server, tests and web page.

## Tests

After `npm ci`, install the Playwright browser and run the integration suite.

```sh
npx playwright install chromium --only-shell
npm test
```

On Linux, add `--with-deps` to the install command if browser libraries are missing. The first run downloads a MongoDB binary. Set `MONGOMS_SYSTEM_BINARY` to a local `mongod` executable to reuse an installed binary.

The Node test runner starts a temporary MongoDB instance and local HTTP servers. It ignores the application's `.env` and uses a fake YouTube client. Chromium checks the clipboard, fallback selection, error recovery and the redirect returned when opening a short link. It stops at the redirect to avoid depending on the public destination.

## API

### Create or retrieve a link

Send `POST /api/shorten` with an `origUrl` field. The server accepts JSON and URL-encoded form data. Supply a string with an HTTP or HTTPS URL. Both the input and the normalized URL must fit within 2,048 characters (UTF-16 code units).

```sh
curl -X POST http://localhost:3333/api/shorten \
  -H 'Content-Type: application/json' \
  -d '{"origUrl":"https://example.com"}'
```

A successful request returns HTTP 200 with only the link ID and normalized URL, including for duplicate submissions.

```json
{
  "id": "aB3_x",
  "url": "https://example.com/"
}
```

Append `/<id>` to the server origin to get the short link. An invalid URL returns HTTP 400 with the JSON string `"Provided URL is invalid"`.

### Request limits

Each client can make 30 creation requests per minute, including invalid and duplicate submissions. Redirects (GET and HEAD) have a separate allowance of 300 requests per minute, including misses. Exceeding either limit returns HTTP 429 with a Retry-After header and the JSON string `"Too many requests"` for requests that accept a body. Counters live in memory per server process and reset on restart. IPv6 addresses share a limit within a /56 subnet.

### Follow a link

`GET /:id` redirects to the matching YouTube shortcut first, then checks stored links if no shortcut matches. Unknown IDs and shortcuts without a video redirect to `/`. Only successful destinations are cached, for up to 10 minutes per server process.

## YouTube shortcuts

To use `/latest`, replace the `CUSTOM_KEYWORDS` line in `.env` with the following configuration and supply a YouTube Data API v3 key and channel ID.

```dotenv
CUSTOM_KEYWORDS='{"youtube":{"keywords":[{"name":"latest","channelId":"YOUR_CHANNEL_ID"}]}}'
YOUTUBE_API_KEY=YOUR_API_KEY
```

Each entry requires non-empty strings for `name` and `channelId`. Invalid JSON or a malformed configuration stops startup before the server listens.

Restart the server after editing `.env`. Add more objects to the array for additional shortcuts. Choose names longer than five characters to avoid shadowing generated IDs.

## Storage and privacy

The server waits for MongoDB to build unique indexes on `id` and `url` across the entire collection before listening. The app normalizes URLs before storing them, retries ID collisions and returns the existing link when concurrent requests submit the same URL. New links store their creation date as a MongoDB date. Mongoose reads legacy millisecond strings as dates without rewriting them. If an index build finds duplicates, startup fails without deleting records.

Each GET redirect to a stored link increments its `clicks` counter, including cached redirects and automated requests. HEAD requests, unknown IDs and YouTube shortcuts do not count. A failed counter write is logged and the redirect still proceeds. Counts stay private.

The database stores full destination URLs. Anyone with a short link can see its destination. The app no longer logs submitted URLs or sends IPs to a geolocation service. Existing city data stays in MongoDB and is omitted from API responses. On Fly.io (`FLY_APP_NAME` set), Express trusts one proxy hop. Rate limits use the validated Fly-Client-IP header supplied by [Fly Proxy](https://fly.io/docs/networking/request-headers/). Keep the app behind Fly Proxy when this variable is set. Outside Fly or without a valid header, limits use the socket address.

## Deployment

`docker build -t tldr .` builds the Node 24 production image with `npm ci --omit=dev`. Supply configuration at runtime. The build context excludes `.env`, `.env.*` and `custom-keywords.json`.

The [GitHub Actions workflow](.github/workflows/fly.yml) runs tests and builds the image on pull requests and pushes to `master`. Only a passing push to `master` can start the Fly.io deployment. Set the repository secret `FLY_API_TOKEN` for the deploy step. Configure `MONGO_URI` and any shortcut credentials as Fly secrets. [fly.toml](fly.toml) sets `PORT` to `8080`.
