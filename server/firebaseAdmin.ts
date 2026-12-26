import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';

export interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadAppletConfig(): FirebaseAppletConfig {
  const candidates = [
    path.join(MODULE_ROOT, 'firebase-applet-config.json'),
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const raw = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
          projectId?: string;
          firestoreDatabaseId?: string;
        };
        if (raw.projectId) {
          return {
            projectId: raw.projectId,
            firestoreDatabaseId: raw.firestoreDatabaseId || undefined,
          };
        }
      }
    } catch {
      // fall through
    }
  }
  return {
    projectId: (process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || '').trim(),
    firestoreDatabaseId: (process.env.FIRESTORE_DATABASE_ID || '').trim() || undefined,
  };
}

export const firebaseAppletConfig = loadAppletConfig();

let cachedApp: App | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let dbInitAttempted = false;

export function getAdminApp(): App | null {
  if (cachedApp) return cachedApp;
  if (!firebaseAppletConfig.projectId) return null;
  try {
    cachedApp = getApps().length
      ? getApp()
      : initializeApp({ projectId: firebaseAppletConfig.projectId });
    return cachedApp;
  } catch {
    return null;
  }
}

export function getAdminAuth(): Auth | null {
  if (cachedAuth) return cachedAuth;
  const app = getAdminApp();
  if (!app) return null;
  try {
    cachedAuth = getAuth(app);
    return cachedAuth;
  } catch {
    return null;
  }
}

export function getAdminDb(): Firestore | null {
  if (cachedDb) return cachedDb;
  if (dbInitAttempted) return null;
  dbInitAttempted = true;
  const app = getAdminApp();
  if (!app) return null;
  try {
    cachedDb = firebaseAppletConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseAppletConfig.firestoreDatabaseId)
      : getFirestore(app);
    return cachedDb;
  } catch {
    return null;
  }
}

export function isAdminFirestoreConfigured(): boolean {
  return Boolean(getAdminDb());
}

/**
 * Normalizes a phone number string to E.164-like canonical form (`+923001234567`).
 * Strips spaces, dashes, parentheses, and SIP URI wrappers.
 */
export function normalizeE164(raw: string): string {
  const trimmed = raw.trim();
  const sipMatch = trimmed.match(/^sip:([^@;>]+)/i);
  const candidate = sipMatch ? sipMatch[1] : trimmed;
  const hasPlus = candidate.startsWith('+');
  const digits = candidate.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : `+${digits}`;
}

export function isValidFirestoreId(id: string): boolean {
  return /^[a-zA-Z0-9_\-]{1,128}$/.test(id);
}
