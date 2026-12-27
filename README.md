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
- WebSocket signaling with authenticated first-message handshake and validated signaling payloads.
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
