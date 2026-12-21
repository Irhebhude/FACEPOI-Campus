import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_PRESENCE_PRIVACY,
  type PresencePrivacySettings,
  type ResolvedPresenceView,
  countActiveSessions,
  resolveViewerPresence,
  sanitizePresencePrivacy,
} from '../src/lib/presenceUtils.ts';
import {
  LocalSingleNodePresenceBus,
  type PresenceBusAdapter,
  type PresenceBusDeploymentMode,
  type PresenceBusEvent,
  type PresenceBusHealth,
  createPresenceEventId,
  generatePresenceNodeId,
} from './distributedPresenceBus.ts';

export interface PresenceSessionRecord {
  sessionId: string;
  userId: string;
  originNodeId: string;
  connectionId?: string;
  deviceLabel?: string;
  connectedAtMs: number;
  lastHeartbeatMs: number;
}

interface PersistedPresenceState {
  lastSeenByUser: Record<string, string>;
  privacyByUser: Record<string, PresencePrivacySettings>;
  blockedPairs: Record<string, string[]>;
}

export interface PresenceManagerSnapshot {
  nodeId: string;
  deploymentMode: PresenceBusDeploymentMode;
  distributedReady: boolean;
  pubSubHealthy: boolean;
  blockerReason: string | null;
  onlineUsersCount: number;
  activeSessionsCount: number;
  localSessionsCount: number;
  remoteSessionsCount: number;
  totalTrackedUsers: number;
  totalWatchSubscriptions: number;
  heartbeatTtlMs: number;
  heartbeatsProcessedTotal: number;
  deltasEmittedTotal: number;
  duplicateTransitionsSuppressedTotal: number;
  diskWritesTotal: number;
  bus: PresenceBusHealth;
}

/**
 * Distributed-ready multi-device presence manager designed toward 100K+ users:
 * - Zero per-heartbeat Firestore writes (₦0 Spark tier compliant).
 * - Multi-tab / multi-device session counting across all cluster nodes (disconnecting 1 device on Node A never marks a user offline if Node B still holds an active session).
 * - Automatic heartbeat TTL expiry pruning to prevent stale green dots after crashes or drops.
 * - Scoped watcher subscriptions (reverse index targetUserId -> Set<connectionId>) instead of O(N^2) global broadcast.
 * - Viewer-specific privacy & block-list resolution enforced consistently across instances.
 * - Duplicate online/offline transition suppression via tracked last-emitted state.
 * - Honest reporting of deployment mode & external pub/sub blockers (never claims single-node memory is distributed).
 */
export class PresenceManager {
  public readonly heartbeatTtlMs: number;
  public readonly nodeId: string;
  private bus: PresenceBusAdapter;
  private ownsBus = false;
  private filePath: string;
  private seq = 0;

  // Sessions keyed by composite key `${originNodeId}:${sessionId}` OR direct sessionId lookup map
  private sessionsByKey = new Map<string, PresenceSessionRecord>();
  private sessionKeysByUser = new Map<string, Set<string>>();
  private sessionKeysById = new Map<string, Set<string>>();

  private lastSeenByUser = new Map<string, string>();
  private privacyByUser = new Map<string, PresencePrivacySettings>();
  private blockedByUser = new Map<string, Set<string>>();

  // Deduplication guard so identical online/offline states never emit duplicate watcher deltas
  private lastBroadcastOnlineState = new Map<string, boolean>();

  // Relationship cache populated cheaply on demand from message threads / follows
  private followEdges = new Map<string, Set<string>>();
  private contactEdges = new Map<string, Set<string>>();

  // Scoped subscription reverse index: targetUserId -> Set<connectionId>
  private watchersByTarget = new Map<string, Set<string>>();
  private targetsByWatcher = new Map<string, Set<string>>();
  private watcherViewerUser = new Map<string, string | null>();

  private persistTimer: NodeJS.Timeout | null = null;
  private pruneTimer: NodeJS.Timeout | null = null;
  private dirty = false;

