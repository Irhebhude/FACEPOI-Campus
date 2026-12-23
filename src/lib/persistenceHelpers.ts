/**
 * Pure, framework-independent helpers for resilient Firebase persistence,
 * Email/Password authentication error handling, and stale-cache-safe merging.
 */

export interface FormattedEmailAuthError {
  code: string;
  title: string;
  message: string;
  retryable: boolean;
}

function extractAuthErrorCode(error: unknown): string {
  if (!error) return '';
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const c = (error as { code?: unknown }).code;
    if (typeof c === 'string') return c;
  }
  const msg = error instanceof Error ? error.message : String(error);
  const match = msg.match(/\b(auth\/[a-z0-9-]+)\b/i);
  if (match) return match[1].toLowerCase();
  if (msg.includes('INVALID_LOGIN_CREDENTIALS') || msg.includes('INVALID_PASSWORD')) {
    return 'auth/invalid-credential';
  }
  if (msg.includes('EMAIL_EXISTS')) return 'auth/email-already-in-use';
  if (msg.includes('EMAIL_NOT_FOUND')) return 'auth/user-not-found';
  if (msg.includes('WEAK_PASSWORD')) return 'auth/weak-password';
  if (msg.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) return 'auth/too-many-requests';
  if (msg.includes('OPERATION_NOT_ALLOWED')) return 'auth/operation-not-allowed';
  return '';
}

export function formatEmailAuthError(error: unknown): FormattedEmailAuthError {
  const code = extractAuthErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error || '');

  switch (code) {
    case 'auth/email-already-in-use':
      return {
        code,
        title: 'Account Already Exists',
        message:
          'An account with this email already exists. Sign in with your password, use Google Sign-In if you registered with Google, or reset your password.',
        retryable: false,
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return {
        code,
        title: 'Incorrect Email or Password',
        message:
          'We could not sign you in with those credentials. Double-check your email and password, use Forgot Password to reset it, or try Google Sign-In if you created this account with Google.',
        retryable: true,
      };
    case 'auth/invalid-email':
      return {
        code,
        title: 'Invalid Email Address',
        message: 'Enter a valid email address (for example, student@university.edu.ng).',
        retryable: true,
      };
    case 'auth/weak-password':
      return {
        code,
        title: 'Password Too Weak',
        message: 'Choose a stronger password with at least 6 characters (8+ with letters and numbers recommended).',
        retryable: true,
      };
    case 'auth/too-many-requests':
      return {
        code,
        title: 'Too Many Attempts',
        message:
          'Too many failed attempts were detected. Wait a few minutes before trying again, or reset your password.',
        retryable: false,
      };
    case 'auth/user-disabled':
      return {
        code,
        title: 'Account Disabled',
        message: 'This account has been disabled. Contact facepoicampus@gmail.com for assistance.',
        retryable: false,
      };
    case 'auth/operation-not-allowed':
      return {
        code,
        title: 'Email Sign-In Disabled',
        message:
          'Email/Password sign-in is not currently enabled in Firebase Authentication. Contact the administrator or continue with Google Sign-In.',
        retryable: false,
      };
    case 'auth/requires-recent-login':
      return {
        code,
        title: 'Recent Sign-In Required',
        message: 'For your security, sign out and sign back in before linking or updating your password.',
        retryable: false,
      };
    case 'auth/provider-already-linked':
      return {
        code,
        title: 'Already Linked',
        message: 'Email & Password sign-in is already linked to your account.',
        retryable: false,
      };
    case 'auth/credential-already-in-use':
      return {
        code,
        title: 'Email Already Linked Elsewhere',
        message: 'These email credentials are already linked to another account.',
        retryable: false,
      };
    case 'auth/network-request-failed':
      return {
        code,
        title: 'Network Error',
        message: 'Could not reach Firebase Authentication. Check your internet connection and try again.',
        retryable: true,
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        title: 'Domain Not Authorized',
        message:
          'This domain is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.',
        retryable: false,
      };
    case 'auth/expired-action-code':
      return {
        code,
        title: 'Reset Link Expired',
        message: 'This password reset link has expired. Request a new reset link and open the latest email.',
        retryable: false,
      };
    case 'auth/invalid-action-code':
      return {
        code,
        title: 'Invalid or Used Reset Link',
        message:
          'This password reset link is invalid or has already been used. Request a fresh password reset email.',
        retryable: false,
      };
    case 'auth/unauthorized-continue-uri':
    case 'auth/invalid-continue-uri':
    case 'auth/missing-continue-uri':
      return {
        code,
        title: 'Reset Redirect Domain Pending',
        message:
          'The redirect domain is not yet allowlisted in Firebase Authentication. Request a standard reset email or contact support.',
        retryable: true,
      };
    case 'auth/missing-email':
      return {
        code,
        title: 'Email Required',
        message: 'Enter your registered email address first.',
        retryable: true,
      };
    default:
      return {
        code: code || 'auth/unknown',
        title: 'Authentication Error',
        message: rawMessage || 'Authentication failed. Please try again.',
        retryable: true,
      };
  }
}

