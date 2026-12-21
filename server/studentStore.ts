import fs from 'node:fs';
import path from 'node:path';
import type {
  PublicProfileCard,
  StudentProfile,
  UserRole,
  VerificationSubmission,
} from '../src/lib/types.ts';
import {
  FOUNDER_OWNER_BADGE_LABEL,
  FOUNDER_OWNER_PLATFORM_NAME,
  FOUNDER_OWNER_PUBLIC_NAME,
  FOUNDER_OWNER_PUBLIC_POSITION,
  FOUNDER_OWNER_ROLE,
  applyFounderMetadata,
  isFounderRole,
  matchesStoredFounderIdentity,
  stripFounderMetadata,
  stripProtectedProfilePatchFields,
  toPublicProfileCard,
} from './founderIdentity.ts';

export interface ServerStudentStoreData {
  founderOwnerUid?: string;
  identities: Record<string, { ownerId: string; universityId: string; createdAt: string }>;
  profiles: Record<string, StudentProfile>;
  publicProfiles: Record<string, PublicProfileCard>;
  verificationRequests: Record<string, VerificationSubmission>;
}

export class ServerStudentStore {
  private filePath: string;
  private data: ServerStudentStoreData = {
    identities: {},
    profiles: {},
    publicProfiles: {},
    verificationRequests: {},
  };

