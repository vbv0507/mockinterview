# Interview Coach

A personal mock-interview app with a React + Vite frontend and FastAPI backend.
It accepts a resume and optional job description, creates a Gemini-powered
interview roadmap, and runs a time-based voice interview with follow-ups.

## Requirements

- Node.js 20.19 or newer
- Python 3.10 or newer

## Run the frontend

```powershell
cd apps\web
npm install
npm run dev
```

Open <http://localhost:3000>.

## Run the API

```powershell
cd apps\api
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements-dev.txt
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Optional: add a local server-side fallback key to .env
python -m uvicorn app.main:app --reload
```

Create a Gemini API key at <https://aistudio.google.com/app/apikey>. You can
enter it in the app's Gemini API key field. The key stays in the current browser
tab and is sent to the API only when making Gemini requests; it is not saved
with interview reports. For local-only use, `GEMINI_API_KEY` in
`apps/api/.env` can remain as a server-side fallback. Keep keys out of source
code and frontend build-time environment variables.

For a deployed app where each user must use their own key, leave
`GEMINI_API_KEY` unset on the API server. The app will then require a key from
the user before generating the plan or starting the voice interview.

The API is available at <http://localhost:8000>; interactive API docs are at
<http://localhost:8000/docs>.

Set `VITE_API_BASE_URL` when building the frontend for a deployed API. The Vite
production build is in `apps/web/dist`; configure the static host to serve
`index.html` for app routes such as `/interview/:sessionId` and
`/results/:sessionId`.

## Run API tests

```powershell
cd apps\api
python -m pytest
```

Resume files are parsed in memory and are not saved by the API. PDF and DOCX
uploads are limited to 10 MB. Creating an interview plan sends resume text and
the optional job description to Gemini. Gemini Live receives microphone audio
during the voice interview. Select a 2-minute test, 10-minute, 30-minute, or
60-minute session. When time runs out, choose whether to finish or continue;
you can also end early and receive feedback based on the transcript collected
so far. The interviewer follows resume-based question anchors, asks follow-ups,
and explores technologies mentioned by the candidate. When a company and job
description are provided, the user can explicitly opt in to search-grounded
public candidate experiences from LeetCode, Reddit, and GeeksforGeeks. The
returned summary includes source links and is treated as anecdotal, not
official company guidance.

Company research uses Exa Search, restricted to LeetCode, Reddit, and
GeeksforGeeks. Gemini summarizes the returned excerpts and uses the summary to
tailor the practice plan with numbered source citations. The user must opt in
before searches are performed. The API makes one Exa request per source site.
The company name and a short job-description excerpt are sent to Exa; the
resume is not. The company, full job description, and returned excerpts are
sent to Gemini. Configure `EXA_API_KEY` on the API server; do not put it in the
frontend or request payload. Create a key at
<https://dashboard.exa.ai/api-keys>. Exa's current free credits and pricing
are listed at <https://exa.ai/pricing>; check the provider dashboard for
current quota.

The interview plan, optional job description, transcript, and reports are saved
in this browser's local storage so completed reports can be reopened from the
home-page history. Clear browser storage to delete them. The raw resume is not
saved. The Gemini API key is kept separately in this browser tab's session
storage and is not included in local-storage reports. Free-tier Gemini content
may be used by Google to improve its products; remove sensitive details before
using the free tier.

After the interview, Gemini evaluates the transcript and the app shows a report
with evidence-based scores, strengths, weak areas, and suggested practice
actions.
Confidence is assessed from transcript wording, not from voice characteristics;
the readiness label is practice guidance, not a real hiring decision.

This MVP is intended for local personal use. The API does not yet have
authentication. Gemini plan, voice-token, and evaluation endpoints are each
limited to five requests per client IP and rounded location cell per 10-minute
window. The browser asks for location permission before these actions. The API
uses coordinates only to create an in-memory rate-limit key, rounds them to
three decimal places, and never sends them to Gemini or writes them to
persistent storage. The API host or network provider may process request
traffic. Browser geolocation can be spoofed, so it is not an authentication
mechanism. Counters reset when the API restarts; each API process has its own
limits. Configure trusted proxy forwarding if deployed behind a reverse proxy.
For multiple workers or instances, use a shared rate-limit store such as Redis.
