# API Documentation

Backend routes served by `server.ts` on port `3000`:

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Service health & configured provider flags (no secrets returned). |
| `GET` | `/api/voice/health` | Live reachability check against `IZWI_BASE_URL/v1/models` plus alternative engines metadata. |
| `GET` | `/api/voice/models` | Discovers live model IDs from Izwi (`/v1/models`). |
| `GET` | `/api/voice/voices` | Discovers supported voices from Izwi (`/v1/audio/voices`). Never returns fake voices. |
| `POST` | `/api/voice/chat` | Proxies grounded conversation turns to Izwi `/v1/chat/completions`. Returns `503` when offline. |
| `POST` | `/api/voice/speak` | Proxies TTS synthesis to Izwi `/v1/audio/speech` (returns base64 audio payload). |
| `GET` | `/api/telephony/providers` | Lists telephony adapters (`simulator`, `asterisk`, `sip_trunk`, `forwarding`, `whatsapp`). |
| `POST` | `/api/telephony/simulate-call` | Creates a simulated inbound routing session without carrier charges. |
| `POST` | `/api/telephony/webhooks/:provider` | Protected webhook stub enforcing `TELEPHONY_WEBHOOK_SECRET`. |
| `POST` | `/api/tools/execute` | Validates business tool payloads against strict Zod allowlist schemas. |
| `GET` | `/api/admin/integrations` | **Super Admin only** (verified Firebase ID token). Returns masked integration configs (no secrets). |
| `PUT` | `/api/admin/integrations/:id` | **Super Admin only**. Encrypts and saves provider config/secrets on the server side. |
| `POST` | `/api/admin/integrations/:id/test` | **Super Admin only**. Runs a real live connectivity probe and updates status & timestamp. |
| `WS` | `/ws/realtime` | WebSocket relay from browser microphone stream to Izwi `/v1/realtime`. |
