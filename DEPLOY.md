# Deploying JamRoom (once), then updating it with `git push`

You set this up one time. After that, every `git push` updates the live site by itself. You never delete or re-upload the project again.

## How it works
- Your code lives on **GitHub**. **Vercel** watches the `main` branch.
- On every push, Vercel builds a brand-new copy next to the live one. Only when that build succeeds does it switch your address over to it, in one step. If the build fails, the live site stays on the last good version, so there is no downtime either way.
- GitHub Actions also runs the build and the smoke test on every push (`.github/workflows/ci.yml`) and shows a ✓ or ✗ next to the commit.
- Every deployment is kept. You can switch back to any earlier one in a second (see *Undo a bad update*).

## One-time setup

### 1. Install the tools
- **Git**: https://git-scm.com/downloads
- **Node.js 22 or newer**: https://nodejs.org
- Accounts on **GitHub** and **Vercel** (sign in to Vercel with GitHub).

Check them in a terminal (on Windows, use *Git Bash* or PowerShell):
```bash
git --version
node --version
```

### 2. Check that it builds on your computer
Unzip the project, open a terminal in the `jamroom` folder, then:
```bash
npm ci            # install exactly the versions in package-lock.json
npm run build     # builds src/ + public/ into dist/
npm test          # starts the server and checks pages, rooms and chat
npm run dev       # optional: open http://localhost:3000, rebuilds every time you save
```
Press `Ctrl+C` to stop `npm run dev`.

### 3. Put the project on GitHub
Tell Git who you are (once per computer):
```bash
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```
On https://github.com/new create a repository called `jamroom`. Make it **Private** or Public, and leave *Add a README*, *.gitignore* and *license* **unticked** (the project already has them). Then, in the `jamroom` folder:
```bash
git init -b main
git add -A
git commit -m "JamRoom: modular structure"
git remote add origin https://github.com/YOUR-USERNAME/jamroom.git
git push -u origin main
```
The first push asks you to sign in to GitHub in the browser.

With the GitHub CLI (`gh auth login` once) the last two lines can be one: `gh repo create jamroom --private --source=. --push`.

`.gitignore` keeps `node_modules/`, `dist/` and `.env` (your secrets) out of GitHub.

### 4. Connect Vercel to the repository
1. Go to https://vercel.com/new and choose **Import** next to `jamroom`. If you don't see it, click *Adjust GitHub App Permissions* and give Vercel access to the repository.
2. Leave every setting as it is. `vercel.json` already says how to install (`npm ci`), build (`npm run build`), where the site is (`dist`) and how the realtime server runs.
3. Click **Deploy**. In about a minute you get your address, e.g. `jamroom-yourname.vercel.app`.

### 5. Add Redis (recommended, free)
In the Vercel project: **Storage → Create Database → Upstash (Redis) → Continue**, then connect it to the project. This sets `REDIS_URL`/`KV_URL` for you. Then **Deployments → ⋯ on the latest → Redeploy** once so it picks them up. With Redis, rooms survive updates and everyone shares one room even when Vercel runs several server copies.

### 6. Optional settings
**Settings → Environment Variables**. The list is in `.env.example` (YouTube API key, Google sign-in, TURN). Add any, then redeploy once.

## Your daily workflow: 3 commands

Edit or paste in the files you want to change (for example a new `src/features/chat/chat.css`). Then, in the `jamroom` folder:

```bash
git add -A
git commit -m "Describe the change, e.g. Bigger chat bubbles"
git push
```

That's all. In about a minute the live site shows your change. Watch it in Vercel → **Deployments**, or on GitHub next to your commit (✓ = built and tested).

Before pushing, `npm run build` (or leaving `npm run dev` running) catches mistakes on your own computer first: a missing file or a broken import stops the build and names the file and line.

## Undo a bad update
- **Fastest:** Vercel → **Deployments** → the last good one → **⋯ → Instant Rollback**. The site goes back in seconds.
- **Then fix the code:** `git revert HEAD` followed by `git push` adds a commit that undoes your last change, and Vercel deploys it.

## Try a change without touching the live site
```bash
git switch -c new-theme        # a separate branch
# ...edit files...
git add -A
git commit -m "Try a new theme"
git push -u origin new-theme
```
Vercel builds a **Preview** with its own link (shown in Vercel and on the GitHub pull request). Production doesn't change. When you're happy, open a pull request on GitHub and merge it into `main`; that deploys it live. `git switch main` takes you back.

## Your own domain
Vercel → project → **Settings → Domains → Add**, type your domain and follow the DNS steps it shows. Every later push updates it too.