export const CANONICAL_ACTION_HANDLER_PATH = '/auth/action';
export const MISSING_PRODUCTION_ORIGIN_ERROR =
  'Production origin (VITE_PUBLIC_APP_ORIGIN) is not configured. Set VITE_PUBLIC_APP_ORIGIN to your official HTTPS FACEPOI CAMPUS domain, add that hostname in Firebase Console → Authentication → Settings → Authorized domains, and set the Firebase email template Action URL to <VITE_PUBLIC_APP_ORIGIN>/auth/action before sending recovery or verification emails.';

export interface PasswordResetLinkParams {
  oobCode: string;
  continueUrl?: string;
}

export type FirebaseActionMode = 'resetPassword' | 'verifyEmail' | 'recoverEmail' | 'invalid';

export interface FirebaseActionLinkParams {
  mode: FirebaseActionMode | null;
  oobCode: string | null;
  apiKey?: string;
  continueUrl?: string;
  lang?: string;
  isActionRoute: boolean;
}

const ACTION_ROUTE_PATHS = new Set<string>([
  '/auth/action',
  '/reset-password',
  '/__/auth/action',
]);

/**
 * Checks whether a hostname is localhost, a temporary AI Studio preview URL,
 * an obsolete hosting domain, or a default Firebase Hosting domain that must
 * never be used as a permanent production link destination.
 */
