# Schedule photo reader — Cloud Function

This folder holds one Firebase Cloud Function, **`parseSchedule`**, that reads a
photo of a weekly training schedule and returns structured blocks the Input app
drops into the timetable. It uses Google's **Gemini** vision model.

The vision API key stays here, on the server, as a Firebase **secret**. It is
never shipped to the browser. The public site (`js/api.js`) only knows the
function's URL.

---

## One-time setup (~5 minutes)

You need the Firebase CLI and the project you already use for this app
(`fyp2026-d31d0`).

### 1. Install the Firebase CLI (if you don't have it)

```bash
npm install -g firebase-tools
firebase login
```

### 2. Install the function's dependencies

The project is already wired up: `firebase.json` and `.firebaserc` (in the repo
root) point the CLI at the `functions/` folder and the `fyp2026-d31d0` project,
so you do **not** need to run `firebase init`. Just install the deps:

```bash
cd functions
npm install
cd ..
```

### 3. Get a Gemini API key

- Go to **https://aistudio.google.com/app/apikey** (sign in with the Google
  account that owns the Firebase project).
- Create an API key. The free tier is generous for a prototype.

### 4. Store the key as a secret (NOT in any file)

```bash
firebase functions:secrets:set GEMINI_API_KEY
```

Paste the key when prompted. It's stored in Google Secret Manager and injected
into the function at runtime only.

### 5. Deploy

```bash
firebase deploy --only functions
```

The CLI prints the function URL, e.g.

```
Function URL (parseSchedule): https://us-central1-fyp2026-d31d0.cloudfunctions.net/parseSchedule
```

> Gen-2 HTTP functions may instead print a `run.app` URL — either works.

### 6. Send me the URL (or paste it yourself)

Paste that URL into `VISION_IMPORT_URL` in **`js/api.js`**:

```js
VISION_IMPORT_URL: 'https://us-central1-fyp2026-d31d0.cloudfunctions.net/parseSchedule',
```

Then bump the `?v=NN` cache-bust across the HTML/JS and push — or just give the
URL to the assistant and it will wire it in for you. Once it's set, adding a
schedule photo **automatically reads it and fills the timetable** (you review a
preview and press Apply).

> The model used is `gemini-2.0-flash` (set in `functions/index.js`). You can
> change it there if you prefer a different Gemini model.

---

## How it works

```
Browser (Schedule tab) ──photo (base64)──▶ parseSchedule (Cloud Function)
                                              │  holds GEMINI_API_KEY (secret)
                                              │  calls Gemini vision
                                              ▼
Browser ◀──{ blocks:[{day,startTime,endTime,label}] }── parseSchedule
   │
   └─ shows a preview → athlete confirms → written to the schedule store
```

The function validates and snaps every block to an allowed day and a 30-minute
slot (06:00–22:00) before returning, so bad rows are dropped rather than
corrupting the timetable. The athlete always confirms the preview before
anything is saved.

## Cost / safety notes

- The Gemini key never reaches the browser; only this server-side function uses
  it.
- CORS is enabled so the GitHub Pages site can call the function.
- To cap spend, set a budget alert in Google Cloud Billing, and consider adding
  App Check or a simple shared-secret header if you want to restrict callers.
