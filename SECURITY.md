# Security and load

Version 7.5.0, 28 December 2026: what was looked for, what was found, what was changed, what to set, and how to check it again. How things work inside is in [ARCHITECTURE.md](ARCHITECTURE.md), test results are in [AUDIT.md](AUDIT.md).

Found something? Write to the owner on the site’s [contact page](https://sumit-labs.me/contact), please don't open a public issue.

## 1. What was found

"Fixed" means changed in 7.5.0, with a test.

### Critical

| What | Now |
|---|---|
| One guest could keep the live server busy for minutes with a single specially made text, and everyone's rooms stood still | Fixed. Cleaning a text takes the same time per letter whatever is in it, and every text has a longest length before it's touched |

### High

| What | Now |
|---|---|
| Messages from browsers were checked one by one inside each feature, so one forgotten check was a hole | Fixed. All 97 kinds of live messages and all web addresses have a strict schema (zod) in one place; what doesn't fit is refused before any feature sees it |
| No limit on how much one connection may send | Fixed. 12 MB at once, then 4 MB a second; more cuts that connection only |
| Checking a song's address could be led to a computer inside the host's own network (SSRF) | Fixed. Only known services over https; every step and every address it leads to is checked, private, link-local and metadata ranges are refused at the moment of connecting |
| Covers and calls could fill the 25 MB of storage, or use up the month's traffic | Fixed. Limits per visitor, per room and per hour |
| Unknown fields were passed on to other people's browsers | Fixed. Only known fields go through |

### Medium

| What | Now |
|---|---|
| Rate limits were counted in each copy's own memory | Fixed on the live server: a token bucket in Redis, by visitor and by kind of request. The website on Vercel still counts per copy, see the checklist |
| No limits on headers, slow requests, connections, new connections per address, or on what waits for a slow receiver | Fixed: 16 KB of headers, 20 s for them, 30 s for a request, 20 s for an answer, 600 new live connections a minute per address |
| Bodies: no check of depth, type or size before reading | Fixed: 415, 413, 400; at most 24 levels |
| A music service in trouble was asked again and again, and everybody waited | Fixed. After five failures in a row it's left alone for 30 s; the last good answer is shown meanwhile, for up to a day |
| The password of a relay (TURN) was the same for everyone, for ever | Fixed. With `TURN_SECRET` everyone gets one that ends after a day. No relay is set up at the moment |
| Notifications were lost when the push service had a hiccup | Fixed: one more try after a short pause |

### Low

| What | Now |
|---|---|
| A resent chat message could appear twice | Fixed: each has a key, the second is answered but not said again |
| No name for a request, so a complaint couldn't be found in the log | Fixed: `X-Request-Id`, also in each error and each line of the log |
| Pictures were believed because of their name | Fixed: their first bytes decide. No SVG, nothing is stored as a file |
| The content policy allowed Google's scripts and inline style elements, though neither is used | Fixed |
| A page whose code doesn't arrive stayed dark | Fixed: after 12 s it says so, with a link to try again |
| Packages and GitHub actions weren't pinned to exact versions | Fixed: exact versions, actions by commit, no install scripts |
| `/healthz` on the website asked the live server too | Fixed: it only says whether the website itself is up; `/readyz` looks at the rest |
| The sign-up function in Supabase is still there, though accounts are off | Open, harmless: it has its own limits. It can be deleted in Supabase if accounts never come back |
| The Docker image starts from `node:22-alpine`, not from one exact build | On purpose: it brings security fixes with every build. Neither Render nor Vercel uses it |
| Room codes can be guessed by trying | Accepted: over a billion codes, 240 tries a minute per address. A room can also be locked |

### Already right

SQL runs only inside database functions, called with parameters, never as text put together. The page never uses `innerHTML`, `eval` or `new Function`. No cookies, so no CSRF; changing requests and live connections from other sites are refused all the same. Every button is checked again on the server. Passes are signed. Passwords, when accounts are on, are kept by Supabase with bcrypt, and tries are limited. No secret is in the code or in the page. Changes to a room happen one at a time, over several copies of the server too.

### Where everything hangs on one thing

| What | When it fails |
|---|---|
| One live server at Render, free, asleep after 15 quiet minutes | Music goes on, people come back by themselves. Waking takes about a minute |
| One Redis, free, 25 MB, nothing on disk | The live server keeps the rooms it has, and the first phone back brings a lost room again |
| One database at Supabase, free | Letters, reports and old accounts wait in a queue; rooms and music don't need it |
| YouTube's allowance of about 100 searches a day | Other songs still come; pasted links still work |
| One account each at Vercel, Render, Supabase, GitHub, Namecheap and Google | Switch on two-step sign-in everywhere. This is the most important thing you can do yourself |

Two copies of the live server work together (tested), but the free plan has one.

### What doesn't apply

There are no payments, emails or AI jobs, so no idempotency keys or workers for those. Saving goes through a queue with retries that sets aside entries the database refuses; push has its own retry. There's no pool of database connections to set: the app talks to Supabase over https, and Supabase keeps the pool. The database itself stops a guest's question after 3 s and a signed-in person's after 8 s. No files are uploaded: songs and films from a device go directly from browser to browser.

## 2. Before and after going online

1. **Settings.** Nothing new is needed; 7.5.0 runs with the settings that are there. Optional: `TURN_SECRET` (with `TURN_URL`, on Vercel) if you add a relay, `METRICS_TOKEN` (on Render) to read `/metrics`, `MAX_CONNECTIONS`. All are in `.env.example`.
2. **Database.** No new migration. Three are there and already applied.
3. **Order.** Live server first (`jamroom-v4`), wait until `/api/config` says the new version, then the website (`main`).
4. **Vercel firewall**, once, by you: project, Firewall, Configure, New rule: *if Request Path starts with `/api/`*, then *Rate limit*, fixed window, 60 s, 300 requests, key IP, answer 429. The free plan has [one such rule per project](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) and [a million counted requests a month](https://vercel.com/docs/vercel-firewall/vercel-waf/usage-and-pricing). Under a real attack: Firewall, Attack Mode.
5. **Render.** Health check path should be `/healthz` (Settings). [Protection against floods](https://render.com/articles/how-render-handles-ddos-attacks) is on by itself. It [waits 30 s](https://render.com/docs/deploys) for the old copy to stop; ours needs about one.
6. **Afterwards.** `/healthz`, `/readyz`, an address that doesn't exist (404), then the *Live site* check on GitHub.
7. **Back again** if something's wrong: [DEPLOY.md](DEPLOY.md), "Undo an update".
8. **Only if Google sign-in comes back:** its addresses must be added to the content policy in `vercel.json`.

## 3. How to check it again

Never against the real site, only on your own computer or on GitHub.

| What | How | Good when |
|---|---|---|
| Schemas, limits, private addresses, breaker, old answers | `node --test "tests/unit/*.test.mjs"` | all pass |
| Too big, too deep, too slow, too many, from another site | `node --test tests/door.test.mjs tests/abuse.test.mjs` | all pass |
| Two copies, one storage; storage dies | `node --test tests/two-servers.test.mjs tests/crash.test.mjs` | all pass |
| A thousand people | `npm run test:load` | 95% of answers under 50 ms, nobody lost |
| The page never sends something the server refuses | `npm run test:app` | all pass; each section looks |
| Known holes in packages | `npm audit --omit=dev` (each push, and every Monday) | 0 |
| Security headers on the real site | `curl -sI https://sumit-labs.me` | the policy, HSTS, `nosniff`, `DENY` |

While it runs: `/metrics` has the middle, 95% and 99% of the waiting time by address (`jam_request_…_ms`), answers by kind (`jam_requests_total`), refusals (`jam_limited_total`, `jam_unreadable_total`), cut connections (`jam_lines_cut_total`) and what waits for the storage (`jam_storage_waiting`).
