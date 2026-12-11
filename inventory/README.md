# RR Inventory

Equipment check-out / check-in for Robot Revolution. Point a phone camera at an item's barcode and the app knows whether it's going out or coming back, which team has it, and who handled it.

Plain HTML, CSS and JavaScript. No build step, no server, no accounts.

## Put it on GitHub Pages

1. Create a new repository on GitHub (for example `rr-inventory`). It can be public or private, but free GitHub accounts only serve Pages from **public** repos.
2. Upload everything in this folder to the repo's main branch, keeping the folders (`css/`, `js/`, `img/`).
   - On the website: **Add file → Upload files**, drag the files and folders in, then **Commit changes**.
   - Or with git:
     ```
     git init
     git add .
     git commit -m "RR Inventory"
     git branch -M main
     git remote add origin https://github.com/YOUR-USER/rr-inventory.git
     git push -u origin main
     ```
3. In the repo, go to **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, branch **main**, folder **/ (root)**, and click **Save**.
4. After a minute the site is live at `https://YOUR-USER.github.io/rr-inventory/`.
5. On each phone, open that link and add it to the home screen (Safari: Share → Add to Home Screen; Chrome: ⋮ → Install app).

The camera only works over **https** (GitHub Pages has it) or on `http://localhost`. Opening `index.html` straight from your files won't allow the camera.

## Run it on your computer while developing

```
cd rr-inventory
python -m http.server 8000
```
Then open http://localhost:8000. The camera works on localhost, too.

## How scanning works

- **Scan** opens the live camera. When a barcode is in the box, the app reads it (it needs the same value twice in a row to avoid misreads), beeps, and opens:
  - **Check out** if the item is in: team (filled in with the item's assigned team), checked out by, optional due date and note.
  - **Check in** if the item is out: shows who has it and since when; asks who's checking it in, the condition, and where it went back.
- **Scan next** goes straight back to the camera for the next item.
- Unknown codes offer **Add as new item** with the tag filled in.
- Reads Code 39 (your AssetTiger labels), Code 128, QR, EAN/UPC, ITF, Codabar and Data Matrix.
- Uses the browser's built-in `BarcodeDetector` when available (Android Chrome) and the ZXing library otherwise (iPhone).
- If the camera is blocked there's **Use a photo** and **Type tag**. USB/Bluetooth scanners work by scanning into the search box.

## Where the data is

Right now, data is saved in the browser on each device (`localStorage`), so **each phone has its own copy**:
- **More → Download backup** saves everything as a `.json` file; **Restore backup** loads it on another device (merge or replace).
- Clearing the browser's site data erases it, so back up regularly.

All storage goes through `js/store.js`. To share one inventory across every device later (Firebase, Supabase or your own API), rewrite that file and keep the same function names: `subscribe`, `put`, `putMany`, `remove`, `newId`, `exportAll`, `importAll`, `clearAll`.

## Files

| File | What it does |
|---|---|
| `index.html` | Page layout |
| `css/style.css` | All styles, including the scanner and print labels |
| `js/store.js` | Data storage (swap this out for a shared database) |
| `js/scanner.js` | Live camera barcode reading |
| `js/app.js` | Screens, check-out/check-in, log, import/export |
| `manifest.json`, `img/` | Home-screen app name and icons |

## Data stored

**Item:** tag, what it is, assigned team, category, location, serial, brand/model, notes, status (available / checked out / needs repair / missing / retired), current team, date out, checked out by, due date, history.

**Check-out record (log):** tag, item, team, date out, checked out by, due date, date in, checked in by, condition, notes.
