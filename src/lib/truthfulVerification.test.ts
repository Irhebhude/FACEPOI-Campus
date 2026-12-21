import test from 'node:test';
import assert from 'node:assert/strict';
import { VerifiedRecordsRegistry } from '../../server/verifiedRecordsRegistry';
import { ServerStudentStore } from '../../server/studentStore';
import { ServerNotificationEngine } from '../../server/notificationEngine';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function createTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('Truthful Verification: format match without authorized records returns manual_review and truthful notification', () => {
  const tmpDir = createTempDir('truthful-verif-test-');
  const registry = new VerifiedRecordsRegistry(
    path.join(tmpDir, 'authorized-records.json'),
    path.join(tmpDir, 'audit-logs.json')
  );
  const studentStore = new ServerStudentStore(path.join(tmpDir, 'students.json'));
  const notifEngine = new ServerNotificationEngine(tmpDir);

  // 1. Verify format match when no records exist
  const authMatch = registry.matchStudentRecord({
    universityId: 'aau-ekpoma',
    matricNumber: 'FMS/BAF/23/83392',
    fullName: 'Prosper Ozoya Irhebhude',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    admissionYear: 2023,
  });

  assert.equal(authMatch.matched, false);
  assert.equal(authMatch.confidence, 'no_record_found');
  assert.match(authMatch.reason, /No live official university API or authorized roster is connected yet/);

  // Verification submission should result in manual_review, NOT verified!
  const out = studentStore.submitVerification({
    ownerId: 'user_101',
    fullName: 'Prosper Ozoya Irhebhude',
    email: 'prosper@example.com',
    universityId: 'aau-ekpoma',
    country: 'Nigeria',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    level: '400L',
    admissionYear: 2023,
    matricNumber: 'FMS/BAF/23/83392',
    evidenceMethod: 'manual_review',
    formatValidationStatus: 'matched_confirmed_rule',
    matchedRuleLabel: 'FMS/BAF (Confirmed AAU rule)',
    status: 'manual_review',
    identityKey: 'aau-ekpoma__FMS_BAF_23_83392',
    reviewNote: 'Matriculation format is valid. Format validation does NOT confirm student identity — queued for authorized official record sync or manual administrator review.',
  });

  assert.equal(out.ok, true);
  assert.equal(out.status, 'manual_review');

  const profile = studentStore.getProfile('user_101');
  assert.equal(profile?.verificationStatus, 'manual_review');

  // Notification title must be 'Matriculation Format Validated', NEVER 'Student Identity Verified Automatically'
  const notif = notifEngine.dispatchNotification({
    recipientId: 'user_101',
    eventType: 'ai_verification_result',
    category: 'verification',
    title: 'Matriculation Format Validated',
    body: 'Your matriculation number format and department details have been validated by FACEPOI Campus AI. Identity verification is queued awaiting official institutional evidence or authorized administrator review.',
  });

  assert.equal(notif.ok, true);
  const userNotifs = notifEngine.getNotifications('user_101');
  assert.equal(userNotifs.items.length, 1);
  assert.equal(userNotifs.items[0].title, 'Matriculation Format Validated');
  assert.notEqual(userNotifs.items[0].title, 'Student Identity Verified Automatically');
  assert.doesNotMatch(userNotifs.items[0].body, /No live official university API/);
});

