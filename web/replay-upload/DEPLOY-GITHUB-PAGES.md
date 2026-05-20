# Deploy this upload page on GitHub Pages

Your site is **only static files** (`index.html`). There is **no build command** — GitHub Actions uploads the repo contents to Pages.

## One-time: what must be in the repo

- `index.html` at the **root** of the branch you deploy (usually `main`).
- This workflow file (if you use GitHub Actions as the Pages source):

  `.github/workflows/deploy-pages.yml`

Copy the whole `web/replay-upload/` folder from the WormsTV project into your GitHub repo **including** the `.github` folder, or add the workflow manually.

If your default branch is **`master`** instead of **`main`**, edit `deploy-pages.yml` and change:

```yaml
branches: [main]
```

to:

```yaml
branches: [master]
```

---

## Configure GitHub Pages (pick **one** path — try A first)

### A. “Deploy from a branch” (classic)

1. On GitHub: open the repo → **Settings** (tab on the top bar of the repo).
2. Left sidebar → **Pages** (under *Code and automation*).
3. **Build and deployment** → **Source**: choose **Deploy from a branch**.
4. **Branch**: `main` (or `master`) → folder **`/ (root)`** → **Save**.
5. Wait 1–2 minutes. Refresh the Pages settings page until you see **“Your site is live at …”**.

Site URL shape: `https://<username>.github.io/<repo>/`  
Example: `https://ropahektic.github.io/WormsTV-upload/`

### B. “GitHub Actions” (what many accounts show today)

Use this if you **don’t** see “Deploy from a branch”, or you switched **Source** to **GitHub Actions**.

1. Commit and push `.github/workflows/deploy-pages.yml` to **`main`** (same branch the workflow listens to).
2. Repo → **Settings** → **Pages**.
3. **Build and deployment** → **Source** → **GitHub Actions** (not “Deploy from a branch”).
4. Repo → **Actions** — open the latest **“Deploy static site to Pages”** run. It must be **green**. If it failed, fix errors there (common: wrong branch name in `on.push.branches`).
5. When the workflow succeeds, **Settings** → **Pages** should show the live URL.

---

## Checklist if you still get **404**

| Check | Action |
|-------|--------|
| `index.html` location | Must be at repo **root** on the deployed branch: `https://github.com/USER/REPO/blob/main/index.html` |
| Wrong Pages “folder” | If you use branch deploy, folder must be **`/` (root)** unless your file is only under `docs/` → then use **`/docs`**. |
| Actions never ran | **Actions** tab → enable workflows if the repo had them disabled. Push a small change to `main` to trigger `deploy-pages.yml`. |
| Build failed | **Actions** → red run → read the error log. |
| Private repo | Free GitHub: project Pages may require a **public** repo — check [GitHub Pages docs](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages) for your plan. |

---

## After it works

Use the **`https://<user>.github.io/<repo>/`** URL (from **Settings → Pages**), **not** `raw.githubusercontent.com` — that URL shows source as text, not a website.

Then set **Director API base URL** in the form to your **HTTPS** WormsTV API (e.g. Cloudflare Tunnel), as in `docs/internet-replay-upload.md`.
