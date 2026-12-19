# Security & deploy notes (TrendPilot Studio)

## Owner sign-in (new)
Every owner-only API (AI drafting, voice, importer, trend scans, image generation, link tracking,
lead pages, captured leads) now requires an owner sign-in. Public routes stay open:
`/l/:slug` pages, form submissions, `/r/:code` short links, `/t.js` and `/api/track`.

1. **Best:** set `RELAY_SYNC_SECRET` in your server secrets BEFORE sharing the URL. That value is your passphrase.
2. Otherwise the first person to open the app and set a passphrase owns the server, so do it immediately after deploy.
3. In the app, the first protected action opens the sign-in box. The session lives in memory only.

## Draft previews (new)
`?preview=1` no longer shows unpublished drafts to anyone. "Preview draft" now uses a 10-minute, single-page token.

## Data persistence: keep your leads safe (free, ~5 minutes)
AI Studio / Cloud Run erases the server's disk on every redeploy. To stop that:

1. Make a free account at upstash.com and create a **Redis** database (any region near you).
2. On its page, open the **REST API** section and copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
3. Paste both into AI Studio **Secrets** (same place as your Gemini key), then redeploy.
4. Open **Lead pages** in the app. A green banner means your data is backed up. Amber/red means it is not.

What gets protected: lead pages, captured leads, link analytics, and your owner passphrase.
Your products and campaigns live on your own device, not the server.

Good to know:
- Existing data on the server is copied up automatically the first time hosted storage is on.
- If Upstash is unreachable, nothing is lost: the local copy is still written and the banner turns amber.
- Free Upstash plans have a daily request limit. Analytics are batched (5 seconds) to stay well under it.
- Keep the service at **one instance** (max instances = 1). Two instances would each hold their own copy and overwrite each other.
- Still export your leads CSV now and then. A backup you control is always worth having.

## Tests
`npm test` runs the sign-in / preview-token tests (Node 22+, no extra packages).

## Android (.aab)
The Android app has no server of its own. Set `VITE_API_BASE_URL` to your deployed web server URL
before `npm run cap:sync`, and add that origin to `ALLOWED_SYNC_ORIGINS` if it differs from `APP_URL`.

## Languages
English, Spanish and French are built in (`src/i18n/strings.ts`). To add one, copy the `es` block,
translate the values (keep placeholders like `{done}` exactly as they are), add it to `STRINGS`, `LANGUAGES`
and the `Lang` type. `npm test` fails if a language is missing a key. Every screen is translated: the menu, welcome screen, getting-started guide, Home, My business & products, Product details,
Import from my website, What's trending, Create posts, Check & approve, What worked, Get customers (pages, leads inbox, QR
and follow-ups), the public lead page, the post schedule and the weekly routine.
Create posts and the weekly routine have a "Post language" choice that sets the language of drafts, including the AI agent's.
Only text the app calculates itself (for example the "best opportunity" tips) is still English.
Please have a native speaker review the Spanish and French before you promote them.

## New users start blank
New installs no longer come pre-filled with any business. They see a one-minute welcome screen. People who
already have saved data are not interrupted.

## Lead page tools (new)
- **Button types** (Lead pages > Add link): website link, WhatsApp chat, phone call, payment link.
  WhatsApp and call buttons need the phone number with country code (for example +1 204 555 0123).
  Payment buttons are simply links to a payment page you already have (PayPal.me, Stripe payment link, Ko-fi, etc.).
- **QR code** button on each page: download PNG or SVG, or print. "Count scans separately" adds
  utm_source=qr so scans show up on their own in your results.
- **Follow up** on each lead (Leads inbox): pick a message, language and send by email, WhatsApp or copy.
  It opens your own email or WhatsApp, so it costs nothing and needs no setup. The lead is marked Contacted
  when you send.
- Automatic emails sent by the server are not included yet. They need an email provider account.
- This update adds one package (qrcode). Run npm install once if AI Studio does not do it for you.

## Post schedule and reminders (new)
- Approval queue > Calendar tab now starts with "Today & coming up": overdue, today, next 7 days, and posts
  that are scheduled but not approved yet. Each post has Mark posted, Copy post and Change date.
- "Add to my phone calendar" downloads a calendar file (.ics). Open it once and the phone reminds you at the
  chosen time on each post day, even when the app is closed. Download it again after scheduling new posts.
- Pop-up reminders only appear while the app is open in the browser (they need the user to tap "Turn on pop-up reminders").
- "Mark posted" is remembered on that device only. It is not part of the exported backup.
- The Home screen shows a "Posts due" card that opens the calendar.

## Weekly routine (new)
- Home > Weekly routine > Plan my week. Pick 1 to 7 posts, see the plan (dates, platforms, products, formats),
  shuffle it if you like, then Create drafts.
- Drafts are written from your saved product facts with no AI and no cost. They go to the approval queue as
  "Pending review", already dated, so they appear in the Calendar tab. Nothing is posted until you approve it.
- Products marked "approved for marketing" are used first. Products with fewer drafts go first, and the same
  product never repeats a format in one week. Days that already have a post are avoided.
- "Polish with AI" is optional. It uses one AI request per draft, and stops at the first error so credits are
  not wasted. Drafts that were not polished keep the plain version.
- Claim checks and your product's restricted phrases run on every draft, and any warning shows in the queue.
- Posts can be written in English, Spanish or French, whatever your customers read.

## Release scripts (new, free to run, no AI needed)
- `npm run check`: runs every test and the type check.
- `npm run scan -- --terms="your business name,your website"`: searches the whole project for those words and
  for accidentally pasted passwords or API keys. Run it before every release. The words are never stored in the
  project, you type them each time (or set FORBIDDEN_TERMS).
- `npm run release`: runs check, scan, the production build, and copies the build into the Android project.
  It needs your web address first: `VITE_API_BASE_URL=https://your-app-address npm run release`.
  Add `-- --web-only` to skip the Android step. It stops at the first problem and tells you what failed.
  Signing the .aab itself is still done in Android Studio (Build > Generate Signed Bundle).
- `npm run i18n:report`: lists any phrase missing from, or still identical to English in, Spanish and French.
