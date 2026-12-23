import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateUploadFile,
  isStoryActive,
  filterVisibleStories,
  canDeleteMessageForEveryone,
  voteOnPoll,
  getPollResults,
  getThreadUnreadCount,
  toggleEmojiReaction,
  computeCropRect,
  extractTagsAndMentions,
} from './socialUtils';
import type { CampusStory, PostPoll } from './types';

test('validateUploadFile accepts supported image, video, audio, and document files within limits', () => {
  assert.deepEqual(validateUploadFile({ name: 'photo.jpg', type: 'image/jpeg', size: 1024 }), {
    ok: true,
    kind: 'image',
  });
  assert.deepEqual(validateUploadFile({ name: 'lecture.mp4', type: 'video/mp4', size: 5_000_000 }), {
    ok: true,
    kind: 'video',
  });
  assert.deepEqual(validateUploadFile({ name: 'voice.webm', type: 'audio/webm', size: 80_000 }), {
    ok: true,
    kind: 'audio',
  });
  assert.deepEqual(validateUploadFile({ name: 'notes.pdf', type: 'application/pdf', size: 200_000 }), {
    ok: true,
    kind: 'document',
  });
  // Extension fallback when MIME type is blank
  assert.deepEqual(validateUploadFile({ name: 'slides.pptx', type: '', size: 10_000 }), {
    ok: true,
    kind: 'document',
  });
});

test('validateUploadFile rejects empty, oversized, and unsupported files', () => {
  const empty = validateUploadFile({ name: 'empty.png', type: 'image/png', size: 0 });
  assert.equal(empty.ok, false);

  const tooBig = validateUploadFile({ name: 'huge.mp4', type: 'video/mp4', size: 25 * 1024 * 1024 }, 20 * 1024 * 1024);
  assert.equal(tooBig.ok, false);

  const exe = validateUploadFile({ name: 'malware.exe', type: 'application/x-msdownload', size: 1024 });
  assert.equal(exe.ok, false);
});

test('isStoryActive and filterVisibleStories enforce 24h expiry and campus visibility', () => {
  const now = new Date('2026-12-20T12:00:00.000Z').getTime();
  const baseStory = (overrides: Partial<CampusStory>): CampusStory => ({
    id: 's1',
    authorId: 'u1',
    authorName: 'Ada',
    universityId: 'aau-ekpoma',
    mediaType: 'text',
    caption: 'Exam prep!',
    accentTheme: 'navy',
    visibility: 'campus_only',
    viewerIds: [],
    createdAt: '2026-12-20T10:00:00.000Z',
    expiresAt: '2026-12-21T10:00:00.000Z',
    ...overrides,
  });

  const activeLocal = baseStory({ id: 'active-local' });
  const expiredLocal = baseStory({
    id: 'expired-local',
    createdAt: '2026-12-18T09:00:00.000Z',
    expiresAt: '2026-12-19T09:00:00.000Z',
  });
  const otherCampusPublic = baseStory({
    id: 'other-public',
    universityId: 'uniben',
    visibility: 'public',
    createdAt: '2026-12-20T11:00:00.000Z',
  });
  const otherCampusPrivate = baseStory({
    id: 'other-private',
    authorId: 'u-other',
    universityId: 'uniben',
    visibility: 'campus_only',
    createdAt: '2026-12-20T11:30:00.000Z',
  });

  assert.equal(isStoryActive(activeLocal, now), true);
  assert.equal(isStoryActive(expiredLocal, now), false);

  const campusFiltered = filterVisibleStories(
    [activeLocal, expiredLocal, otherCampusPublic, otherCampusPrivate],
    { activeUniversityId: 'aau-ekpoma', scope: 'campus', viewerUniversityId: 'aau-ekpoma', viewerUid: 'u-viewer', nowMs: now }
  );
  assert.deepEqual(
    campusFiltered.map((s) => s.id),
    ['active-local']
  );

  const globalFiltered = filterVisibleStories(
    [activeLocal, expiredLocal, otherCampusPublic, otherCampusPrivate],
    { activeUniversityId: 'aau-ekpoma', scope: 'global', viewerUniversityId: 'aau-ekpoma', viewerUid: 'u-viewer', nowMs: now }
  );
  assert.deepEqual(
    globalFiltered.map((s) => s.id),
    ['other-public', 'active-local']
  );
});

test('canDeleteMessageForEveryone allows original sender at any time and blocks non-senders or already-deleted messages', () => {
  assert.equal(
    canDeleteMessageForEveryone(
      { senderId: 'u1', createdAt: '2026-12-20T11:00:00.000Z', deletedForEveryone: false },
      'u1'
    ),
    true
  );
  assert.equal(
    canDeleteMessageForEveryone(
      { senderId: 'u1', createdAt: '2026-12-20T11:00:00.000Z', deletedForEveryone: false },
      'u2'
    ),
    false
  );
  assert.equal(
    canDeleteMessageForEveryone(
      { senderId: 'u1', createdAt: '2026-12-20T11:00:00.000Z', deletedForEveryone: false },
      null
    ),
    false
  );
  assert.equal(
    canDeleteMessageForEveryone(
      { senderId: 'u1', createdAt: '2026-12-20T11:00:00.000Z', deletedForEveryone: true },
      'u1'
    ),
    false
  );
  // Messages older than 48 hours (and even 365+ days old) remain deletable by the original sender
  assert.equal(
    canDeleteMessageForEveryone(
      { senderId: 'u1', createdAt: '2024-01-01T00:00:00.000Z', deletedForEveryone: false },
      'u1'
    ),
    true
  );
});

