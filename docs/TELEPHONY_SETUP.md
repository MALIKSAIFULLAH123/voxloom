# Telephony Setup

Voxloom ships with a **provider-independent telephony abstraction** and an **Incoming Call Simulator** so you can test end-to-end agent routing before paying for carrier services.

## Call Flow
```
Customer → Carrier / PSTN / Mobile Forwarding
        → SIP Trunk or Asterisk PBX (AudioSocket / Media Stream)
        → Izwi /v1/realtime/media-stream
        → Assigned Tenant AI Agent + Knowledge Base + Safe Tools
        → Call Log & Usage persisted in Firestore
```

## Important Real-World Constraints
- A standard SIM card or landline (such as PTCL) **cannot** connect automatically to a SaaS web app without carrier-supported call forwarding, SIP trunking, porting, or a GSM-to-SIP gateway.
- Free open-source software (Izwi, Asterisk) does **not** include free phone numbers or free PSTN minutes.
- WhatsApp Business Calling requires official Meta eligibility, business verification, and API credentials.

## Enabling Asterisk Locally
Start the optional PBX profile in `docker-compose.yml`:
```bash
docker compose --profile telephony up -d asterisk
```
Configure `ASTERISK_ARI_URL`, `ASTERISK_ARI_USER`, `ASTERISK_ARI_PASSWORD`, and `TELEPHONY_WEBHOOK_SECRET` in `.env` before testing against a real carrier DID.
