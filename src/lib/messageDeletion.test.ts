import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DELETED_MESSAGE_PLACEHOLDER,
  isMessageDeletedForUser,
  mergeThreadMessagesWithTombstones,
  redactDeletedMessage,
} from './socialUtils';
import { ServerSocialStore } from '../../server/socialStore';
import { ServerNotificationEngine } from '../../server/notificationEngine';
import type { ChatMessage } from './types';

function makeTempFile(name: string): { dir: string; file: string; cleanup: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-msg-del-'));
  const file = path.join(dir, name);
  return {
    dir,
    file,
    cleanup: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup error
      }
    },
  };
}

function makeRichMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: 'msg_1',
    senderId: 'user_a',
    senderName: 'Alice',
    body: 'Secret study notes attached',
    mediaUrl: '/api/media/messages/user_a/note.pdf',
    mediaDataUrl: '/api/media/messages/user_a/note.pdf',
    mediaType: 'document',
    fileName: 'note.pdf',
    mimeType: 'application/pdf',
    durationSec: 12,
    replyTo: {
      messageId: 'msg_0',
      senderId: 'user_b',
      senderName: 'Bob',
      snippet: 'Send me the PDF',
    },
    forwardedFrom: 'CSC 301 Group',
    isEdited: true,
    editedAt: '2026-12-22T00:01:00.000Z',
    reactions: { '👍': ['user_b'] },
    pinnedBy: ['user_a'],
    deliveredTo: ['user_a', 'user_b'],
    readBy: ['user_a'],
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

test('redactDeletedMessage strips content, attachments, replies, forwards, reactions, and pins', () => {
  const orig = makeRichMessage();
  const redacted = redactDeletedMessage(orig, '2026-12-22T01:00:00.000Z', 'user_a');

  assert.equal(redacted.body, DELETED_MESSAGE_PLACEHOLDER);
  assert.equal(redacted.deletedForEveryone, true);
  assert.equal(redacted.isEdited, false);
  assert.equal(redacted.deletedAt, '2026-12-22T01:00:00.000Z');
  assert.equal(redacted.deletedBy, 'user_a');
  assert.equal('mediaUrl' in redacted, false);
  assert.equal('mediaDataUrl' in redacted, false);
  assert.equal('mediaType' in redacted, false);
  assert.equal('fileName' in redacted, false);
  assert.equal('mimeType' in redacted, false);
  assert.equal('durationSec' in redacted, false);
  assert.equal('replyTo' in redacted, false);
  assert.equal('forwardedFrom' in redacted, false);
  assert.equal('reactions' in redacted, false);
  assert.equal('pinnedBy' in redacted, false);
  assert.equal('editedAt' in redacted, false);
});

test('mergeThreadMessagesWithTombstones prevents stale snapshots from resurrecting deleted messages', () => {
  const staleMsg = makeRichMessage({ id: 'msg_del_me', body: 'Should stay hidden' });
  const staleEveryone = makeRichMessage({ id: 'msg_del_all', body: 'Leaked body' });
  const alreadyRedacted = redactDeletedMessage(staleEveryone);
  const keepMsg = makeRichMessage({ id: 'msg_keep', body: 'Still visible', mediaUrl: undefined, mediaDataUrl: undefined });

  const merged = mergeThreadMessagesWithTombstones(
    [alreadyRedacted, keepMsg],
    [staleMsg, staleEveryone, keepMsg],
    'user_a',
    new Set(['msg_del_me'])
  );

  assert.deepEqual(
    merged.map((m) => m.id),
    ['msg_del_all', 'msg_keep']
  );
  assert.equal(merged[0].body, DELETED_MESSAGE_PLACEHOLDER);
  assert.equal('mediaUrl' in merged[0], false);
  assert.equal(isMessageDeletedForUser(staleMsg, 'user_a', ['msg_del_me']), true);
  assert.equal(isMessageDeletedForUser(staleMsg, 'user_b', []), false);
});

