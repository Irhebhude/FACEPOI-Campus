import { createPublicKey, verify as cryptoVerify } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const AUTHORIZED_ADMIN_EMAILS = [
  'facepoicampus@gmail.com',
  'prosperirhebhude41@gmail.com',
] as const;

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;
let cachedProjectId: string | null = null;

function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  const fromEnv = process.env.FIREBASE_PROJECT_ID?.trim() || process.env.VITE_FIREBASE_PROJECT_ID?.trim();
  if (fromEnv) {
    cachedProjectId = fromEnv;
    return fromEnv;
  }
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
    if (raw.projectId) {
      cachedProjectId = raw.projectId;
      return raw.projectId;
    }
  } catch {
    // ignore missing config
  }
  return '';
}

async function fetchGooglePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase signing certificates (${res.status})`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(3600, Math.max(60, Number(maxAgeMatch[1]))) : 600;
  const json = (await res.json()) as Record<string, string>;
  cachedCerts = json;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return json;
}

function base64UrlDecode(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export type VerifiedAdminUser = VerifiedFirebaseUser;

export async function verifyFirebaseUserBearer(
  authHeader: string | undefined
): Promise<{ ok: true; user: VerifiedFirebaseUser } | { ok: false; status: 401 | 403; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const parts = token.split('.');
  if (parts.length !== 3) {
    return { ok: false, status: 401, error: 'Invalid authentication token.' };
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(base64UrlDecode(parts[0]).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf8'));
  } catch {
    return { ok: false, status: 401, error: 'Malformed authentication token.' };
  }

  if (header.alg !== 'RS256' || !header.kid) {
    return { ok: false, status: 401, error: 'Unsupported token signature.' };
  }

  const projectId = getFirebaseProjectId();
  if (!projectId) {
    return { ok: false, status: 401, error: 'Server authentication project is not configured.' };
  }

  try {
    const certs = await fetchGooglePublicCerts();
    const pem = certs[header.kid];
    if (!pem) {
      return { ok: false, status: 401, error: 'Unknown signing key.' };
    }
    const signedData = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const signature = base64UrlDecode(parts[2]);
    const publicKey = createPublicKey(pem);
    const validSig = cryptoVerify('RSA-SHA256', signedData, publicKey, signature);
    if (!validSig) {
      return { ok: false, status: 401, error: 'Token signature verification failed.' };
    }
  } catch {
    return { ok: false, status: 401, error: 'Unable to validate authentication token.' };
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== projectId) {
    return { ok: false, status: 401, error: 'Token audience mismatch.' };
  }
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) {
    return { ok: false, status: 401, error: 'Token issuer mismatch.' };
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return { ok: false, status: 401, error: 'Session expired. Please sign in again.' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 120) {
    return { ok: false, status: 401, error: 'Invalid token timestamp.' };
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    return { ok: false, status: 401, error: 'Missing account identifier.' };
  }

  const email = (payload.email || '').trim().toLowerCase();
  const emailVerified = payload.email_verified === true;
  return {
    ok: true,
    user: { uid: payload.sub, email, emailVerified },
  };
}

export async function verifyFirebaseAdminBearer(
  authHeader: string | undefined
): Promise<{ ok: true; user: VerifiedAdminUser } | { ok: false; status: 401 | 403; error: string }> {
  const verified = await verifyFirebaseUserBearer(authHeader);
  if (!verified.ok) {
    return {
      ok: false,
      status: verified.status,
      error: verified.status === 401 && verified.error === 'Authentication required.'
        ? 'Administrator sign-in required.'
        : verified.error,
    };
  }
  const { email, emailVerified } = verified.user;
  if (!emailVerified || !(AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(email)) {
    return { ok: false, status: 403, error: 'Restricted to authorized FACEPOI CAMPUS administrators.' };
  }
  return { ok: true, user: verified.user };
}
