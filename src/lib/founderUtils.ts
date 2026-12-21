import type { PublicProfileCard, StudentProfile, UserRole } from './types';

export const FOUNDER_OWNER_ROLE: UserRole = 'FOUNDER_OWNER';
export const FOUNDER_OWNER_BADGE_LABEL = 'FOUNDER & OWNER';
export const FOUNDER_OWNER_PLATFORM_NAME = 'FACEPOI CAMPUS';
export const FOUNDER_OWNER_TOOLTIP =
  'Official FACEPOI CAMPUS Founder & Owner badge — Prosper Ozoya Irhebhude (Founder, Owner and Developer)';

export interface FounderCheckableEntity {
  role?: UserRole | string;
  isFounderOwner?: boolean;
  authorIsFounderOwner?: boolean;
  senderIsFounderOwner?: boolean;
  verificationStatus?: string;
  authorVerified?: boolean;
  verified?: boolean;
}

/**
 * Pure client-safe check driven strictly by server-assigned role/flag.
 * Never relies on hardcoded emails or matriculation numbers in the frontend.
 */
export function isFounderOwnerAccount(entity?: FounderCheckableEntity | null): boolean {
  if (!entity) return false;
  return (
    entity.role === FOUNDER_OWNER_ROLE ||
    entity.isFounderOwner === true ||
    entity.authorIsFounderOwner === true ||
    entity.senderIsFounderOwner === true
  );
}

/**
 * Determines whether private identity fields (matriculation number, email)
 * must be hidden on public-facing surfaces.
 */
export function shouldHidePrivateIdentityFields(entity?: FounderCheckableEntity | null): boolean {
  return isFounderOwnerAccount(entity);
}

/**
 * Formats a clean public subtitle for a profile or search result.
 * For the Founder & Owner account, never exposes matricNumber or email.
 */
export function formatPublicIdentitySubtitle(
  entity: Partial<PublicProfileCard> & { role?: UserRole | string; isFounderOwner?: boolean },
  fallback?: string
): string {
  if (isFounderOwnerAccount(entity)) {
    return `Founder & Owner · ${entity.platformName || FOUNDER_OWNER_PLATFORM_NAME}`;
  }
  return entity.matricNumber || entity.department || entity.faculty || fallback || '';
}

/**
 * Strictly separates badge semantics:
 * - Founder & Owner red badge: exclusive to FOUNDER_OWNER role
 * - Student verified blue badge: only when academically verified
 * Never conflates the two.
 */
export function getBadgeSummary(entity?: FounderCheckableEntity | null): {
  showFounderBadge: boolean;
  showStudentVerifiedBadge: boolean;
  accountStatusLabel: string;
} {
  const showFounderBadge = isFounderOwnerAccount(entity);
  const showStudentVerifiedBadge =
    entity?.verificationStatus === 'verified' ||
    entity?.authorVerified === true ||
    entity?.verified === true;

  if (showFounderBadge && showStudentVerifiedBadge) {
    return {
      showFounderBadge: true,
      showStudentVerifiedBadge: true,
      accountStatusLabel: 'Founder & Owner · Verified Student',
    };
  }
  if (showFounderBadge) {
    return {
      showFounderBadge: true,
      showStudentVerifiedBadge: false,
      accountStatusLabel: 'Founder & Owner · FACEPOI CAMPUS',
    };
  }
  if (showStudentVerifiedBadge) {
    return {
      showFounderBadge: false,
      showStudentVerifiedBadge: true,
      accountStatusLabel: 'Verified Student',
    };
  }
  return {
    showFounderBadge: false,
    showStudentVerifiedBadge: false,
    accountStatusLabel: entity?.verificationStatus
      ? entity.verificationStatus.replace(/_/g, ' ')
      : 'Member',
  };
}

/**
 * Merges server-authoritative founder flags onto a Firestore public profile
 * when merging dual sources, guaranteeing the founder role is preserved and
 * matricNumber is stripped from public views.
 */
export function mergePublicProfileWithAuthority(
  firestoreProfile: PublicProfileCard,
  serverProfile?: PublicProfileCard
): PublicProfileCard {
  const isFounder = isFounderOwnerAccount(serverProfile) || isFounderOwnerAccount(firestoreProfile);
  const merged: PublicProfileCard = {
    ...(serverProfile || {}),
    ...firestoreProfile,
    verificationStatus:
      serverProfile?.verificationStatus || firestoreProfile.verificationStatus || 'unverified',
    role: isFounder
      ? FOUNDER_OWNER_ROLE
      : serverProfile?.role || firestoreProfile.role || 'student',
    isFounderOwner: isFounder,
  };
  if (isFounder) {
    merged.founderBadgeLabel = FOUNDER_OWNER_BADGE_LABEL;
    merged.platformPosition = serverProfile?.platformPosition || 'Founder, Owner and Developer';
    merged.platformName = serverProfile?.platformName || FOUNDER_OWNER_PLATFORM_NAME;
    delete merged.matricNumber;
  }
  return merged;
}

/**
 * Helper to look up whether a given user ID belongs to the server-confirmed
 * Founder & Owner within the loaded public profiles directory.
 */
export function findFounderProfile(
  profiles: PublicProfileCard[],
  currentProfile?: StudentProfile | null
): PublicProfileCard | undefined {
  const fromDir = profiles.find((p) => isFounderOwnerAccount(p));
  if (fromDir) return fromDir;
  if (currentProfile && isFounderOwnerAccount(currentProfile)) {
    return {
      ownerId: currentProfile.ownerId,
      displayName: currentProfile.fullName,
      handle: currentProfile.handle,
      universityId: currentProfile.universityId,
      verificationStatus: currentProfile.verificationStatus,
      role: FOUNDER_OWNER_ROLE,
      isFounderOwner: true,
      founderBadgeLabel: FOUNDER_OWNER_BADGE_LABEL,
      platformPosition: currentProfile.platformPosition || 'Founder, Owner and Developer',
      platformName: currentProfile.platformName || FOUNDER_OWNER_PLATFORM_NAME,
    };
  }
  return undefined;
}
