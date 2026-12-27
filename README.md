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
- Creator-only shutdown for newly created rooms; legacy rooms remain compatible during their one-hour expiry window.
- Seven-day room lifetime with participant reservations retained for authenticated session recovery.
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

## Android application foundation

- Capacitor Android wrapper configured with application ID `com.munyar.radio`.
- GitHub Actions workflow builds a test/debug APK artifact on the Android foundation branch.
- Native Android foreground service scaffold declares microphone and media playback service types and displays an ongoing radio notification while the in-app session is active.
- The web client stores the active room recovery token locally and calls the authenticated resume endpoint when reopened.
- Room reservations now remain available for up to seven days; a disconnected participant keeps their reserved slot, and only the creator can explicitly end the room.
- The foreground service is a first implementation layer. Device/OEM testing is still required to verify continuous WebRTC audio under screen-off, background and process-recreation scenarios. Android force-stop, revoked microphone permission, battery restrictions and network loss can still terminate a live media session.
- A signed release APK/AAB, runtime permission UX, notification actions, audio focus/Bluetooth route handling, and full native WebRTC recovery still require implementation and physical-device validation.

## Important launch limitations

- The current Render web service and PostgreSQL instance are on free plans. Free web services can sleep, and free Render Postgres expires 30 days after creation. This database currently shows an expiry date of **2027-01-25**. Upgrade or migrate before that date to avoid service interruption or data loss.
- No TURN provider credentials are configured yet. STUN-only WebRTC works on many networks, but some mobile carriers, restrictive NATs, and firewalls require TURN relaying. Test with two physical phones on different networks before announcing broad availability.
- The Android debug APK workflow is being introduced on the feature branch. A signed production APK/AAB and device-tested background audio are not yet release-ready.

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

Audio is not recorded or stored by this app. WebRTC media uses DTLS-SRTP encryption. Audio travels peer-to-peer when the network allows it; TURN may relay encrypted media packets but does not receive the browser's plaintext audio. Signaling metadata (room codes, SDP, and ICE candidates) is handled by the app server. Room codes and hashed access tokens are stored in PostgreSQL under the isolated `radio` schema. Raw participant tokens are stored locally on the device for session recovery and are never stored in PostgreSQL; the server stores only SHA-256 token hashes. On shared devices, users should explicitly end the room when finished. Microphone access is requested by the browser when connecting. Room codes and hashed access tokens are stored in PostgreSQL under the isolated `radio` schema. Microphone access is requested by the browser when connecting.
