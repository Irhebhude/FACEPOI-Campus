import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PRESENCE_PRIVACY,
  PRESENCE_DOT_COLORS,
  countActiveSessions,
  formatLastActiveLabel,
  resolveViewerPresence,
  sanitizePresencePrivacy,
} from './presenceUtils.ts';

test('shows green online dot when user has at least one active session and privacy permits', () => {
  const res = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u1',
    activeSessionCount: 2,
    lastSeenAt: null,
    privacy: DEFAULT_PRESENCE_PRIVACY,
    isBlockedBetweenUsers: false,
  });
  assert.equal(res.status, 'online');
  assert.equal(res.dotColorClass, PRESENCE_DOT_COLORS.online);
  assert.equal(res.label, 'Online now');
});

test('shows red offline dot with formatted last active time when all sessions expire', () => {
  const nowMs = Date.parse('2026-12-21T12:00:00Z');
  const fiveMinAgo = new Date(nowMs - 5 * 60_000).toISOString();
  const res = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u1',
    activeSessionCount: 0,
    lastSeenAt: fiveMinAgo,
    privacy: DEFAULT_PRESENCE_PRIVACY,
    isBlockedBetweenUsers: false,
    nowMs,
  });
  assert.equal(res.status, 'offline');
  assert.equal(res.dotColorClass, PRESENCE_DOT_COLORS.offline);
  assert.equal(res.label, 'Active 5m ago');
  assert.equal(res.lastSeenAt, fiveMinAgo);
});

test('shows grey hidden indicator and strips lastSeenAt when blocked between users', () => {
  const res = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u1',
    activeSessionCount: 3,
    lastSeenAt: '2026-12-21T11:55:00Z',
    privacy: DEFAULT_PRESENCE_PRIVACY,
    isBlockedBetweenUsers: true,
  });
  assert.equal(res.status, 'hidden');
  assert.equal(res.dotColorClass, PRESENCE_DOT_COLORS.hidden);
  assert.equal(res.lastSeenAt, null);
  assert.equal(res.reason, 'blocked');
});

test('shows grey hidden indicator when active status is disabled', () => {
  const res = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u1',
    activeSessionCount: 1,
    lastSeenAt: '2026-12-21T11:55:00Z',
    privacy: { ...DEFAULT_PRESENCE_PRIVACY, activeStatusEnabled: false },
    isBlockedBetweenUsers: false,
  });
  assert.equal(res.status, 'hidden');
  assert.equal(res.lastSeenAt, null);
  assert.equal(res.reason, 'disabled');
});

test('enforces followers and contacts visibility scopes accurately', () => {
  const stranger = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u3',
    activeSessionCount: 1,
    lastSeenAt: null,
    privacy: { activeStatusEnabled: true, onlineVisibility: 'followers', lastActiveVisibility: 'contacts' },
    isBlockedBetweenUsers: false,
    viewerFollowsTarget: false,
    isMessageContact: false,
  });
  assert.equal(stranger.status, 'hidden');

  const follower = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u4',
    activeSessionCount: 0,
    lastSeenAt: '2026-12-21T11:00:00Z',
    privacy: { activeStatusEnabled: true, onlineVisibility: 'followers', lastActiveVisibility: 'contacts' },
    isBlockedBetweenUsers: false,
    viewerFollowsTarget: true,
    isMessageContact: false,
    nowMs: Date.parse('2026-12-21T12:00:00Z'),
  });
  assert.equal(follower.status, 'offline');
  assert.equal(follower.lastSeenAt, null);
  assert.equal(follower.label, 'Offline');

  const contact = resolveViewerPresence({
    targetUserId: 'u2',
    viewerUserId: 'u5',
    activeSessionCount: 0,
    lastSeenAt: '2026-12-21T11:00:00Z',
    privacy: { activeStatusEnabled: true, onlineVisibility: 'followers', lastActiveVisibility: 'contacts' },
    isBlockedBetweenUsers: false,
    isMessageContact: true,
    nowMs: Date.parse('2026-12-21T12:00:00Z'),
  });
  assert.equal(contact.status, 'offline');
  assert.equal(contact.lastSeenAt, '2026-12-21T11:00:00Z');
  assert.equal(contact.label, 'Active 1h ago');
});

test('keeps user online across multi-device sessions until all heartbeats expire', () => {
  const ttl = 45_000;
  const now = 100_000;
  assert.equal(countActiveSessions([{ lastHeartbeatMs: 40_000 }, { lastHeartbeatMs: 80_000 }], ttl, now), 1);
  assert.equal(countActiveSessions([{ lastHeartbeatMs: 40_000 }, { lastHeartbeatMs: 50_000 }], ttl, now), 0);
});

test('sanitizes invalid privacy scopes cleanly', () => {
  const clean = sanitizePresencePrivacy({
    activeStatusEnabled: false,
    onlineVisibility: 'invalid' as never,
    lastActiveVisibility: 'nobody',
  });
  assert.deepEqual(clean, {
    activeStatusEnabled: false,
    onlineVisibility: 'everyone',
    lastActiveVisibility: 'nobody',
  });
});

test('formats relative last-active labels cleanly', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  assert.equal(formatLastActiveLabel('online', null, now), 'Online now');
  assert.equal(formatLastActiveLabel('hidden', '2026-12-21T11:59:00Z', now), 'Status unavailable');
  assert.equal(formatLastActiveLabel('offline', new Date(now - 20_000).toISOString(), now), 'Active just now');
  assert.equal(formatLastActiveLabel('offline', new Date(now - 2 * 86400_000).toISOString(), now), 'Active 2d ago');
});
