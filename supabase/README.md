# Humtaal's database

A Supabase project: Supabase Auth keeps passwords and sign-ins, Postgres keeps everything else, and one small function makes accounts.

```
migrations/…_humtaal.sql    tables, rules and the three doors
migrations/…_cleaning.sql   every night, whatever is older than a year is deleted
migrations/…_stronger.sql   exact history, saving that can be repeated, deleted things that stay deleted
functions/account/          signing up, and a new password with a recovery code
```

## Three doors

The tables live in the private schema `app`. Row level security is on and no rule lets anyone in, so there's no way to them except:

| Door | Who may use it | For |
|---|---|---|
| `api(action, args)` | people, with the token they got when they signed in | their history, library, blocks and reports, and the admin's page |
| `record(key, batch)` | the live server, with a secret key | saving rooms, chats and songs |
| `account(action, args)` | the sign-up function, with the project's secret key | user IDs, recovery codes, the owner's code |

Supabase's own public sign-up is turned away by a trigger, because accounts need a user ID.

## Setting up a new project

1. Create the project. Run the files in `migrations/`, in order.
2. Deploy `functions/account` with JWT checks **off**: people who sign up don't have a token yet, and the function checks everything itself.
3. Make a long random key for the live server, and put only its hash in the database:

   ```sql
   insert into app.keys (name, hash) values ('live', encode(sha256('the key'), 'hex'));
   ```

   The key itself goes on the live server as `SUPABASE_RECORD_KEY`, and nowhere else.
4. Keep the owner's user ID for them. Whoever signs up with that ID and the owner code becomes the admin, once:

   ```sql
   insert into app.settings values ('owner_id', 'yourid');
   insert into app.keys (name, hash) values ('owner', encode(sha256('OWNERCODEWITHOUTDASHES'), 'hex'));
   ```

   Make that code long and random: 16 letters and digits or more. Wrong codes are counted per internet address, not for everyone together, because otherwise a stranger could use up the tries and lock the owner out.
5. Set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` on the website and the live server, and redeploy both.

On another domain, change `mail_domain` in `app.settings` before the first sign-up. It must match `mailDomain` in `functions/account/account.js` and the one in `src/core/account.js`.

## Limits

Every limit counts people by their internet address, as Cloudflare (which stands in front of Supabase) writes it in `cf-connecting-ip`. Addresses are kept only as a hash, and deleted within two days. A stranger can use up their own tries, never anyone else's: not the owner's, and not those of the person whose password they're guessing.

| What | For one address |
|---|---|
| Sign-up tries | 80 an hour, 300 a day |
| Wrong owner codes | 20 an hour |
| Recovery codes for one user ID | 12 an hour |
| Messages to the owner without an account | 10 a day |

All together, 3,000 new accounts a day and 300 messages without an account. After a deploy, check that a made-up address isn't believed: see "Update the site" in [DEPLOY.md](../DEPLOY.md).

## Trying it without Supabase

`npm test` runs these same files on [PGlite](https://pglite.dev), a real Postgres inside Node, with a small stand-in for Supabase Auth (`tests/pretend-supabase.mjs`).
