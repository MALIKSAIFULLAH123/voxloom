# Deployment Guide

## 1. Web Application & API Control Plane
Deploy to Google AI Studio / Cloud Run Starter Tier or any Node.js 22 host:
```bash
npm install
npm run build
npm start
```
Required environment variables (never expose secrets in `VITE_*` variables):
- `IZWI_BASE_URL` — Public TLS URL of your self-hosted Izwi server
- `IZWI_API_KEY` — Server-side bearer token configured on Izwi
- `TELEPHONY_WEBHOOK_SECRET` — Required when activating live carrier webhooks
- `PAYMENT_PROVIDER` — Keep `none` until live billing credentials are connected

## 2. Self-Hosted Voice Engine (Separate Host)
Run Izwi on a separate Linux server with Docker Compose:
- **Cost-first staging:** CPU droplet/VPS (8–16 GB RAM)
- **Production real-time calls:** GPU instance with NVIDIA L4 / RTX 4090 / A10G + Caddy TLS reverse proxy enforcing `IZWI_API_KEY`.

## 3. Cost Considerations & Free-Tier Limits
- Firebase Firestore Enterprise free tier resets daily at midnight Pacific (50k reads, 40k writes, 50k real-time update units).
- Self-hosted open-source engines eliminate per-token AI vendor fees, but you still pay for compute (GPU/VPS), bandwidth, storage, and SIP carrier minutes.
