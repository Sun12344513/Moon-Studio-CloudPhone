import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendEmailVerification,
  signInWithPopup,
  GoogleAuthProvider,
  reload,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const RESEND_COOLDOWN_SECONDS = 60;
const COOLDOWN_STORAGE_PREFIX = 'moon_email_verify_cd:';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export function isFirebaseClientConfigured(): boolean {
  return Boolean(
    firebaseConfig?.apiKey &&
      firebaseConfig?.projectId &&
      firebaseConfig.projectId !== 'remixed-project-id',
  );
}

export function getResendCooldownRemaining(email: string): number {
  if (typeof window === 'undefined' || !email.trim()) return 0;
  try {
    const raw = window.localStorage.getItem(COOLDOWN_STORAGE_PREFIX + email.trim().toLowerCase());
    if (!raw) return 0;
    const until = Number(raw);
    if (!Number.isFinite(until)) return 0;
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

export function setResendCooldown(email: string, seconds = RESEND_COOLDOWN_SECONDS): void {
  if (typeof window === 'undefined' || !email.trim()) return;
  try {
    const until = Date.now() + seconds * 1000;
    window.localStorage.setItem(COOLDOWN_STORAGE_PREFIX + email.trim().toLowerCase(), String(until));
  } catch {
    // ignore storage errors
  }
}

function generateEphemeralPassword(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('') + '!Aa1';
}

export function mapFirebaseAuthError(err: unknown, isEn: boolean): string {
  const code =
    typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
  if (code === 'auth/operation-not-allowed') {
    return isEn
      ? 'Email/Password sign-in is not enabled yet in Firebase Console. Use "Verify with Google" below or enable Email/Password under Authentication → Sign-in method.'
      : 'Email/Password chưa được bật trong Firebase Console. Bạn có thể bấm "Xác thực nhanh bằng Google" bên dưới hoặc bật Email/Password tại Authentication → Sign-in method.';
  }
  if (code === 'auth/too-many-requests') {
    return isEn
      ? 'Too many requests. Please wait at least 60 seconds before resending.'
      : 'Gửi quá nhiều yêu cầu. Vui lòng chờ tối thiểu 60 giây trước khi gửi lại.';
  }
  if (code === 'auth/email-already-in-use') {
    return isEn
      ? 'This email already has a Firebase verification session. Sign in with your verification password or click "Verify with Google".'
      : 'Email này đã có phiên Firebase trước đó. Hãy nhập mật khẩu xác thực hoặc dùng "Xác thực nhanh bằng Google".';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
    return isEn
      ? 'Incorrect Firebase verification password for this email.'
      : 'Mật khẩu xác thực Firebase chưa đúng cho email này.';
  }
  if (code === 'auth/popup-closed-by-user') {
    return isEn
      ? 'Verification popup was closed before completing.'
      : 'Cửa sổ xác thực Google đã bị đóng trước khi hoàn tất.';
  }
  if (code === 'auth/unauthorized-domain') {
    return isEn
      ? 'This domain is not authorized yet in Firebase Console → Authentication → Settings → Authorized domains.'
      : 'Tên miền này chưa được thêm vào Authorized domains trong Firebase Console → Authentication → Settings.';
  }
  return err instanceof Error ? err.message : isEn ? 'Firebase verification failed.' : 'Xác thực Firebase thất bại.';
}

export const DEFAULT_ADMIN_EMAIL = 'thienanaccphu12@gmail.com';
export const PRESERVED_OWNER_EMAILS = [
  'thienan291006@gmail.com',
  'thienan12344501@gmail.com',
] as const;

export type FirebaseAccountRole = 'owner' | 'admin' | 'user';

export function resolveFirebaseAccountRole(
  email: string | null | undefined,
  emailVerified: boolean,
): FirebaseAccountRole {
  if (!emailVerified || !email) return 'user';
  const normalized = email.trim().toLowerCase();
  if ((PRESERVED_OWNER_EMAILS as readonly string[]).includes(normalized)) return 'owner';
  if (normalized === DEFAULT_ADMIN_EMAIL) return 'admin';
  return 'user';
}

function sanitizeDisplayName(raw: string | null | undefined, email: string): string {
  const fallback = email.split('@')[0] || 'Moon User';
  const cleaned = (raw || fallback).trim().replace(/\s+/g, ' ');
  return (cleaned || 'Moon User').slice(0, 60);
}

function sanitizeUsername(raw: string | null | undefined, email: string): string {
  const fallback = email.split('@')[0] || 'moon_user';
  const cleaned = (raw || fallback).trim().replace(/[^a-zA-Z0-9_.\-]/g, '_');
  return (cleaned || 'moon_user').slice(0, 40);
}

export async function syncAccountProfileInFirestore(
  user: User,
  provider: 'password' | 'google.com',
  profile?: { displayName?: string | null; username?: string | null },
): Promise<void> {
  if (!user.email || !user.emailVerified) return;
  const email = user.email.trim().toLowerCase();
  const role = resolveFirebaseAccountRole(email, true);
  const displayName = sanitizeDisplayName(profile?.displayName ?? user.displayName, email);
  const username = sanitizeUsername(profile?.username, email);

  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);
  try {
    const existingSnap = await getDoc(userRef).catch(() => null);
    if (existingSnap?.exists()) {
      const existingData = existingSnap.data();
      const keptRole =
        role !== 'user'
          ? role
          : existingData.role === 'owner' || existingData.role === 'admin'
            ? existingData.role
            : 'user';
      await setDoc(
        userRef,
        {
          userId: user.uid,
          email,
          displayName,
          username,
          role: keptRole,
          emailVerified: true,
          provider,
          createdAt: existingData.createdAt,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      await setDoc(userRef, {
        userId: user.uid,
        email,
        displayName,
        username,
        role,
        emailVerified: true,
        provider,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    } catch (formatted) {
      console.warn('Firestore user profile sync note:', formatted instanceof Error ? formatted.message : String(formatted));
    }
  }

  if (role === 'owner' || role === 'admin') {
    const adminPath = `admins/${user.uid}`;
    const adminRef = doc(db, 'admins', user.uid);
    try {
      const existingAdmin = await getDoc(adminRef).catch(() => null);
      if (existingAdmin?.exists()) {
        await setDoc(
          adminRef,
          {
            userId: user.uid,
            email,
            role,
            createdAt: existingAdmin.data().createdAt,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } else {
        await setDoc(adminRef, {
          userId: user.uid,
          email,
          role,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, adminPath);
      } catch (formatted) {
        console.warn('Firestore admin registry sync note:', formatted instanceof Error ? formatted.message : String(formatted));
      }
    }
  }
}

export async function recordVerifiedProfileInFirestore(
  user: User,
  provider: 'password' | 'google.com',
): Promise<void> {
  if (!user.email || !user.emailVerified) return;
  const docPath = `userVerifications/${user.uid}`;
  const ref = doc(db, 'userVerifications', user.uid);
  try {
    const snap = await getDocFromServer(ref);
    if (snap.exists()) {
      await setDoc(
        ref,
        {
          userId: user.uid,
          email: user.email.toLowerCase(),
          emailVerified: true,
          provider,
          createdAt: snap.data().createdAt,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    } else {
      await setDoc(ref, {
        userId: user.uid,
        email: user.email.toLowerCase(),
        emailVerified: true,
        provider,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    console.warn('Firestore verification audit note:', docPath, error instanceof Error ? error.message : String(error));
  }
  await syncAccountProfileInFirestore(user, provider);
}

export async function sendFirebaseEmailVerificationLink(
  email: string,
  password?: string,
): Promise<{ alreadyVerified: boolean; idToken: string | null; uid: string; email: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const current = auth.currentUser;
  let user: User;

  if (current && current.email?.toLowerCase() === cleanEmail) {
    await reload(current);
    user = current;
  } else {
    const pass = password && password.length >= 8 ? password : generateEphemeralPassword();
    try {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, pass);
      user = cred.user;
    } catch (err) {
      const code =
        typeof err === 'object' && err && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/email-already-in-use' && password && password.length >= 8) {
        const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
        user = cred.user;
      } else {
        throw err;
      }
    }
  }

  if (user.emailVerified) {
    const idToken = await user.getIdToken(true);
    await recordVerifiedProfileInFirestore(user, 'password');
    return { alreadyVerified: true, idToken, uid: user.uid, email: cleanEmail };
  }

  await sendEmailVerification(user, {
    url: window.location.origin,
    handleCodeInApp: false,
  });
  setResendCooldown(cleanEmail, RESEND_COOLDOWN_SECONDS);
  return { alreadyVerified: false, idToken: null, uid: user.uid, email: cleanEmail };
}

export async function checkFirebaseEmailVerified(expectedEmail: string): Promise<{
  verified: boolean;
  idToken: string | null;
  email: string | null;
}> {
  const current = auth.currentUser;
  if (!current) {
    return { verified: false, idToken: null, email: null };
  }
  await reload(current);
  const actualEmail = current.email?.toLowerCase() || null;
  if (!actualEmail || actualEmail !== expectedEmail.trim().toLowerCase()) {
    return { verified: false, idToken: null, email: actualEmail };
  }
  if (!current.emailVerified) {
    return { verified: false, idToken: null, email: actualEmail };
  }
  const idToken = await current.getIdToken(true);
  await recordVerifiedProfileInFirestore(current, 'password');
  return { verified: true, idToken, email: actualEmail };
}

export async function verifyEmailWithGooglePopup(): Promise<{
  email: string;
  idToken: string;
  uid: string;
}> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  const email = cred.user.email?.trim().toLowerCase() || '';
  if (!email || !cred.user.emailVerified) {
    throw new Error('Google account email is not verified.');
  }
  const idToken = await cred.user.getIdToken(true);
  await recordVerifiedProfileInFirestore(cred.user, 'google.com');
  return { email, idToken, uid: cred.user.uid };
}

export async function signOutFirebaseClient(): Promise<void> {
  if (auth.currentUser) {
    await signOut(auth).catch(() => {});
  }
}
