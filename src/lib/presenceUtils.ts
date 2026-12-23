export type PresenceStatus = 'online' | 'offline' | 'hidden';

export type PresenceVisibilityScope = 'everyone' | 'followers' | 'contacts' | 'nobody';

export interface PresencePrivacySettings {
  activeStatusEnabled: boolean;
  onlineVisibility: PresenceVisibilityScope;
  lastActiveVisibility: PresenceVisibilityScope;
  blockedUserIds?: string[];
}

export interface ResolvedPresenceView {
  userId: string;
  status: PresenceStatus;
  lastSeenAt: string | null;
  label: string;
  dotColorClass: string;
  textColorClass: string;
  reason?: 'active' | 'offline' | 'disabled' | 'blocked' | 'restricted' | 'unavailable';
}

export const DEFAULT_PRESENCE_PRIVACY: PresencePrivacySettings = {
  activeStatusEnabled: true,
  onlineVisibility: 'everyone',
  lastActiveVisibility: 'everyone',
};

export const PRESENCE_DOT_COLORS: Record<PresenceStatus, string> = {
  online: 'bg-emerald-500',
  offline: 'bg-rose-500',
  hidden: 'bg-slate-400',
};

export const PRESENCE_TEXT_COLORS: Record<PresenceStatus, string> = {
  online: 'text-emerald-600 dark:text-emerald-400',
  offline: 'text-rose-600 dark:text-rose-400',
  hidden: 'text-slate-500 dark:text-slate-400',
};

export function sanitizePresencePrivacy(input: Partial<PresencePrivacySettings> | null | undefined): PresencePrivacySettings {
  const validScopes = new Set<PresenceVisibilityScope>(['everyone', 'followers', 'contacts', 'nobody']);
  const onlineVisibility =
    input?.onlineVisibility && validScopes.has(input.onlineVisibility)
      ? input.onlineVisibility
      : DEFAULT_PRESENCE_PRIVACY.onlineVisibility;
  const lastActiveVisibility =
    input?.lastActiveVisibility && validScopes.has(input.lastActiveVisibility)
      ? input.lastActiveVisibility
      : DEFAULT_PRESENCE_PRIVACY.lastActiveVisibility;
  return {
    activeStatusEnabled:
      typeof input?.activeStatusEnabled === 'boolean'
        ? input.activeStatusEnabled
        : DEFAULT_PRESENCE_PRIVACY.activeStatusEnabled,
    onlineVisibility,
    lastActiveVisibility,
  };
}

export function canViewerPassScope(params: {
  scope: PresenceVisibilityScope;
  isSelf: boolean;
  isFollower: boolean;
  isContact: boolean;
}): boolean {
  if (params.isSelf) return true;
  if (params.scope === 'everyone') return true;
  if (params.scope === 'nobody') return false;
  if (params.scope === 'followers') return params.isFollower || params.isContact;
  if (params.scope === 'contacts') return params.isContact;
  return false;
}

export function formatLastActiveLabel(
  status: PresenceStatus,
  lastSeenAt: string | null | undefined,
  nowMs: number = Date.now()
): string {
  if (status === 'online') return 'Online now';
  if (status === 'hidden') return 'Status unavailable';
  if (!lastSeenAt) return 'Offline';
  const ts = new Date(lastSeenAt).getTime();
  if (!Number.isFinite(ts)) return 'Offline';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return 'Active just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Active ${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `Active ${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `Active ${diffDays}d ago`;
  return 'Offline';
}

export function resolveViewerPresence(params: {
  targetUserId: string;
  viewerUserId?: string | null;
  activeSessionCount: number;
  lastSeenAt: string | null;
  privacy: PresencePrivacySettings;
  isBlockedBetweenUsers: boolean;
  viewerFollowsTarget?: boolean;
  targetFollowsViewer?: boolean;
  isMessageContact?: boolean;
  nowMs?: number;
}): ResolvedPresenceView {
  const {
    targetUserId,
    viewerUserId,
    activeSessionCount,
    lastSeenAt,
    privacy,
    isBlockedBetweenUsers,
    viewerFollowsTarget = false,
    targetFollowsViewer = false,
    isMessageContact = false,
    nowMs = Date.now(),
  } = params;

  const isSelf = Boolean(viewerUserId && viewerUserId === targetUserId);
  const isOnlineNow = activeSessionCount > 0;

  if (!isSelf && isBlockedBetweenUsers) {
    return {
      userId: targetUserId,
      status: 'hidden',
      lastSeenAt: null,
      label: formatLastActiveLabel('hidden', null, nowMs),
      dotColorClass: PRESENCE_DOT_COLORS.hidden,
      textColorClass: PRESENCE_TEXT_COLORS.hidden,
      reason: 'blocked',
    };
  }

  if (!privacy.activeStatusEnabled) {
    return {
      userId: targetUserId,
      status: isSelf ? 'hidden' : 'hidden',
      lastSeenAt: null,
      label: isSelf ? 'Active status hidden' : formatLastActiveLabel('hidden', null, nowMs),
      dotColorClass: PRESENCE_DOT_COLORS.hidden,
      textColorClass: PRESENCE_TEXT_COLORS.hidden,
      reason: 'disabled',
    };
  }

  const isFollower = viewerFollowsTarget || targetFollowsViewer;
  const isContact = isMessageContact || (viewerFollowsTarget && targetFollowsViewer);

  const canSeeStatus = canViewerPassScope({
    scope: privacy.onlineVisibility,
    isSelf,
    isFollower,
    isContact,
  });

  if (!canSeeStatus) {
    return {
      userId: targetUserId,
      status: 'hidden',
      lastSeenAt: null,
      label: formatLastActiveLabel('hidden', null, nowMs),
      dotColorClass: PRESENCE_DOT_COLORS.hidden,
      textColorClass: PRESENCE_TEXT_COLORS.hidden,
      reason: 'restricted',
    };
  }

  const canSeeLastActive = canViewerPassScope({
    scope: privacy.lastActiveVisibility,
    isSelf,
    isFollower,
    isContact,
  });

  const status: PresenceStatus = isOnlineNow ? 'online' : 'offline';
  const visibleLastSeen = status === 'online' ? null : canSeeLastActive ? lastSeenAt : null;

  return {
    userId: targetUserId,
    status,
    lastSeenAt: visibleLastSeen,
    label: status === 'online'
      ? 'Online now'
      : canSeeLastActive
        ? formatLastActiveLabel('offline', lastSeenAt, nowMs)
        : 'Offline',
    dotColorClass: PRESENCE_DOT_COLORS[status],
    textColorClass: PRESENCE_TEXT_COLORS[status],
    reason: status === 'online' ? 'active' : 'offline',
  };
}

/**
 * Pure helper to check whether a user's multi-device sessions contain any unexpired heartbeat.
 */
export function countActiveSessions(
  sessions: Array<{ lastHeartbeatMs: number }>,
  ttlMs: number,
  nowMs: number = Date.now()
): number {
  let count = 0;
  for (const s of sessions) {
    if (nowMs - s.lastHeartbeatMs <= ttlMs) count += 1;
  }
  return count;
}