  constructor(filePath?: string) {
    this.filePath = filePath || path.resolve(process.cwd(), '.facepoi-data/server-student-store.json');
    this.load();
    this.ensureFounderRoleMigration();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<ServerStudentStoreData>;
        this.data = {
          founderOwnerUid: typeof raw.founderOwnerUid === 'string' ? raw.founderOwnerUid : undefined,
          identities: raw.identities || {},
          profiles: raw.profiles || {},
          publicProfiles: raw.publicProfiles || {},
          verificationRequests: raw.verificationRequests || {},
        };
      }
    } catch (err) {
      console.warn('Could not load server-student-store:', err);
    }
  }

  /**
   * Idempotent migration that locates the original founder's existing
   * authenticated account (without creating duplicates), locks its UID as
   * FOUNDER_OWNER, enforces public privacy (stripping matricNumber/email),
   * and ensures no other account holds FOUNDER_OWNER.
   */
  public ensureFounderRoleMigration(): {
    migrated: boolean;
    founderOwnerUid: string | null;
  } {
    let changed = false;

    // 1. Locate existing founder account if not yet locked
    if (!this.data.founderOwnerUid) {
      const existingFounder = Object.values(this.data.profiles).find((p) =>
        matchesStoredFounderIdentity(p)
      );
      if (existingFounder) {
        this.data.founderOwnerUid = existingFounder.ownerId;
        changed = true;
      }
    }

    const lockedUid = this.data.founderOwnerUid;

    // 2. Enforce exclusive founder role & sanitize every profile + publicProfile
    for (const [uid, rawProfile] of Object.entries(this.data.profiles)) {
      if (lockedUid && uid === lockedUid) {
        const needsUpdate =
          rawProfile.role !== FOUNDER_OWNER_ROLE ||
          rawProfile.isFounderOwner !== true ||
          rawProfile.founderBadgeLabel !== FOUNDER_OWNER_BADGE_LABEL ||
          rawProfile.platformPosition !== FOUNDER_OWNER_PUBLIC_POSITION ||
          rawProfile.platformName !== FOUNDER_OWNER_PLATFORM_NAME;
        if (needsUpdate) {
          this.data.profiles[uid] = applyFounderMetadata(rawProfile);
          changed = true;
        }
        const pub = toPublicProfileCard(this.data.profiles[uid]);
        const prevPub = this.data.publicProfiles[uid];
        if (
          !prevPub ||
          prevPub.role !== FOUNDER_OWNER_ROLE ||
          prevPub.isFounderOwner !== true ||
          'matricNumber' in prevPub
        ) {
          this.data.publicProfiles[uid] = pub;
          changed = true;
        }
      } else if (isFounderRole(rawProfile.role) || rawProfile.isFounderOwner === true) {
        // Strip unauthorized founder role from any other account
        this.data.profiles[uid] = stripFounderMetadata(rawProfile);
        this.data.publicProfiles[uid] = toPublicProfileCard(this.data.profiles[uid]);
        changed = true;
      }
    }

    // 3. Also ensure no orphan publicProfiles impersonate FOUNDER_OWNER or leak founder matricNumber
    for (const [uid, pub] of Object.entries(this.data.publicProfiles)) {
      if (lockedUid && uid === lockedUid) {
        if (pub.role !== FOUNDER_OWNER_ROLE || pub.isFounderOwner !== true || 'matricNumber' in pub) {
          const clean = { ...pub };
          delete clean.matricNumber;
          this.data.publicProfiles[uid] = {
            ...clean,
            role: FOUNDER_OWNER_ROLE,
            isFounderOwner: true,
            founderBadgeLabel: FOUNDER_OWNER_BADGE_LABEL,
            platformPosition: FOUNDER_OWNER_PUBLIC_POSITION,
            platformName: FOUNDER_OWNER_PLATFORM_NAME,
          };
          changed = true;
        }
      } else if (isFounderRole(pub.role) || pub.isFounderOwner === true) {
        const clean = { ...pub, role: pub.role === FOUNDER_OWNER_ROLE ? 'student' : pub.role, isFounderOwner: false };
        delete clean.founderBadgeLabel;
        delete clean.platformPosition;
        delete clean.platformName;
        this.data.publicProfiles[uid] = clean;
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }

    return {
      migrated: changed,
      founderOwnerUid: this.data.founderOwnerUid || null,
    };
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed to save server-student-store:', err);
    }
  }

  public getFounderOwnerUid(): string | null {
    return this.data.founderOwnerUid || null;
  }

  public isFounderOwnerUid(uid: string | undefined | null): boolean {
    if (!uid || !this.data.founderOwnerUid) return false;
    return uid === this.data.founderOwnerUid;
  }

  public getFounderPublicSummary(): {
    ownerId: string | null;
    displayName: string;
    badgeLabel: 'FOUNDER & OWNER';
    position: string;
    platform: string;
    role: 'FOUNDER_OWNER';
  } {
    const uid = this.data.founderOwnerUid || null;
    const founderProfile = uid ? this.data.profiles[uid] : undefined;
    return {
      ownerId: uid,
      displayName: founderProfile?.fullName || FOUNDER_OWNER_PUBLIC_NAME,
      badgeLabel: FOUNDER_OWNER_BADGE_LABEL,
      position: FOUNDER_OWNER_PUBLIC_POSITION,
      platform: FOUNDER_OWNER_PLATFORM_NAME,
      role: FOUNDER_OWNER_ROLE,
    };
  }

  public bindVerifiedFounderAccount(ownerId: string): StudentProfile | null {
    if (!this.data.founderOwnerUid) {
      this.data.founderOwnerUid = ownerId;
    }
    if (this.data.founderOwnerUid !== ownerId) {
      return null;
    }
    const existing = this.data.profiles[ownerId];
    if (!existing) return null;
    const updated = applyFounderMetadata(existing);
    this.data.profiles[ownerId] = updated;
    this.data.publicProfiles[ownerId] = toPublicProfileCard(updated);
    this.save();
    return updated;
  }

  public checkDuplicateIdentity(identityKey: string, currentOwnerId?: string): boolean {
    const existing = this.data.identities[identityKey];
    if (!existing) return false;
    if (currentOwnerId && existing.ownerId === currentOwnerId) return false;
    return true;
  }

  public submitVerification(
    sub: Omit<VerificationSubmission, 'id' | 'submittedAt'> & {
      id?: string;
      avatarDataUrl?: string;
      avatarUrl?: string;
      coverDataUrl?: string;
      coverUrl?: string;
      age?: number;
      birthYear?: number;
      birthDate?: string;
    },
    options?: { verifiedFounderToken?: boolean }
  ): { ok: boolean; requestId: string; status: string; isDuplicate?: boolean } {
    if (this.checkDuplicateIdentity(sub.identityKey, sub.ownerId)) {
      return { ok: false, requestId: '', status: 'rejected', isDuplicate: true };
    }

    const nowIso = new Date().toISOString();
    const requestId = sub.id || `srv_req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const prevProfile = this.data.profiles[sub.ownerId];

    // Lock founder UID ONLY when already locked OR cryptographically verified Firebase token matched
    if (options?.verifiedFounderToken && !this.data.founderOwnerUid) {
      this.data.founderOwnerUid = sub.ownerId;
    }
    const isFounder =
      this.isFounderOwnerUid(sub.ownerId) ||
      (options?.verifiedFounderToken === true && this.data.founderOwnerUid === sub.ownerId);

    // Claim identity
    this.data.identities[sub.identityKey] = {
      ownerId: sub.ownerId,
      universityId: sub.universityId,
      createdAt: nowIso,
    };

    const handle = (sub.email.split('@')[0] || 'student').replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 32);

    // Never accept role/founder flags from untrusted submissions
    const preservedNonFounderRole: UserRole =
      prevProfile?.role && prevProfile.role !== FOUNDER_OWNER_ROLE ? prevProfile.role : 'student';

    const baseProfile: StudentProfile = {
      ownerId: sub.ownerId,
      fullName: sub.fullName,
      handle,
      email: sub.email,
      universityId: sub.universityId,
      faculty: sub.faculty,
      department: sub.department,
      level: sub.level,
      studentCategory: sub.studentCategory,
      admissionYear: sub.admissionYear,
      matricNumber: sub.matricNumber,
      identityKey: sub.identityKey,
      verificationStatus: sub.status,
      role: isFounder ? FOUNDER_OWNER_ROLE : preservedNonFounderRole,
      bio: prevProfile?.bio || '',
      avatarDataUrl: sub.avatarDataUrl ?? prevProfile?.avatarDataUrl,
      avatarUrl: sub.avatarUrl ?? prevProfile?.avatarUrl,
      coverDataUrl: sub.coverDataUrl ?? prevProfile?.coverDataUrl,
      coverUrl: sub.coverUrl ?? prevProfile?.coverUrl,
      age: sub.age ?? prevProfile?.age,
      birthYear: sub.birthYear ?? prevProfile?.birthYear,
      birthDate: sub.birthDate ?? prevProfile?.birthDate,
      joinedDate: prevProfile?.joinedDate || nowIso,
    };

    const profile = isFounder ? applyFounderMetadata(baseProfile) : stripFounderMetadata(baseProfile);
    this.data.profiles[sub.ownerId] = profile;

    // Sanitized public profile (founder matricNumber & email NEVER stored publicly)
    this.data.publicProfiles[sub.ownerId] = toPublicProfileCard(profile);

    // Verification request (internal review record)
    const fullSubmission: VerificationSubmission = {
      id: requestId,
      ownerId: sub.ownerId,
      fullName: sub.fullName,
      email: sub.email,
      universityId: sub.universityId,
      country: sub.country,
      faculty: sub.faculty,
      department: sub.department,
      level: sub.level,
      studentCategory: sub.studentCategory,
      admissionYear: sub.admissionYear,
      matricNumber: sub.matricNumber,
      evidenceMethod: sub.evidenceMethod,
      institutionalEmail: sub.institutionalEmail,
      aiAdvisoryNote: sub.aiAdvisoryNote,
      formatValidationStatus: sub.formatValidationStatus,
      matchedRuleLabel: sub.matchedRuleLabel,
      status: sub.status,
      reviewNote: sub.reviewNote,
      submittedAt: nowIso,
      identityKey: sub.identityKey,
    };
    this.data.verificationRequests[requestId] = fullSubmission;

    this.save();
    return { ok: true, requestId, status: sub.status };
  }

  public getProfile(ownerId: string): StudentProfile | null {
    const profile = this.data.profiles[ownerId];
    if (!profile) return null;
    if (this.isFounderOwnerUid(ownerId)) {
      return applyFounderMetadata(profile);
    }
    return isFounderRole(profile.role) ? stripFounderMetadata(profile) : profile;
  }

  public updateProfile(
    ownerId: string,
    patch: Partial<StudentProfile>,
    options?: { allowSystemVerificationStatus?: boolean }
  ): StudentProfile {
    const nowIso = new Date().toISOString();
    const isFounder = this.isFounderOwnerUid(ownerId);
    const existing = this.data.profiles[ownerId] || {
      ownerId,
      fullName: patch.fullName || 'Student',
      handle: patch.handle || (patch.email ? patch.email.split('@')[0] : ownerId.slice(0, 10)),
      email: patch.email || '',
      universityId: patch.universityId || 'aau-ekpoma',
      faculty: patch.faculty || '',
      department: patch.department || '',
      level: patch.level || '100 Level',
      verificationStatus: 'unverified' as const,
      role: isFounder ? FOUNDER_OWNER_ROLE : ('student' as const),
      bio: '',
      joinedDate: nowIso,
    };

    // Strip all protected role/founder/verification fields from untrusted patches
    const safePatch = stripProtectedProfilePatchFields(patch as Record<string, unknown>);
    const merged: StudentProfile = {
      ...existing,
      ...(safePatch as Partial<StudentProfile>),
      ownerId: existing.ownerId,
      email: existing.email || (typeof patch.email === 'string' && !existing.email ? patch.email : ''),
      verificationStatus:
        options?.allowSystemVerificationStatus && patch.verificationStatus
          ? patch.verificationStatus
          : existing.verificationStatus,
    };

    // Clear null/empty removed photo fields cleanly
    if (patch.avatarDataUrl === '' && 'avatarDataUrl' in patch) delete merged.avatarDataUrl;
    if (patch.avatarUrl === '' && 'avatarUrl' in patch) delete merged.avatarUrl;
    if (patch.coverDataUrl === '' && 'coverDataUrl' in patch) delete merged.coverDataUrl;
    if (patch.coverUrl === '' && 'coverUrl' in patch) delete merged.coverUrl;

    // Never allow profile edits to remove or spoof FOUNDER_OWNER
    const updated = isFounder ? applyFounderMetadata(merged) : stripFounderMetadata(merged);
    this.data.profiles[ownerId] = updated;
    this.data.publicProfiles[ownerId] = toPublicProfileCard(updated);
    this.save();
    return updated;
  }

  /**
   * Server-side RBAC role change guard.
   * Strictly forbids assigning, revoking, or modifying FOUNDER_OWNER via any API call.
   */
  public assignUserRole(
    targetUid: string,
    nextRole: UserRole
  ): { ok: boolean; status: 200 | 403 | 404; error?: string; profile?: StudentProfile } {
    if (nextRole === FOUNDER_OWNER_ROLE) {
      return {
        ok: false,
        status: 403,
        error: 'The FOUNDER_OWNER role is permanent and exclusive. It cannot be assigned via role management.',
      };
    }
    if (this.isFounderOwnerUid(targetUid)) {
      return {
        ok: false,
        status: 403,
        error: 'The FOUNDER_OWNER role cannot be revoked or modified.',
      };
    }
    const existing = this.data.profiles[targetUid];
    if (!existing) {
      return { ok: false, status: 404, error: 'Account not found.' };
    }
    const updated: StudentProfile = stripFounderMetadata({ ...existing, role: nextRole });
    this.data.profiles[targetUid] = updated;
    this.data.publicProfiles[targetUid] = toPublicProfileCard(updated);
    this.save();
    return { ok: true, status: 200, profile: updated };
  }

  public getAllPublicProfiles(): PublicProfileCard[] {
    return Object.entries(this.data.publicProfiles).map(([uid, pub]) => {
      const profile = this.data.profiles[uid];
      if (profile) {
        return toPublicProfileCard(
          this.isFounderOwnerUid(uid) ? applyFounderMetadata(profile) : stripFounderMetadata(profile)
        );
      }
      if (this.isFounderOwnerUid(uid)) {
        const clean = { ...pub };
        delete clean.matricNumber;
        return {
          ...clean,
          role: FOUNDER_OWNER_ROLE,
          isFounderOwner: true,
          founderBadgeLabel: FOUNDER_OWNER_BADGE_LABEL,
          platformPosition: FOUNDER_OWNER_PUBLIC_POSITION,
          platformName: FOUNDER_OWNER_PLATFORM_NAME,
        };
      }
      const clean = { ...pub, isFounderOwner: false };
      if (clean.role === FOUNDER_OWNER_ROLE) clean.role = 'student';
      delete clean.founderBadgeLabel;
      delete clean.platformPosition;
      delete clean.platformName;
      return clean;
    });
  }

  public getAllVerificationRequests(): VerificationSubmission[] {
    return Object.values(this.data.verificationRequests).sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
    );
  }

  public reviewVerificationRequest(params: {
    requestId: string;
    ownerId?: string;
    decision: 'verified' | 'rejected';
    reviewNote: string;
    reviewedBy: string;
    faculty?: string;
    department?: string;
  }): {
    ok: boolean;
    request?: VerificationSubmission;
    profile?: StudentProfile;
  } {
    const existing =
      this.data.verificationRequests[params.requestId] ||
      Object.values(this.data.verificationRequests).find((r) => params.ownerId && r.ownerId === params.ownerId);

    const ownerId = existing?.ownerId || params.ownerId;
    if (!ownerId) return { ok: false };

    const nextFaculty = params.faculty?.trim() || existing?.faculty;
    const nextDepartment = params.department?.trim() || existing?.department;

    let updatedReq: VerificationSubmission | undefined;
    if (existing) {
      updatedReq = {
        ...existing,
        status: params.decision,
        reviewNote: params.reviewNote,
        ...(nextFaculty ? { faculty: nextFaculty } : {}),
        ...(nextDepartment ? { department: nextDepartment } : {}),
      };
      this.data.verificationRequests[existing.id] = updatedReq;
    }

    // Preserves FOUNDER_OWNER role strictly separated from academic verificationStatus
    const updatedProfile = this.updateProfile(
      ownerId,
      {
        verificationStatus: params.decision,
        ...(nextFaculty ? { faculty: nextFaculty } : {}),
        ...(nextDepartment ? { department: nextDepartment } : {}),
      },
      { allowSystemVerificationStatus: true }
    );

    this.save();
    return { ok: true, request: updatedReq, profile: updatedProfile };
  }

  public auditAndReconcileVerificationStatuses(
    isValidOfficialMatch: (profile: StudentProfile) => boolean,
    wasAdminApproved: (requestIdOrOwnerId: string) => boolean
  ): { reconciledCount: number; reconciledOwnerIds: string[] } {
    let changed = false;
    const reconciledOwnerIds: string[] = [];

    for (const [ownerId, profile] of Object.entries(this.data.profiles)) {
      if (profile.verificationStatus === 'verified') {
        const isOfficial = isValidOfficialMatch(profile);
        const isAdminReviewed = wasAdminApproved(ownerId);
        if (!isOfficial && !isAdminReviewed) {
          // Inaccurately marked verified without authorized evidence or manual admin approval
          const updatedProfile = {
            ...profile,
            verificationStatus: 'manual_review' as const,
          };
          this.data.profiles[ownerId] = updatedProfile;
          if (this.data.publicProfiles[ownerId]) {
            this.data.publicProfiles[ownerId] = toPublicProfileCard(updatedProfile);
          }
          reconciledOwnerIds.push(ownerId);
          changed = true;
        }
      }
    }

    for (const [reqId, req] of Object.entries(this.data.verificationRequests)) {
      if (req.status === 'verified') {
        const fakeAuto =
          req.evidenceMethod === ('ai_model_validated' as any) ||
          (req.reviewNote && req.reviewNote.includes('FACEPOI CAMPUS AI'));
        const isAdminReviewed = wasAdminApproved(reqId) || wasAdminApproved(req.ownerId);
        if (fakeAuto && !isAdminReviewed) {
          this.data.verificationRequests[reqId] = {
            ...req,
            status: 'manual_review',
            evidenceMethod: 'manual_review',
            reviewNote:
              'Matriculation format is valid. Format validation does NOT confirm student identity — queued for authorized official record sync or manual administrator review.',
          };
          changed = true;
        }
      }
    }

    if (changed) {
      this.save();
    }
    return { reconciledCount: reconciledOwnerIds.length, reconciledOwnerIds };
  }

  public getCounts(): { registeredProfiles: number; verifiedStudents: number } {
    const profiles = Object.values(this.data.profiles);
    return {
      registeredProfiles: profiles.length,
      verifiedStudents: profiles.filter((p) => p.verificationStatus === 'verified').length,
    };
  }
}
