# TLDR URL shortener

TLDR turns a long URL into a five-character link such as `http://localhost:3333/aB3_x`. Paste a URL into the web page or call the API. Submitting the same normalized URL again returns the existing link.

The Express server stores links in MongoDB. Optional YouTube shortcuts let a named path point to a channel's latest video.

## Run locally

Use Node.js 24 (the Dockerfile default), npm, and a running MongoDB instance. From the repository root, install dependencies with `npm ci`.

Create a `.env` file in the repository root. This example uses a local MongoDB database and disables YouTube shortcuts.

```dotenv
MONGO_URI=mongodb://127.0.0.1:27017/tldr
CUSTOM_KEYWORDS='{"youtube":{"keywords":[]}}'
PORT=3333
```

- Set `MONGO_URI` to your own connection string if MongoDB runs elsewhere.
- Keep `CUSTOM_KEYWORDS` even with no shortcuts. The server parses it at startup and reads `youtube.keywords` on redirects.
- `PORT` defaults to `3333`.

Run `npm run dev` for automatic restarts or `npm start` to run once. Wait for `Connected to database`, then open [localhost:3333](http://localhost:3333). Paste a full URL including `https://`, shorten it, and open the resulting link.

## API

### Create or retrieve a link

Send `POST /api/shorten` with an `origUrl` field. The server accepts JSON and URL-encoded form data.

```sh
curl -X POST http://localhost:3333/api/shorten \
  -H 'Content-Type: application/json' \
  -d '{"origUrl":"https://example.com"}'
```

A successful request returns HTTP 200 and the stored document. The relevant fields look like this.

```json
{
  "id": "aB3_x",
  "url": "https://example.com/"
}
```

Append `/<id>` to the server origin to get the short link. An invalid URL returns HTTP 400 with the JSON string `"Provided URL is invalid"`.

### Follow a link

`GET /:id` redirects to the matching YouTube shortcut first, then checks stored links if no shortcut matches. Unknown IDs redirect to `/`. Redirect responses can be cached for 10 minutes.

## YouTube shortcuts

To use `/latest`, replace the `CUSTOM_KEYWORDS` line in `.env` with the following configuration and supply a YouTube Data API v3 key and channel ID.

```dotenv
CUSTOM_KEYWORDS='{"youtube":{"keywords":[{"name":"latest","channelId":"YOUR_CHANNEL_ID"}]}}'
YOUTUBE_API_KEY=YOUR_API_KEY
```

Restart the server after editing `.env`. Add more objects to the array for additional shortcuts. Choose names longer than five characters to avoid shadowing generated IDs.

## Privacy and deployment

The server logs submitted URLs. For new links it sends the requester IP address to `ip-api.com` over HTTP and stores the returned city or `Unknown` in `origin`. The API returns that field with the link document.

Pushes to `master` trigger the [Fly.io deployment workflow](.github/workflows/fly.yml). It uses the GitHub secret `FLY_API_TOKEN`. Configure the app's environment variables on Fly.io, where [fly.toml](fly.toml) sets the port to `8080`.

Keep `.env` and `custom-keywords.json` out of Docker build contexts. Git ignores both files, but the current `.dockerignore` allows them and the Dockerfile copies the entire context.
