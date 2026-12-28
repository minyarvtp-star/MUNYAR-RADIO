# MUNYAR RADIO

Mobile-first, private two-person walkie-talkie experience built around Push-to-Talk.

## Production service

- Web service: https://munyar-radio-db.onrender.com
- Render service: `munyar-radio-db` (Oregon)
- PostgreSQL data is isolated under the `radio` schema. Existing unrelated schemas are not modified.

## Product behavior

- Exactly two participants per temporary radio channel.
- One person transmits at a time: hold the Push-to-Talk button to send audio; release it to return to listening.
- Microphone tracks are disabled by default and are enabled only while the connected user is actively pressing PTT.
- Random channel codes, hashed access tokens, creator-only channel shutdown, one-hour channel expiry, and disconnected-participant cleanup.
- WebSocket signaling with authenticated first-message handshake, bounded exponential reconnection, validated signaling payloads, and ICE restart after recoverable transport failures.
- WebRTC peer-to-peer audio with runtime ICE configuration at `/api/ice`.
- No group rooms, public room directory, voice archive, or audio recording.

## Environment

- `PORT`: supplied by Render; defaults to 8787 locally.
- `APP_ORIGIN`: exact allowed frontend origin(s), comma-separated.
- `DATABASE_URL`: PostgreSQL connection string for persistent reservations.
- `METERED_DOMAIN` and `METERED_TURN_API_KEY`: optional Metered TURN credential endpoint.
- `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL`: optional direct TURN fallback.

Without `DATABASE_URL`, local development uses in-memory temporary rooms.

## Stack

React, TypeScript, Vite, Node.js, Express, PostgreSQL, WebSocket, WebRTC, and Render.

## Run locally

Node.js 20+ and npm 10+:

```bash
npm install
npm run dev
```

Client: http://localhost:5173 — API/WebSocket: http://localhost:8787

## Privacy and security

Audio is not recorded or stored by this app. WebRTC media uses DTLS-SRTP encryption. Audio travels peer-to-peer when network conditions permit; TURN may relay encrypted media packets. Signaling metadata is handled by the app server. Channel codes and hashed access tokens are stored in the `radio` schema; raw participant tokens are held by the active browser session and are not stored in PostgreSQL. Microphone access is requested when connecting, and the microphone remains muted except while PTT is pressed.

## Deployment checks

Run TypeScript checks, automated tests, and the production build before deployment. Test two physical phones on different networks; STUN-only connectivity may not work on restrictive carrier networks without TURN.


## Launch hardening

- The browser samples WebRTC `getStats()` locally every three seconds to show estimated round-trip time, inbound audio packet loss, jitter, and a qualitative signal indicator. These diagnostic values are not uploaded or persisted.
- Signaling WebSocket reconnection uses bounded exponential backoff; failed/disconnected ICE sessions attempt an ICE restart while signaling is available.
- A minimal PWA service worker caches only the app shell and same-origin static assets. API routes and WebSocket signaling are always network-only and are never cached.
- GitHub Actions verifies TypeScript, Vitest, and the production build for pull requests and launch branches.
- `scripts/load/health-smoke.js` is a low-rate k6 health smoke profile. Run it against staging first with `BASE_URL`; it is not a stress/DoS profile.

## Production blockers (must be verified before public launch)

- Configure a production TURN provider by setting `METERED_DOMAIN` and `METERED_TURN_API_KEY`, or the direct `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` variables. Without TURN, restrictive mobile/carrier NATs may fail.
- Keep exactly one server instance until the PTT speaker lease is moved to a shared atomic database/Redis lock. The current talk-floor lock is process-local.
- The current Render service uses the Free plan. Upgrade to an always-on production plan before a public launch.
- Complete physical-device audio tests across Wi-Fi/mobile data, backgrounding, Bluetooth routing, packet loss, and network changes. Browser CI cannot prove real microphone/audio behavior.
- Configure external uptime alerting and review privacy/security policy before inviting the public.


## Admin operations

- Set a unique secret of at least 24 characters as `ADMIN_ACCESS_KEY` in the Render environment before enabling the admin overview.
- The protected `GET /api/admin/overview` endpoint returns aggregate active-room and connected-participant counts plus temporary room codes and expiry times. Requests are rate-limited and compared using a constant-time secret comparison.
- The current admin view does not expose raw IP addresses, geolocation, network identifiers, or message/audio content. It does not support listening to or recording conversations.
- The admin secret is not committed to source control. Do not paste it into chat or public issues.

## Brand and navigation

The current interface brand is MUNYAR RADIO. Main sections: Radio, Channels, About, Policies, and Admin. Legal copy is an initial operational draft and requires review with the service owner's actual legal identity and contact details before public launch.


## Operational readiness notes

- `GET /api/health` now checks PostgreSQL connectivity and returns HTTP 503 when persistent storage is unavailable; local in-memory development is explicitly reported as ephemeral.
- The Node service handles SIGTERM/SIGINT with a graceful HTTP/WebSocket shutdown window.
- The service remains intentionally single-instance: room WebSocket membership and the PTT lease are process-local. Do not scale horizontally until room state, speaker-floor arbitration, and cross-instance signaling are moved to shared infrastructure and covered by integration tests.
- TURN configuration is optional in development but should be configured and verified with two physical devices on independent mobile/Wi-Fi networks before public launch.
- PWA offline support is limited to the static shell. Live radio, room creation, signaling, and audio require an active network connection.
- No user audio, transcripts, location, or diagnostic metrics are persisted by the application.
