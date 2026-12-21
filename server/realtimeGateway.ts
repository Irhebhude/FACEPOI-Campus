import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';

export interface RealtimeConnectionInfo {
  id: string;
  transport: 'websocket' | 'sse';
  userId?: string;
  sessionId?: string;
  universityId?: string;
  connectedAt: string;
}

export interface RealtimeCapacitySnapshot {
  websocketPath: string;
  ssePath: string;
  horizontalBusMode: 'single_node_local_bus' | 'external_pubsub_configured';
  activeWebsocketConnections: number;
  activeSseConnections: number;
  totalActiveConnections: number;
  peakConcurrentConnections: number;
  totalConnectionsAccepted: number;
  messagesBroadcastTotal: number;
  droppedBackpressureCount: number;
  onlineUsersCount: number;
  processFdLimit: number;
}

import type { PresenceManager } from './presenceManager.ts';

export class RealtimeGateway extends EventEmitter {
  private wss: WebSocketServer;
  private wsClients = new Map<WebSocket, RealtimeConnectionInfo>();
  private wsByConnectionId = new Map<string, WebSocket>();
  private sseClients = new Map<string, RealtimeConnectionInfo>();
  private peakConcurrentConnections = 0;
  private totalConnectionsAccepted = 0;
  private messagesBroadcastTotal = 0;
  private droppedBackpressureCount = 0;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private presence: PresenceManager | null = null;

  constructor(presence?: PresenceManager) {
    super();
    this.setMaxListeners(5000);
    this.presence = presence || null;
    if (this.presence) {
      this.presence.setChangeListener((targetUserId, watcherConnIds) => {
        this.emitScopedPresenceDelta(targetUserId, watcherConnIds);
      });
    }
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
    this.setupWebSocketEvents();
    this.heartbeatTimer = setInterval(() => this.pruneStaleSockets(), 30_000);
    this.heartbeatTimer.unref?.();
  }

  public attachPresenceManager(presence: PresenceManager): void {
    this.presence = presence;
    this.presence.setChangeListener((targetUserId, watcherConnIds) => {
      this.emitScopedPresenceDelta(targetUserId, watcherConnIds);
    });
  }

  private emitScopedPresenceDelta(targetUserId: string, watcherConnIds: string[]): void {
    if (!this.presence) return;
    let delivered = 0;
    for (const connId of watcherConnIds) {
      const ws = this.wsByConnectionId.get(connId);
      if (!ws || ws.readyState !== WebSocket.OPEN) continue;
      if (ws.bufferedAmount > 256 * 1024) {
        this.droppedBackpressureCount += 1;
        continue;
      }
      const viewerId = this.wsClients.get(ws)?.userId || this.presence.getWatcherViewerId(connId);
      const view = this.presence.resolveForViewer(targetUserId, viewerId);
      ws.send(JSON.stringify({ type: 'presence_delta', userId: targetUserId, presence: view, ts: Date.now() }));
      delivered += 1;
    }
    this.messagesBroadcastTotal += delivered;
  }

