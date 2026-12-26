# Voice Engine Integration

## Inspected Official Repositories

### 1. Primary Engine: `izwi-ai/izwi`
- **Repository:** https://github.com/izwi-ai/izwi
- **License:** Apache-2.0 (verify separate model-weight licenses and commercial API clauses for third-party weights before large-scale commercial deployment)
- **Architecture:** Local-first Rust runtime (Candle inference) exposing OpenAI-compatible HTTP and WebSocket APIs on port `8080`.
- **Key Endpoints Used by Voxloom:**
  - `GET /v1/models` — dynamic model discovery
  - `GET /v1/audio/voices` — supported built-in / cloned voice discovery
  - `POST /v1/chat/completions` — LLM responses with tool calling
  - `POST /v1/audio/speech` — streaming/whole TTS (WAV, MP3, Opus, FLAC, PCM)
  - `WS /v1/realtime` — full-duplex speech-to-speech sessions
  - `WS /v1/realtime/media-stream` — carrier phone media-stream integration
- **Typical Open-Weight Model Families:**
  - TTS: Kokoro-82M (Apache-2.0), Qwen3-TTS (Apache-2.0), Fish Audio (check separate commercial license terms before reselling API access)
  - STT/ASR: NVIDIA Parakeet TDT (CC-BY-4.0, attribution required), Whisper (`whisper-large-v3-turbo`)
  - LLM: Qwen 3.x family (Apache-2.0)

### 2. Alternative Benchmark Pipeline: `huggingface/speech-to-speech`
- **Repository:** https://github.com/huggingface/speech-to-speech
- **License:** Apache-2.0 (model weights carry their own licenses)
- **Pipeline:** `Silero VAD → Parakeet/Whisper STT → Qwen LLM → Qwen3-TTS`
- **Integration Role:** Adapter stub (`hf_s2s`) kept isolated for benchmarking and fallback evaluation; not merged directly into the Node/React codebase.

### 3. Optional Orchestrator: `pipecat-ai/pipecat`
- **Repository:** https://github.com/pipecat-ai/pipecat
- **License:** BSD-2-Clause
- **Integration Role:** Optional real-time WebSocket/SIP workflow orchestration layer for complex multi-agent handoffs or Twilio/Telnyx/Exotel/Plivo carrier bridges.

## Local Hardware Requirements
- **CPU Evaluation (Izwi CPU Docker):** 8+ GB RAM, modern multi-core CPU (expect higher turn latency).
- **Production Real-Time Voice (Izwi CUDA):** NVIDIA Ampere+ GPU (compute capability 8.0+, 12–24 GB VRAM recommended, e.g., L4/RTX 3090/4090/A10G) with NVIDIA Container Toolkit.

## Environment Limitation Notice
This cloud preview environment cannot clone external GitHub repositories or run GPU Docker containers inside the web sandbox. Run Izwi separately via `docker compose --profile izwi-cpu up -d izwi` (or `izwi-cuda`), expose it securely behind TLS, and point `IZWI_BASE_URL` and `IZWI_API_KEY` at it.
