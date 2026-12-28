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
- Authenticated WebSocket control channel for presence and PTT floor arbitration, with bounded exponential reconnection.
- LiveKit SFU audio transport for private two-person channels. Server-issued room-scoped tokens start with publishing disabled; the server grants microphone-only publishing permission to the current PTT speaker and revokes it on release, interruption, timeout, or disconnect.
- No group rooms, public room directory, voice archive, or audio recording.

## Environment

- `PORT`: supplied by Render; defaults to 8787 locally.
- `APP_ORIGIN`: exact allowed frontend origin(s), comma-separated.
- `DATABASE_URL`: PostgreSQL connection string for persistent reservations.
- `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`: required server-side LiveKit project configuration for private audio. Keep the API secret only in Render environment variables.
- Metered/direct TURN variables are retained for the legacy ICE endpoint but are not used by the LiveKit private-audio path.

Without `DATABASE_URL`, local development uses in-memory temporary rooms.

## Stack

React, TypeScript, Vite, Node.js, Express, PostgreSQL, WebSocket, LiveKit, and Render.

## Run locally

Node.js 20+ and npm 10+:

```bash
npm install
npm run dev
```

Client: http://localhost:5173 — API/WebSocket: http://localhost:8787

## Privacy and security

The application does not record or archive audio. Private-channel audio is routed through LiveKit SFU, which processes media packets in transit; the service must not be described as end-to-end encrypted between the two phones. LiveKit access tokens are issued by the app server and grant subscription by default, while microphone publishing is enabled only for the participant holding the PTT floor. Channel codes and hashed access tokens are stored in the `radio` schema; raw room tokens remain in the active browser session and are not stored in PostgreSQL.

## Deployment checks

Run TypeScript checks, automated tests, and the production build before deployment. Test two physical phones on independent Wi-Fi/mobile networks, including PTT release, interruption, timeout, and reconnection. Confirm that the configured LiveKit project is reachable from Render.


## Launch hardening

- The browser connects to LiveKit for audio and uses the authenticated WebSocket only for room presence and PTT floor control.
- LiveKit reconnect events are reflected in the radio status; playback can be explicitly unlocked by a user gesture when mobile browser autoplay policy requires it.
- A minimal PWA service worker caches only the app shell and same-origin static assets. API routes and WebSocket signaling are always network-only and are never cached.
- GitHub Actions verifies TypeScript, Vitest, and the production build for pull requests and launch branches.
- `scripts/load/health-smoke.js` is a low-rate k6 health smoke profile. Run it against staging first with `BASE_URL`; it is not a stress/DoS profile.

## Production blockers (must be verified before public launch)

- Verify the existing `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET` settings against the intended LiveKit Cloud project. Private audio depends on this service; the app must fail clearly if the credentials or endpoint are invalid.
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