  private setupWebSocketEvents(): void {
    this.wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
      const url = new URL(req.url || '/ws/realtime', 'http://localhost');
      const userId = url.searchParams.get('userId') || undefined;
      const sessionId = url.searchParams.get('sessionId') || undefined;
      const universityId = url.searchParams.get('universityId') || undefined;
      const id = `ws_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      this.wsClients.set(ws, {
        id,
        transport: 'websocket',
        userId,
        sessionId: sessionId || id,
        universityId,
        connectedAt: new Date().toISOString(),
      });
      this.wsByConnectionId.set(id, ws);
      this.totalConnectionsAccepted += 1;
      this.updatePeak();

      if (userId && this.presence) {
        this.presence.touchSession({
          userId,
          sessionId: sessionId || id,
          connectionId: id,
          deviceLabel: req.headers['user-agent']?.slice(0, 64),
        });
      }

      ws.send(
        JSON.stringify({
          type: 'connected',
          connectionId: id,
          universityId: universityId || null,
          onlineUserIds: this.getOnlineUserIds(),
        })
      );

      ws.on('message', (raw) => {
        try {
          const parsed = JSON.parse(raw.toString()) as {
            type?: string;
            universityId?: string;
            userId?: string;
            sessionId?: string;
            targetUserIds?: string[];
            threadId?: string;
            participantIds?: string[];
            isTyping?: boolean;
            senderName?: string;
          };
          const meta = this.wsClients.get(ws);
          if (parsed.type === 'ping') {
            if (meta?.userId && this.presence) {
              this.presence.touchSession({
                userId: meta.userId,
                sessionId: meta.sessionId || meta.id,
                connectionId: meta.id,
              });
            }
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
          } else if (parsed.type === 'presence_heartbeat') {
            const uid = parsed.userId || meta?.userId;
            const sid = parsed.sessionId || meta?.sessionId || meta?.id;
            if (uid && sid && meta && this.presence) {
              meta.userId = String(uid);
              meta.sessionId = String(sid);
              this.presence.touchSession({ userId: meta.userId, sessionId: meta.sessionId, connectionId: meta.id });
            }
          } else if (parsed.type === 'presence_subscribe' && meta && this.presence) {
            const viewerId = parsed.userId ? String(parsed.userId) : meta.userId || null;
            if (viewerId) meta.userId = viewerId;
            const targets = Array.isArray(parsed.targetUserIds) ? parsed.targetUserIds.map(String) : [];
            this.presence.subscribeConnection(meta.id, viewerId, targets);
            const presenceMap = this.presence.queryManyForViewer(targets, viewerId);
            ws.send(JSON.stringify({ type: 'presence_snapshot', presenceMap, ts: Date.now() }));
          } else if (parsed.type === 'subscribe') {
            if (meta) {
              if (parsed.universityId) meta.universityId = String(parsed.universityId);
              if (parsed.sessionId) meta.sessionId = String(parsed.sessionId);
              if (parsed.userId) {
                meta.userId = String(parsed.userId);
                this.presence?.touchSession({
                  userId: meta.userId,
                  sessionId: meta.sessionId || meta.id,
                  connectionId: meta.id,
                });
              }
            }
          } else if (parsed.type === 'typing' && parsed.threadId && Array.isArray(parsed.participantIds)) {
            this.broadcastToUsers(parsed.participantIds, {
              type: 'chat_typing',
              threadId: parsed.threadId,
              userId: meta?.userId || parsed.userId,
              senderName: parsed.senderName || 'Student',
              isTyping: Boolean(parsed.isTyping),
              ts: Date.now(),
            });
          }
        } catch {
          // Ignore malformed frame
        }
      });

      const handleDisconnect = () => {
        const meta = this.wsClients.get(ws);
        this.wsClients.delete(ws);
        if (meta) {
          this.wsByConnectionId.delete(meta.id);
          if (this.presence) {
            this.presence.disconnectByConnectionId(meta.id);
          }
        }
      };
      ws.on('close', handleDisconnect);
      ws.on('error', handleDisconnect);
    });
  }

  public handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const rawUrl = req.url || '';
    if (!rawUrl.startsWith('/ws/realtime')) {
      return false;
    }
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.wss.emit('connection', ws, req);
    });
    return true;
  }

  public registerSseClient(id: string, userId?: string, universityId?: string): () => void {
    this.sseClients.set(id, {
      id,
      transport: 'sse',
      userId,
      sessionId: id,
      universityId,
      connectedAt: new Date().toISOString(),
    });
    this.totalConnectionsAccepted += 1;
    this.updatePeak();
    if (userId && this.presence) {
      this.presence.touchSession({ userId, sessionId: id, connectionId: id, deviceLabel: 'sse' });
    }
    return () => {
      this.sseClients.delete(id);
      if (this.presence) {
        this.presence.disconnectByConnectionId(id);
      }
    };
  }

  public isUserOnline(uid: string): boolean {
    if (this.presence) return this.presence.isUserOnline(uid);
    for (const [, meta] of this.wsClients.entries()) {
      if (meta.userId === uid) return true;
    }
    for (const [, meta] of this.sseClients.entries()) {
      if (meta.userId === uid) return true;
    }
    return false;
  }

  public getOnlineUserIds(): string[] {
    if (this.presence) return this.presence.getOnlineUserIds();
    const set = new Set<string>();
    for (const [, meta] of this.wsClients.entries()) {
      if (meta.userId) set.add(meta.userId);
    }
    for (const [, meta] of this.sseClients.entries()) {
      if (meta.userId) set.add(meta.userId);
    }
    return Array.from(set);
  }

  public broadcastToUsers(userIds: string[], event: unknown): number {
    const targets = new Set(userIds);
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const [ws, meta] of this.wsClients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (!meta.userId || !targets.has(meta.userId)) continue;
      if (ws.bufferedAmount > 256 * 1024) {
        this.droppedBackpressureCount += 1;
        continue;
      }
      ws.send(serialized);
      delivered += 1;
    }
    this.messagesBroadcastTotal += delivered;
    return delivered;
  }

  public broadcastAll(event: unknown): number {
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const [ws] of this.wsClients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (ws.bufferedAmount > 256 * 1024) {
        this.droppedBackpressureCount += 1;
        continue;
      }
      ws.send(serialized);
      delivered += 1;
    }
    this.messagesBroadcastTotal += delivered;
    return delivered;
  }

  public broadcastToUniversity(universityId: string, event: unknown): number {
    const serialized = JSON.stringify(event);
    let delivered = 0;
    for (const [ws, meta] of this.wsClients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (meta.universityId && meta.universityId !== universityId) continue;
      // Backpressure protection: skip slow consumers instead of buffering unbounded memory
      if (ws.bufferedAmount > 256 * 1024) {
        this.droppedBackpressureCount += 1;
        continue;
      }
      ws.send(serialized);
      delivered += 1;
    }
    this.messagesBroadcastTotal += delivered;
    this.emit('university_event', { universityId, event });
    return delivered;
  }

  private updatePeak(): void {
    const total = this.wsClients.size + this.sseClients.size;
    if (total > this.peakConcurrentConnections) {
      this.peakConcurrentConnections = total;
    }
  }

  private pruneStaleSockets(): void {
    for (const [ws] of this.wsClients.entries()) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.ping();
        } catch {
          this.wsClients.delete(ws);
        }
      } else if (ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
        this.wsClients.delete(ws);
      }
    }
  }

  public getSnapshot(effectiveEnv: NodeJS.ProcessEnv): RealtimeCapacitySnapshot {
    const activeWs = this.wsClients.size;
    const activeSse = this.sseClients.size;
    const presenceSnap = this.presence?.getSnapshot();
    const hasRedisPubSub = Boolean(
      presenceSnap?.deploymentMode === 'distributed_redis_rest' ||
      (effectiveEnv.UPSTASH_REDIS_REST_URL?.trim() && effectiveEnv.UPSTASH_REDIS_REST_TOKEN?.trim())
    );
    return {
      websocketPath: '/ws/realtime',
      ssePath: '/api/notifications/stream',
      horizontalBusMode: hasRedisPubSub ? 'external_pubsub_configured' : 'single_node_local_bus',
      activeWebsocketConnections: activeWs,
      activeSseConnections: activeSse,
      totalActiveConnections: activeWs + activeSse,
      peakConcurrentConnections: this.peakConcurrentConnections,
      totalConnectionsAccepted: this.totalConnectionsAccepted,
      messagesBroadcastTotal: this.messagesBroadcastTotal,
      droppedBackpressureCount: this.droppedBackpressureCount,
      onlineUsersCount: this.getOnlineUserIds().length,
      processFdLimit: 25000,
    };
  }

  public close(): void {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    for (const [ws] of this.wsClients.entries()) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.wss.close();
  }
}
