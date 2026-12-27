# MUNYAR RADIO

Mobile-first radio platform combining private two-person WebRTC channels and temporary public/private group radio rooms (up to 50 participants) with LiveKit and server-controlled Push-to-Talk.

## Current deployment

- Database-backed service: https://munyar-radio-db.onrender.com
- Render service: `munyar-radio-db` (Oregon)
- Database: existing `munyar-telegram-db` PostgreSQL instance, connected privately in Oregon.
- Radio data is isolated under the PostgreSQL `radio` schema. Telegram tables and data are not modified.
- The previous Frankfurt service remains as a fallback preview: https://munyar-radio.onrender.com

## Implemented

- PostgreSQL-backed room reservations with transaction locking; no more than two participants can reserve a wave, including simultaneous join attempts.
- Random wave codes and SHA-256 hashes of participant access tokens.
- Creator-only shutdown for newly created rooms; legacy rooms remain compatible during their one-hour expiry window.
- Room expiration and disconnected-participant grace cleanup.
- WebSocket signaling and WebRTC peer-to-peer audio.
- Push-to-Talk and Open Mic controls.
- API rate limiting, strict WebSocket Origin allowlisting, per-IP connection throttling, and a five-second first-message authentication handshake (room tokens are no longer placed in WebSocket URLs).
- WebSocket signaling payload validation and per-connection signaling rate limits.
- Browser security headers (CSP, HSTS, anti-framing, no-referrer) and no-store API responses.
- Push-to-Talk is disabled until the actual WebRTC media connection is established; early ICE candidates are queued until the remote description is ready.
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

Audio is not recorded or stored by this app. WebRTC media uses DTLS-SRTP encryption. Audio travels peer-to-peer when the network allows it; TURN may relay encrypted media packets but does not receive the browser's plaintext audio. Signaling metadata (room codes, SDP, and ICE candidates) is handled by the app server. Room codes and hashed access tokens are stored in PostgreSQL under the isolated `radio` schema. Raw participant tokens are held by the active browser session and are never stored in PostgreSQL. Microphone access is requested by the browser when connecting. Room codes and hashed access tokens are stored in PostgreSQL under the isolated `radio` schema. Microphone access is requested by the browser when connecting.


## Group Radio (web development branch)

The feat/web-group-radio branch adds the first group-radio implementation alongside the existing private two-person radio:

- Guest sessions with opaque UUID identities and hashed session tokens (24-hour guest sessions).
- Public room directory and private rooms protected by hashed invitation tokens.
- Group rooms capped at 50 participants and configured for one speaker at a time.
- LiveKit audio distribution. Guest tokens start with publishing disabled; the backend grants microphone-only publishing permission to the current speaker.
- Server-controlled talk floor with a PostgreSQL row lock, FIFO request queue, 60-second speaking lease, release/cancel endpoints, and timeout cleanup. Redis is not required for this first deployment.
- Temporary rooms expire after 12 hours. Empty LiveKit rooms are detected by the cleanup worker and deleted after a 90-second grace period.
- No audio recording or chat archive is implemented.
- Group moderation controls, reconnect UX refinements, and load testing remain follow-up validation items.

### LiveKit environment

The group-radio endpoints return HTTP 503 until all three server-side variables are configured on the database-backed Render web service:

- **LIVEKIT_URL** — LiveKit project URL (either wss://... or https://...).
- **LIVEKIT_API_KEY** — project API key.
- **LIVEKIT_API_SECRET** — project API secret.

The API secret must remain in Render environment variables and must never be placed in browser code, GitHub files, or chat messages. The backend normalizes the project URL for the server SDK and returns the WebSocket URL to the browser. LiveKit access tokens are issued by the backend with a 10-minute TTL.

### Group-radio API

- POST /api/guest/session
- GET /api/group-rooms/public
- POST /api/group-rooms
- POST /api/group-rooms/:code/join
- GET /api/group-rooms/:code/state
- POST /api/group-rooms/:code/talk/request
- POST /api/group-rooms/:code/talk/release
- POST /api/group-rooms/:code/talk/cancel
- POST /api/group-rooms/:code/leave
- POST /api/group-rooms/:code/close

Group-room tables are initialized idempotently by the server at startup. The matching SQL migration is in sql/group-radio.sql.
