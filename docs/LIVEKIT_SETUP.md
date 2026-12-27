# LiveKit Cloud setup for MUNYAR RADIO

The group-radio backend is intentionally disabled until LiveKit credentials exist on the server.

## 1. Create a LiveKit Cloud project

1. Open https://cloud.livekit.io/ and sign in.
2. Create a project for MUNYAR RADIO.
3. Open the project's server/API keys section.
4. Copy the project WebSocket URL, API key, and API secret.

Do not send the API secret in chat, commit it to GitHub, or place it in frontend environment variables.

## 2. Configure Render

Configure these variables on the database-backed web service:

- LIVEKIT_URL
- LIVEKIT_API_KEY
- LIVEKIT_API_SECRET

The active database-backed service is munyar-radio-db. The separate munyar-radio fallback service currently does not have the production database connection.

The URL may be copied from LiveKit Cloud as wss://...; the backend converts it to HTTPS for its server-side API client and returns the WSS URL to browsers.

After saving the variables, redeploy the service. The /api/health response should report groupRadio.enabled: true.

## 3. Validate before public launch

- Create a private room and verify that a second guest cannot join without its invite code.
- Create a public room and join from two different devices.
- Verify that a normal guest cannot publish audio before receiving the talk floor.
- Verify that only the current speaker can publish microphone audio.
- Verify that the server revokes publish permission after release and after 60 seconds.
- Test a queued speaker, cancellation, speaker disconnect, and room cleanup.
- Load-test 50 participants before advertising 50-person capacity.

LiveKit Cloud usage may incur charges depending on the selected plan and usage. Review the project's current billing terms before enabling public access.