test('Truthful Verification: exact match with imported authoritative records automatically verifies', () => {
  const tmpDir = createTempDir('truthful-verif-match-');
  const registry = new VerifiedRecordsRegistry(
    path.join(tmpDir, 'authorized-records.json'),
    path.join(tmpDir, 'audit-logs.json')
  );
  const studentStore = new ServerStudentStore(path.join(tmpDir, 'students.json'));
  const notifEngine = new ServerNotificationEngine(tmpDir);

  // Import genuine official roster record
  const importRes = registry.importRecords(
    [
      {
        universityId: 'aau-ekpoma',
        matricNumber: 'FMS/BAF/23/83392',
        fullName: 'Prosper Ozoya Irhebhude',
        faculty: 'Management Sciences',
        department: 'Banking and Finance',
        admissionYear: 2023,
        sourceName: 'AAU Official Registrar Senate Roster 2023',
      },
    ],
    'admin@aauekpoma.edu.ng'
  );
  assert.equal(importRes.imported, 1);

  // Now match against authorized record
  const authMatch = registry.matchStudentRecord({
    universityId: 'aau-ekpoma',
    matricNumber: 'FMS/BAF/23/83392',
    fullName: 'Prosper Ozoya Irhebhude',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    admissionYear: 2023,
  });

  assert.equal(authMatch.matched, true);
  assert.equal(authMatch.confidence, 'authoritative_match');
  assert.match(authMatch.reason, /Identity confirmed automatically against authorized institutional record/);

  // Submit with authoritative match confirmed
  const out = studentStore.submitVerification({
    ownerId: 'user_founder',
    fullName: 'Prosper Ozoya Irhebhude',
    email: 'facepoicampus@gmail.com',
    universityId: 'aau-ekpoma',
    country: 'Nigeria',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    level: '400L',
    admissionYear: 2023,
    matricNumber: 'FMS/BAF/23/83392',
    evidenceMethod: 'authorized_api',
    formatValidationStatus: 'matched_confirmed_rule',
    status: 'verified',
    identityKey: 'aau-ekpoma__FMS_BAF_23_83392',
    reviewNote: authMatch.reason,
  });

  assert.equal(out.ok, true);
  assert.equal(out.status, 'verified');

  const profile = studentStore.getProfile('user_founder');
  assert.equal(profile?.verificationStatus, 'verified');

  // Notification title is legitimately 'Student Identity Verified Automatically'
  const notif = notifEngine.dispatchNotification({
    recipientId: 'user_founder',
    eventType: 'ai_verification_result',
    category: 'verification',
    title: 'Student Identity Verified Automatically',
    body: `Your student identity has been confirmed automatically against authorized institutional records (${authMatch.record?.sourceName}).`,
  });

  assert.equal(notif.ok, true);
  const userNotifs = notifEngine.getNotifications('user_founder');
  assert.equal(userNotifs.items[0].title, 'Student Identity Verified Automatically');
  assert.match(userNotifs.items[0].body, /AAU Official Registrar Senate Roster 2023/);
});

test('Truthful Verification: mismatched name or details routes to manual review and flags mismatch', () => {
  const tmpDir = createTempDir('truthful-verif-mismatch-');
  const registry = new VerifiedRecordsRegistry(
    path.join(tmpDir, 'authorized-records.json'),
    path.join(tmpDir, 'audit-logs.json')
  );

  registry.importRecords(
    [
      {
        universityId: 'aau-ekpoma',
        matricNumber: 'FMS/BAF/23/83392',
        fullName: 'Prosper Ozoya Irhebhude',
        faculty: 'Management Sciences',
        department: 'Banking and Finance',
        admissionYear: 2023,
        sourceName: 'AAU Official Registrar Senate Roster 2023',
      },
    ],
    'admin'
  );

  // Different person submitting the same matriculation number
  const authMatch = registry.matchStudentRecord({
    universityId: 'aau-ekpoma',
    matricNumber: 'FMS/BAF/23/83392',
    fullName: 'Impostor John Doe',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    admissionYear: 2023,
  });

  assert.equal(authMatch.matched, false);
  assert.equal(authMatch.confidence, 'partial_mismatch');
  assert.match(authMatch.reason, /submitted full name does not match/);
});

test('Truthful Verification: duplicate matriculation numbers are rejected', () => {
  const tmpDir = createTempDir('truthful-verif-dup-');
  const studentStore = new ServerStudentStore(path.join(tmpDir, 'students.json'));

  const first = studentStore.submitVerification({
    ownerId: 'student_1',
    fullName: 'Original Student',
    email: 'orig@example.com',
    universityId: 'aau-ekpoma',
    country: 'Nigeria',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    level: '200L',
    matricNumber: 'FMS/BAF/23/11111',
    evidenceMethod: 'manual_review',
    status: 'manual_review',
    identityKey: 'aau-ekpoma__FMS_BAF_23_11111',
  });
  assert.equal(first.ok, true);

  const second = studentStore.submitVerification({
    ownerId: 'student_2',
    fullName: 'Second Student',
    email: 'second@example.com',
    universityId: 'aau-ekpoma',
    country: 'Nigeria',
    faculty: 'Management Sciences',
    department: 'Banking and Finance',
    level: '200L',
    matricNumber: 'FMS/BAF/23/11111',
    evidenceMethod: 'manual_review',
    status: 'manual_review',
    identityKey: 'aau-ekpoma__FMS_BAF_23_11111',
  });
  assert.equal(second.ok, false);
  assert.equal(second.isDuplicate, true);
});

