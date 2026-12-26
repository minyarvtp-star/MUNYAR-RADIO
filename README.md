# MUNYAR RADIO

Mobile-first private two-person radio voice app.

## Status
Development foundation only. The current room store is in-memory and resets on restart. Do not use for public production until PostgreSQL-backed atomic reservations, authentication, rate limiting, TURN relay credentials, origin validation and two-device testing are completed.

## Stack
React, TypeScript, Vite, Node.js, Express, WebSocket and WebRTC.

## Run
Node.js 20+ and npm 10+:

```bash
npm install
npm run dev
```

Client: http://localhost:5173 — API/WebSocket: http://localhost:8787

## Environment
`PORT` defaults to 8787. Set `APP_ORIGIN` to the exact frontend origin(s), comma-separated.

## Android
After HTTPS deployment, install Capacitor and sync the Android platform. Android Studio and Android SDK are required to build an APK.

## Privacy
Audio is not recorded or stored. Microphone permission is requested by the browser when connecting. Ephemeral room state is currently memory-only.
