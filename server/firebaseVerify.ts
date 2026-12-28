import fs from 'node:fs';
import path from 'node:path';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export interface FirebaseAppletConfig {
  projectId: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
}

export interface VerifiedFirebaseToken {
  uid: string;
  email: string;
  emailVerified: boolean;
  provider: string;
}

let cachedConfig: FirebaseAppletConfig | null | undefined;
let cachedApp: App | null = null;

export function getFirebaseProjectConfig(): FirebaseAppletConfig | null {
  if (cachedConfig !== undefined) return cachedConfig;

  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (envProjectId) {
    cachedConfig = {
      projectId: envProjectId,
      apiKey: process.env.VITE_FIREBASE_API_KEY?.trim(),
      authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN?.trim(),
      firestoreDatabaseId: process.env.VITE_FIREBASE_FIRESTORE_DB_ID?.trim(),
    };
    return cachedConfig;
  }

  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(configPath)) {
      const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
      if (raw?.projectId && raw.projectId !== 'remixed-project-id') {
        cachedConfig = raw;
        return cachedConfig;
      }
    }
  } catch {
    // ignore malformed config
  }

  cachedConfig = null;
  return null;
}

export function isFirebaseConfiguredOnServer(): boolean {
  return Boolean(getFirebaseProjectConfig()?.projectId);
}

function getFirebaseAdminApp(): App | null {
  if (cachedApp) return cachedApp;
  const cfg = getFirebaseProjectConfig();
  if (!cfg?.projectId) return null;
  cachedApp = getApps().length ? getApp() : initializeApp({ projectId: cfg.projectId });
  return cachedApp;
}

/**
 * Cryptographically verifies a Firebase ID token using Google public signing certs.
 * Uses only projectId (no IAM roles or service account keys required).
 */
export async function verifyFirebaseEmailToken(idToken: string): Promise<{
  ok: true;
  data: VerifiedFirebaseToken;
} | {
  ok: false;
  code: 'unconfigured' | 'invalid_token' | 'missing_email';
  error: string;
}> {
  const token = (idToken || '').trim();
  if (!token || token.length > 8192) {
    return {
      ok: false,
      code: 'invalid_token',
      error: 'Thiếu hoặc sai định dạng mã xác thực Firebase.',
    };
  }

  const app = getFirebaseAdminApp();
  if (!app) {
    return {
      ok: false,
      code: 'unconfigured',
      error: 'Firebase chưa được cấu hình trên máy chủ này.',
    };
  }

  try {
    const decoded = await getAuth(app).verifyIdToken(token);
    const email = typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : '';
    if (!email) {
      return {
        ok: false,
        code: 'missing_email',
        error: 'Phiên Firebase không chứa địa chỉ email hợp lệ.',
      };
    }
    const provider =
      typeof decoded.firebase?.sign_in_provider === 'string'
        ? decoded.firebase.sign_in_provider
        : 'password';
    return {
      ok: true,
      data: {
        uid: decoded.uid,
        email,
        emailVerified: decoded.email_verified === true,
        provider,
      },
    };
  } catch {
    return {
      ok: false,
      code: 'invalid_token',
      error: 'Mã xác thực Firebase không hợp lệ hoặc đã hết hạn. Vui lòng thử lại.',
    };
  }
}