  private heartbeatsProcessedTotal = 0;
  private deltasEmittedTotal = 0;
  private duplicateTransitionsSuppressedTotal = 0;
  private diskWritesTotal = 0;

  private onPresenceChanged: ((targetUserId: string, watcherConnIds: string[]) => void) | null = null;

  constructor(options?: {
    filePath?: string;
    nodeId?: string;
    bus?: PresenceBusAdapter;
    heartbeatTtlMs?: number;
    pruneIntervalMs?: number;
    onPresenceChanged?: (targetUserId: string, watcherConnIds: string[]) => void;
  }) {
    this.heartbeatTtlMs = options?.heartbeatTtlMs ?? 45_000;
    this.filePath = options?.filePath || path.resolve(process.cwd(), '.facepoi-data/presence-state.json');
    this.onPresenceChanged = options?.onPresenceChanged || null;

    if (options?.bus) {
      this.bus = options.bus;
      this.nodeId = options.bus.nodeId;
    } else {
      this.nodeId = generatePresenceNodeId(options?.nodeId);
      this.bus = new LocalSingleNodePresenceBus(this.nodeId);
      this.ownsBus = true;
    }

    this.load();
    this.attachBusSubscriber();

    const pruneMs = options?.pruneIntervalMs ?? 10_000;
    if (pruneMs > 0) {
      this.pruneTimer = setInterval(() => this.pruneExpiredSessions(), pruneMs);
      this.pruneTimer.unref?.();
    }
  }

  private sessionKey(originNodeId: string, sessionId: string): string {
    return `${originNodeId}::${sessionId}`;
  }

  private nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  private publishBusEvent(event: PresenceBusEvent): void {
    void this.bus.publish(event);
  }

  private attachBusSubscriber(): void {
    this.bus.subscribe((event) => {
      this.applyRemoteEvent(event);
    });
  }

  /**
   * Reconciles active sessions, privacy policies, block rules, and follow/contact edges
   * received from sibling application instances via the distributed presence bus.
   */
  public applyRemoteEvent(event: PresenceBusEvent): void {
    if (event.originNodeId === this.nodeId) return;

    switch (event.type) {
      case 'session_upsert': {
        this.upsertSessionInternal({
          userId: event.userId,
          sessionId: event.sessionId,
          originNodeId: event.originNodeId,
          deviceLabel: event.deviceLabel,
          nowMs: event.lastHeartbeatMs,
          publish: false,
        });
        break;
      }
      case 'session_remove': {
        const key = this.sessionKey(event.originNodeId, event.sessionId);
        const existing = this.sessionsByKey.get(key);
        if (existing) {
          this.removeSessionByKey(key, Date.parse(event.lastSeenAtIso) || event.tsMs, false);
        } else {
          // Record latest lastSeen timestamp monotonically even if session was already pruned
          const currentSeen = this.lastSeenByUser.get(event.userId);
          if (!currentSeen || event.lastSeenAtIso > currentSeen) {
            this.lastSeenByUser.set(event.userId, event.lastSeenAtIso);
            this.schedulePersist();
          }
        }
        break;
      }
      case 'privacy_update': {
        const next = sanitizePresencePrivacy(event.privacy);
        this.privacyByUser.set(event.userId, next);
        this.schedulePersist();
        this.notifyWatchers(event.userId, true);
        break;
      }
      case 'block_update': {
        this.applyBlockStatusInternal(event.actorUserId, event.targetUserId, event.blocked, false);
        break;
      }
      case 'edge_update': {
        if (event.edgeKind === 'follow') {
          this.applyFollowEdgeInternal(event.userA, event.userB, event.active, false);
        } else if (event.edgeKind === 'contact' && event.active) {
          this.applyContactPairInternal(event.userA, event.userB, false);
        }
        break;
      }
      case 'resync_request': {
        this.broadcastLocalSessionsForResync();
        break;
      }
      default:
        break;
    }
  }

