# MUNYAR RADIO v2 — isolated rebuild

This directory is a parallel v2 implementation. It does not replace or modify the current production service, existing admin page, or existing database.

## Architecture
- React + TypeScript + Vite mobile-first PWA client.
- Node.js + Express API.
- PostgreSQL in a dedicated database, schema `munyar_radio`.
- LiveKit SFU for audio; server-side short-lived room tokens.
- WebSocket control plane for presence and push-to-talk arbitration.
- Separate admin application and authentication boundary.

## Required environment
Copy `.env.example` to the deployment environment. Configure a new dedicated PostgreSQL database and a valid LiveKit Cloud WebSocket URL. Never place `LIVEKIT_API_SECRET` or `ADMIN_ACCESS_KEY` in client code or source control.

## Safety / migration
Do not point v2 at the shared legacy PostgreSQL database. Provision a separate database first. Keep the current Render services and GitHub main branch unchanged until the v2 build, database migration, security tests, and two-device audio tests pass. Then switch traffic deliberately with a rollback plan.

## Current implementation status
This is the isolated v2 foundation. It is not yet production-ready: PTT arbitration, participant lifecycle, admin controls, device audio QA, rate limits, and deployment wiring must pass the acceptance checklist before cutover.
