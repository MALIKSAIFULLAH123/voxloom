/**
 * Dirty Dozen Security Rule Verification Spec (Reference Runner)
 *
 * To execute against the local Firestore emulator:
 * 1. Install @firebase/rules-unit-testing
 * 2. Run: npx firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */

export const DIRTY_DOZEN_PAYLOADS = [
  {
    id: 'DD-01',
    name: 'Self-assigned Super Admin on user creation',
    path: '/users/user_a',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'user_a', email: 'a@example.com', displayName: 'A', role: 'super_admin', onboardingCompleted: false },
  },
  {
    id: 'DD-02',
    name: 'Cross-tenant agent read by non-member',
    path: '/tenants/tenant_b/agents/agent_1',
    expected: 'PERMISSION_DENIED',
    actor: 'user_a',
  },
  {
    id: 'DD-03',
    name: 'TenantId mismatch poisoning in subcollection create',
    path: '/tenants/tenant_a/agents/agent_x',
    expected: 'PERMISSION_DENIED',
    payload: { tenantId: 'tenant_b', name: 'Spoof' },
  },
  {
    id: 'DD-04',
    name: 'Shadow field injection on update',
    path: '/tenants/tenant_a/agents/agent_1',
    expected: 'PERMISSION_DENIED',
    payload: { name: 'Valid', isVerified: true },
  },
  {
    id: 'DD-05',
    name: 'Unverified email spoofing as Super Admin',
    path: '/tenants/tenant_b',
    expected: 'PERMISSION_DENIED',
    token: { email: 'malikforbusines@gmail.com', email_verified: false },
  },
  {
    id: 'DD-06',
    name: 'PII blanket list query on /users',
    path: '/users',
    expected: 'PERMISSION_DENIED',
    actor: 'user_a',
  },
  {
    id: 'DD-07',
    name: 'ID poisoning exceeding 128 chars',
    path: `/tenants/tenant_a/agents/${'a'.repeat(200)}`,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Value poisoning on speakingSpeed',
    path: '/tenants/tenant_a/agents/agent_1',
    expected: 'PERMISSION_DENIED',
    payload: { speakingSpeed: 999 },
  },
  {
    id: 'DD-09',
    name: 'Terminal call reopening after completed status',
    path: '/tenants/tenant_a/calls/call_completed',
    expected: 'PERMISSION_DENIED',
    payload: { status: 'active', transcript: 'Tampered' },
  },
  {
    id: 'DD-10',
    name: 'Audit log deletion by tenant admin',
    path: '/tenants/tenant_a/auditLogs/log_1',
    expected: 'PERMISSION_DENIED',
    operation: 'delete',
  },
  {
    id: 'DD-11',
    name: 'Client-supplied backdated createdAt timestamp',
    path: '/tenants/tenant_a/knowledgeDocs/doc_1',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
  {
    id: 'DD-12',
    name: 'Unbounded enabledTools array (> 15 items)',
    path: '/tenants/tenant_a/agents/agent_1',
    expected: 'PERMISSION_DENIED',
    payload: { enabledTools: Array.from({ length: 20 }, (_, i) => `tool_${i}`) },
  },
];
