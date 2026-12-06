# FDP

Express app for the FD Printing Center upload workflow.

## Local run

```bash
npm install
npm start
```

The app listens on `PORT` and stores uploads in `UPLOADS_ROOT`.

## Environment variables

- `PORT`: HTTP port. Defaults to `3000`.
- `HOST`: Bind address. Defaults to `0.0.0.0`.
- `UPLOADS_ROOT`: Base directory for uploaded files. Defaults to `./uploads`.
- `BACKOFFICE_PASSWORD`: Optional extra password with owner access (for `/backoffice`). Without it, the owner and location keys are used.
- `STATION_TIMER_FOLDERS`: Comma-separated stations that use the time/cost timer. Defaults to all stations.
- `PRINTER_AGENT_KEY`: key for the printer agent (`tools/printer-agent.js`). Generated once if missing, shown on the owner page.
- `LIGHTSPEED_DOMAIN_PREFIX`, `LIGHTSPEED_TOKEN`: Lightspeed Retail (X-Series) account and personal token for the receipt on "Betaald" (see Lightspeed below). `LIGHTSPEED_BASE_URL` only for testing with `tools/fake-lightspeed.js`.
- `OWNER_ACCESS_KEY`, `ACCESS_KEY_AMSTERDAM`, `ACCESS_KEY_UTRECHT`, `ACCESS_KEY_HOOGVLIET`: secret keys for the owner overview (`/beheer/<key>`) and the location pages (`/locatie/<key>`). If a key is missing it is generated once and stored in `uploads/.access-keys.json`; the links are printed in the server log at start-up. Set them in the host's environment so the links survive redeploys.
- `ANALYTICS_DATABASE_URL`: Neon connection string for the kiosk analytics (see below). Without it, events go to `uploads/.analytics-events.jsonl` (local testing only).
- `ANALYTICS_API_KEY`: key for `/analytics/summary` and `/analytics/health` (header `x-access-key`). The owner key also works.
- `ANALYTICS_FLUSH_MINUTES` (default 15), `ANALYTICS_RETENTION_DAYS` (default 90), `ANALYTICS_SQL_ENDPOINT` (only to override Neon's HTTP endpoint).

## Station timer and auto-guide

- Staff open `/backoffice`, log in and click **Computer vrijgeven** for a station. The kiosk screen of that station then shows the time used and the cost in the bottom-right corner.
- Rate (all stations): EUR 0.95 for the first 10 minutes, then EUR 0.05 per started minute. A station can have its own rate (`pricing` in `stations.json`).
- Free session (all stations, `freeSession` in `stations.json`): staff can start a session without time limit or charge (`POST .../start?mode=free`, button "Vrije sessie" in the overview and backoffice). The kiosk shows "Vrije sessie · Vrij", no rate warnings, and the end screen shows no amount.
- At the start of a paid session (first 2 minutes, after the language choice) the timer pop-up shows the rate; one minute before 10 minutes it warns again. The price list has a fixed line for the per-minute rate. The old "Ben je klaar met je sessie?" restart pop-up is switched off (`sessionTimeout: false`).
- Customer self-finish (all stations, `selfFinish` in `stations.json`; `kiosk-session.js`): an "Ik ben klaar" button above the timer stops the clock (`POST /station/finish/:folder`) and locks the kiosk for payment at the counter.
- Access: no login is required. `/` and `/backoffice` show and control all stations (the API is open without a key). The location links `/locatie/<key>` show only that location's stations (a location key also limits the API to its own stations); `/beheer/<key>` shows everything plus the location links to share. These links are a convenience filter, not security.
- The overview pages show under every station card the live time and amount, with **Aan**, **Pauze/Hervat** and **Uit**. Paused time is not charged.
- **Stoppen en afrekenen** freezes time and total; the kiosk shows the amount to pay. **Betaald, vrijmaken** clears it.
- Sessions are saved in `uploads/.station-sessions.json`, so a running timer survives a restart when `uploads` is on a persistent disk.
- Lock (all stations, `kiosk-lock.js`): while the station is off or finished, the kiosk shows the price list with "ask a staff member to activate", which cannot be closed, and uploads to that station are refused. Activating removes the lock and clears the previous customer's files.
- Touchscreen mode (all stations, `kiosk-touch.js`): tap a file to preview it, large buttons (Print as main button, Delete separate), large confirm dialogs instead of browser pop-ups, no zoom/text selection/long-press menu, tap feedback and smooth animations.
- Album layout (all stations, `kiosk-album.js`): the instructions column moves into a pop-up opened by a ringing, glowing button; the uploads column is twice as wide and shows files as a thumbnail grid (`/thumb/:folder/:file`, 320 px via sharp, falls back to the original image).
- Language choice (all stations, `kiosk-language.js`): when the computer is activated and the price list disappears, a Dutch/English pop-up appears; the step pop-up follows after the choice. On the phone, an upload to an inactive computer shows a clear "not activated" pop-up.
- Impose (all stations, `kiosk-impose.js`): Passend (in proportion, 5-100%, corner handles, pinch), Vullen (fill; drag to choose the visible part) or Vrij formaat (8 handles; stretch or crop), move by dragging with snap-to-centre, rotate 90°, centre, undo, photo sizes 9x13-20x30 cm (auto-rotate when needed), size on paper in cm, and a 5 mm safe-margin guide. Preview and print share one calculation (`window.FDPImposeStyle`).
- Station settings (`stations.json`): one file with all stations, locations, names, rate, "Ik ben klaar", free session, inactivity check and day report. `defaults` applies to every station; a station can override any setting. The server and `tools/rollout_stations.py` both read it. Upload routes are created from this list.
- Inactivity check (all stations, `idleCheck`; `kiosk-idle.js`): after `idleMinutes` (10) without a touch or a new upload, the kiosk asks "Ben je nog bezig?" with a `idleCountdownSeconds` (60) countdown. No answer: time is paused (`POST /station/idle/:folder`, `pausedBy: 'idle'`) and the overview/backoffice show the station as "Inactief" with a pulsing alert. The customer taps to continue (`POST /station/continue/:folder`); a pause set by staff can only be lifted by staff.
- Day report (all stations, `sessionLog`): every finished session is appended to `uploads/.session-log.jsonl`. `/rapport` (link "Dagoverzicht" on the overview and backoffice) shows per day (Europe/Amsterdam) and per station: sessions, total time, revenue from computer time, free sessions, customer-finished and inactivity pauses, with the single sessions on tap. API: `GET /backoffice/api/report?day=YYYY-MM-DD`.
- All files of all stations: only via the owner link `/beheer/<key>/bestanden` (button in the owner panel). The old public `/browser` is switched off.
- "Klant klaar" alert (all stations, `finishAlert`): when a customer presses "Ik ben klaar", the overview shows a green pop-up top-right ("TEST COPY 1: klant is klaar · afrekenen €…", tap to jump to the station), a counter on the location tab, a blinking page title and a short chime (after the first click on the page). The station card and backoffice show "✋ Klant klaar" until **Betaald** is pressed.
- Print counting (stations with `printCounting`, now only TEST COPY 1): every computer has its own printer. `tools/printer-agent.js` runs on a computer in the shop, reads the page counters of each printer over SNMP every few seconds and posts them to `POST /printer-agent/report` (header `x-printer-key`). Prints of a customer = counter now - counter at the start; prints that come out up to 2 minutes after "Ik ben klaar" still count. Canon imageRUNNER ADVANCE (e.g. C3730i) counters 112/113/122/123 give black/colour × A3/A4 (a two-sided sheet counts as 2 pages, as on the price list). Prices per page with volume tiers are in `printPricing` in `stations.json` (same as the kiosk price list). The kiosk timer shows "16 printjes €4,55" and the total; the end screen, overview, backoffice and day report show the split. In a free session time is free but prints are charged (`freeSessionCoversPrints`). The overview shows "printer niet verbonden" when the printer has not reported for 30 s. Thicker paper and other extras are not detected and are charged at the counter.
  - Setup in the shop: install Node.js (LTS) on the computer; copy `tools/printer-agent.js`, `tools/start-printer-agent.bat` and `tools/printer-agent.example.json` (as `printer-agent.json`) to a folder; fill in the printer key (owner page → "Printerkoppeling", env `PRINTER_AGENT_KEY`) and per station the printer IP; turn on SNMP on the Canon (community `public`, read only); run `node printer-agent.js --test` to check the counters, then start `start-printer-agent.bat` (put a shortcut in `shell:startup`).
  - Test without a printer: `node tools/fake-printer.js 1161` (keys z/Z/k/K make a print) and use `"host": "127.0.0.1", "port": 1161` in `printer-agent.json`.
- Word files (all stations, `officeTools`; `office.js` on the server, `public/kiosk-office.js` on the kiosk): every Word file (doc, docx, odt, rtf) gets **Bewerken** and **Maak PDF**. "Maak PDF" converts the file with LibreOffice into `<name>.pdf` next to the original. "Bewerken" opens a full-screen editor (own iframe, touch toolbar: undo/redo, bold/italic/underline, text/heading 1/heading 2, smaller/bigger, align, bullets/numbering, 6 colours); buttons **Opslaan** and **Printen** save the changes as ONE edited version `<name> (bewerkt).docx` (updated on every save, the original is never changed). The kiosk puts that card directly next to the original with labels "Origineel" and "Bewerkte versie van <name>"; tapping Bewerken on an original that has an edited version asks which version to open, and the editor shows which one is open. **Printen** saves and opens the kiosk print flow for the edited version straight away, so the customer never has to download anything. Preview and print of Word files on these stations use the real PDF (before: a placeholder page). Headers/footers and complex layouts can be lost when editing; converting to PDF keeps everything. Conversions run one at a time (LibreOffice is heavy), PDFs are cached. Routes: `GET /office/html/:folder/:file`, `POST /office/save/:folder/:file` (`{html, style}` -> `<name> (bewerkt).docx`), `POST /office/pdf/:folder/:file`; only while the station is active.
  - Needs LibreOffice on the server: the `Dockerfile` (now Debian `node:22-bookworm-slim`) installs `libreoffice-writer-nogui` plus Word-compatible fonts (Carlito = Calibri, Caladea = Cambria, Liberation = Arial/Times). Without LibreOffice the buttons do not appear and Word files behave as before. On Render the service must be built from the Dockerfile; the free plan (512 MB) can be tight, a small paid plan is safer.
- Scroll reset (all stations, `public/kiosk-scroll.js`): the kiosk page always starts at the top so the next customer sees the QR code: no scroll restore after reload, back to the top when a session starts, when the screen locks and on "Nieuwe sessie", a "Naar boven" button (bottom left) once scrolled down, and after 3 minutes without touch a glide back to the top.
- Clearer kiosk screen (all stations, `public/kiosk-cards.js`): every file card has one big green **Printen**, then **Bekijken** and only what fits the file type (Word: Aanpassen, PDF and photo: Formaat), the rest under **⋯** (Downloaden, Opslaan als PDF for Word only, Verwijderen with a 6-second "Ongedaan maken" instead of a confirm). A fixed print bar at the bottom shows the chosen file with Printen, whatever the scroll position. Toolbar: "Alles printen (n)" + "⋯ Meer" (Alles downloaden, Impose, Labels combineren); Ververs and Nieuwe sessie are hidden for customers. A step bar (Stuur je bestanden → Kies en print → Klaar en afrekenen), an empty state that points to the QR code, and a "Naar de printer gestuurd" message after printing. The guide (`kiosk-guide.js`) points to the new Printen button there.
- Labels and tickets (all stations, `labelTools`; `pdf-layout.js`): PDF pages go on an A4 or A3 sheet as a full, half or quarter page (top left first), 1/2/4 times, orientation automatic (turns a page a quarter when it fits bigger), portrait or landscape, with light cut lines. Small PDFs (A6, 4x6 inch and smaller) are recognised as labels: Printen opens the Formaat window with Kwart pagina chosen. With two or more labels a banner offers **Labels combineren**: pick the labels (numbered on the sheet), A4/A3, 2 or 4 per sheet. The sheet is made on the fly and printed straight away; no file is saved. Routes: `GET /pdf-info/:folder/:file`, `GET /layout-pdf/:folder?files=[...]&paper=a4|a3&size=full|half|quarter&copies=1..8&orient=auto|portrait|landscape`.
- Safe preview (stations with `safePreview`, now only TEST COPY 1; `files-page.js`): the PDF preview opens without the Chrome PDF toolbar (`#toolbar=0&navpanes=0`), so a customer can no longer print straight from the preview (with `--kiosk-printing` that went to the printer without the "Controleer je print" check) or switch to full-screen presentation mode. Printing goes only through the kiosk's own Printen button.
- Mail links (stations with `linkGuard`, now only TEST COPY 1; `public/kiosk-links.js`): tapping Gmail, Hotmail, WhatsApp or any other link to another site first shows "Je gaat naar Gmail" with two points: sign out when you are done, and the "Terug naar de kiosk" button at the bottom of the screen. "Ga naar Gmail" opens the site in a new window; when the session ends (screen locks) the kiosk closes the windows it opened. Closing is not signing out: the customer still has to sign out.
  - The button "Terug naar de kiosk" comes from a small Windows helper on the kiosk computer (`tools/kiosk-terugknop/`, being tried on the test kiosk): `terugknop.ps1` shows a large black button bottom-centre whenever a Chrome/Edge window other than the kiosk (title without "FD Printing Center") is in front, and closes that window when tapped. It never takes the focus. Install with `Installeren-terugknop.bat`; see `LEESMIJ.txt`.
  - Fallback if the helper cannot be used: run Chrome as a normal maximised window with tabs (`--start-maximized` instead of `--kiosk` in `C:\kiosk\kiosk.ps1`) and change the dialog text to point at the "FD Printing Center" tab.
- Lightspeed (stations with `lightspeedSync`, now only TEST COPY 1; `lightspeed.js`): when staff press **Betaald** the session goes to Lightspeed Retail (X-Series) as a receipt (`POST /api/2026-10/sales`) with one line *Computergebruik* and one line per print type and price tier (e.g. 150 × zwart-wit A4 à €0,15 + 1 × à €0,13), so the receipt matches the kiosk amount exactly. Prices on the kiosk include 21% BTW; the API gets the price excl. BTW plus the BTW per item (5 decimals), adding up to the exact amount. With `saleState: "closed"` the receipt is closed with a payment and staff choose **Betaald PIN** or **Betaald contant**; with `"parked"` it is parked and paid at the register. Free sessions without prints send nothing. The station is always freed; if Lightspeed cannot be reached the receipt stays in a queue (`uploads/.lightspeed-bonnen.json`) and is retried every minute (temporary errors) or via **Opnieuw**. Every receipt has a fixed sale ID, so a retry never creates a duplicate. "Aan"/"Nieuwe klant" on a finished session does not send a receipt; only Betaald does.
  - Setup: Lightspeed → Setup → Personal tokens (admin only; personal tokens need a plan that includes API access). Set `LIGHTSPEED_DOMAIN_PREFIX` (the part before `.retail.lightspeed.app`) and `LIGHTSPEED_TOKEN` in Render. In Lightspeed create five products without stock tracking: Computergebruik, Print zwart-wit A4, Print zwart-wit A3, Print kleur A4, Print kleur A3 (price is set by the kiosk). Open `/beheer/<key>/lightspeed` (link "Lightspeed" on the owner page), press **Opzoeken** and copy the IDs (register, user, BTW 21%, payment types PIN/contant, products) into `stations.json` → `lightspeed`. The same page shows missing settings and the last receipts with **Opnieuw**/**Annuleren**.
  - Test without Lightspeed: `node tools/fake-lightspeed.js 4010` (add `--fail 2` to test the queue), start the server with `LIGHTSPEED_BASE_URL=http://127.0.0.1:4010 LIGHTSPEED_TOKEN=test` and put the IDs it prints in `stations.json`.
  - API: `GET /backoffice/api/lightspeed`, `POST /backoffice/api/lightspeed/:id/retry?payment=pin|contant`, `POST /backoffice/api/lightspeed/:id/cancel`, `POST /backoffice/api/stations/:folder/reset?payment=pin|contant`.
- New features are built on the test pages (`files_test_copy1.html`, `upload_test_copy1.html`) first. The station pages are copies of those with only the station name and folder replaced (and without the TEST MODE label), so a change is rolled out by regenerating them from the test pages. Run `python3 tools/rollout_stations.py public` from `FDP-main`.

## Kiosk analytics

Stations with `"analytics": true` in `stations.json` (all stations since Dec 2026; set it to false on a station to switch it off) record anonymous usage data so the kiosk can be improved: which buttons are tapped, taps next to a button ("dead" taps, the customer thinks something is a button), taps on a disabled button, rapid repeated taps on one spot (rage taps), the steps reached (file received, preview, print, done, idle pause), dialogs opened and for how long, language, page errors and failed server requests. On the phone upload page: files chosen (count and types) and upload success/failure. File names, file contents and typed text are never recorded.

- Client: `public/kiosk-analytics.js`, loaded last on `files_test_copy1.html` and `upload_test_copy1.html`. It asks `GET /analytics/config/:folder` first and sends nothing for stations without the flag, so a rollout of the test pages does not switch it on elsewhere. Events are sent in batches every 30 seconds and when the page closes.
- Server: `analytics.js`. `POST /analytics/events/:folder` validates and buffers; every `ANALYTICS_FLUSH_MINUTES` the buffer is written to the `kiosk_events` table in Neon in one go (via Neon's SQL-over-HTTP, no extra npm package; the table is created automatically). Writing in batches lets the Neon database sleep in between, which keeps it inside the free plan. On SIGTERM (deploy/restart) the buffer is written first. Rows older than `ANALYTICS_RETENTION_DAYS` are deleted daily.
- Reading: `GET /analytics/summary?days=7[&station=test_copy1]` returns totals, the funnel (files_received → preview → print → done), per station, most tapped buttons, dead spots, rage spots, disabled taps, dialogs, errors, languages and sessions per hour. `GET /analytics/health` shows buffer and last write. Both need `x-access-key`. This is what the weekly n8n → Notion report and the Telegram bot will use.
- Setup: create a separate Neon project (EU region, e.g. Frankfurt), copy its connection string and set it as `ANALYTICS_DATABASE_URL` on Render, plus a long random `ANALYTICS_API_KEY`.

## Docker

Build and run locally:

```bash
docker build -t fdp .
docker run --rm -p 3000:3000 -v "$(pwd)/uploads:/data/uploads" fdp
```

## Deploy live

This app needs a Node host or container host. GitHub Pages is not suitable because the app has server routes and file uploads.

Recommended deployment targets:

1. Render web service using the included `Dockerfile`.
2. Railway using the included `Dockerfile`.
3. Fly.io or any VPS that can run Docker and mount persistent storage.

Important production note:

- Uploads must be stored on a persistent disk mounted at `/data/uploads` or another path passed via `UPLOADS_ROOT`.
- The secure ownership/access maps are kept in memory and reset on restart. Public upload, list, preview, download, and delete routes continue to work after restart, but active secure session links do not persist.

## Health check

Use `/healthz` for a simple readiness check.