test('ServerSocialStore Delete for Me persists tombstones across reload and markThreadRead without affecting recipient', () => {
  const tmp = makeTempFile('social-store.json');
  try {
    const store = new ServerSocialStore(tmp.file);
    store.upsertThread({
      id: 'thr_1',
      participantIds: ['user_a', 'user_b'],
      title: 'Alice & Bob',
      universityId: 'aau-ekpoma',
      isGroup: false,
      updatedAt: new Date().toISOString(),
    });
    store.sendMessage('thr_1', makeRichMessage({ id: 'm1', senderId: 'user_a', body: 'First msg', mediaUrl: undefined, mediaDataUrl: undefined }));
    store.sendMessage('thr_1', makeRichMessage({ id: 'm2', senderId: 'user_b', body: 'Last secret msg', mediaUrl: undefined, mediaDataUrl: undefined }));
    store.togglePinMessage('thr_1', 'm2', 'user_a');

    const del = store.deleteMessage('thr_1', 'm2', 'user_a', 'me');
    assert.equal(del.ok, true);
    if (del.ok) assert.equal(del.alreadyDeleted, false);

    // Idempotent second call
    const delRepeat = store.deleteMessage('thr_1', 'm2', 'user_a', 'me');
    assert.equal(delRepeat.ok, true);
    if (delRepeat.ok) assert.equal(delRepeat.alreadyDeleted, true);

    // Reload from disk to prove persistence
    const reloaded = new ServerSocialStore(tmp.file);
    const aliceThread = reloaded.getThreadForUser('thr_1', 'user_a');
    const bobThread = reloaded.getThreadForUser('thr_1', 'user_b');
    assert.ok(aliceThread && bobThread);
    assert.deepEqual(aliceThread.messages.map((m) => m.id), ['m1']);
    assert.deepEqual(aliceThread.deletedMessageIds, ['m2']);
    assert.equal(aliceThread.lastMessage, 'First msg');
    assert.deepEqual(aliceThread.pinnedMessageIds, []);

    assert.deepEqual(bobThread.messages.map((m) => m.id), ['m1', 'm2']);
    assert.equal(bobThread.lastMessage, 'Last secret msg');
    assert.deepEqual(bobThread.pinnedMessageIds, ['m2']);

    // markThreadRead must NOT resurrect m2 for Alice
    const afterRead = reloaded.markThreadRead('thr_1', 'user_a');
    assert.ok(afterRead);
    assert.deepEqual(afterRead.messages.map((m) => m.id), ['m1']);
    assert.equal(afterRead.lastMessage, 'First msg');
  } finally {
    tmp.cleanup();
  }
});

test('ServerSocialStore Delete for Everyone enforces auth, allows >48h messages for sender, idempotency, pin cleanup, and replay protection', () => {
  const tmp = makeTempFile('social-store.json');
  try {
    const store = new ServerSocialStore(tmp.file);
    store.upsertThread({
      id: 'thr_2',
      participantIds: ['user_a', 'user_b'],
      title: 'Study Chat',
      universityId: 'aau-ekpoma',
      isGroup: false,
      updatedAt: new Date().toISOString(),
    });
    const oldIso = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    store.sendMessage('thr_2', makeRichMessage({ id: 'm_old', senderId: 'user_a', createdAt: oldIso }));
    store.sendMessage('thr_2', makeRichMessage({ id: 'm_fresh', senderId: 'user_a', body: 'Fresh attachment' }));
    store.togglePinMessage('thr_2', 'm_fresh', 'user_a');

    // Non-participant denied (both fresh and >48h old)
    const outsider = store.deleteMessage('thr_2', 'm_fresh', 'user_c', 'everyone');
    assert.equal(outsider.ok, false);
    if (!outsider.ok) assert.equal(outsider.code, 'not_participant');

    // Non-sender denied (both fresh and >48h old)
    const nonSender = store.deleteMessage('thr_2', 'm_fresh', 'user_b', 'everyone');
    assert.equal(nonSender.ok, false);
    if (!nonSender.ok) assert.equal(nonSender.code, 'unauthorized');
    const nonSenderOld = store.deleteMessage('thr_2', 'm_old', 'user_b', 'everyone');
    assert.equal(nonSenderOld.ok, false);
    if (!nonSenderOld.ok) assert.equal(nonSenderOld.code, 'unauthorized');

    // Message >48h old (10 days old) CAN be deleted for everyone by original sender
    const oldDeleted = store.deleteMessage('thr_2', 'm_old', 'user_a', 'everyone');
    assert.equal(oldDeleted.ok, true);
    if (oldDeleted.ok) {
      assert.equal(oldDeleted.alreadyDeleted, false);
      assert.equal(oldDeleted.message.body, DELETED_MESSAGE_PLACEHOLDER);
      assert.equal(oldDeleted.message.deletedForEveryone, true);
    }

    // Valid sender Delete for Everyone
    const valid = store.deleteMessage('thr_2', 'm_fresh', 'user_a', 'everyone');
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.alreadyDeleted, false);
      assert.equal(valid.mediaKeyToDelete, '/api/media/messages/user_a/note.pdf');
      assert.equal(valid.message.body, DELETED_MESSAGE_PLACEHOLDER);
      assert.equal('replyTo' in valid.message, false);
    }

    // Idempotent repeat
    const repeat = store.deleteMessage('thr_2', 'm_fresh', 'user_a', 'everyone');
    assert.equal(repeat.ok, true);
    if (repeat.ok) assert.equal(repeat.alreadyDeleted, true);

    // Pin cleared & redacted for both users
    const bobView = store.getThreadForUser('thr_2', 'user_b');
    assert.ok(bobView);
    assert.deepEqual(bobView.pinnedMessageIds, []);
    const bobMsg = bobView.messages.find((m) => m.id === 'm_fresh');
    assert.ok(bobMsg);
    assert.equal(bobMsg.body, DELETED_MESSAGE_PLACEHOLDER);
    assert.equal('mediaUrl' in bobMsg, false);

    // Out-of-order replay via sendMessage must NOT resurrect content
    const replay = store.sendMessage('thr_2', makeRichMessage({ id: 'm_fresh', senderId: 'user_a', body: 'REPLAYED!' }));
    assert.ok(replay);
    assert.equal(replay.message.body, DELETED_MESSAGE_PLACEHOLDER);
    assert.equal(replay.message.deletedForEveryone, true);
  } finally {
    tmp.cleanup();
  }
});

