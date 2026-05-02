# Vocal Emotion Analysis Console

A formal `Next.js` single-page `PWA` for speech emotion analysis. The app records short speech samples, sends them through a lightweight API route, compares `CNN` and `wav2vec` model outputs, and presents a normalized result with confidence, agreement logic, and local prediction history.

## Features

- 5-10 second browser audio recording
- Single-screen immersive analysis console
- Lightweight `app/api/analyze` route with a local backend adapter
- Comparison-first response contract for `CNN` and `wav2vec`
- Installable PWA shell with offline landing page
- Local prediction history persisted in browser storage
- Safe demonstration fallback when model endpoints are not configured

## Environment

Create a local `.env` file:

```bash
BACKEND_API_URL=http://127.0.0.1:7860/api/predict
```

The backend project should expose the local CNN and wav2vec adapters on the same machine.

## Run

Start the backend first from this project root:

```bash
npm run dev:backend
```

Or run it directly from `C:\Users\study\Videos\Minor Project\Voice-Emotion`:

```bash
python app.py
```

That starts the Flask API on `http://127.0.0.1:7860` and the optional Gradio UI on `http://127.0.0.1:7861`.

Then start this frontend:

```bash
npm run dev
```

Open `http://localhost:3000/api/analyze` to check whether the frontend can see the backend. A healthy response includes `ok: true`.

You can also run both health checks from the project root:

```bash
npm run check:connection
```

## Architecture

- Frontend captures microphone input, visualizes waveform state, and posts one audio file per request.
- API route validates file metadata, forwards audio to the local backend, normalizes the model responses, and applies comparison logic.
- Heavy preprocessing and segmentation are assumed to be handled inside the model-serving layer rather than inside `Next.js`.
