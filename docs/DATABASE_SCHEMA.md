# Database Schema (Firestore)

All entities are synchronized verbatim with `firebase-blueprint.json` and `firestore.rules`.

## Collections
| Path | Purpose | Read Scope |
|---|---|---|
| `/users/{userId}` | Private user profile & PII | Owner or Super Admin |
| `/superAdmins/{adminUid}` | Verified platform admin registry | Owner or Super Admin |
| `/userTenants/{userId}/memberships/{tenantId}` | Tenant discovery index per user | Owner or Super Admin |
| `/tenants/{tenantId}` | Business workspace root | Tenant Member or Super Admin |
| `/tenants/{tenantId}/members/{memberUid}` | Workspace role (`owner`, `admin`, `staff`) | Tenant Member or Super Admin |
| `/tenants/{tenantId}/agents/{agentId}` | AI voice agent identity, voice, tools | Tenant Member or Super Admin |
| `/tenants/{tenantId}/phoneNumbers/{numberId}` | Lines & routing assignments | Tenant Member or Super Admin |
| `/tenants/{tenantId}/knowledgeDocs/{docId}` | Menus, FAQs, services, pricing, policies | Tenant Member or Super Admin |
| `/tenants/{tenantId}/calls/{callId}` | Call logs, transcripts, outcomes, consent | Tenant Member or Super Admin |
| `/tenants/{tenantId}/actions/{actionId}` | Reservations, orders, appointments, customers | Tenant Member or Super Admin |
| `/tenants/{tenantId}/auditLogs/{logId}` | Immutable append-only audit trail | Tenant Admin or Super Admin |
| `/plans/{planId}` | Subscription tiers & limits | Public read / Super Admin write |
| `/contactInquiries/{inquiryId}` | Landing page contact messages | Public create / Super Admin read |

## Quota & Index Notes
- All list queries apply explicit `limit(...)` bounds.
- Growing per-tenant datasets live in subcollections rather than unbounded arrays.
- `completed` call records are terminal-locked against non-admin mutations.
