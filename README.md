# NTPC Simhadri Car Pool — GitHub Pages edition

Version 1.3 · Planning & Systems, NTPC Simhadri

GitHub Pages can only show fixed web pages; it cannot store shared data. This edition therefore has two parts:

| Part | Where it lives | What it does |
|---|---|---|
| `1_Upload_to_GitHub` | GitHub Pages (public website) | The app screens: login, rides, requests, live trips, admin |
| `2_Google_Apps_Script` | Google Apps Script + Google Drive (your Google account) | The shared data and rules: users, rides, bookings, passwords |

Set up Part A first (it gives you a web address), then Part B. Total time is about 15 minutes, and both are free.

---

## Part A — Google Apps Script backend (one time)

1. Sign in to Google with the account that should own the car pool data. Preferably use an official or role account rather than a personal one, because all data is kept in this account's Google Drive.
2. Open **script.google.com** → **New project**. Click "Untitled project" and rename it **Simhadri Car Pool API**.
3. Click ⚙ **Project Settings**:
   - Tick **Show "appsscript.json" manifest file in editor**.
   - Set **Time zone** to *(GMT+05:30) India Standard Time*.
4. Back in the **Editor** (‹ › icon):
   - Open `Code.gs`, delete what is there, and paste the full contents of **`Code.gs`** from this package.
   - Click **+** → **Script**, name it `Engine`, and paste the full contents of **`Engine.gs`**.
   - Open `appsscript.json`, replace everything with the contents of **`appsscript.json`** from this package.
   - Click 💾 **Save**.
5. In the toolbar, choose the function **`setup`** and click **▶ Run**. Google asks for permission: **Review permissions** → choose the account → **Advanced** → **Go to Simhadri Car Pool API (unsafe)** → **Allow**. The log shows *"Setup complete"*. This creates the folder **Simhadri Car Pool Data** in Drive and a nightly backup job.
6. Click **Deploy** → **New deployment** → ⚙ **Select type: Web app**:
   - Description: `Car pool v1.3`
   - Execute as: **Me**
   - Who has access: **Anyone** (employees are not signed in to Google, so "Anyone with Google account" will not work)
   - Click **Deploy**, then copy the **Web app URL**. It ends in `/exec`.
7. Check it by opening the URL in a browser. It should show `"Car pool API is running"`.

## Part B — GitHub Pages website

1. On GitHub, click **New repository**, name it for example `simhadri-carpool`, set it to **Public**, and click **Create repository**. On a free account, GitHub Pages works only for public repositories.
2. Click **uploading an existing file**. Drag in everything inside **`1_Upload_to_GitHub`**: `index.html`, `config.js`, `manifest.webmanifest` and the **`icons`** folder. Then click **Commit changes**. The hidden `.nojekyll` file is optional.
3. Open **`config.js`** in the repository → ✏ **Edit**. Replace `PASTE_YOUR_APPS_SCRIPT_WEB_APP_URL_HERE` with the Web app URL from Part A, keeping the quotes, and click **Commit changes**:
   ```js
   window.CARPOOL_API_URL = 'https://script.google.com/macros/s/AKfycb…/exec';
   ```
4. Go to **Settings** → **Pages** → Source: **Deploy from a branch** → Branch **main**, folder **/ (root)** → **Save**.
5. After 1–2 minutes the site is live at **`https://<your-github-username>.github.io/simhadri-carpool/`**. Share this link with employees. On phones, the browser menu's **Add to Home screen** option gives it an app icon.

## Part C — First use

1. Open the site and log in with **Emp No `ADMIN`** and **password `Admin@123`**, then set your own password.
2. Go to **Admin → Bulk Upload** and upload **`CarPool_Users_Directory_04-12-2026.xlsx`**. It adds all 493 employees, each set to *Both*.
3. Go to **Admin → Settings**. Check the **default password rule** before you circulate the link. It is currently `{empno}@{mobile4}`, i.e. Emp No@last 4 digits of the mobile. Because the site is on the public internet, you may prefer a rule that is not easy to guess, communicated by official mail.
4. Go to **Admin → Locations** and verify the GPS points and distances. While standing at a spot, the ⌖ button captures its exact position.

GPS features ("Use my location", "Near me", live trips) work on GitHub Pages because the site is served over HTTPS.

---

## Updating later

- **Screens (app):** upload the new `index.html` to the repository and replace the old one. **Do not overwrite your `config.js`**, because it holds your Apps Script address.
- **Backend:** paste the new `Code.gs` / `Engine.gs` into the Apps Script editor → **Deploy → Manage deployments** → ✏ on the existing deployment → Version: **New version** → **Deploy**. Editing the existing deployment keeps the same URL. A *New deployment* gives a new URL, which would then have to go into `config.js`.

## Maintenance functions (Apps Script editor → choose function → ▶ Run)

| Function | Use |
|---|---|
| `resetAdminPassword` | ADMIN password back to `Admin@123` (must be changed at next login) |
| `dailyMaintenance` | Runs by itself every night at about 02:00. It saves a backup copy (last 30 kept in *Simhadri Car Pool Data → Backups*) and moves rides older than 150 days to a yearly archive file, so the app stays fast. |

## Important

- **Never upload the users Excel file or any data file to GitHub.** The repository and the website are public. Employee data must stay only in the Google account's Drive.
- The website is reachable from the internet; data is visible only after an employee logs in. Mobile numbers are shown only between matched co-travellers.
- Employee names, mobile numbers and e-mails are stored in the Google Drive of the account used in Part A. Please confirm this arrangement with IT under NTPC's data-protection policy before go-live.
- Each action takes about 1–2 seconds with Google Apps Script. This is fine for a station-wide car pool, but slower than the intranet server edition.
- The MIS dashboard covers the last 150 days. Older trips are kept in the yearly archive files in Drive.

## Troubleshooting

| What you see | Fix |
|---|---|
| Red box "Not connected to the car pool server … config.js" | `config.js` still has the placeholder, or the URL was pasted incorrectly. Edit it in GitHub. Changes can take up to 10 minutes to appear. |
| "Car pool backend is not set up yet. Run setup()" | Run `setup` in the Apps Script editor (Part A, step 5). |
| "Cannot reach the car pool server" | No internet on the phone, or the deployment's access is not set to **Anyone**. |
| "Emp No … is not registered" | The user is not uploaded. Check Admin → Users. |
| "Incorrect password … first login" | Use the default password rule (Admin → Settings), or reset it with the 🔑 button in Admin → Users. |