test('isAttachmentReferencedElsewhere detects normalized references in messages, posts, and stories', () => {
  const tmp = makeTempFile('social-store.json');
  try {
    const store = new ServerSocialStore(tmp.file);
    const sharedKey = 'messages/user_a/shared.png';
    store.upsertThread({
      id: 'thr_ref',
      participantIds: ['user_a', 'user_b'],
      title: 'Ref Thread',
      universityId: 'aau-ekpoma',
      isGroup: false,
      updatedAt: new Date().toISOString(),
    });
    store.sendMessage(
      'thr_ref',
      makeRichMessage({ id: 'm_orig', mediaUrl: `/api/media/${sharedKey}`, mediaDataUrl: undefined })
    );
    assert.equal(store.isAttachmentReferencedElsewhere(`/api/media/${sharedKey}`, 'm_orig'), false);
    assert.equal(store.isAttachmentReferencedElsewhere('data:image/png;base64,abc', 'm_orig'), false);

    // Reference from a CampusPost mediaItems entry
    store.upsertPost({
      id: 'post_1',
      authorId: 'user_a',
      authorName: 'Alice',
      authorHandle: 'alice',
      authorFaculty: 'Science',
      authorVerified: false,
      universityId: 'aau-ekpoma',
      category: 'campus',
      body: 'Shared pic',
      hashtags: [],
      mediaItems: [{ url: `/api/media/${sharedKey}?v=1`, type: 'image' }],
      isOfficial: false,
      visibility: 'public',
      likedBy: [],
      repostedBy: [],
      bookmarkedBy: [],
      likesCount: 0,
      commentsCount: 0,
      repostsCount: 0,
      createdAt: new Date().toISOString(),
    });
    assert.equal(store.isAttachmentReferencedElsewhere(sharedKey, 'm_orig'), true);

    store.deletePost('post_1', 'user_a');
    assert.equal(store.isAttachmentReferencedElsewhere(sharedKey, 'm_orig'), false);

    // Reference from a CampusStory
    store.upsertStory({
      id: 'story_1',
      authorId: 'user_a',
      authorName: 'Alice',
      universityId: 'aau-ekpoma',
      caption: 'Story with shared pic',
      mediaUrl: `/api/media/${sharedKey}`,
      mediaType: 'image',
      accentTheme: 'blue',
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400_000).toISOString(),
    });
    assert.equal(store.isAttachmentReferencedElsewhere(`/api/media/${sharedKey}`, 'm_orig'), true);
  } finally {
    tmp.cleanup();
  }
});

test('ServerNotificationEngine.redactNotificationsForDeletedMessage redacts only matching previews', () => {
  const notifTmp = makeTempFile('notifications.json');
  try {
    const engine = new ServerNotificationEngine(notifTmp.dir);
    engine.dispatchNotification({
      recipientId: 'user_b',
      category: 'messages',
      eventType: 'message_private',
      title: 'New private message',
      body: 'Sensitive message text',
      senderId: 'user_a',
      senderName: 'Alice',
      targetType: 'thread',
      targetId: 'thr_1',
      idempotencyKey: 'msg_m_target_user_b',
    });
    engine.dispatchNotification({
      recipientId: 'user_b',
      category: 'messages',
      eventType: 'message_private',
      title: 'New private message',
      body: 'Other message text',
      senderId: 'user_a',
      senderName: 'Alice',
      targetType: 'thread',
      targetId: 'thr_1',
      idempotencyKey: 'msg_m_other_user_b',
    });

    const redactedCount = engine.redactNotificationsForDeletedMessage('m_target', 'thr_1');
    assert.equal(redactedCount, 1);

    const list = engine.getNotifications('user_b').items;
    const target = list.find((n) => n.idempotencyKey === 'msg_m_target_user_b');
    const other = list.find((n) => n.idempotencyKey === 'msg_m_other_user_b');
    assert.equal(target?.body, 'This message was deleted');
    assert.equal(other?.body, 'Other message text');
  } finally {
    notifTmp.cleanup();
  }
});

