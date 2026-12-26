import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, signOut } from 'firebase/auth';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { auth, testConnection } from './lib/firebase';
import {
  ensureUserProfile,
  getTenant,
  isSuperAdminEmail,
  listPlans,
  listUserTenants,
  superAdminListTenants,
  updateUserProfile,
} from './lib/dataService';
import type { Plan, Tenant, UserProfile } from './types/saas';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { OnboardingWizard } from './components/OnboardingWizard';
import { DashboardWorkspace } from './components/DashboardWorkspace';

interface Toast {
  id: number;
  message: string;
  type: 'success' | 'error' | 'info';
}

type ViewMode = 'landing' | 'onboarding' | 'workspace';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [activeTenant, setActiveTenant] = useState<Tenant | null>(null);
  const [workspaces, setWorkspaces] = useState<Array<{ id: string; businessName: string; industry: string }>>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [view, setView] = useState<ViewMode>('landing');
  const [authModalMode, setAuthModalMode] = useState<'login' | 'register' | 'forgot' | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [creatingNewBusiness, setCreatingNewBusiness] = useState(false);

  function pushToast(message: string, type: 'success' | 'error' | 'info' = 'info') {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }

  useEffect(() => {
    testConnection();
    listPlans().then(setPlans).catch(() => undefined);

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUserProfile(null);
        setActiveTenant(null);
        setEmailVerified(false);
        setView('landing');
        setAuthReady(true);
        return;
      }

      try {
        setEmailVerified(fbUser.emailVerified);
        const profile = await ensureUserProfile({
          uid: fbUser.uid,
          email: fbUser.email,
          displayName: fbUser.displayName,
          photoURL: fbUser.photoURL,
          emailVerified: fbUser.emailVerified,
        });
        setUserProfile(profile);

        const isSA = isSuperAdminEmail(fbUser.email, fbUser.emailVerified);
        const memberships = await listUserTenants(fbUser.uid).catch(() => []);
        const wsMap = new Map<string, { id: string; businessName: string; industry: string }>();
        for (const m of memberships) {
          wsMap.set(m.tenantId, { id: m.tenantId, businessName: m.businessName, industry: m.industry });
        }
        if (isSA) {
          const allTenants = await superAdminListTenants().catch(() => []);
          for (const t of allTenants) {
            wsMap.set(t.id, { id: t.id, businessName: t.businessName, industry: t.industry });
          }
        }
        setWorkspaces(Array.from(wsMap.values()));

        let loadedTenant: Tenant | null = null;
        if (profile.activeTenantId) {
          loadedTenant = await getTenant(profile.activeTenantId).catch(() => null);
        }
        if (!loadedTenant && memberships.length > 0) {
          loadedTenant = await getTenant(memberships[0].tenantId).catch(() => null);
        }
        if (!loadedTenant && isSA && wsMap.size > 0) {
          const firstId = Array.from(wsMap.keys())[0];
          loadedTenant = await getTenant(firstId).catch(() => null);
        }
        setActiveTenant(loadedTenant);

        if (loadedTenant && loadedTenant.onboardingCompleted) {
          setView('workspace');
        } else {
          setView('onboarding');
        }
      } catch {
        pushToast('Unable to initialize workspace profile. Please refresh and retry.', 'error');
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsub();
  }, []);

  async function handleSignOut() {
    await signOut(auth);
    setView('landing');
    setActiveTenant(null);
    setWorkspaces([]);
    setCreatingNewBusiness(false);
  }

  async function handleSwitchTenant(tenantId: string) {
    if (!userProfile || tenantId === activeTenant?.id) return;
    try {
      const next = await getTenant(tenantId);
      if (!next) {
        pushToast('Workspace not found.', 'error');
        return;
      }
      setActiveTenant(next);
      await updateUserProfile(userProfile.uid, { activeTenantId: next.id }).catch(() => undefined);
      setUserProfile({ ...userProfile, activeTenantId: next.id });
      pushToast(`Switched to ${next.businessName}.`, 'info');
    } catch {
      pushToast('Unable to switch workspace.', 'error');
    }
  }

  const superAdmin = isSuperAdminEmail(userProfile?.email, emailVerified);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-6 h-6 border-2 border-[#3B82F6] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-400">Initializing Voxloom...</p>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {view === 'landing' && (
        <LandingPage
          plans={plans}
          isAuthenticated={Boolean(userProfile)}
          onOpenAuth={(mode) => setAuthModalMode(mode)}
          onEnterWorkspace={() => setView(activeTenant?.onboardingCompleted ? 'workspace' : 'onboarding')}
          onToast={pushToast}
        />
      )}

      {view === 'onboarding' || creatingNewBusiness ? (
        userProfile && (
          <OnboardingWizard
            user={userProfile}
            existingTenant={creatingNewBusiness ? null : activeTenant}
            onComplete={(t) => {
              setActiveTenant(t);
              setWorkspaces((prev) =>
                prev.some((w) => w.id === t.id)
                  ? prev
                  : [{ id: t.id, businessName: t.businessName, industry: t.industry }, ...prev]
              );
              setCreatingNewBusiness(false);
              setView('workspace');
            }}
            onToast={pushToast}
          />
        )
      ) : null}

      {view === 'workspace' && !creatingNewBusiness && userProfile && activeTenant && (
        <DashboardWorkspace
          user={userProfile}
          tenant={activeTenant}
          workspaces={workspaces}
          plans={plans}
          isSuperAdmin={superAdmin}
          onSwitchTenant={handleSwitchTenant}
          onTenantUpdated={(updated) => {
            setActiveTenant(updated);
            setWorkspaces((prev) =>
              prev.map((w) =>
                w.id === updated.id ? { id: updated.id, businessName: updated.businessName, industry: updated.industry } : w
              )
            );
          }}
          onUserUpdated={setUserProfile}
          onSignOut={handleSignOut}
          onNewBusiness={() => setCreatingNewBusiness(true)}
          onToast={pushToast}
        />
      )}

      {authModalMode && (
        <AuthModal
          initialMode={authModalMode}
          onClose={() => setAuthModalMode(null)}
          onSuccess={() => setAuthModalMode(null)}
        />
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-lg border text-xs shadow-lg ${
              t.type === 'success'
                ? 'bg-[#0F1E1A] border-emerald-800/80 text-emerald-200'
                : t.type === 'error'
                  ? 'bg-[#1F1215] border-red-800/80 text-red-200'
                  : 'bg-[#111827] border-slate-700 text-slate-200'
            }`}
          >
            {t.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            ) : t.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-[#3B82F6] shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-slate-400 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ErrorBoundary>
  );
}
