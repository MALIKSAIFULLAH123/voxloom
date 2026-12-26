# Voxloom — Multi-Tenant AI Voice Agent SaaS

Voxloom is a multi-tenant AI voice agent platform designed around a cost-first, self-hosted voice architecture:

- **Control Plane:** React + TypeScript + Vite + Tailwind CSS + Express/WebSocket (`server.ts`)
- **Database & Auth:** Firebase Cloud Firestore (Enterprise/Spark-compatible) & Firebase Authentication
- **Primary Voice Engine:** [izwi-ai/izwi](https://github.com/izwi-ai/izwi) (Apache-2.0, self-hosted Rust server with OpenAI-compatible `/v1` API, `/v1/realtime`, and `/v1/realtime/media-stream`)
- **Optional Alternatives:** [huggingface/speech-to-speech](https://github.com/huggingface/speech-to-speech) (Apache-2.0) and [pipecat-ai/pipecat](https://github.com/pipecat-ai/pipecat) (BSD-2-Clause)

## Local Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in `IZWI_BASE_URL` (and optional `IZWI_API_KEY`).
3. Start the self-hosted Izwi voice engine (separate container):
   ```bash
   # CPU
   docker compose --profile izwi-cpu up -d izwi

   # NVIDIA GPU (CUDA)
   docker compose --profile izwi-cuda up -d izwi-cuda
   ```
   Alternatively, clone and run Izwi directly:
   ```bash
   git clone https://github.com/izwi-ai/izwi.git
   cd izwi
   docker compose up -d
   ```
4. Start Voxloom web app & API server:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000`.

## Honest Integration Notes
- **Browser Preview Mode:** When Izwi is offline (for example inside a cloud preview sandbox without GPU containers), the Voice Testing Playground clearly reports **Izwi Offline** and offers a local Browser Preview Mode (Web Speech API + tenant-scoped knowledge base retrieval + tool schema validation) without calling paid APIs.
- **Voice Discovery:** Voice dropdowns strictly show only voice IDs returned by Izwi's `/v1/audio/voices` endpoint.
- **Telephony:** Real PSTN, SIM, landline (e.g., PTCL), or WhatsApp calls require real SIP trunking, Asterisk PBX, or carrier-supported forwarding credentials.
- **Billing:** Payment collection uses an abstraction flag (`PAYMENT_PROVIDER=none`) and does not simulate received payments.

## Documentation
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/DATABASE_SCHEMA.md](docs/DATABASE_SCHEMA.md)
- [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md)
- [docs/VOICE_ENGINE_INTEGRATION.md](docs/VOICE_ENGINE_INTEGRATION.md)
- [docs/TELEPHONY_SETUP.md](docs/TELEPHONY_SETUP.md)
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)
- [docs/SECURITY.md](docs/SECURITY.md)
