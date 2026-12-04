# NTPC Simhadri Car Pool — Deployment & User Guide

Version 1.2 · Planning & Systems, NTPC Simhadri

A mobile-first intranet web app where **Requesters** find or request lifts and **Service Providers** offer seats in their vehicles. Admins load employees in bulk from Excel/CSV and get an MIS dashboard (seats pooled, car-km and CO₂ avoided).

## 1. Package contents

| Item | Purpose |
|---|---|
| `server.js` | Intranet server — plain Node.js, no npm packages, no internet needed |
| `engine.js` | Business rules (rides, bookings, requests, users, reports) |
| `public/index.html` | The complete app (no CDN or external links — complies with IT policy) |
| `start-server.bat` / `start-server.sh` | One-click start on Windows / Linux |
| `templates/CarPool_User_Upload_Template.xlsx` | Blank bulk-upload template with drop-downs |
| `templates/Sample_Users_25.xlsx` | 25 fictional users for a trial upload |

Opening `public/index.html` directly in a browser (without the server) runs a **demo mode** with sample data kept only in that browser — useful to preview the app.

## 2. Install on the intranet server

1. Install **Node.js LTS** (version 16 or newer; 20/22 recommended) using the offline installer.
2. Copy the `SimhadriCarPool` folder to the server, e.g. `D:\SimhadriCarPool`.
3. Double-click `start-server.bat` (Linux: `./start-server.sh`).
4. Allow inbound **TCP 8080** in the server firewall.
5. Users open `http://<server-ip>:8080/` from any PC or phone on the NTPC network. On phones, "Add to Home screen" gives an app icon.

Options: `node server.js --port 80` (another port) · `--data D:\CarPoolData` (data folder elsewhere).

**HTTPS:** set environment variables `SSL_KEY` and `SSL_CERT` to PEM files before starting, or publish behind IIS/nginx as a reverse proxy.

**Run at boot (Windows):** Task Scheduler → Create Task → Trigger "At startup" → Action: start `D:\SimhadriCarPool\start-server.bat`, "Run whether user is logged on or not".

**Run at boot (Linux, systemd):**

```ini
[Unit]
Description=Simhadri Car Pool
After=network.target
[Service]
WorkingDirectory=/opt/SimhadriCarPool
ExecStart=/usr/bin/node server.js --port 8080
Restart=always
[Install]
WantedBy=multi-user.target
```

## 3. First login and loading users

1. Log in with **Emp No `ADMIN`**, password **`Admin@123`**; you will be asked to set a new password.
2. Go to **Admin → Bulk Upload** → download the Excel template → fill one row per employee → upload.
3. The app shows a row-by-row review (new / update / errors / warnings) before anything is saved. Rows with errors are left out; you can download them as an error report, fix and re-upload.
4. Choose whether existing Emp Nos are **updated** or **skipped**, then **Import**.

**Required columns:** Emp No, Name, Department, Mobile. Optional: Role (Requester / Provider / Both — blank = Both), Designation, Email, Gender, Residence / Pickup Point, Vehicle Reg No, Vehicle Model, Vehicle Type, Seats Offered (default 3), Status (Active/Inactive), Password. Vehicle details are not needed at upload — a user is asked for them the first time they offer a ride. Column order does not matter; common header names (Employee No, Dept, Phone…) are recognised. Keep Emp No and Mobile columns formatted as Text.

**Default password** for uploaded users: `{empno}@{mobile4}` — e.g. Emp No 004521 with mobile ending 3210 → `004521@3210`. Every user must set their own password at first login. The rule can be changed under Admin → Settings.

To update in bulk later (transfers, new vehicles): **Admin → Users → Export (.xlsx)**, edit, and upload again in "Update" mode. Set Status = Inactive for transferred or retired staff.

**Change roles in bulk:** Admin → Users → filter/search the list → "Set role for all users in this list" → Both → Apply.

## 4. How the pool works

| Who | Can do |
|---|---|
| Requester | Find rides by date, direction (to/from plant), area and shift; request a seat; post a lift request; confirm lift offers |
| Service Provider | Offer one-time or repeating rides (Mon–Fri, Mon–Sat, daily); accept/decline seat requests or use "Instant confirm"; offer lifts on open requests |
| Both | All of the above |
| Admin | Users, bulk upload, location master, settings, MIS dashboard and Excel export |