test('ServerSocialStore safely recovers unambiguous orphaned DM threads on load without deleting ambiguous records', () => {
  const tmp = makeTempFile('social-store.json');
  try {
    const raw = {
      stories: {},
      posts: {},
      commentsByPost: {},
      drafts: {},
      threads: {},
      messagesByThread: {
        // Two senders with underscores in UIDs matching dm_<sortedA>_<sortedB>
        dm_user_a_user_b: [
          makeRichMessage({ id: 'm1', senderId: 'user_a', body: 'Hi', createdAt: '2026-01-01T10:00:00.000Z' }),
          makeRichMessage({ id: 'm2', senderId: 'user_b', body: 'Hello back', createdAt: '2026-01-01T10:05:00.000Z' }),
        ],
        // Single sender matching dm_<sortedA>_<sortedB>
        dm_alice_bob: [
          makeRichMessage({ id: 'm3', senderId: 'bob', body: 'Old DM', createdAt: '2025-06-01T00:00:00.000Z' }),
        ],
        // Ambiguous random ID orphan — must be skipped, NEVER assigned to wrong users or deleted
        random_orphan_999: [
          makeRichMessage({ id: 'm4', senderId: 'alice', body: 'Keep safe', createdAt: '2025-05-01T00:00:00.000Z' }),
        ],
      },
      deletedMessagesByUser: {},
      aiConversations: {},
    };
    fs.writeFileSync(tmp.file, JSON.stringify(raw, null, 2), 'utf8');

    const store = new ServerSocialStore(tmp.file);

    // Recovered two-sender thread is accessible & deletable by original sender even >1 year later
    const thrAB = store.getThreadForUser('dm_user_a_user_b', 'user_a');
    assert.ok(thrAB);
    assert.deepEqual(thrAB.participantIds, ['user_a', 'user_b']);
    assert.equal(thrAB.lastMessage, 'Hello back');
    const delOld = store.deleteMessage('dm_user_a_user_b', 'm1', 'user_a', 'everyone');
    assert.equal(delOld.ok, true);

    // Recovered single-sender thread derives exact peer UID
    const thrAliceBob = store.getThreadForUser('dm_alice_bob', 'alice');
    assert.ok(thrAliceBob);
    assert.deepEqual(thrAliceBob.participantIds, ['alice', 'bob']);

    // Ambiguous orphan is safely skipped (not assigned to wrong users, and raw message preserved on disk)
    assert.equal(store.getThreadForUser('random_orphan_999', 'alice'), null);
    const savedRaw = JSON.parse(fs.readFileSync(tmp.file, 'utf8'));
    assert.equal(savedRaw.messagesByThread.random_orphan_999.length, 1);
    assert.equal(savedRaw.messagesByThread.random_orphan_999[0].body, 'Keep safe');
  } finally {
    tmp.cleanup();
  }
});

test('ServerSocialStore.upsertThread preserves existing metadata and lastMessage when re-synced', () => {
  const tmp = makeTempFile('social-store.json');
  try {
    const store = new ServerSocialStore(tmp.file);
    store.upsertThread({
      id: 'thr_meta',
      participantIds: ['u1', 'u2'],
      title: 'Meta Chat',
      universityId: 'aau-ekpoma',
      isGroup: false,
      updatedAt: new Date().toISOString(),
    });
    store.sendMessage('thr_meta', makeRichMessage({ id: 'm1', senderId: 'u1', body: 'Important note' }));
    store.togglePinMessage('thr_meta', 'm1', 'u1');

    // Re-sync with starter metadata (no pinnedMessageIds, default lastMessage)
    const synced = store.upsertThread({
      id: 'thr_meta',
      participantIds: ['u1', 'u2'],
      title: 'Meta Chat',
      universityId: 'aau-ekpoma',
      isGroup: false,
      lastMessage: 'Direct conversation started',
      updatedAt: new Date().toISOString(),
    });
    assert.deepEqual(synced.pinnedMessageIds, ['m1']);
    assert.equal(synced.lastMessage, 'Important note');
  } finally {
    tmp.cleanup();
  }
});

