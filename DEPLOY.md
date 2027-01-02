# How OneMeet is hosted

## What runs where

| Part | Where | Plan | Address |
|---|---|---|---|
| Website, search, invite previews | Vercel, project `jamroom` | Hobby (free) | [sumit-labs.me](https://sumit-labs.me) |
| Live server: rooms, sync, chat | Render, service `jamroom-live`, Singapore | Free | jamroom-live.onrender.com |
| Room storage | Render Key Value, `jamroom-rooms` | Free | only inside Render |
| Accounts, chats, history | Supabase, project `humtaal`, Mumbai | Free | [supabase/README.md](supabase/README.md) |
| Domain | Namecheap | already yours | |

Why two hosts: the website opens instantly from Vercel, but Vercel ends every live connection after 5 minutes on its free plan. Render keeps them open.

## What it costs: nothing

None of these accounts has a paid plan, and nothing here needs a card. Don't add one to Render: without a card it can't charge you, it only pauses. The limits to know:

- **The live server sleeps** after 15 minutes without anyone. It then takes up to a minute to wake (18 seconds when we tried it), and now and then a few minutes, during which it answers with errors. Nobody waits in silence: a song plays already, the site says that the room is opening, and then it opens around that song. While people are listening it stays awake.
- **Rooms can be forgotten.** Free storage is [25 MB, in memory only](https://render.com/docs/key-value). If Render restarts it, old rooms are gone, and rooms in use come back from people's phones. When it's full, the rooms nobody has used for longest go first, and nobody in a room notices.
- **5 GB of traffic a month** on Render. Music doesn't count, because phones fetch it straight from Audius and the stations. Only songs from people's own phones that can't travel directly go through the server, and `RELAY_MB_PER_DAY` caps those at 120 MB a day.
- **The database pauses after a week without use.** Supabase sends an email first, and nothing is lost: open the project and press Resume. It holds 500 MB, [counted over all projects of the organization together](https://supabase.com/docs/guides/platform/database-size): in our test a million messages with their songs took 350. The admin page shows how much is used.
- **Nobody makes backups** on the free plan. See "Backups" in [supabase/README.md](supabase/README.md).
- **Vercel Hobby** is for personal, non-commercial sites.

## Update the site

The live server follows the branch `jamroom-v4`; the website follows `main`. So send a change to both:

```bash
npm run check
git add -A
git commit -m "What changed"
git push origin HEAD:jamroom-v4 HEAD:main
```

On Vercel, project `jamroom`, Deployments, the push to `main` starts one marked **Production**. If there's ever only a **Preview**, [promote it](https://vercel.com/docs/deployments/promote-preview-to-production).

Both update in about a minute without anyone being thrown out: phones keep playing and reconnect. GitHub runs all the tests at the same time (Actions tab), and again every Monday, because security holes in the packages we use become known all the time. To check the real site afterwards, open Actions, **Live site**, **Run workflow**: it visits the site in a real browser, joins with a friend, locks the phone and plays the radio. It makes throwaway accounts for that (`test.asha.482913`), and they delete themselves at the end.

**The Android app has the update at once,** because it shows the site. People only need a new app when something in `android/` changed ([android/README.md](android/README.md)).

**After the first deploy, and whenever you move to another host:** check that visitors can be told apart. The limits (searches, sign-ups, connections) count people by internet address, so nobody may be able to make one up. **Live site** looks at that too. By hand, this asks with a made-up address:

```bash
curl -s -H 'X-Forwarded-For: 192.0.2.1' https://jamroom-live.onrender.com/readyz
```

The answer must say `"fooled":false`. If it says `true`, or `"from":"connection"` on a host that isn't your own machine, set `CLIENT_IP_HEADER` to the header your host writes the address in. The sign-up function has the same check:

```bash
curl -s -H 'X-Forwarded-For: 192.0.2.1' -H 'content-type: application/json' -d '{"action":"address"}' https://YOUR-PROJECT.supabase.co/functions/v1/account
```

## Undo an update

- **Website:** Vercel, project `jamroom`, Deployments, the last good one, **Instant Rollback**.
- **Live server:** Render, `jamroom-live`, Events, the last good deploy, **Rollback**.

## Who notices when it's down

GitHub looks every three hours whether the website, the live server, the room storage and the database all answer, and whether both sides run the same version (Actions, **Is it up**). If something is wrong for four minutes, it opens an [issue](https://github.com/sumitsharmark92/Jam/issues) that says what, and assigns it to you, so GitHub sends you an email. Another one comes when all is well again. This costs nothing.

It starts by itself once this code is on `main`. GitHub [switches such checks off after 60 days without a change in the repository](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows). Then press **Enable workflow** on that page.

## If something looks wrong

The owner's page (your light in the corner, your name, then Admin, Numbers; only with `SIGN_IN=on`) says under "The live server" what's wrong in words. If that page doesn't open either:

1. [sumit-labs.me/readyz](https://sumit-labs.me/readyz) says whether the website reaches the live server. "May be asleep" is normal after a quiet spell; try again in a minute.
2. [sumit-labs.me/api/sources](https://sumit-labs.me/api/sources) says whether songs and radio stations answer.
3. Logs: Vercel, project, Logs. Render, `jamroom-live`, Logs. They never contain names, messages or room codes.

The list to go through before and after an update, and the one firewall rule to set at Vercel, are in [SECURITY.md](SECURITY.md).

## Settings

Set them on the host that needs them, then redeploy. Every setting is explained in `.env.example`.

| Setting | On | For |
|---|---|---|
| `LIVE_URL` | Vercel | where the live server is |
| `SITE_URL` | Render | which websites may use the live server. Add new addresses here, or their visitors can't connect |
| `REDIS_URL` | Render | the room storage |
| `SESSION_SECRET` | Render | signs people's passes and seals links to planned parties. Already set. If it changes, party links sent before stop working |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | both | letters and reports to the owner, and deleting old accounts. Both are public by design |
| `SIGN_IN` | both | `on` brings accounts and saved history back. Without it everyone's a guest with a name |
| `SUPABASE_RECORD_KEY` | Render only | lets the live server save chats and songs. A secret: the database keeps only its hash |
| `SITE_OWNER`, `SITE_CONTACT` | Vercel | who runs the site, on the privacy and terms pages |
| `YOUTUBE_API_KEY` | both | YouTube in the search and under *Swap*, and reels by topic (free, from Google Cloud). Pasted links work without it |
| `SITE_ORIGIN` | the website, only elsewhere than Vercel | the site's address, for link previews, `robots.txt` and `sitemap.xml`. Vercel knows it by itself |
| `SPOTIFY_CLIENT_ID` | Vercel only | “Connect Spotify” when bringing playlists. Public; the client secret isn't needed. Spotify lets only the app's owner and five people they add use it. The redirect URI at Spotify is the site's address with `/spotify` |
| `PUSH_PUBLIC_KEY`, `PUSH_PRIVATE_KEY` | Render only | *Call them back*: notifications that bring people into a room. Make the pair once with `node server/push-keys.js`; a new pair means everybody has to turn calls on again |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Vercel | voice and screen sharing on strict networks, the Android app included |
| `TURN_SECRET` | Vercel | instead of the username and credential: everyone gets a relay password that ends after a day |
| `ANDROID_APP_URL` | Vercel | where people get the Android app. Without it the site doesn't offer it (see [android/README.md](android/README.md)) |

**YouTube in the search** needs one free key that only you can make, step by step: [console.cloud.google.com](https://console.cloud.google.com), new project, enable **YouTube Data API v3**, Credentials, Create API key, restrict it to that API. Add it as `YOUTUBE_API_KEY` on Vercel (the search) and on Render (reels and autoplay). The free allowance is about 100 searches a day for the whole site. So answers are kept for a week for everybody, nobody gets more than a quarter of the searches, and autoplay leaves half. When they're used up, songs, radio and pasted links still work. [Google gives more for free](https://support.google.com/youtube/contact/yt_api_form) to apps that ask and keep YouTube's rules.

## Domain records at Namecheap

| Type | Host | Value |
|---|---|---|
| A | `@` | `216.198.79.1` |
| CNAME | `www` | `cname.vercel-dns.com.` |
| TXT | `_vercel` | the ownership checks for Vercel. Leave them |

## Host it somewhere else

**One server for everything** (any machine with Docker):

```bash
docker compose up -d --build     # http://localhost:3000, with storage that survives restarts
```

For a public address, put [Caddy](https://caddyserver.com) in front; it gets the HTTPS certificate by itself:

```
jam.example.com {
  reverse_proxy localhost:3000
}
```

If a proxy on another network stands in front (Cloudflare, for example), set `CLIENT_IP_HEADER` to the header it writes the visitor's address in, or everyone counts as one person.

Without Docker: `npm ci && npm run build && npm start`. Leave `LIVE_URL` and `SITE_URL` empty when website and live server are the same address.

**Another Render account:** New, Blueprint, pick the repository. `render.yaml` creates the live server and its storage on free plans.

**Several server copies:** give them all the same `REDIS_URL`. A load balancer needs no special settings, except that it must allow WebSockets. Use `/healthz` as its health check: it says whether this copy works. `/readyz` also asks the storage, so when the storage is away it would take every copy out at once, although rooms carry on without it. Point a service that sends you a message when something's down at `/readyz` instead.

**How big a server?** An open connection takes about 50 KB of memory: 1,000 people need about 160 MB, and 5,000 (`MAX_CONNECTIONS`) about 350. Set `METRICS_TOKEN` to follow memory, waiting times and mistakes in Prometheus or Grafana (`/metrics`).
