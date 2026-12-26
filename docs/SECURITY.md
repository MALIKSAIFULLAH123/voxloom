# Security Architecture

1. **Tenant Isolation:** Every business resource is stored under `/tenants/{tenantId}/...`. Firestore Security Rules verify active membership inside `/tenants/{tenantId}/members/{request.auth.uid}` on every read, list, create, update, and delete.
2. **Verified Admin Checks:** Platform Super Admin access (`malikforbusines@gmail.com` or `/superAdmins/{uid}`) strictly requires `request.auth.token.email_verified == true`.
3. **No Self-Assigned Roles:** User profile creation enforces `role == 'user'`; updates cannot alter `role` or `createdAt`.
4. **Payload Validation:** Every entity enforces string length bounds, numeric ranges, bounded arrays, strict `hasAll`/`hasOnly` keys, and server-verified `request.time` timestamps.
5. **Terminal State Locking:** Completed `calls` documents cannot be modified or reopened by non-admin clients.
6. **Immutable Audit Logs:** `/tenants/{tenantId}/auditLogs` permits append-only creation and blocks updates and deletes.
7. **Server-Side Secrets & SSRF Protection:** `IZWI_API_KEY` and `TELEPHONY_WEBHOOK_SECRET` stay strictly on `server.ts`. Outbound engine URLs reject non-HTTP(S) schemes and cloud metadata endpoints (`169.254.169.254`).
8. **Review Before Production:** Always audit `firestore.rules` and run `firestore.rules.test.ts` against the Firebase Local Emulator Suite before onboarding external paying tenants.
