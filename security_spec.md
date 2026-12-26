# Security Specification (Phase 0 — Payload-First TDD)

## 1. Data Invariants
1. Every tenant-owned record lives under `/tenants/{tenantId}/...` and carries `tenantId == path.tenantId`.
2. Users can only read or list tenant records if they have an active membership doc at `/tenants/{tenantId}/members/{request.auth.uid}`, or are verified Super Admin.
3. Private user PII (`/users/{userId}`) is strictly restricted to the owning UID or verified Super Admin.
4. No user may self-assign `role: 'super_admin'` during signup or profile updates.
5. Bootstrapped Super Admin (`malikforbusines@gmail.com`) is only granted when `request.auth.token.email_verified == true`.
6. Once a `CallRecord` reaches `status == 'completed'`, non-admin clients cannot alter or reopen it.
7. All `createdAt` / `updatedAt` timestamps must match `request.time`.
8. All document IDs match `^[a-zA-Z0-9_\-]+$` with length `<= 128`.
9. Every string and list enforces strict upper bounds; shadow/ghost fields are blocked by `hasOnly(...)`.
10. Audit logs are append-only (no update or delete by tenant members).

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-assigned Super Admin**: `POST /users/{uid}` with `{ role: 'super_admin' }` -> DENIED.
2. **Cross-tenant agent read**: User A calls `GET /tenants/tenantB/agents/agent1` -> DENIED.
3. **TenantId mismatch poisoning**: User A creates `/tenants/tenantA/agents/a1` with `{ tenantId: 'tenantB' }` -> DENIED.
4. **Shadow field injection**: Update agent with `{ name: 'Bot', isVerified: true }` -> DENIED.
5. **Email spoofing**: Token has `email: 'malikforbusines@gmail.com'` with `email_verified: false` -> DENIED.
6. **PII blanket scraping**: User A calls `LIST /users` -> DENIED.
7. **ID poisoning**: Create doc with 200-char ID or spaces/slashes -> DENIED.
8. **Value poisoning**: Update `durationSeconds` or `speakingSpeed` to a string or 1000000 -> DENIED.
9. **Terminal call tampering**: Update completed call's `transcript` or reopen `status: 'active'` -> DENIED.
10. **Audit log deletion**: Tenant owner deletes `/tenants/tenantA/auditLogs/log1` -> DENIED.
11. **Timestamp spoofing**: Create agent with backdated `createdAt` not matching `request.time` -> DENIED.
12. **Unbounded array injection**: Create agent with `enabledTools` containing 50 elements or non-string element -> DENIED.
