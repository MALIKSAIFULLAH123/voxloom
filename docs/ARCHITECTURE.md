# Architecture

Voxloom decouples the multi-tenant SaaS control plane from GPU-bound voice inference and carrier telephony:

```
[ Browser / React SPA ]
        │
        ├── Firebase Auth & Firestore (strict tenant subcollection rules)
        │
        └── Express + WebSocket Proxy (server.ts)
                ├── /api/voice/*        → IzwiAdapter → http(s)://IZWI_BASE_URL/v1/*
                ├── /ws/realtime        → WS Proxy    → ws(s)://IZWI_BASE_URL/v1/realtime
                ├── /api/telephony/*    → Simulator / Asterisk / SIP Webhook abstraction
                └── /api/tools/execute  → Zod-validated safe tool execution layer
```

## Key Design Decisions
- **Multi-Tenant Isolation:** Every business resource lives under `/tenants/{tenantId}/...` subcollections. Firestore rules verify active membership in `/tenants/{tenantId}/members/{request.auth.uid}` or verified Super Admin status.
- **No Cloud Functions Required for MVP:** Direct client-to-Firestore reads/writes protected by hardened security rules keep the MVP compatible with free-tier/Spark constraints.
- **Zero Paid AI Lock-In:** No OpenAI APIs are called. Voice inference routes strictly to self-hosted Izwi.