- Mobile numbers are shown only between matched colleagues (after a seat is requested/accepted or a lift is offered/confirmed).
- All changes raise in-app notifications (bell icon).
- "Women only" rides/requests are available to employees whose gender is set to Female.
- Location distances are **approximate road km from the Main Gate — please verify them** in Admin → Locations. They drive the km and CO₂ estimates (default factor 0.15 kg CO₂ per car-km, editable).

## 5. GPS: "Use my location" and live trip tracking

**HTTPS is required.** Phones only share GPS with pages opened on a secure `https://` address. Ask IT for a certificate trusted by NTPC phones/PCs and start the server with `SSL_KEY` and `SSL_CERT` set (or publish it through IIS/nginx with HTTPS). On a plain `http://` address everything else works, but the GPS buttons show a message instead.

**Use my location / Near me**
- In "Offer a ride" and "Request a lift", *Use my location* fills **From** with the nearest pickup point and shows how far it is.
- On Find Ride and on the open-requests board, *Near me* sorts by how far each pickup point is from you.
- Both work from the GPS points in **Admin → Locations**. The pre-filled points are approximate: stand at each pickup point and tap the ⌖ button, or paste `lat, lng` (from Google Maps or the Plant Guide) into the Latitude box, then **Save locations**.

**Live trip tracking (both driver and passengers)**
- Opens 15 minutes before departure for rides with a confirmed passenger (and for confirmed lift requests); closes when the driver taps *End trip*, when the driver reaches the destination, or at the latest 2 hours after departure (both times can be changed in Admin → Settings).
- Each person taps *Share* in the Live trip view — sharing is opt-in, every time.
- The driver sees every confirmed passenger and their distance; a passenger sees only the driver (with distance and approximate arrival time to their pickup), never the other passengers.
- Positions are held only in the server's memory, are never written to the data file or backups, and are cleared when the trip ends or after 15 minutes without an update.
- The live map is a built-in schematic (pickup points, destination and people) — no outside map service is used, in line with the no-external-links policy.
- Phones pause GPS when the browser is closed or the screen is off, so keep the Live trip screen open while sharing (the app asks the phone to keep the screen awake where supported).
- Admin can switch live tracking off entirely under Admin → Settings. Please confirm the arrangement with HR/IT policy before go-live, as it involves employee location data.

## 6. Data, backup and recovery

- All data is in `data/carpool-data.json`; a dated copy is kept daily in `data/backups/` (last 45 days). Include the `data` folder in the server's regular backup.
- To restore, stop the server, copy a backup over `carpool-data.json`, start again.
- Forgotten admin password: stop the server and run `node server.js --reset-admin` (resets ADMIN to `Admin@123`).
- Trial with sample data without touching live data: `node server.js --demo --data demo-data --port 8081` (demo password `demo1234`).

## 7. Login troubleshooting

| What the user sees | Cause and fix |
|---|---|
| Red box "Not connected to the car pool server" | The page was opened without `server.js` (file opened directly, or copied to a web folder / GitHub Pages). It runs as a demo and real logins cannot work. Open `http://<server-ip>:8080/` where `server.js` is running. |
| "Emp No … is not registered" | The employee is not uploaded, or the Emp No is mistyped. Check Admin → Users. |
| "Incorrect password … first login" | Use the default password: Emp No@last 4 digits of the mobile in the directory (e.g. 5768@1410). Leading zeros in the Emp No are optional. |
| "Too many wrong attempts" | Wait 10 minutes, or Admin → Users → key button to reset the password. |

After the first successful login, the user only sets a new password (8+ characters, letters and numbers); the default password is not asked again.

**Upgrading an existing installation:** stop the server, replace `server.js`, `engine.js` and `public/index.html`, keep the `data` folder, and start again. All users, rides and settings are kept.

## 8. Security

Passwords are stored as salted PBKDF2 hashes; 5 wrong attempts lock an account for 10 minutes; sessions last 30 days; the server sends a Content-Security-Policy that blocks all external scripts, fonts and connections; admin changes are logged (Admin → Settings → activity log).
