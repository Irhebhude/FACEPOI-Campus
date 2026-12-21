import type { PublicProfileCard, StudentProfile, UserRole } from '../src/lib/types.ts';

export const FOUNDER_OWNER_ROLE = 'FOUNDER_OWNER' as const;
export const FOUNDER_OWNER_BADGE_LABEL = 'FOUNDER & OWNER' as const;
export const FOUNDER_OWNER_PUBLIC_NAME = 'Prosper Ozoya Irhebhude';
export const FOUNDER_OWNER_PUBLIC_POSITION = 'Founder, Owner and Developer';
export const FOUNDER_OWNER_PLATFORM_NAME = 'FACEPOI CAMPUS';

/**
 * Server-only internal matching identifiers for locating the original
 * creator's existing authenticated account. Never exported to client bundles.
 */
const FOUNDER_MATCH_EMAIL = 'facepoicampus@gmail.com';
const FOUNDER_MATCH_MATRIC = 'FMS/BAF/23/83392';
const FOUNDER_MATCH_NAME = 'prosper ozoya irhebhude';

const PROTECTED_ROLE_FIELDS = new Set([
  'role',
  'isFounderOwner',
  'founderBadgeLabel',
  'platformPosition',
  'platformName',
]);

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
}

function normalizeMatric(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase().replace(/\s+/g, '') : '';
}

/**
 * Returns true ONLY when an existing stored profile matches the original
 * founder account credentials for initial server-side migration.
 * Never call this on untrusted request body fields alone.
 */
export function matchesStoredFounderIdentity(profile: {
  email?: string;
  matricNumber?: string;
  fullName?: string;
}): boolean {
  const email = normalizeText(profile.email);
  const matric = normalizeMatric(profile.matricNumber);
  const name = normalizeText(profile.fullName);
  return email === FOUNDER_MATCH_EMAIL && (matric === FOUNDER_MATCH_MATRIC || name === FOUNDER_MATCH_NAME);
}

/**
 * Checks whether a cryptographically verified Firebase token belongs to the
 * original founder email (used ONLY during server-side auth verification).
 */
export function isVerifiedFounderToken(verified: { email: string; emailVerified: boolean }): boolean {
  return verified.emailVerified === true && normalizeText(verified.email) === FOUNDER_MATCH_EMAIL;
}

export function isFounderRole(role: unknown): boolean {
  return role === FOUNDER_OWNER_ROLE;
}

export function applyFounderMetadata(profile: StudentProfile): StudentProfile {
  return {
    ...profile,
    role: FOUNDER_OWNER_ROLE,
    isFounderOwner: true,
    founderBadgeLabel: FOUNDER_OWNER_BADGE_LABEL,
    platformPosition: FOUNDER_OWNER_PUBLIC_POSITION,
    platformName: FOUNDER_OWNER_PLATFORM_NAME,
  };
}

export function stripFounderMetadata(profile: StudentProfile): StudentProfile {
  const safeRole: UserRole =
    profile.role && profile.role !== FOUNDER_OWNER_ROLE ? profile.role : 'student';
  const copy: StudentProfile = { ...profile, role: safeRole, isFounderOwner: false };
  delete copy.founderBadgeLabel;
  delete copy.platformPosition;
  delete copy.platformName;
  return copy;
}

/**
 * Converts a stored StudentProfile into a public-safe PublicProfileCard.
 * Strictly strips founder's matriculation number and never includes email.
 */
export function toPublicProfileCard(profile: StudentProfile): PublicProfileCard {
  const isFounder = isFounderRole(profile.role);
  const card: PublicProfileCard = {
    ownerId: profile.ownerId,
    displayName: profile.fullName || (isFounder ? FOUNDER_OWNER_PUBLIC_NAME : 'Student'),
    handle: profile.handle,
    universityId: profile.universityId,
    faculty: profile.faculty,
    department: profile.department,
    level: profile.level,
    studentCategory: profile.studentCategory,
    admissionYear: profile.admissionYear,
    verificationStatus: profile.verificationStatus,
    bio: profile.bio,
    avatarDataUrl: profile.avatarDataUrl,
    avatarUrl: profile.avatarUrl,
    coverDataUrl: profile.coverDataUrl,
    coverUrl: profile.coverUrl,
    age: profile.age,
    birthYear: profile.birthYear,
    birthDate: profile.birthDate,
    isOnline: profile.isOnline,
    lastSeenAt: profile.lastSeenAt,
    role: isFounder ? FOUNDER_OWNER_ROLE : (profile.role || 'student'),
    isFounderOwner: isFounder,
  };

  if (isFounder) {
    card.founderBadgeLabel = FOUNDER_OWNER_BADGE_LABEL;
    card.platformPosition = FOUNDER_OWNER_PUBLIC_POSITION;
    card.platformName = FOUNDER_OWNER_PLATFORM_NAME;
    // Privacy guarantee: NEVER expose founder's matricNumber or email publicly.
    delete card.matricNumber;
  } else if (profile.matricNumber) {
    card.matricNumber = profile.matricNumber;
  }

  return card;
}

/**
 * Detects whether an incoming untrusted payload attempts to tamper with
 * protected role or founder-badge attributes.
 */
export function hasProtectedRoleTampering(payload: Record<string, unknown>): boolean {
  for (const key of PROTECTED_ROLE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, key) && payload[key] !== undefined) {
      return true;
    }
  }
  return false;
}

/**
 * Returns a copy of a patch object with all protected authorization, identity,
 * verification-status, and founder-metadata fields removed.
 */
export function stripProtectedProfilePatchFields<T extends Record<string, unknown>>(
  patch: T
): Omit<
  T,
  | 'role'
  | 'isFounderOwner'
  | 'founderBadgeLabel'
  | 'platformPosition'
  | 'platformName'
  | 'verificationStatus'
  | 'identityKey'
  | 'ownerId'
  | 'email'
> {
  const blocked = new Set([
    ...PROTECTED_ROLE_FIELDS,
    'verificationStatus',
    'identityKey',
    'ownerId',
    'email',
  ]);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!blocked.has(key)) out[key] = value;
  }
  return out as Omit<
    T,
    | 'role'
    | 'isFounderOwner'
    | 'founderBadgeLabel'
    | 'platformPosition'
    | 'platformName'
    | 'verificationStatus'
    | 'identityKey'
    | 'ownerId'
    | 'email'
  >;
}

/**
 * Strips private founder fields when returning profile data to a viewer
 * who is NOT the authenticated owner and NOT a verified admin.
 */
export function sanitizeProfileForViewer(
  profile: StudentProfile,
  canViewPrivate: boolean
): StudentProfile | PublicProfileCard {
  if (canViewPrivate) {
    return isFounderRole(profile.role)
      ? applyFounderMetadata(profile)
      : stripFounderMetadata(profile);
  }
  return toPublicProfileCard(profile);
}
