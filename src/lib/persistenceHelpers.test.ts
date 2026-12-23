import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInitialUserDocPayloads,
  deriveHandleFromName,
  formatEmailAuthError,
  formatSaveErrorMessage,
  isOfflinePersistenceError,
  mergeNewerRecords,
  normalizeTimestampToIso,
  sanitizeAiTurnsForFirestore,
  sanitizeDocId,
} from './persistenceHelpers';

describe('formatEmailAuthError', () => {
  it('maps Firebase email-already-in-use cleanly', () => {
    const res = formatEmailAuthError({ code: 'auth/email-already-in-use' });
    assert.equal(res.code, 'auth/email-already-in-use');
    assert.match(res.message, /already exists/i);
    assert.equal(res.retryable, false);
  });

  it('maps invalid-credential cleanly', () => {
    const res = formatEmailAuthError(new Error('Firebase: Error (auth/invalid-credential).'));
    assert.equal(res.code, 'auth/invalid-credential');
    assert.match(res.message, /Forgot Password/i);
    assert.equal(res.retryable, true);
  });

  it('maps weak-password and too-many-requests', () => {
    assert.equal(formatEmailAuthError({ code: 'auth/weak-password' }).title, 'Password Too Weak');
    assert.equal(formatEmailAuthError({ code: 'auth/too-many-requests' }).retryable, false);
  });

  it('maps REST error codes inside messages', () => {
    assert.equal(
      formatEmailAuthError(new Error('INVALID_LOGIN_CREDENTIALS')).code,
      'auth/invalid-credential'
    );
    assert.equal(
      formatEmailAuthError(new Error('OPERATION_NOT_ALLOWED')).code,
      'auth/operation-not-allowed'
    );
  });
});

describe('buildInitialUserDocPayloads', () => {
  it('produces firestore.rules-compliant private and public docs without auto-verifying', () => {
    const sentinel = { __ts: true };
    const { privateDoc, publicDoc } = buildInitialUserDocPayloads(
      {
        ownerId: 'uid_abc123',
        email: 'student@uniben.edu.ng',
        fullName: 'Ada Okafor',
        universityId: 'uniben',
        universityShortName: 'UNIBEN',
        faculty: 'Engineering',
        department: 'Computer Engineering',
        level: '200L',
        matricNumber: 'ENG2101234',
        verificationStatus: 'manual_review',
      },
      sentinel
    );

    assert.equal(privateDoc.role, 'student');
    assert.equal(privateDoc.isFounderOwner, false);
    assert.equal(privateDoc.founderBadgeLabel, undefined);
    assert.equal(privateDoc.verificationStatus, 'manual_review');
    assert.equal(privateDoc.createdAt, sentinel);
    assert.equal(privateDoc.updatedAt, sentinel);
    assert.equal(publicDoc.displayName, 'Ada Okafor');
    assert.equal(publicDoc.role, 'student');
    assert.equal(publicDoc.isFounderOwner, false);
    assert.equal(publicDoc.verificationStatus, 'manual_review');
    assert.equal(publicDoc.updatedAt, sentinel);
    assert.equal('email' in publicDoc, false);
  });

  it('defaults verificationStatus to unverified and pads short names safely', () => {
    const { privateDoc, publicDoc } = buildInitialUserDocPayloads(
      {
        ownerId: 'u1',
        email: 'a@example.com',
        fullName: 'A',
        universityId: 'ui',
      },
      'ts'
    );
    assert.equal(privateDoc.verificationStatus, 'unverified');
    assert.ok(String(privateDoc.fullName).length >= 2);
    assert.ok(String(publicDoc.handle).startsWith('@'));
    assert.equal(deriveHandleFromName('Prosper!', 'ABCD1234'), '@prosperabcd');
  });
});

describe('mergeNewerRecords', () => {
  it('prevents stale cached records from overwriting newer saved records', () => {
    const merged = mergeNewerRecords(
      [
        { id: 'c1', updatedAt: '2026-12-23T00:05:00.000Z', title: 'New Local' },
        { id: 'c2', updatedAt: '2026-12-23T00:01:00.000Z', title: 'Old Local' },
      ],
      [
        { id: 'c1', updatedAt: '2026-12-23T00:02:00.000Z', title: 'Stale Server' },
        { id: 'c2', updatedAt: '2026-12-23T00:06:00.000Z', title: 'Fresh Server' },
      ]
    );
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, 'c2');
    assert.equal(merged[0].title, 'Fresh Server');
    assert.equal(merged[1].id, 'c1');
    assert.equal(merged[1].title, 'New Local');
  });
});

describe('sanitizeAiTurnsForFirestore', () => {
  it('strips inline base64 images while preserving HTTPS URLs and text', () => {
    const turns = sanitizeAiTurnsForFirestore([
      {
        id: 't1',
        role: 'user',
        text: 'Explain this diagram',
        imagePreviewUrl: 'data:image/png;base64,iVBORw0KGgoAAAANS',
        attachmentName: 'notes.txt',
        createdAt: '2026-12-23T00:00:00.000Z',
      },
      {
        id: 't2',
        role: 'assistant',
        text: 'Sure, here is an overview.',
        imagePreviewUrl: 'https://cdn.example.com/diagram.png',
        createdAt: '2026-12-23T00:00:05.000Z',
      },
    ]);
    assert.equal(turns[0].imagePreviewUrl, undefined);
    assert.equal(turns[0].attachmentName, 'notes.txt');
    assert.equal(turns[1].imagePreviewUrl, 'https://cdn.example.com/diagram.png');
  });

  it('caps turns at 100 entries', () => {
    const many = Array.from({ length: 130 }, (_, i) => ({
      id: `t_${i}`,
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      text: `msg ${i}`,
      createdAt: '2026-12-23T00:00:00.000Z',
    }));
    const out = sanitizeAiTurnsForFirestore(many);
    assert.equal(out.length, 100);
    assert.equal(out[0].id, 't_30');
  });
});

describe('utility helpers', () => {
  it('normalizes Firestore-like timestamp objects', () => {
    const iso = normalizeTimestampToIso({ seconds: 1700000000 });
    assert.equal(iso, new Date(1700000000 * 1000).toISOString());
    assert.equal(sanitizeDocId('conv:abc/123!'), 'conv_abc_123_');
  });

  it('detects offline errors and formats nested Firestore error payloads', () => {
    assert.equal(isOfflinePersistenceError({ code: 'unavailable' }), true);
    assert.equal(isOfflinePersistenceError(new Error('the client is offline')), true);
    const msg = formatSaveErrorMessage(
      new Error(JSON.stringify({ error: 'Missing or insufficient permissions' }))
    );
    assert.match(msg, /permission/i);
  });
});
