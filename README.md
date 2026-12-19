# TrendPilot Studio

A free, local-first marketing tool for small businesses. It helps you find what is trending, write honest posts from your real product facts, approve them before anything goes out, and turn clicks into customers with lead pages, QR codes and follow-up messages.

Available in English, French and Spanish.

## What it does

- Imports your products from your website, or you type them in.
- Writes post drafts from saved product facts, with claim and restriction checks. Every draft waits for your approval.
- Weekly routine: plans a week of posts in one tap.
- Calendar and reminders for scheduled posts.
- Lead pages with WhatsApp, call and payment buttons, QR codes and a leads inbox with ready-made follow-up messages.
- Link and traffic tracking that stores no cookies and no raw IP addresses.

## Run locally

Requires Node.js 22 or newer.

```
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

## Checks

```
npm run check      tests and type check
npm run scan       looks for pasted secrets (add --terms="word,another" to look for words)
npm run build      production build
npm run i18n:report  lists missing or untranslated phrases
```

These also run automatically on every push through GitHub Actions.

## Settings (environment variables)

| Name | Purpose |
| --- | --- |
| `GEMINI_API_KEY` | Needed for AI drafting. Without it the offline templates still work. |
| `RELAY_SYNC_SECRET` | The owner passphrase. Set it before sharing the web address. |
| `RELAY_SESSION_SECRET` | Keeps owner sign-ins valid after the server restarts. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Free hosted storage so leads and pages survive redeploys. |
| `TRENDPILOT_DATA_DIR` | Folder for local data. Use a persistent disk. |
| `APP_URL` | Public address of the deployed app. |
| `VITE_API_BASE_URL` | For the Android build: the address of the deployed web app. |
| `PORT` | Defaults to 3000 (8080 in the Docker image). |

## Deploy

The included `Dockerfile` works on any container host (for example Google Cloud Run, Render, Railway or Fly.io). Set the settings above on the host, and keep it to a single running instance so saved data is not overwritten.

## Android

```
VITE_API_BASE_URL=https://your-app-address npm run release
```

This runs the checks, builds the web app and copies it into the Android project. Open the `android` folder in Android Studio and use Build > Generate Signed Bundle for the final file. Never commit your signing key.

More notes are in `docs/`.