test('Audit and Reconciliation: corrects premature verified status and fixes contradictory notifications', () => {
  const tmpDir = createTempDir('truthful-reconcile-');
  const studentsPath = path.join(tmpDir, 'students.json');

  // Seed a store that had falsely marked a profile as verified without official evidence
  const initialData = {
    identities: {
      'aau-ekpoma__FMS_BAF_23_83392': {
        ownerId: 'user_falsely_verified',
        universityId: 'aau-ekpoma',
        createdAt: new Date().toISOString(),
      },
    },
    profiles: {
      user_falsely_verified: {
        ownerId: 'user_falsely_verified',
        fullName: 'Test Student',
        email: 'test@example.com',
        universityId: 'aau-ekpoma',
        faculty: 'Management Sciences',
        department: 'Banking and Finance',
        level: '300L',
        matricNumber: 'FMS/BAF/23/83392',
        identityKey: 'aau-ekpoma__FMS_BAF_23_83392',
        verificationStatus: 'verified', // False verified!
        role: 'student',
        joinedDate: new Date().toISOString(),
      },
    },
    publicProfiles: {
      user_falsely_verified: {
        ownerId: 'user_falsely_verified',
        displayName: 'Test Student',
        universityId: 'aau-ekpoma',
        faculty: 'Management Sciences',
        department: 'Banking and Finance',
        level: '300L',
        verificationStatus: 'verified',
        role: 'student',
      },
    },
    verificationRequests: {
      req_fake: {
        id: 'req_fake',
        ownerId: 'user_falsely_verified',
        fullName: 'Test Student',
        email: 'test@example.com',
        universityId: 'aau-ekpoma',
        country: 'Nigeria',
        faculty: 'Management Sciences',
        department: 'Banking and Finance',
        level: '300L',
        matricNumber: 'FMS/BAF/23/83392',
        evidenceMethod: 'ai_model_validated',
        status: 'verified',
        identityKey: 'aau-ekpoma__FMS_BAF_23_83392',
        submittedAt: new Date().toISOString(),
        reviewNote: 'Automatically verified by FACEPOI CAMPUS AI',
      },
    },
  };
  fs.writeFileSync(studentsPath, JSON.stringify(initialData, null, 2), 'utf8');

  const studentStore = new ServerStudentStore(studentsPath);
  const notifEngine = new ServerNotificationEngine(tmpDir);

  // Seed a contradictory notification
  notifEngine.dispatchNotification({
    recipientId: 'user_falsely_verified',
    eventType: 'ai_verification_result',
    category: 'verification',
    title: 'Student Identity Verified Automatically',
    body: 'No live official university API or authorized roster is connected yet.',
  });

  // Run audit and reconciliation
  const auditRes = studentStore.auditAndReconcileVerificationStatuses(
    () => false, // No official match
    () => false // No admin approval
  );

  assert.equal(auditRes.reconciledCount, 1);
  assert.deepEqual(auditRes.reconciledOwnerIds, ['user_falsely_verified']);

  const reconciledProfile = studentStore.getProfile('user_falsely_verified');
  assert.equal(reconciledProfile?.verificationStatus, 'manual_review');

  const reconciledReq = studentStore.getAllVerificationRequests().find((r) => r.id === 'req_fake');
  assert.equal(reconciledReq?.status, 'manual_review');
  assert.equal(reconciledReq?.evidenceMethod, 'manual_review');

  // Reconcile contradictory notifications
  const fixedCount = notifEngine.auditAndReconcileNotifications(
    (n) =>
      n.title === 'Student Identity Verified Automatically' &&
      n.body.includes('No live official university API'),
    (n) => ({
      ...n,
      title: 'Matriculation Format Validated',
      body: 'Your matriculation number format and department details have been validated by FACEPOI Campus AI. Identity verification is awaiting official institutional evidence or administrator confirmation.',
    })
  );

  assert.equal(fixedCount, 1);
  const notifs = notifEngine.getNotifications('user_falsely_verified');
  assert.equal(notifs.items[0].title, 'Matriculation Format Validated');
  assert.match(notifs.items[0].body, /Identity verification is awaiting official institutional evidence/);
});