export function isTemporaryOrLocalHost(hostname = ''): boolean {
  const host = (hostname || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (/^ais-(?:dev|pre|mob)-.+\.run\.app$/.test(host)) return true;
  if (host.endsWith('.firebaseapp.com') || host.endsWith('.web.app')) return true;
  if (host === 'searchpoi.workers.dev' || host.endsWith('.searchpoi.workers.dev')) return true;
  return false;
}

/**
 * Resolves the single environment-controlled canonical HTTPS production origin
 * from VITE_PUBLIC_APP_ORIGIN. Returns null if unset, malformed, non-HTTPS,
 * temporary, local, obsolete, or a default Firebase Hosting domain.
 */
export function resolveProductionAppOrigin(envOrigin?: string | null): string | null {
  const candidate = (envOrigin || '').trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' || isTemporaryOrLocalHost(parsed.hostname)) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Canonical email-action handler URL to configure in Firebase Console -> Authentication -> Templates.
 * Distinct from continueUrl (the return destination after completing the action).
 */
export function buildEmailActionHandlerUrl(envOrigin?: string | null): string | null {
  const origin = resolveProductionAppOrigin(envOrigin);
  return origin ? `${origin}${CANONICAL_ACTION_HANDLER_PATH}` : null;
}

/**
 * Canonical password-reset continue URL passed to sendPasswordResetEmail(auth, email, { url }).
 * Returns null if VITE_PUBLIC_APP_ORIGIN is not configured to a valid permanent origin.
 */
export function buildPasswordResetContinueUrl(envOrigin?: string | null): string | null {
  const origin = resolveProductionAppOrigin(envOrigin);
  return origin ? `${origin}/?authAction=passwordReset` : null;
}

/**
 * Canonical email-verification continue URL passed to sendEmailVerification(user, { url }).
 * Returns null if VITE_PUBLIC_APP_ORIGIN is not configured to a valid permanent origin.
 */
export function buildEmailVerifyContinueUrl(envOrigin?: string | null): string | null {
  const origin = resolveProductionAppOrigin(envOrigin);
  return origin ? `${origin}/?authAction=emailVerified` : null;
}

/**
 * Checks whether a pathname is a dedicated password reset / Firebase auth action route.
 */
export function isAuthActionRoute(pathname = ''): boolean {
  const normalized = (pathname || '').replace(/\/+$/, '').toLowerCase();
  return ACTION_ROUTE_PATHS.has(normalized);
}

/**
 * Ensures continueUrl is strictly same-origin (current origin or configured canonical origin)
 * or a safe relative path (prevents open redirects).
 */
export function isSafeContinueUrl(
  candidate: string | undefined,
  currentOrigin: string,
  extraAllowedOrigin?: string | null
): boolean {
  if (!candidate) return false;
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  try {
    const target = new URL(trimmed);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return false;
    const allowedOrigins = new Set<string>();
    try {
      allowedOrigins.add(new URL(currentOrigin).origin);
    } catch {
      // ignore invalid currentOrigin
    }
    if (extraAllowedOrigin) {
      try {
        allowedOrigins.add(new URL(extraAllowedOrigin).origin);
      } catch {
        // ignore invalid extra origin
      }
    }
    return allowedOrigins.has(target.origin);
  } catch {
    return false;
  }
}

/**
 * Extracts Firebase email action parameters (mode, oobCode, apiKey, continueUrl, lang)
 * from pathname, query string, or hash fragment without discarding or corrupting values.
 */
export function parseFirebaseActionLinkParams(
  pathname: string,
  search: string,
  hash = ''
): FirebaseActionLinkParams {
  const isActionRoute = isAuthActionRoute(pathname);
  const parseParams = (raw: string) => {
    const cleaned = (raw || '').replace(/^[?#]/, '').trim();
    return cleaned ? new URLSearchParams(cleaned) : null;
  };

  const query = parseParams(search);
  const frag = parseParams(hash);
  const pick = (key: string): string => (query?.get(key) || frag?.get(key) || '').trim();

  const rawMode = pick('mode');
  const rawCode = pick('oobCode');
  const rawApiKey = pick('apiKey');
  const rawContinue = pick('continueUrl');
  const rawLang = pick('lang');

  const validCode = rawCode.length >= 4 && !/\s/.test(rawCode) ? rawCode : null;

  if (rawMode === 'resetPassword' || rawMode === 'verifyEmail' || rawMode === 'recoverEmail') {
    return {
      mode: validCode ? rawMode : 'invalid',
      oobCode: validCode,
      ...(rawApiKey ? { apiKey: rawApiKey } : {}),
      ...(rawContinue ? { continueUrl: rawContinue } : {}),
      ...(rawLang ? { lang: rawLang } : {}),
      isActionRoute,
    };
  }

  if (isActionRoute) {
    return {
      mode: rawMode || rawCode ? 'invalid' : 'resetPassword',
      oobCode: validCode,
      ...(rawApiKey ? { apiKey: rawApiKey } : {}),
      ...(rawContinue ? { continueUrl: rawContinue } : {}),
      ...(rawLang ? { lang: rawLang } : {}),
      isActionRoute: true,
    };
  }

  return {
    mode: null,
    oobCode: null,
    isActionRoute: false,
  };
}

/**
 * Extracts Firebase password reset parameters from window.location.search or hash.
 */
export function parsePasswordResetLinkParams(
  search: string,
  hash = ''
): PasswordResetLinkParams | null {
  const parsed = parseFirebaseActionLinkParams('/', search, hash);
  if (parsed.mode === 'resetPassword' && parsed.oobCode) {
    return {
      oobCode: parsed.oobCode,
      ...(parsed.continueUrl ? { continueUrl: parsed.continueUrl } : {}),
    };
  }
  return null;
}

/**
 * Validates new password inputs for password reset and password linking flows.
 */
export function validateNewPassword(
  password: string,
  confirmPassword: string
): { ok: true } | { ok: false; error: string } {
  if (!password || password.length < 6) {
    return { ok: false, error: 'Password must be at least 6 characters long.' };
  }
  if (password.length > 128) {
    return { ok: false, error: 'Password must be 128 characters or fewer.' };
  }
  if (password !== confirmPassword) {
    return { ok: false, error: 'Passwords do not match. Please re-enter them carefully.' };
  }
  return { ok: true };
}

export function deriveHandleFromName(fullName: string, uid: string): string {
  const cleaned = (fullName || 'student')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 18);
  const suffix = (uid || 'user').replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 4);
  const base = cleaned.length >= 2 ? cleaned : 'student';
  return `@${base}${suffix}`.slice(0, 48);
}

export interface InitialUserDocInput {
  ownerId: string;
  email: string;
  fullName: string;
  universityId: string;
  universityShortName?: string;
  faculty?: string;
  department?: string;
  level?: string;
  studentCategory?: 'current_student' | 'graduate_alumni' | 'postgraduate' | 'former_student';
  admissionYear?: number;
  matricNumber?: string;
  identityKey?: string;
  verificationStatus?: 'unverified' | 'pending' | 'manual_review' | 'source_unavailable';
  bio?: string;
  avatarDataUrl?: string;
  avatarUrl?: string;
  coverDataUrl?: string;
  coverUrl?: string;
  age?: number;
  birthYear?: number;
  birthDate?: string;
}

/**
 * Builds schema-valid initial Firestore documents for `users/{uid}` and
 * `publicProfiles/{uid}` that strictly obey `firestore.rules` `allow create`
 * invariants (role === 'student', no founder flags, allowed initial status).
 * Never auto-verifies student identity without authoritative server evidence.
 */
export function buildInitialUserDocPayloads<TStamp>(
  input: InitialUserDocInput,
  serverTimestampValue: TStamp
): {
  privateDoc: Record<string, unknown>;
  publicDoc: Record<string, unknown>;
} {
  const safeName = (input.fullName || input.email.split('@')[0] || 'Student')
    .trim()
    .slice(0, 120);
  const normalizedName = safeName.length >= 2 ? safeName : 'Student';
  const safeEmail = input.email.trim().slice(0, 160);
  const safeUniversityId = (input.universityId || 'uniben').trim().slice(0, 64);
  const handle = deriveHandleFromName(normalizedName, input.ownerId);
  const verificationStatus = input.verificationStatus || 'unverified';

  const privateDoc: Record<string, unknown> = {
    ownerId: input.ownerId,
    fullName: normalizedName,
    handle,
    email: safeEmail,
    universityId: safeUniversityId,
    verificationStatus,
    role: 'student',
    isFounderOwner: false,
    isOnline: true,
    lastSeenAt: serverTimestampValue,
    createdAt: serverTimestampValue,
    updatedAt: serverTimestampValue,
  };

  const publicDoc: Record<string, unknown> = {
    ownerId: input.ownerId,
    displayName: normalizedName,
    handle,
    universityId: safeUniversityId,
    verificationStatus,
    role: 'student',
    isFounderOwner: false,
    isOnline: true,
    lastSeenAt: serverTimestampValue,
    updatedAt: serverTimestampValue,
  };

  if (input.universityShortName) {
    publicDoc.universityShortName = input.universityShortName.trim().slice(0, 24);
  }
  if (input.faculty) {
    const f = input.faculty.trim().slice(0, 140);
    privateDoc.faculty = f;
    publicDoc.faculty = f;
  }
  if (input.department) {
    const d = input.department.trim().slice(0, 140);
    privateDoc.department = d;
    publicDoc.department = d;
  }
  if (input.level) {
    const l = input.level.trim().slice(0, 24);
    privateDoc.level = l;
    publicDoc.level = l;
  }
  if (input.studentCategory) {
    privateDoc.studentCategory = input.studentCategory;
    publicDoc.studentCategory = input.studentCategory;
  }
  if (
    typeof input.admissionYear === 'number' &&
    Number.isInteger(input.admissionYear) &&
    input.admissionYear >= 1950 &&
    input.admissionYear <= 2199
  ) {
    privateDoc.admissionYear = input.admissionYear;
    publicDoc.admissionYear = input.admissionYear;
  }
  if (input.matricNumber) {
    const m = input.matricNumber.trim().slice(0, 64);
    privateDoc.matricNumber = m;
    publicDoc.matricNumber = m;
  }
  if (input.identityKey) {
    privateDoc.identityKey = input.identityKey.trim().slice(0, 160);
  }
  if (typeof input.bio === 'string') {
    const b = input.bio.trim().slice(0, 400);
    privateDoc.bio = b;
    publicDoc.bio = b;
  }
  if (input.avatarDataUrl && input.avatarDataUrl.length <= 350_000) {
    privateDoc.avatarDataUrl = input.avatarDataUrl;
    publicDoc.avatarDataUrl = input.avatarDataUrl;
  }
  if (input.avatarUrl && input.avatarUrl.length <= 500) {
    privateDoc.avatarUrl = input.avatarUrl;
    publicDoc.avatarUrl = input.avatarUrl;
  }
  if (input.coverDataUrl && input.coverDataUrl.length <= 450_000) {
    privateDoc.coverDataUrl = input.coverDataUrl;
    publicDoc.coverDataUrl = input.coverDataUrl;
  }
  if (input.coverUrl && input.coverUrl.length <= 500) {
    privateDoc.coverUrl = input.coverUrl;
    publicDoc.coverUrl = input.coverUrl;
  }
  if (typeof input.age === 'number' && Number.isInteger(input.age) && input.age >= 13 && input.age <= 120) {
    privateDoc.age = input.age;
    publicDoc.age = input.age;
  }
  if (
    typeof input.birthYear === 'number' &&
    Number.isInteger(input.birthYear) &&
    input.birthYear >= 1900 &&
    input.birthYear <= 2020
  ) {
    privateDoc.birthYear = input.birthYear;
    publicDoc.birthYear = input.birthYear;
  }
  if (input.birthDate && input.birthDate.trim().length <= 32) {
    const bd = input.birthDate.trim();
    privateDoc.birthDate = bd;
    publicDoc.birthDate = bd;
  }

  return { privateDoc, publicDoc };
}

export function normalizeTimestampToIso(value: unknown, fallback?: string): string {
  if (!value) return fallback || new Date().toISOString();
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? fallback || new Date().toISOString() : new Date(ms).toISOString();
  }
  if (typeof value === 'object' && value !== null) {
    const maybeTs = value as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      try {
        return maybeTs.toDate().toISOString();
      } catch {
        // ignore
      }
    }
    if (typeof maybeTs.seconds === 'number') {
      return new Date(maybeTs.seconds * 1000).toISOString();
    }
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  return fallback || new Date().toISOString();
}

function getRecordMs(rec: { updatedAt?: string; createdAt?: string }): number {
  const raw = rec.updatedAt || rec.createdAt || '';
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Merges two record lists by `id`, always keeping the newer record based on
 * `updatedAt` (falling back to `createdAt`). Prevents stale localStorage caches
 * from overwriting newer Firestore records.
 */
export function mergeNewerRecords<
  T extends { id: string; updatedAt?: string; createdAt?: string },
>(existing: T[], incoming: T[], maxItems = 50): T[] {
  const map = new Map<string, T>();
  for (const item of existing) {
    if (item?.id) map.set(item.id, item);
  }
  for (const item of incoming) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      continue;
    }
    const prevMs = getRecordMs(prev);
    const nextMs = getRecordMs(item);
    if (nextMs >= prevMs) {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => getRecordMs(b) - getRecordMs(a))
    .slice(0, maxItems);
}

export function isOfflinePersistenceError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  return (
    code === 'unavailable' ||
    code === 'failed-precondition' ||
    msg.includes('client is offline') ||
    msg.includes('network-request-failed') ||
    msg.includes('Failed to fetch')
  );
}

