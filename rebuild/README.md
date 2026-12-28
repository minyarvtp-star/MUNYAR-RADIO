# MUNYAR RADIO v2 — User application

A parallel rebuild of the user-facing MUNYAR RADIO application. The administration application and all admin-only routes have been removed from this v2 scope.

## Architecture
- React + TypeScript + Vite mobile-first client.
- Node.js + Express API.
- PostgreSQL in a dedicated database, schema `munyar_radio`.
- LiveKit SFU for real-time audio.
- Short-lived guest sessions and temporary rooms.
- Push-to-talk with a strict single-speaker policy and a 60-second transmit ceiling.

## Required environment
Copy `.env.example` into the deployment environment. Configure a new dedicated PostgreSQL database and a valid LiveKit Cloud WebSocket URL. Never put LiveKit server credentials in client code or source control.

## Safety / migration
Do not point v2 at the shared legacy PostgreSQL database. Keep the current Render service and GitHub main branch unchanged until the v2 build, database migration, security tests, and two-device audio tests pass. Switch traffic only after acceptance testing and keep a rollback path.

## Current implementation status
The user app foundation is under active rebuild. Real audio connection, authenticated participant lifecycle, server-controlled PTT, cleanup, PWA install/offline shell, accessibility, and two-device QA must be completed before production cutover.