  public requestClusterResync(): void {
    const seq = this.nextSeq();
    this.publishBusEvent({
      type: 'resync_request',
      eventId: createPresenceEventId(this.nodeId, seq),
      originNodeId: this.nodeId,
      seq,
      tsMs: Date.now(),
    });
  }

  public broadcastLocalSessionsForResync(nowMs: number = Date.now()): number {
    let sent = 0;
    for (const rec of this.sessionsByKey.values()) {
      if (rec.originNodeId !== this.nodeId) continue;
      if (nowMs - rec.lastHeartbeatMs > this.heartbeatTtlMs) continue;
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'session_upsert',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: nowMs,
        sessionId: rec.sessionId,
        userId: rec.userId,
        deviceLabel: rec.deviceLabel,
        lastHeartbeatMs: rec.lastHeartbeatMs,
      });
      sent += 1;
    }
    return sent;
  }

  public setChangeListener(cb: (targetUserId: string, watcherConnIds: string[]) => void): void {
    this.onPresenceChanged = cb;
  }

  public getBusHealth(): PresenceBusHealth {
    return this.bus.getHealth();
  }

  public async pollBusNow(): Promise<number> {
    if (typeof this.bus.pollNow === 'function') {
      return this.bus.pollNow();
    }
    return 0;
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<PersistedPresenceState>;
      for (const [uid, ts] of Object.entries(raw.lastSeenByUser || {})) {
        if (typeof ts === 'string') this.lastSeenByUser.set(uid, ts);
      }
      for (const [uid, priv] of Object.entries(raw.privacyByUser || {})) {
        this.privacyByUser.set(uid, sanitizePresencePrivacy(priv));
      }
      for (const [uid, blocked] of Object.entries(raw.blockedPairs || {})) {
        if (Array.isArray(blocked)) this.blockedByUser.set(uid, new Set(blocked.map(String)));
      }
    } catch {
      // start cleanly if state file absent or unreadable
    }
  }

  private schedulePersist(): void {
    this.dirty = true;
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.flushNow();
    }, 3_000);
    this.persistTimer.unref?.();
  }

  public flushNow(): void {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const payload: PersistedPresenceState = {
        lastSeenByUser: Object.fromEntries(this.lastSeenByUser.entries()),
        privacyByUser: Object.fromEntries(this.privacyByUser.entries()),
        blockedPairs: Object.fromEntries(
          Array.from(this.blockedByUser.entries()).map(([uid, set]) => [uid, Array.from(set)])
        ),
      };
      fs.writeFileSync(this.filePath, JSON.stringify(payload), 'utf8');
      this.diskWritesTotal += 1;
    } catch {
      // ignore disk write failures
    }
  }

  public touchSession(params: {
    userId: string;
    sessionId: string;
    connectionId?: string;
    deviceLabel?: string;
    nowMs?: number;
  }): { transitionedOnline: boolean; activeSessionsForUser: number } {
    return this.upsertSessionInternal({
      userId: params.userId,
      sessionId: params.sessionId,
      originNodeId: this.nodeId,
      connectionId: params.connectionId,
      deviceLabel: params.deviceLabel,
      nowMs: params.nowMs ?? Date.now(),
      publish: true,
    });
  }

  private upsertSessionInternal(params: {
    userId: string;
    sessionId: string;
    originNodeId: string;
    connectionId?: string;
    deviceLabel?: string;
    nowMs: number;
    publish: boolean;
  }): { transitionedOnline: boolean; activeSessionsForUser: number } {
    const cleanUser = params.userId.trim();
    const cleanSess = params.sessionId.trim();
    if (!cleanUser || !cleanSess) return { transitionedOnline: false, activeSessionsForUser: 0 };

    const key = this.sessionKey(params.originNodeId, cleanSess);
    const prevOnline = this.isUserOnline(cleanUser, params.nowMs);

    const existing = this.sessionsByKey.get(key);
    if (existing) {
      if (existing.userId !== cleanUser) {
        this.detachKeyFromUser(existing.userId, key, params.nowMs);
      }
      existing.userId = cleanUser;
      existing.lastHeartbeatMs = Math.max(existing.lastHeartbeatMs, params.nowMs);
      if (params.connectionId) existing.connectionId = params.connectionId;
      if (params.deviceLabel) existing.deviceLabel = params.deviceLabel;
    } else {
      this.sessionsByKey.set(key, {
        sessionId: cleanSess,
        userId: cleanUser,
        originNodeId: params.originNodeId,
        connectionId: params.connectionId,
        deviceLabel: params.deviceLabel,
        connectedAtMs: params.nowMs,
        lastHeartbeatMs: params.nowMs,
      });
    }

    let userKeys = this.sessionKeysByUser.get(cleanUser);
    if (!userKeys) {
      userKeys = new Set();
      this.sessionKeysByUser.set(cleanUser, userKeys);
    }
    userKeys.add(key);

    let idKeys = this.sessionKeysById.get(cleanSess);
    if (!idKeys) {
      idKeys = new Set();
      this.sessionKeysById.set(cleanSess, idKeys);
    }
    idKeys.add(key);

    this.heartbeatsProcessedTotal += 1;
    const nowCount = this.getActiveSessionCount(cleanUser, params.nowMs);
    const transitionedOnline = !prevOnline && nowCount > 0;

    if (transitionedOnline) {
      const lastEmitted = this.lastBroadcastOnlineState.get(cleanUser);
      if (lastEmitted === true) {
        this.duplicateTransitionsSuppressedTotal += 1;
      } else {
        this.lastBroadcastOnlineState.set(cleanUser, true);
        this.notifyWatchers(cleanUser, false);
      }
    }

    if (params.publish) {
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'session_upsert',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: params.nowMs,
        sessionId: cleanSess,
        userId: cleanUser,
        deviceLabel: params.deviceLabel,
        lastHeartbeatMs: params.nowMs,
      });
    }

    return { transitionedOnline, activeSessionsForUser: nowCount };
  }

  private detachKeyFromUser(userId: string, key: string, nowMs: number): boolean {
    const set = this.sessionKeysByUser.get(userId);
    if (!set) return false;
    set.delete(key);
    if (set.size === 0) {
      this.sessionKeysByUser.delete(userId);
    }
    const remaining = this.getActiveSessionCount(userId, nowMs);
    if (remaining === 0) {
      this.lastSeenByUser.set(userId, new Date(nowMs).toISOString());
      this.schedulePersist();
      return true;
    }
    return false;
  }

  private removeSessionByKey(
    key: string,
    nowMs: number,
    publish: boolean
  ): { userId: string | null; transitionedOffline: boolean; remainingSessions: number } {
    const existing = this.sessionsByKey.get(key);
    if (!existing) return { userId: null, transitionedOffline: false, remainingSessions: 0 };

    this.sessionsByKey.delete(key);
    const idSet = this.sessionKeysById.get(existing.sessionId);
    if (idSet) {
      idSet.delete(key);
      if (idSet.size === 0) this.sessionKeysById.delete(existing.sessionId);
    }

    const wentOffline = this.detachKeyFromUser(existing.userId, key, nowMs);
    const remaining = this.getActiveSessionCount(existing.userId, nowMs);

    if (wentOffline) {
      const lastEmitted = this.lastBroadcastOnlineState.get(existing.userId);
      if (lastEmitted === false) {
        this.duplicateTransitionsSuppressedTotal += 1;
      } else {
        this.lastBroadcastOnlineState.set(existing.userId, false);
        this.notifyWatchers(existing.userId, false);
      }
    }

    if (publish) {
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'session_remove',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: nowMs,
        sessionId: existing.sessionId,
        userId: existing.userId,
        lastSeenAtIso: this.lastSeenByUser.get(existing.userId) || new Date(nowMs).toISOString(),
      });
    }

    return { userId: existing.userId, transitionedOffline: wentOffline, remainingSessions: remaining };
  }

  public disconnectSession(
    sessionId: string,
    nowMs: number = Date.now()
  ): {
    userId: string | null;
    transitionedOffline: boolean;
    remainingSessions: number;
  } {
    // Prefer removing this node's own session first
    const localKey = this.sessionKey(this.nodeId, sessionId);
    if (this.sessionsByKey.has(localKey)) {
      return this.removeSessionByKey(localKey, nowMs, true);
    }
    const keys = this.sessionKeysById.get(sessionId);
    if (!keys || keys.size === 0) {
      return { userId: null, transitionedOffline: false, remainingSessions: 0 };
    }
    const firstKey = Array.from(keys)[0];
    return this.removeSessionByKey(firstKey, nowMs, true);
  }

  public disconnectByConnectionId(connectionId: string, nowMs: number = Date.now()): void {
    const matchedKeys: string[] = [];
    for (const [key, rec] of this.sessionsByKey.entries()) {
      if (rec.originNodeId === this.nodeId && rec.connectionId === connectionId) {
        matchedKeys.push(key);
      }
    }
    for (const key of matchedKeys) {
      this.removeSessionByKey(key, nowMs, true);
    }
    this.unsubscribeConnection(connectionId);
  }

  public pruneExpiredSessions(nowMs: number = Date.now()): string[] {
    const expiredKeys: string[] = [];
    for (const [key, rec] of this.sessionsByKey.entries()) {
      if (nowMs - rec.lastHeartbeatMs > this.heartbeatTtlMs) {
        expiredKeys.push(key);
      }
    }
    const wentOfflineUsers = new Set<string>();
    for (const key of expiredKeys) {
      const rec = this.sessionsByKey.get(key);
      if (!rec) continue;
      const res = this.removeSessionByKey(key, rec.lastHeartbeatMs, rec.originNodeId === this.nodeId);
      if (res.transitionedOffline && res.userId) {
        wentOfflineUsers.add(res.userId);
      }
    }
    return Array.from(wentOfflineUsers);
  }

  public getActiveSessionCount(userId: string, nowMs: number = Date.now()): number {
    const keys = this.sessionKeysByUser.get(userId);
    if (!keys || keys.size === 0) return 0;
    const records: PresenceSessionRecord[] = [];
    for (const key of keys) {
      const r = this.sessionsByKey.get(key);
      if (r) records.push(r);
    }
    return countActiveSessions(records, this.heartbeatTtlMs, nowMs);
  }

  public isUserOnline(userId: string, nowMs: number = Date.now()): boolean {
    return this.getActiveSessionCount(userId, nowMs) > 0;
  }

  public getOnlineUserIds(nowMs: number = Date.now()): string[] {
    const out: string[] = [];
    for (const uid of this.sessionKeysByUser.keys()) {
      if (this.getActiveSessionCount(uid, nowMs) > 0) out.push(uid);
    }
    return out;
  }

  public getPrivacy(userId: string): PresencePrivacySettings {
    return this.privacyByUser.get(userId) || DEFAULT_PRESENCE_PRIVACY;
  }

  public setPrivacy(userId: string, patch: Partial<PresencePrivacySettings>): PresencePrivacySettings {
    const prev = this.getPrivacy(userId);
    const next = sanitizePresencePrivacy({ ...prev, ...patch });
    this.privacyByUser.set(userId, next);
    this.schedulePersist();
    this.notifyWatchers(userId, true);

    const seq = this.nextSeq();
    this.publishBusEvent({
      type: 'privacy_update',
      eventId: createPresenceEventId(this.nodeId, seq),
      originNodeId: this.nodeId,
      seq,
      tsMs: Date.now(),
      userId,
      privacy: next,
    });
    return next;
  }

  private applyBlockStatusInternal(actorUserId: string, targetUserId: string, blocked: boolean, publish: boolean): void {
    let set = this.blockedByUser.get(actorUserId);
    if (blocked) {
      if (!set) {
        set = new Set();
        this.blockedByUser.set(actorUserId, set);
      }
      set.add(targetUserId);
    } else if (set) {
      set.delete(targetUserId);
    }
    this.schedulePersist();
    this.notifyWatchers(actorUserId, true);
    this.notifyWatchers(targetUserId, true);

    if (publish) {
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'block_update',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: Date.now(),
        actorUserId,
        targetUserId,
        blocked,
      });
    }
  }

  public setBlockedStatus(actorUserId: string, targetUserId: string, blocked: boolean): void {
    this.applyBlockStatusInternal(actorUserId, targetUserId, blocked, true);
  }

  public isBlockedBetween(a: string | null | undefined, b: string | null | undefined): boolean {
    if (!a || !b || a === b) return false;
    return Boolean(this.blockedByUser.get(a)?.has(b) || this.blockedByUser.get(b)?.has(a));
  }

  private applyFollowEdgeInternal(followerId: string, targetId: string, active: boolean, publish: boolean): void {
    if (!followerId || !targetId || followerId === targetId) return;
    let set = this.followEdges.get(followerId);
    if (active) {
      if (!set) {
        set = new Set();
        this.followEdges.set(followerId, set);
      }
      set.add(targetId);
    } else {
      set?.delete(targetId);
    }
    if (publish) {
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'edge_update',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: Date.now(),
        edgeKind: 'follow',
        userA: followerId,
        userB: targetId,
        active,
      });
    }
  }

  public recordFollowEdge(followerId: string, targetId: string, active: boolean): void {
    this.applyFollowEdgeInternal(followerId, targetId, active, true);
  }

  private applyContactPairInternal(userA: string, userB: string, publish: boolean): void {
    if (!userA || !userB || userA === userB) return;
    const add = (x: string, y: string) => {
      let s = this.contactEdges.get(x);
      if (!s) {
        s = new Set();
        this.contactEdges.set(x, s);
      }
      s.add(y);
    };
    add(userA, userB);
    add(userB, userA);
    if (publish) {
      const seq = this.nextSeq();
      this.publishBusEvent({
        type: 'edge_update',
        eventId: createPresenceEventId(this.nodeId, seq),
        originNodeId: this.nodeId,
        seq,
        tsMs: Date.now(),
        edgeKind: 'contact',
        userA,
        userB,
        active: true,
      });
    }
  }

  public recordContactPair(userA: string, userB: string): void {
    this.applyContactPairInternal(userA, userB, true);
  }

  public resolveForViewer(
    targetUserId: string,
    viewerUserId?: string | null,
    nowMs: number = Date.now()
  ): ResolvedPresenceView {
    const activeCount = this.getActiveSessionCount(targetUserId, nowMs);
    const privacy = this.getPrivacy(targetUserId);
    const blocked = this.isBlockedBetween(viewerUserId, targetUserId);
    const viewerFollowsTarget = Boolean(viewerUserId && this.followEdges.get(viewerUserId)?.has(targetUserId));
    const targetFollowsViewer = Boolean(viewerUserId && this.followEdges.get(targetUserId)?.has(viewerUserId));
    const isMessageContact = Boolean(viewerUserId && this.contactEdges.get(viewerUserId)?.has(targetUserId));
    return resolveViewerPresence({
      targetUserId,
      viewerUserId,
      activeSessionCount: activeCount,
      lastSeenAt: this.lastSeenByUser.get(targetUserId) || null,
      privacy,
      isBlockedBetweenUsers: blocked,
      viewerFollowsTarget,
      targetFollowsViewer,
      isMessageContact,
      nowMs,
    });
  }

  public queryManyForViewer(
    targetUserIds: string[],
    viewerUserId?: string | null,
    nowMs: number = Date.now()
  ): Record<string, ResolvedPresenceView> {
    const out: Record<string, ResolvedPresenceView> = {};
    const unique = Array.from(new Set(targetUserIds.filter(Boolean))).slice(0, 250);
    for (const tid of unique) {
      out[tid] = this.resolveForViewer(tid, viewerUserId, nowMs);
    }
    return out;
  }

  public subscribeConnection(connectionId: string, viewerUserId: string | null, targetUserIds: string[]): void {
    this.watcherViewerUser.set(connectionId, viewerUserId);
    this.unsubscribeConnectionTargetsOnly(connectionId);
    const cleanTargets = new Set(targetUserIds.map((x) => x.trim()).filter(Boolean).slice(0, 250));
    this.targetsByWatcher.set(connectionId, cleanTargets);
    for (const tid of cleanTargets) {
      let watchers = this.watchersByTarget.get(tid);
      if (!watchers) {
        watchers = new Set();
        this.watchersByTarget.set(tid, watchers);
      }
      watchers.add(connectionId);
    }
  }

  private unsubscribeConnectionTargetsOnly(connectionId: string): void {
    const prevTargets = this.targetsByWatcher.get(connectionId);
    if (!prevTargets) return;
    for (const tid of prevTargets) {
      const watchers = this.watchersByTarget.get(tid);
      if (watchers) {
        watchers.delete(connectionId);
        if (watchers.size === 0) this.watchersByTarget.delete(tid);
      }
    }
    this.targetsByWatcher.delete(connectionId);
  }

  public unsubscribeConnection(connectionId: string): void {
    this.unsubscribeConnectionTargetsOnly(connectionId);
    this.watcherViewerUser.delete(connectionId);
  }

  public getWatcherViewerId(connectionId: string): string | null {
    return this.watcherViewerUser.get(connectionId) ?? null;
  }

  private notifyWatchers(targetUserId: string, _isPolicyChange: boolean): void {
    if (!this.onPresenceChanged) return;
    const watchers = this.watchersByTarget.get(targetUserId);
    if (!watchers || watchers.size === 0) return;
    const list = Array.from(watchers);
    this.deltasEmittedTotal += list.length;
    this.onPresenceChanged(targetUserId, list);
  }

  public getSnapshot(nowMs: number = Date.now()): PresenceManagerSnapshot {
    let subs = 0;
    for (const s of this.watchersByTarget.values()) subs += s.size;
    let localSessions = 0;
    let remoteSessions = 0;
    for (const rec of this.sessionsByKey.values()) {
      if (rec.originNodeId === this.nodeId) localSessions += 1;
      else remoteSessions += 1;
    }
    const busHealth = this.bus.getHealth();
    return {
      nodeId: this.nodeId,
      deploymentMode: busHealth.mode,
      distributedReady: busHealth.distributedReady,
      pubSubHealthy: busHealth.healthy,
      blockerReason: busHealth.blockerReason,
      onlineUsersCount: this.getOnlineUserIds(nowMs).length,
      activeSessionsCount: this.sessionsByKey.size,
      localSessionsCount: localSessions,
      remoteSessionsCount: remoteSessions,
      totalTrackedUsers: this.lastSeenByUser.size + this.sessionKeysByUser.size,
      totalWatchSubscriptions: subs,
      heartbeatTtlMs: this.heartbeatTtlMs,
      heartbeatsProcessedTotal: this.heartbeatsProcessedTotal,
      deltasEmittedTotal: this.deltasEmittedTotal,
      duplicateTransitionsSuppressedTotal: this.duplicateTransitionsSuppressedTotal,
      diskWritesTotal: this.diskWritesTotal,
      bus: busHealth,
    };
  }

  public close(): void {
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    if (this.persistTimer) clearTimeout(this.persistTimer);
    if (this.ownsBus) this.bus.close();
    this.flushNow();
  }
}
