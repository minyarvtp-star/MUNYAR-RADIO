# MUNYAR RADIO

Mobile-first private two-person radio voice app. Arabic RTL interface with Push-to-Talk and Open Mic modes.

## Current deployment

- Database-backed service: https://munyar-radio-db.onrender.com
- Render service: `munyar-radio-db` (Oregon)
- Database: existing `munyar-telegram-db` PostgreSQL instance, connected privately in Oregon.
- Radio data is isolated under the PostgreSQL `radio` schema. Telegram tables and data are not modified.
- The previous Frankfurt service remains as a fallback preview: https://munyar-radio.onrender.com

## Implemented

- PostgreSQL-backed room reservations with transaction locking; no more than two participants can reserve a wave, including simultaneous join attempts.
- Random wave codes and SHA-256 hashes of participant access tokens.
- Owner-authorized room shutdown.
- Room expiration and disconnected-participant grace cleanup.
- WebSocket signaling and WebRTC peer-to-peer audio.
- Push-to-Talk and Open Mic controls.
- API rate limiting and WebSocket origin validation.
- Runtime ICE configuration endpoint at `/api/ice`; TURN can be enabled without exposing credentials to the browser.
- Automated tests run during deployment. When `DATABASE_URL` is present, the room lifecycle tests use PostgreSQL.

## Environment

- `PORT`: supplied by Render; defaults to 8787 locally.
- `APP_ORIGIN`: exact allowed frontend origin(s), comma-separated.
- `DATABASE_URL`: PostgreSQL connection string. Required for persistent production reservations.
- `METERED_DOMAIN` and `METERED_TURN_API_KEY`: optional Metered Open Relay account domain and credential-scoped API key; the server fetches ICE credentials privately from Metered.
- `TURN_URLS`: optional comma-separated direct TURN URLs as a fallback.
- `TURN_USERNAME` and `TURN_CREDENTIAL`: optional direct TURN credentials. Never put TURN credentials or account secret keys in frontend code.

For local development without `DATABASE_URL`, the app uses temporary in-memory rooms. Those rooms are not durable and are not suitable for public deployment.

## Important launch limitations

- The current Render web service and PostgreSQL instance are on free plans. Free web services can sleep, and free Render Postgres expires 30 days after creation. This database currently shows an expiry date of **2027-01-25**. Upgrade or migrate before that date to avoid service interruption or data loss.
- No TURN provider credentials are configured yet. STUN-only WebRTC works on many networks, but some mobile carriers, restrictive NATs, and firewalls require TURN relaying. Test with two physical phones on different networks before announcing broad availability.
- Android APK/AAB packaging has not been completed. It requires a separate Capacitor/Android build and device testing.

## Stack

React, TypeScript, Vite, Node.js, Express, PostgreSQL, WebSocket, WebRTC, and Render.

## Run locally

Node.js 20+ and npm 10+:

```bash
npm install
npm run dev
```

Client: http://localhost:5173 — API/WebSocket: http://localhost:8787

## Privacy

Audio is not recorded or stored by this app. Audio travels peer-to-peer when the network allows it; TURN relay traffic may pass through the configured TURN provider. Room codes and hashed access tokens are stored in PostgreSQL under the isolated `radio` schema. Microphone access is requested by the browser when connecting.
