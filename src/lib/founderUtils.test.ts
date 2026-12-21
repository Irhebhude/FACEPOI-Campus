import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOUNDER_OWNER_ROLE,
  formatPublicIdentitySubtitle,
  getBadgeSummary,
  isFounderOwnerAccount,
  mergePublicProfileWithAuthority,
  shouldHidePrivateIdentityFields,
} from './founderUtils.ts';
import type { PublicProfileCard } from './types.ts';

test('isFounderOwnerAccount recognizes ONLY server-assigned FOUNDER_OWNER role or flag', () => {
  assert.equal(isFounderOwnerAccount({ role: FOUNDER_OWNER_ROLE }), true);
  assert.equal(isFounderOwnerAccount({ isFounderOwner: true }), true);
  assert.equal(isFounderOwnerAccount({ authorIsFounderOwner: true }), true);
  assert.equal(isFounderOwnerAccount({ senderIsFounderOwner: true }), true);

  assert.equal(isFounderOwnerAccount({ role: 'student' }), false);
  assert.equal(isFounderOwnerAccount({ role: 'university_admin' }), false);
  assert.equal(isFounderOwnerAccount({ role: 'platform_owner' }), false);
  assert.equal(isFounderOwnerAccount({ role: 'moderator' }), false);
  assert.equal(isFounderOwnerAccount({ verificationStatus: 'verified' }), false);
  assert.equal(isFounderOwnerAccount(null), false);
});

test('getBadgeSummary keeps Founder & Owner badge strictly separate from student verification badge', () => {
  const founderUnverified = getBadgeSummary({
    role: FOUNDER_OWNER_ROLE,
    verificationStatus: 'manual_review',
  });
  assert.equal(founderUnverified.showFounderBadge, true);
  assert.equal(founderUnverified.showStudentVerifiedBadge, false);
  assert.equal(founderUnverified.accountStatusLabel, 'Founder & Owner · FACEPOI CAMPUS');

  const founderVerified = getBadgeSummary({
    role: FOUNDER_OWNER_ROLE,
    verificationStatus: 'verified',
  });
  assert.equal(founderVerified.showFounderBadge, true);
  assert.equal(founderVerified.showStudentVerifiedBadge, true);

  const verifiedStudent = getBadgeSummary({
    role: 'student',
    verificationStatus: 'verified',
  });
  assert.equal(verifiedStudent.showFounderBadge, false);
  assert.equal(verifiedStudent.showStudentVerifiedBadge, true);

  const ordinaryUser = getBadgeSummary({
    role: 'student',
    verificationStatus: 'unverified',
  });
  assert.equal(ordinaryUser.showFounderBadge, false);
  assert.equal(ordinaryUser.showStudentVerifiedBadge, false);
});

test('privacy helpers hide matricNumber and expose only Founder & Owner / FACEPOI CAMPUS', () => {
  const founderPublic: PublicProfileCard = {
    ownerId: 'founder_uid',
    displayName: 'Prosper Ozoya Irhebhude',
    handle: 'facepoicampus',
    universityId: 'aau-ekpoma',
    matricNumber: 'FMS/BAF/23/83392',
    verificationStatus: 'manual_review',
    role: FOUNDER_OWNER_ROLE,
    isFounderOwner: true,
    platformName: 'FACEPOI CAMPUS',
  };

  assert.equal(shouldHidePrivateIdentityFields(founderPublic), true);
  assert.equal(formatPublicIdentitySubtitle(founderPublic), 'Founder & Owner · FACEPOI CAMPUS');

  const studentPublic: PublicProfileCard = {
    ownerId: 'student_uid',
    displayName: 'Adaeze Okoro',
    handle: 'adaeze',
    universityId: 'aau-ekpoma',
    matricNumber: 'FAG/EES/23/12345',
    verificationStatus: 'verified',
    role: 'student',
    isFounderOwner: false,
  };

  assert.equal(shouldHidePrivateIdentityFields(studentPublic), false);
  assert.equal(formatPublicIdentitySubtitle(studentPublic), 'FAG/EES/23/12345');
});

test('mergePublicProfileWithAuthority preserves FOUNDER_OWNER role and strips matricNumber', () => {
  const serverRecord: PublicProfileCard = {
    ownerId: 'ntqCHC3AuwhBAgNobfTRH8kqUhY2',
    displayName: 'Prosper Ozoya Irhebhude',
    handle: 'facepoicampus',
    universityId: 'aau-ekpoma',
    verificationStatus: 'manual_review',
    role: FOUNDER_OWNER_ROLE,
    isFounderOwner: true,
    founderBadgeLabel: 'FOUNDER & OWNER',
    platformPosition: 'Founder, Owner and Developer',
    platformName: 'FACEPOI CAMPUS',
  };

  const firestoreRecord: PublicProfileCard = {
    ownerId: 'ntqCHC3AuwhBAgNobfTRH8kqUhY2',
    displayName: 'Prosper Ozoya Irhebhude',
    handle: 'facepoicampus',
    universityId: 'aau-ekpoma',
    matricNumber: 'FMS/BAF/23/83392',
    verificationStatus: 'manual_review',
  };

  const merged = mergePublicProfileWithAuthority(firestoreRecord, serverRecord);
  assert.equal(merged.role, FOUNDER_OWNER_ROLE);
  assert.equal(merged.isFounderOwner, true);
  assert.equal(merged.founderBadgeLabel, 'FOUNDER & OWNER');
  assert.equal('matricNumber' in merged, false);
});
