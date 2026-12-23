import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import type {
  DeviceTokenRegistration,
  NotificationCategory,
  NotificationEventType,
  NotificationItem,
  NotificationPreferences,
} from '../src/lib/types.ts';

export const DEFAULT_NOTIFICATION_PREFERENCES: Omit<NotificationPreferences, 'userId' | 'updatedAt'> = {
  messages: true,
  messageReactions: true,
  messageMentions: true,
  likes: true,
  comments: true,
  replies: true,
  shares: true,
  followers: true,
  followRequests: true,
  mentions: true,
  tags: true,
  campusAnnouncements: true,
  academicAnnouncements: true,
  campusEvents: true,
  aiAlerts: true,
  securityAlerts: true, // Always mandatory
  inAppPopups: true,
  pushNotifications: true,
  emailNotifications: false,
  soundEnabled: true,
  vibrationEnabled: true,
  quietHoursEnabled: false,
  quietHoursStart: '22:00',
  quietHoursEnd: '07:00',
  messagePreview: 'full',
  mutedUserIds: [],
  mutedThreadIds: [],
};

export interface DispatchNotificationInput {
  recipientId: string;
  eventType: NotificationEventType;
  category?: NotificationCategory;
  title: string;
  body: string;
  senderId?: string;
  senderName?: string;
  senderAvatar?: string;
  senderHandle?: string;
  targetType?: NotificationItem['targetType'];
  targetId?: string;
  targetUniversityId?: string;
  actionUrl?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  idempotencyKey?: string;
  metadata?: Record<string, any>;
  channel?: 'in_app' | 'push' | 'email' | 'sms';
}

export class ServerNotificationEngine extends EventEmitter {
  private notificationsPath: string;
  private tokensPath: string;
  private prefsPath: string;

  private notifications: NotificationItem[] = [];
  private sandboxNotifications: NotificationItem[] = [];
  private deviceTokens: Record<string, DeviceTokenRegistration[]> = {};
  private preferences: Record<string, NotificationPreferences> = {};
  private seenIdempotencyKeys: Map<string, number> = new Map();

  constructor(dataDir?: string) {
    super();
    this.setMaxListeners(200);
    const baseDir = dataDir || path.resolve(process.cwd(), '.facepoi-data');
    this.notificationsPath = path.join(baseDir, 'server-notifications.json');
    this.tokensPath = path.join(baseDir, 'server-device-tokens.json');
    this.prefsPath = path.join(baseDir, 'server-notification-preferences.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.notificationsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.notificationsPath, 'utf8'));
        this.notifications = Array.isArray(raw) ? raw : [];
      }
    } catch (err) {
      console.warn('Failed loading server-notifications:', err);
      this.notifications = [];
    }

    try {
      if (fs.existsSync(this.tokensPath)) {
        const raw = JSON.parse(fs.readFileSync(this.tokensPath, 'utf8'));
        this.deviceTokens = typeof raw === 'object' && raw ? raw : {};
      }
    } catch (err) {
      console.warn('Failed loading server-device-tokens:', err);
      this.deviceTokens = {};
    }