export function sanitizeDocId(raw: string): string {
  const cleaned = (raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 140);
  return cleaned || `doc_${Date.now()}`;
}

export interface SanitizableAiTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreviewUrl?: string;
  attachmentName?: string;
  createdAt: string;
  error?: boolean;
}

/**
 * Strips oversized inline base64 images from AI turns so Firestore documents
 * stay well below the 1 MiB limit while keeping full conversation text history.
 */
export function sanitizeAiTurnsForFirestore(turns: SanitizableAiTurn[]): SanitizableAiTurn[] {
  const MAX_TURNS = 100;
  const MAX_TEXT = 12_000;
  return turns.slice(-MAX_TURNS).map((t) => {
    const clean: SanitizableAiTurn = {
      id: String(t.id || `t_${Date.now()}`),
      role: t.role === 'user' ? 'user' : 'assistant',
      text: String(t.text || '').slice(0, MAX_TEXT),
      createdAt: normalizeTimestampToIso(t.createdAt),
    };
    if (t.attachmentName) {
      clean.attachmentName = String(t.attachmentName).slice(0, 160);
    }
    if (t.imagePreviewUrl && t.imagePreviewUrl.startsWith('https://') && t.imagePreviewUrl.length <= 500) {
      clean.imagePreviewUrl = t.imagePreviewUrl;
    }
    if (typeof t.error === 'boolean') {
      clean.error = t.error;
    }
    return clean;
  });
}

export function formatSaveErrorMessage(error: unknown, fallback = 'Could not save changes.'): string {
  const msg = error instanceof Error ? error.message : String(error || '');
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'You do not have permission to save this change. Please sign in again and retry.';
  }
  if (isOfflinePersistenceError(error)) {
    return 'You appear to be offline. Check your connection and retry saving.';
  }
  if (msg.trim().startsWith('{') && msg.includes('"error"')) {
    try {
      const parsed = JSON.parse(msg) as { error?: string };
      if (parsed.error) return formatSaveErrorMessage(new Error(parsed.error), fallback);
    } catch {
      // ignore
    }
  }
  return msg || fallback;
}