test('voteOnPoll and getPollResults support exclusive single-choice voting, switching, and toggling off', () => {
  const initialPoll: PostPoll = {
    question: 'Best study spot?',
    options: [
      { id: 'opt1', text: 'Main Library', voterIds: ['u1'] },
      { id: 'opt2', text: 'ETF Hall', voterIds: ['u2'] },
    ],
  };

  // u3 votes opt1 -> 2 votes on opt1, 1 on opt2
  const afterVote = voteOnPoll(initialPoll, 'opt1', 'u3');
  let res = getPollResults(afterVote);
  assert.equal(res.totalVotes, 3);
  assert.equal(res.options[0].votes, 2);
  assert.equal(res.options[0].percentage, 67);
  assert.equal(res.options[1].votes, 1);
  assert.equal(res.options[1].percentage, 33);

  // u3 switches vote to opt2 -> 1 on opt1, 2 on opt2
  const afterSwitch = voteOnPoll(afterVote, 'opt2', 'u3');
  res = getPollResults(afterSwitch);
  assert.equal(res.totalVotes, 3);
  assert.equal(res.options[0].votes, 1);
  assert.equal(res.options[1].votes, 2);

  // u3 clicks opt2 again -> toggles off cleanly
  const afterToggle = voteOnPoll(afterSwitch, 'opt2', 'u3');
  res = getPollResults(afterToggle);
  assert.equal(res.totalVotes, 2);
  assert.equal(res.options[1].votes, 1);
});

test('getThreadUnreadCount honors unreadCounts and excludes own/read/deleted messages', () => {
  assert.equal(getThreadUnreadCount({ unreadCounts: { u1: 4 }, messages: [] }, 'u1'), 4);
  assert.equal(
    getThreadUnreadCount(
      {
        messages: [
          { id: 'm1', senderId: 'u2', senderName: 'B', body: 'Hi', createdAt: '', readBy: ['u2'], deletedFor: [] },
          { id: 'm2', senderId: 'u1', senderName: 'A', body: 'Own', createdAt: '', readBy: ['u1'], deletedFor: [] },
          { id: 'm3', senderId: 'u2', senderName: 'B', body: 'Read', createdAt: '', readBy: ['u2', 'u1'], deletedFor: [] },
          { id: 'm4', senderId: 'u2', senderName: 'B', body: 'Del', createdAt: '', readBy: ['u2'], deletedFor: ['u1'] },
        ],
      },
      'u1'
    ),
    1
  );
  assert.equal(getThreadUnreadCount({ unreadCounts: { u1: 3 }, messages: [] }, null), 0);
});

test('toggleEmojiReaction adds, preserves multiple users, and removes empty emoji keys', () => {
  const step1 = toggleEmojiReaction(undefined, '🔥', 'u1');
  assert.deepEqual(step1, { '🔥': ['u1'] });

  const step2 = toggleEmojiReaction(step1, '🔥', 'u2');
  assert.deepEqual(step2, { '🔥': ['u1', 'u2'] });

  const step3 = toggleEmojiReaction(step2, '🔥', 'u1');
  assert.deepEqual(step3, { '🔥': ['u2'] });

  const step4 = toggleEmojiReaction(step3, '🔥', 'u2');
  assert.deepEqual(step4, {});
});

test('computeCropRect clamps 1:1 avatar and 16:9 cover dimensions safely inside image bounds', () => {
  const avatarCrop = computeCropRect({
    naturalWidth: 1200,
    naturalHeight: 800,
    aspectRatio: 1,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
  });
  assert.deepEqual(avatarCrop, { sx: 200, sy: 0, sWidth: 800, sHeight: 800 });

  const coverCrop = computeCropRect({
    naturalWidth: 1600,
    naturalHeight: 1600,
    aspectRatio: 16 / 9,
    zoom: 2,
    offsetX: 2, // should clamp cleanly to 1
    offsetY: -2, // should clamp cleanly to -1
  });
  assert.equal(coverCrop.sWidth, 800);
  assert.equal(coverCrop.sHeight, 450);
  assert.ok(coverCrop.sx >= 0 && coverCrop.sx + coverCrop.sWidth <= 1600);
  assert.ok(coverCrop.sy >= 0 && coverCrop.sy + coverCrop.sHeight <= 1600);
});

test('extractTagsAndMentions extracts lowercase hashtags, extra tags, and @mentions without duplicates', () => {
  const result = extractTagsAndMentions(
    'Study group with @Ada.Lovelace and @prosper_1 for #CSC301 #csc301 #ExamPrep!',
    ['CampusLife', '#CSC301']
  );
  assert.deepEqual(result.hashtags, ['#csc301', '#examprep', '#campuslife']);
  assert.deepEqual(result.mentions, ['ada.lovelace', 'prosper_1']);
});
