import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ServerNotificationEngine } from '../../server/notificationEngine.ts';
import { isWithinQuietHours } from './pushManager.ts';
import type { NotificationItem } from './types.ts';

describe('Phase 6 — ServerNotificationEngine & Quiet Hours', () => {
  let tempDir: string;
  let engine: ServerNotificationEngine;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-notif-test-'));
    engine = new ServerNotificationEngine(tempDir);
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('dispatches private and group message notifications under the messages category', () => {
    const priv = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'message_private',
      title: 'Private DM',
      body: 'Hey, are you in the CS lab?',
      senderId: 'student_b',
      senderName: 'Adaeze',
      targetType: 'thread',
      targetId: 'thread_1',
    });
    assert.equal(priv.ok, true);
    assert.equal(priv.suppressed, undefined);
    assert.equal(priv.notification?.category, 'messages');
    assert.equal(priv.notification?.read, false);

    const grp = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'message_group',
      title: 'CSC 301 Study Group',
      body: 'Past questions uploaded.',
      senderId: 'student_c',
      senderName: 'Chidi',
      targetType: 'thread',
      targetId: 'thread_group_1',
    });
    assert.equal(grp.notification?.category, 'messages');
    assert.equal(engine.getUnreadCount('student_a'), 2);
  });

  it('dispatches social activity notifications (like, comment, reply, share, mention, tag)', () => {
    const types = ['post_like', 'post_comment', 'comment_reply', 'post_share', 'mention', 'tag'] as const;
    for (const eventType of types) {
      const res = engine.dispatchNotification({
        recipientId: 'student_a',
        eventType,
        title: `Event ${eventType}`,
        body: 'Activity occurred on your campus post.',
        senderId: 'student_b',
        senderName: 'Tunde',
        targetType: 'post',
        targetId: 'post_99',
      });
      assert.equal(res.notification?.category, 'social');
    }
    assert.equal(engine.getNotifications('student_a').total, types.length);
  });

  it('dispatches follower and profile notifications under followers category', () => {
    const res = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'new_follower',
      title: 'Started following you',
      body: 'Kemi followed your profile.',
      senderId: 'student_k',
      senderName: 'Kemi',
      targetType: 'profile',
      targetId: 'student_k',
    });
    assert.equal(res.notification?.category, 'followers');
  });

  it('dispatches campus and university announcements under campus category', () => {
    const univ = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'campus_university_announcement',
      title: 'Academic Calendar Update',
      body: 'Second semester resumption confirmed.',
      senderId: 'admin_1',
      senderName: 'Registrar Office',
      targetType: 'event',
      targetId: 'ev_1',
    });
    const acad = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'campus_academic',
      title: 'Exam Timetable Posted',
      body: 'CS 300-level timetable is live.',
      senderId: 'admin_1',
    });
    assert.equal(univ.notification?.category, 'campus');
    assert.equal(acad.notification?.category, 'campus');
  });

  it('dispatches FACEPOI Campus AI task & verification notifications under ai category', () => {
    const ai = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'ai_task_completed',
      title: 'FACEPOI Campus AI Summary Ready',
      body: 'Your lecture guide has been summarized.',
      targetType: 'ai',
    });
    const verif = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'ai_verification_result',
      title: 'AI Check Complete',
      body: 'Matriculation number format verified.',
      targetType: 'verification',
    });
    assert.equal(ai.notification?.category, 'ai');
    assert.equal(verif.notification?.category, 'ai');
  });

  it('enforces mandatory securityAlerts even if user tries to disable them', () => {
    const updated = engine.updatePreferences('student_a', { securityAlerts: false, likes: false });
    assert.equal(updated.securityAlerts, true);
    assert.equal(updated.likes, false);

    const sec = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'security_new_signin',
      title: 'New Sign-In Detected',
      body: 'Signed in from a new browser session.',
      senderId: 'student_a',
      priority: 'urgent',
    });
    assert.equal(sec.suppressed, undefined);
    assert.equal(sec.notification?.category, 'security');
    assert.equal(sec.notification?.priority, 'urgent');
  });

  it('suppresses duplicate events within 15 minutes using idempotencyKey', () => {
    const first = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_like',
      title: 'Liked your post',
      body: 'Bola liked your post.',
      senderId: 'student_b',
      idempotencyKey: 'like_post1_studentb',
    });
    const second = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_like',
      title: 'Liked your post',
      body: 'Bola liked your post.',
      senderId: 'student_b',
      idempotencyKey: 'like_post1_studentb',
    });
    assert.ok(first.notification);
    assert.equal(second.suppressed, true);
    assert.equal(engine.getUnreadCount('student_a'), 1);
  });

  it('suppresses self-notifications for social/messages while permitting self security alerts', () => {
    const socialSelf = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_comment',
      title: 'Commented',
      body: 'Self comment',
      senderId: 'student_a',
    });
    assert.equal(socialSelf.suppressed, true);

    const securitySelf = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'security_password_changed',
      title: 'Password Updated',
      body: 'Your password was updated.',
      senderId: 'student_a',
    });
    assert.equal(securitySelf.suppressed, undefined);
    assert.ok(securitySelf.notification);
  });

  it('honors category preferences, muted users, and muted conversation threads', () => {
    engine.updatePreferences('student_a', {
      comments: false,
      aiAlerts: false,
      mutedUserIds: ['noisy_user'],
      mutedThreadIds: ['muted_thread_1'],
    });

    const blockedComment = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_comment',
      title: 'Comment',
      body: 'Nice post',
      senderId: 'student_b',
    });
    const blockedAi = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'ai_alert',
      title: 'AI Alert',
      body: 'Study reminder',
    });
    const blockedMutedUser = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_like',
      title: 'Like',
      body: 'Liked',
      senderId: 'noisy_user',
    });
    const blockedMutedThread = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'message_private',
      title: 'DM',
      body: 'Hello',
      senderId: 'student_c',
      targetType: 'thread',
      targetId: 'muted_thread_1',
    });
    const allowedOtherThread = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'message_private',
      title: 'DM',
      body: 'Hello from active thread',
      senderId: 'student_c',
      targetType: 'thread',
      targetId: 'active_thread_2',
    });

    assert.equal(blockedComment.suppressed, true);
    assert.equal(blockedAi.suppressed, true);
    assert.equal(blockedMutedUser.suppressed, true);
    assert.equal(blockedMutedThread.suppressed, true);
    assert.equal(allowedOtherThread.suppressed, undefined);
  });

  it('applies message preview privacy settings (full, sender_only, hidden)', () => {
    engine.updatePreferences('student_sender_only', { messagePreview: 'sender_only' });
    const so = engine.dispatchNotification({
      recipientId: 'student_sender_only',
      eventType: 'message_private',
      title: 'Secret message',
      body: 'Meet at Senate building at 3pm',
      senderId: 'student_b',
      senderName: 'Zainab',
      senderAvatar: 'data:image/png;base64,abc',
    });
    assert.equal(so.notification?.title, 'New message from Zainab');
    assert.equal(so.notification?.body, 'Message preview hidden by your privacy settings.');
    assert.equal(so.notification?.senderAvatar, 'data:image/png;base64,abc');

    engine.updatePreferences('student_hidden', { messagePreview: 'hidden' });
    const hid = engine.dispatchNotification({
      recipientId: 'student_hidden',
      eventType: 'message_private',
      title: 'Secret message',
      body: 'Meet at Senate building at 3pm',
      senderId: 'student_b',
      senderName: 'Zainab',
      senderAvatar: 'data:image/png;base64,abc',
    });
    assert.equal(hid.notification?.title, 'New campus message');
    assert.equal(hid.notification?.senderName, 'FACEPOI Campus');
    assert.equal(hid.notification?.senderAvatar, undefined);
  });

  it('supports multi-device token registration, persistence, and sign-out removal', () => {
    const now = new Date().toISOString();
    engine.registerDeviceToken({
      token: 'tok_android_1',
      userId: 'student_a',
      platform: 'android',
      deviceName: 'Pixel Browser',
      registeredAt: now,
      lastSeenAt: now,
      active: true,
    });
    engine.registerDeviceToken({
      token: 'tok_web_2',
      userId: 'student_a',
      platform: 'web',
      deviceName: 'Desktop Chrome',
      registeredAt: now,
      lastSeenAt: now,
      active: true,
    });
    assert.equal(engine.getDeviceTokens('student_a').length, 2);

    const removed = engine.unregisterDeviceToken('tok_android_1', 'student_a');
    assert.equal(removed, true);
    assert.equal(engine.getDeviceTokens('student_a').length, 1);
    assert.equal(engine.getDeviceTokens('student_a')[0].token, 'tok_web_2');

    // Reload from disk to verify persistence
    const reloaded = new ServerNotificationEngine(tempDir);
    assert.equal(reloaded.getDeviceTokens('student_a').length, 1);
  });

  it('prevents cross-user markAsRead and deleteNotification and supports pagination/markAllAsRead', () => {
    const n1 = engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_like',
      title: 'N1',
      body: 'Body 1',
      senderId: 'student_b',
    }).notification!;
    engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'message_private',
      title: 'N2',
      body: 'Body 2',
      senderId: 'student_c',
    });
    engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'campus_event',
      title: 'N3',
      body: 'Body 3',
      senderId: 'student_d',
    });

    // Wrong user cannot mark read or delete
    assert.equal(engine.markAsRead(n1.id, 'attacker_uid'), false);
    assert.equal(engine.deleteNotification(n1.id, 'attacker_uid'), false);
    assert.equal(engine.getUnreadCount('student_a'), 3);

    // Filter + pagination
    const page1 = engine.getNotifications('student_a', { limit: 2, offset: 0 });
    const page2 = engine.getNotifications('student_a', { limit: 2, offset: 2 });
    assert.equal(page1.items.length, 2);
    assert.equal(page2.items.length, 1);
    assert.equal(page1.total, 3);

    const msgOnly = engine.getNotifications('student_a', { category: 'messages' });
    assert.equal(msgOnly.items.length, 1);
    assert.equal(msgOnly.items[0].title, 'N2');

    // Mark all read
    assert.equal(engine.markAllAsRead('student_a'), 3);
    assert.equal(engine.getUnreadCount('student_a'), 0);

    // Owner delete succeeds
    assert.equal(engine.deleteNotification(n1.id, 'student_a'), true);
    assert.equal(engine.getNotifications('student_a').total, 2);
  });

  it('emits real-time notification events only for non-suppressed dispatches', () => {
    const received: NotificationItem[] = [];
    engine.on('notification', (item: NotificationItem) => received.push(item));

    engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_comment',
      title: 'Live comment',
      body: 'See you in class',
      senderId: 'student_b',
    });
    engine.dispatchNotification({
      recipientId: 'student_a',
      eventType: 'post_comment',
      title: 'Self comment',
      body: 'Blocked',
      senderId: 'student_a',
    });

    assert.equal(received.length, 1);
    assert.equal(received[0].title, 'Live comment');
  });

  it('correctly evaluates daytime and overnight quiet hours windows', () => {
    const overnightPrefs = {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    };
    assert.equal(isWithinQuietHours(overnightPrefs, new Date(2026, 0, 1, 23, 30)), true);
    assert.equal(isWithinQuietHours(overnightPrefs, new Date(2026, 0, 1, 4, 15)), true);
    assert.equal(isWithinQuietHours(overnightPrefs, new Date(2026, 0, 1, 14, 0)), false);

    const daytimePrefs = {
      quietHoursEnabled: true,
      quietHoursStart: '09:00',
      quietHoursEnd: '12:00',
    };
    assert.equal(isWithinQuietHours(daytimePrefs, new Date(2026, 0, 1, 10, 30)), true);
    assert.equal(isWithinQuietHours(daytimePrefs, new Date(2026, 0, 1, 13, 0)), false);
    assert.equal(isWithinQuietHours({ quietHoursEnabled: false }, new Date(2026, 0, 1, 23, 30)), false);
  });
});