    try {
      if (fs.existsSync(this.prefsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.prefsPath, 'utf8'));
        this.preferences = typeof raw === 'object' && raw ? raw : {};
      }
    } catch (err) {
      console.warn('Failed loading server-notification-preferences:', err);
      this.preferences = {};
    }
  }

  private saveNotifications(): void {
    try {
      const dir = path.dirname(this.notificationsPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.notificationsPath, JSON.stringify(this.notifications, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving server-notifications:', err);
    }
  }

  private saveTokens(): void {
    try {
      const dir = path.dirname(this.tokensPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.tokensPath, JSON.stringify(this.deviceTokens, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving server-device-tokens:', err);
    }
  }

  private savePreferences(): void {
    try {
      const dir = path.dirname(this.prefsPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.prefsPath, JSON.stringify(this.preferences, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving server-notification-preferences:', err);
    }
  }

  public deriveCategory(eventType: NotificationEventType): NotificationCategory {
    if (eventType.startsWith('message_') || eventType === 'group_invitation') return 'messages';
    if (
      eventType.startsWith('post_') ||
      eventType.startsWith('comment_') ||
      eventType === 'mention' ||
      eventType === 'tag' ||
      eventType === 'story_reaction' ||
      eventType === 'shared_interaction'
    ) {
      return 'social';
    }
    if (
      eventType.startsWith('follow_') ||
      eventType === 'new_follower' ||
      eventType === 'profile_warning' ||
      eventType === 'account_activity'
    ) {
      return 'followers';
    }
    if (eventType.startsWith('security_')) return 'security';
    if (eventType.startsWith('campus_')) return 'campus';
    if (eventType.startsWith('ai_')) return 'ai';
    return 'system';
  }

  public getPreferences(userId: string): NotificationPreferences {
    if (this.preferences[userId]) {
      return {
        ...DEFAULT_NOTIFICATION_PREFERENCES,
        ...this.preferences[userId],
        userId,
        securityAlerts: true,
        mutedUserIds: Array.isArray(this.preferences[userId].mutedUserIds)
          ? this.preferences[userId].mutedUserIds
          : [],
        mutedThreadIds: Array.isArray(this.preferences[userId].mutedThreadIds)
          ? this.preferences[userId].mutedThreadIds
          : [],
      };
    }
    const created: NotificationPreferences = {
      userId,
      ...DEFAULT_NOTIFICATION_PREFERENCES,
      securityAlerts: true, // Always required
      updatedAt: new Date().toISOString(),
    };
    this.preferences[userId] = created;
    this.savePreferences();
    return created;
  }

  public updatePreferences(userId: string, patch: Partial<NotificationPreferences>): NotificationPreferences {
    const current = this.getPreferences(userId);
    const updated: NotificationPreferences = {
      ...current,
      ...patch,
      userId, // Immutable
      securityAlerts: true, // Security alerts must NEVER be disabled
      mutedUserIds: Array.isArray(patch.mutedUserIds)
        ? Array.from(new Set(patch.mutedUserIds.filter((x) => typeof x === 'string' && x.trim())))
        : current.mutedUserIds || [],
      mutedThreadIds: Array.isArray(patch.mutedThreadIds)
        ? Array.from(new Set(patch.mutedThreadIds.filter((x) => typeof x === 'string' && x.trim())))
        : current.mutedThreadIds || [],
      updatedAt: new Date().toISOString(),
    };
    this.preferences[userId] = updated;
    this.savePreferences();
    return updated;
  }

  public isEventAllowedByPreferences(
    userId: string,
    eventType: NotificationEventType,
    senderId?: string,
    targetId?: string
  ): boolean {
    // Security alerts cannot be disabled under any circumstances
    if (eventType.startsWith('security_')) return true;

    const prefs = this.getPreferences(userId);

    // Muted user or conversation check
    if (senderId && prefs.mutedUserIds?.includes(senderId)) return false;
    if (
      targetId &&
      (eventType.startsWith('message_') || eventType === 'group_invitation') &&
      prefs.mutedThreadIds?.includes(targetId)
    ) {
      return false;
    }

    if (eventType === 'message_reaction') return prefs.messageReactions && prefs.messages;
    if (eventType === 'message_mention') return prefs.messageMentions && prefs.messages;
    if (eventType.startsWith('message_') || eventType === 'group_invitation') return prefs.messages;

    if (eventType === 'post_like' || eventType === 'comment_like') return prefs.likes;
    if (eventType === 'post_comment') return prefs.comments;
    if (eventType === 'comment_reply') return prefs.replies;
    if (eventType === 'post_share' || eventType === 'shared_interaction') return prefs.shares;
    if (eventType === 'mention') return prefs.mentions;
    if (eventType === 'tag') return prefs.tags;
    if (eventType === 'story_reaction') return prefs.likes;

    if (eventType === 'new_follower' || eventType === 'profile_warning' || eventType === 'account_activity') {
      return prefs.followers;
    }
    if (eventType === 'follow_request' || eventType === 'follow_accepted') return prefs.followRequests;

    if (eventType === 'campus_event') return prefs.campusEvents;
    if (eventType === 'campus_academic') return prefs.academicAnnouncements;
    if (eventType.startsWith('campus_')) return prefs.campusAnnouncements;

    if (eventType.startsWith('ai_')) return prefs.aiAlerts;

    return true;
  }

  private applyMessagePrivacy(
    prefs: NotificationPreferences,
    input: DispatchNotificationInput
  ): { title: string; body: string; senderName?: string } {
    const isMessaging = input.eventType.startsWith('message_') || input.eventType === 'group_invitation';
    if (!isMessaging) {
      return { title: input.title, body: input.body, senderName: input.senderName };
    }
    if (prefs.messagePreview === 'hidden') {
      return {
        title: 'New campus message',
        body: 'You have a new message. Open Messages to view.',
        senderName: 'FACEPOI Campus',
      };
    }
    if (prefs.messagePreview === 'sender_only') {
      return {
        title: input.senderName ? `New message from ${input.senderName}` : input.title,
        body: 'Message preview hidden by your privacy settings.',
        senderName: input.senderName,
      };
    }
    return { title: input.title, body: input.body, senderName: input.senderName };
  }

  public dispatchNotification(input: DispatchNotificationInput): {
    ok: boolean;
    notification?: NotificationItem;
    suppressed?: boolean;
    reason?: string;
  } {
    const { recipientId, eventType, idempotencyKey } = input;

    // 1. Prevent duplicate notifications within 15-minute window
    if (idempotencyKey) {
      const now = Date.now();
      const previous = this.seenIdempotencyKeys.get(idempotencyKey);
      if (previous && now - previous < 15 * 60 * 1000) {
        return { ok: true, suppressed: true, reason: 'Duplicate event suppressed by idempotency key' };
      }
      this.seenIdempotencyKeys.set(idempotencyKey, now);
      // Clean up old keys
      if (this.seenIdempotencyKeys.size > 2000) {
        for (const [k, ts] of this.seenIdempotencyKeys.entries()) {
          if (now - ts > 15 * 60 * 1000) this.seenIdempotencyKeys.delete(k);
        }
      }
    }

    // 2. Sender cannot spam themselves
    if (input.senderId && input.senderId === recipientId && !eventType.startsWith('security_')) {
      return { ok: true, suppressed: true, reason: 'Self notification suppressed' };
    }

    // 3. User preference & mute check
    if (!this.isEventAllowedByPreferences(recipientId, eventType, input.senderId, input.targetId)) {
      return { ok: true, suppressed: true, reason: 'Suppressed by user notification preferences or mute rules' };
    }

    const prefs = this.getPreferences(recipientId);
    const sanitized = this.applyMessagePrivacy(prefs, input);
    const category = input.category || this.deriveCategory(eventType);
    const nowIso = new Date().toISOString();
    const id = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    // 4. Create record
    const notification: NotificationItem = {
      id,
      recipientId,
      title: sanitized.title,
      body: sanitized.body,
      channel: input.channel || 'in_app',
      deliveryStatus: 'delivered',
      createdAt: nowIso,
      read: false,
      category,
      eventType,
      senderId: input.senderId,
      senderName: sanitized.senderName,
      senderAvatar: prefs.messagePreview === 'hidden' && category === 'messages' ? undefined : input.senderAvatar,
      senderHandle: input.senderHandle,
      targetType: input.targetType,
      targetId: input.targetId,
      targetUniversityId: input.targetUniversityId,
      actionUrl: input.actionUrl,
      priority: input.priority || (eventType.startsWith('security_') ? 'urgent' : 'normal'),
      idempotencyKey,
      metadata: input.metadata,
    };

    // Keep newest first; isolate loadtest_sandbox_ recipients so real notifications are never evicted or rewritten per test request
    if (recipientId.startsWith('loadtest_sandbox_')) {
      this.sandboxNotifications.unshift(notification);
      if (this.sandboxNotifications.length > 500) {
        this.sandboxNotifications.length = 500;
      }
      this.emit('notification', notification);
      return { ok: true, notification };
    }

    // Production notification: keep newest first, bound to 1500 records
    this.notifications.unshift(notification);
    if (this.notifications.length > 1500) {
      this.notifications = this.notifications.slice(0, 1500);
    }
    this.saveNotifications();

    this.emit('notification', notification);

    return { ok: true, notification };
  }

  public cleanupSandboxNotifications(prefix = 'loadtest_sandbox_'): number {
    const sandboxLen = this.sandboxNotifications.length;
    this.sandboxNotifications = [];
    const before = this.notifications.length;
    this.notifications = this.notifications.filter((n) => !n.recipientId.startsWith(prefix));
    const removedProd = before - this.notifications.length;
    if (removedProd > 0) {
      this.saveNotifications();
    }
    return sandboxLen + removedProd;
  }

  public getNotifications(
    recipientId: string,
    options: {
      category?: string;
      unreadOnly?: boolean;
      limit?: number;
      offset?: number;
    } = {}
  ): { items: NotificationItem[]; total: number; unreadCount: number } {
    const userNotifications = this.notifications.filter((n) => n.recipientId === recipientId);
    const unreadCount = userNotifications.filter((n) => !n.read).length;

    let filtered = userNotifications;
    if (options.unreadOnly) {
      filtered = filtered.filter((n) => !n.read);
    }
    if (options.category && options.category !== 'all') {
      filtered = filtered.filter((n) => n.category === options.category);
    }

    const offset = Math.max(0, options.offset || 0);
    const limit = Math.max(1, Math.min(100, options.limit || 30));
    const paginated = filtered.slice(offset, offset + limit);

    return {
      items: paginated,
      total: filtered.length,
      unreadCount,
    };
  }

  public getUnreadCount(recipientId: string): number {
    return this.notifications.filter((n) => n.recipientId === recipientId && !n.read).length;
  }

  public markAsRead(id: string, recipientId: string): boolean {
    const item = this.notifications.find((n) => n.id === id && n.recipientId === recipientId);
    if (!item) return false;
    item.read = true;
    this.saveNotifications();
    return true;
  }

  public markAllAsRead(recipientId: string): number {
    let count = 0;
    for (const item of this.notifications) {
      if (item.recipientId === recipientId && !item.read) {
        item.read = true;
        count++;
      }
    }
    if (count > 0) this.saveNotifications();
    return count;
  }

  public deleteNotification(id: string, recipientId: string): boolean {
    const index = this.notifications.findIndex((n) => n.id === id && n.recipientId === recipientId);
    if (index === -1) return false;
    this.notifications.splice(index, 1);
    this.saveNotifications();
    return true;
  }

  public auditAndReconcileNotifications(
    matcher: (n: NotificationItem) => boolean,
    updater: (n: NotificationItem) => NotificationItem
  ): number {
    let count = 0;
    for (let i = 0; i < this.notifications.length; i++) {
      if (matcher(this.notifications[i])) {
        this.notifications[i] = updater(this.notifications[i]);
        count++;
      }
    }
    if (count > 0) {
      this.saveNotifications();
    }
    return count;
  }

  public redactNotificationsForDeletedMessage(messageId: string, threadId?: string): number {
    if (!messageId) return 0;
    const prefix = `msg_${messageId}_`;
    return this.auditAndReconcileNotifications(
      (n) => {
        const keyMatches = typeof n.idempotencyKey === 'string' && n.idempotencyKey.startsWith(prefix);
        const threadMatches = !threadId || (n.targetType === 'thread' && n.targetId === threadId);
        return keyMatches && threadMatches && n.body !== 'This message was deleted';
      },
      (n) => ({
        ...n,
        body: 'This message was deleted',
      })
    );
  }

  // Device Token Management for FCM & Web Push
  public registerDeviceToken(registration: DeviceTokenRegistration): void {
    const userTokens = this.deviceTokens[registration.userId] || [];
    const existingIndex = userTokens.findIndex((t) => t.token === registration.token);
    const nowIso = new Date().toISOString();

    if (existingIndex !== -1) {
      userTokens[existingIndex] = {
        ...userTokens[existingIndex],
        lastSeenAt: nowIso,
        active: true,
        deviceName: registration.deviceName || userTokens[existingIndex].deviceName,
        userAgent: registration.userAgent || userTokens[existingIndex].userAgent,
      };
    } else {
      userTokens.push({
        ...registration,
        registeredAt: nowIso,
        lastSeenAt: nowIso,
        active: true,
      });
    }
    this.deviceTokens[registration.userId] = userTokens;
    this.saveTokens();
  }

  public unregisterDeviceToken(token: string, userId: string): boolean {
    const userTokens = this.deviceTokens[userId];
    if (!userTokens) return false;
    const initialLen = userTokens.length;
    this.deviceTokens[userId] = userTokens.filter((t) => t.token !== token);
    const changed = this.deviceTokens[userId].length !== initialLen;
    if (changed) this.saveTokens();
    return changed;
  }

  public getDeviceTokens(userId: string): DeviceTokenRegistration[] {
    return (this.deviceTokens[userId] || []).filter((t) => t.active);
  }
}
