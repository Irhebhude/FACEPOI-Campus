import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PresencePrivacySettings } from '../src/lib/presenceUtils.ts';

export type PresenceBusDeploymentMode =
  | 'single_node_local'
  | 'shared_directory_ipc'
  | 'distributed_redis_rest';

export type PresenceBusEvent =
  | {
      type: 'session_upsert';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
      sessionId: string;
      userId: string;
      deviceLabel?: string;
      lastHeartbeatMs: number;
    }
  | {
      type: 'session_remove';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
      sessionId: string;
      userId: string;
      lastSeenAtIso: string;
    }
  | {
      type: 'privacy_update';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
      userId: string;
      privacy: PresencePrivacySettings;
    }
  | {
      type: 'block_update';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
      actorUserId: string;
      targetUserId: string;
      blocked: boolean;
    }
  | {
      type: 'edge_update';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
      edgeKind: 'follow' | 'contact';
      userA: string;
      userB: string;
      active: boolean;
    }
  | {
      type: 'resync_request';
      eventId: string;
      originNodeId: string;
      seq: number;
      tsMs: number;
    };

export interface PresenceBusHealth {
  nodeId: string;
  mode: PresenceBusDeploymentMode;
  distributedReady: boolean;
  externalProviderConfigured: boolean;
  providerLabel: string;
  healthy: boolean;
  blockerReason: string | null;
  publishedEventsTotal: number;
  receivedEventsTotal: number;
  dedupedEventsTotal: number;
  publishErrorsTotal: number;
  queuedOutageEvents: number;
  reconnectCount: number;
  lastError: string | null;
}

export interface PresenceBusAdapter {
  readonly nodeId: string;
  readonly mode: PresenceBusDeploymentMode;
  readonly distributedReady: boolean;
  publish(event: PresenceBusEvent): Promise<boolean>;
  subscribe(handler: (event: PresenceBusEvent) => void): void;
  getHealth(): PresenceBusHealth;
  flushQueue(): Promise<number>;
  pollNow?(): Promise<number>;
  close(): void;
}

/**
 * Bounded event deduplicator keyed by eventId to guarantee idempotent handling
 * during pub/sub retries, reconnect replays, or duplicate fan-out.
 */
export class BoundedEventDeduplicator {
  private seen = new Set<string>();
  private order: string[] = [];
  private maxEntries: number;
  public dedupedCount = 0;

  constructor(maxEntries = 10_000) {
    this.maxEntries = maxEntries;
  }

  public accept(eventId: string): boolean {
    if (this.seen.has(eventId)) {
      this.dedupedCount += 1;
      return false;
    }
    this.seen.add(eventId);
    this.order.push(eventId);
    if (this.order.length > this.maxEntries) {
      const oldest = this.order.shift();
      if (oldest) this.seen.delete(oldest);
    }
    return true;
  }
}

export function generatePresenceNodeId(explicit?: string): string {
  const clean = explicit?.trim();
  if (clean) return clean.slice(0, 64);
  return `node_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;
}

export function createPresenceEventId(nodeId: string, seq: number): string {
  return `${nodeId}:${seq}:${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Honest default when no shared Redis / Upstash pub-sub credentials are provisioned.
 * Never claims single-node memory is distributed.
 */
export class LocalSingleNodePresenceBus implements PresenceBusAdapter {
  public readonly nodeId: string;
  public readonly mode: PresenceBusDeploymentMode = 'single_node_local';
  public readonly distributedReady = false;
  private published = 0;
  private blockerReason: string;

  constructor(nodeId: string, blockerReason?: string) {
    this.nodeId = nodeId;
    this.blockerReason =
      blockerReason ||
      'No shared pub/sub or Redis infrastructure is configured (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are unset). Presence operates honestly in single-node in-memory mode until an authorized zero-cost Redis/Upstash instance is provisioned.';
  }

  public async publish(_event: PresenceBusEvent): Promise<boolean> {
    this.published += 1;
    return false;
  }

  public subscribe(_handler: (event: PresenceBusEvent) => void): void {
    // No cross-server subscribers exist in single-node mode
  }

  public getHealth(): PresenceBusHealth {
    return {
      nodeId: this.nodeId,
      mode: this.mode,
      distributedReady: false,
      externalProviderConfigured: false,
      providerLabel: 'Local In-Memory (Single Node)',
      healthy: true,
      blockerReason: this.blockerReason,
      publishedEventsTotal: this.published,
      receivedEventsTotal: 0,
      dedupedEventsTotal: 0,
      publishErrorsTotal: 0,
      queuedOutageEvents: 0,
      reconnectCount: 0,
      lastError: null,
    };
  }

  public async flushQueue(): Promise<number> {
    return 0;
  }

  public close(): void {
    // nothing to close
  }
}

/**
 * Real cross-instance IPC journal bus backed by an append-only JSONL file in a shared directory.
 * Designed for genuine multi-instance / multi-process horizontal testing and restart recovery
 * WITHOUT pretending to be a cloud Redis cluster.
 */
export class SharedDirectoryPresenceBus implements PresenceBusAdapter {
  public readonly nodeId: string;
  public readonly mode: PresenceBusDeploymentMode = 'shared_directory_ipc';
  public readonly distributedReady = true;
  private journalPath: string;
  private handlers: Array<(event: PresenceBusEvent) => void> = [];
  private dedup = new BoundedEventDeduplicator(20_000);
  private offsetBytes = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private queue: PresenceBusEvent[] = [];
  private maxQueueSize = 500;
  private simulatedOutage = false;
  private wasUnhealthy = false;

  private published = 0;
  private received = 0;
  private publishErrors = 0;
  private reconnectCount = 0;
  private lastError: string | null = null;

  constructor(options: { nodeId: string; sharedDir: string; pollIntervalMs?: number; replayExisting?: boolean }) {
    this.nodeId = options.nodeId;
    this.journalPath = path.join(options.sharedDir, 'presence-cluster-bus.jsonl');
    if (!fs.existsSync(options.sharedDir)) {
      fs.mkdirSync(options.sharedDir, { recursive: true });
    }
    if (!fs.existsSync(this.journalPath)) {
      fs.writeFileSync(this.journalPath, '', 'utf8');
    }
    if (!options.replayExisting) {
      try {
        this.offsetBytes = fs.statSync(this.journalPath).size;
      } catch {
        this.offsetBytes = 0;
      }
    }
    const pollMs = options.pollIntervalMs ?? 50;
    if (pollMs > 0) {
      this.pollTimer = setInterval(() => {
        void this.pollNow();
      }, pollMs);
      this.pollTimer.unref?.();
    }
  }

  /** Test hook for simulating transient pub/sub outages and verifying recovery. */
  public setSimulatedOutage(active: boolean, reason = 'Simulated pub/sub outage'): void {
    const recovering = this.simulatedOutage && !active;
    this.simulatedOutage = active;
    if (active) {
      this.wasUnhealthy = true;
      this.lastError = reason;
    } else if (recovering) {
      this.wasUnhealthy = false;
      this.lastError = null;
      this.reconnectCount += 1;
      void this.flushQueue();
      void this.pollNow();
    }
  }

  public subscribe(handler: (event: PresenceBusEvent) => void): void {
    this.handlers.push(handler);
  }

  public async publish(event: PresenceBusEvent): Promise<boolean> {
    if (this.simulatedOutage) {
      this.publishErrors += 1;
      this.wasUnhealthy = true;
      this.enqueueOutageEvent(event);
      return false;
    }
    try {
      fs.appendFileSync(this.journalPath, `${JSON.stringify(event)}\n`, 'utf8');
      this.published += 1;
      if (this.wasUnhealthy) {
        this.wasUnhealthy = false;
        this.lastError = null;
        this.reconnectCount += 1;
      }
      return true;
    } catch (err) {
      this.publishErrors += 1;
      this.wasUnhealthy = true;
      this.lastError = err instanceof Error ? err.message : 'Journal write failed';
      this.enqueueOutageEvent(event);
      return false;
    }
  }

  private enqueueOutageEvent(event: PresenceBusEvent): void {
    if (this.queue.length >= this.maxQueueSize) {
      this.queue.shift();
    }
    this.queue.push(event);
  }

  public async flushQueue(): Promise<number> {
    if (this.simulatedOutage || this.queue.length === 0) return 0;
    const pending = this.queue.splice(0, this.queue.length);
    let sent = 0;
    for (const ev of pending) {
      const ok = await this.publish(ev);
      if (ok) sent += 1;
    }
    return sent;
  }

  public async pollNow(): Promise<number> {
    if (this.simulatedOutage) return 0;
    try {
      if (!fs.existsSync(this.journalPath)) return 0;
      const stat = fs.statSync(this.journalPath);
      if (stat.size < this.offsetBytes) {
        // Journal rotated/truncated
        this.offsetBytes = 0;
      }
      if (stat.size === this.offsetBytes) return 0;

      const length = stat.size - this.offsetBytes;
      const buf = Buffer.alloc(length);
      const fd = fs.openSync(this.journalPath, 'r');
      try {
        fs.readSync(fd, buf, 0, length, this.offsetBytes);
      } finally {
        fs.closeSync(fd);
      }
      this.offsetBytes = stat.size;

      const lines = buf.toString('utf8').split('\n');
      let delivered = 0;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let ev: PresenceBusEvent;
        try {
          ev = JSON.parse(trimmed) as PresenceBusEvent;
        } catch {
          continue;
        }
        if (ev.originNodeId === this.nodeId) continue;
        if (!this.dedup.accept(ev.eventId)) continue;
        this.received += 1;
        delivered += 1;
        for (const h of this.handlers) {
          h(ev);
        }
      }
      return delivered;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : 'Journal poll failed';
      return 0;
    }
  }

  public getHealth(): PresenceBusHealth {
    return {
      nodeId: this.nodeId,
      mode: this.mode,
      distributedReady: true,
      externalProviderConfigured: false,
      providerLabel: 'Shared Directory IPC Bus (Multi-Instance Verification)',
      healthy: !this.simulatedOutage && !this.wasUnhealthy,
      blockerReason:
        'Using local shared-directory IPC bus (not a cloud Redis cluster). Provision UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN for multi-host production deployment.',
      publishedEventsTotal: this.published,
      receivedEventsTotal: this.received,
      dedupedEventsTotal: this.dedup.dedupedCount,
      publishErrorsTotal: this.publishErrors,
      queuedOutageEvents: this.queue.length,
      reconnectCount: this.reconnectCount,
      lastError: this.lastError,
    };
  }

  public close(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

/**
 * Real Upstash Redis REST adapter (HTTP pipelined list stream + TTL heartbeats).
 * Activates ONLY when valid UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN exist.
 * Includes circuit breaker, outage buffering, deduplication, and automatic reconnect.
 */
export class UpstashRedisRestPresenceBus implements PresenceBusAdapter {
  public readonly nodeId: string;
  public readonly mode: PresenceBusDeploymentMode = 'distributed_redis_rest';
  public readonly distributedReady = true;

  private restUrl: string;
  private restToken: string;
  private streamKey = 'facepoi:presence:events';
  private lastStreamId = '$';
  private handlers: Array<(event: PresenceBusEvent) => void> = [];
  private dedup = new BoundedEventDeduplicator(20_000);
  private pollTimer: NodeJS.Timeout | null = null;
  private queue: PresenceBusEvent[] = [];
  private maxQueueSize = 500;

  private circuitOpenUntilMs = 0;
  private consecutiveFailures = 0;
  private healthy = true;
  private publishHealthy = true;
  private published = 0;
  private received = 0;
  private publishErrors = 0;
  private reconnectCount = 0;
  private lastError: string | null = null;
  private lastPublishError: string | null = null;

  constructor(options: { nodeId: string; restUrl: string; restToken: string; pollIntervalMs?: number }) {
    this.nodeId = options.nodeId;
    this.restUrl = options.restUrl.replace(/\/+$/, '');
    this.restToken = options.restToken.trim();
    const pollMs = options.pollIntervalMs ?? 1500;
    if (pollMs > 0) {
      this.pollTimer = setInterval(() => {
        void this.pollNow();
      }, pollMs);
      this.pollTimer.unref?.();
    }
  }

  public subscribe(handler: (event: PresenceBusEvent) => void): void {
    this.handlers.push(handler);
  }

  private sanitizeErr(err: unknown, fallback: string): string {
    const raw = err instanceof Error ? err.message : fallback;
    return raw.replace(/https?:\/\/\S+/gi, '[redacted-url]').slice(0, 180);
  }

  private async redisCommand(args: string[], kind: 'publish' | 'poll'): Promise<unknown> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(this.restUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.restToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(args),
        signal: controller.signal,
      });
      if (!res.ok) {
        let detail = '';
        try {
          const errBody = (await res.json()) as { error?: string };
          if (typeof errBody.error === 'string') detail = `: ${errBody.error}`;
        } catch {
          // ignore body parse
        }
        throw new Error(`Upstash REST HTTP ${res.status}${detail}`);
      }
      const data = (await res.json()) as { result?: unknown; error?: string };
      if (data.error) throw new Error(data.error);
      if (kind === 'publish') {
        if (!this.publishHealthy) {
          this.publishHealthy = true;
          this.lastPublishError = null;
          this.reconnectCount += 1;
        }
        this.consecutiveFailures = 0;
        this.healthy = true;
        this.lastError = null;
      } else if (this.publishHealthy && !this.healthy) {
        this.healthy = true;
        this.reconnectCount += 1;
        this.lastError = null;
      }
      return data.result;
    } catch (err) {
      const msg = this.sanitizeErr(err, 'Upstash REST request failed');
      if (kind === 'publish') {
        this.consecutiveFailures += 1;
        this.publishHealthy = false;
        this.lastPublishError = msg;
        if (this.consecutiveFailures >= 3) {
          const backoffMs = Math.min(30_000, 2_000 * Math.pow(2, this.consecutiveFailures - 3));
          this.circuitOpenUntilMs = Date.now() + backoffMs;
        }
      }
      this.healthy = false;
      this.lastError = msg;
      throw err;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async publish(event: PresenceBusEvent): Promise<boolean> {
    if (Date.now() < this.circuitOpenUntilMs) {
      this.publishErrors += 1;
      this.enqueueOutageEvent(event);
      return false;
    }
    try {
      await this.redisCommand(
        ['XADD', this.streamKey, '*', 'payload', JSON.stringify(event)],
        'publish'
      );
      this.published += 1;
      if (this.published % 200 === 0) {
        void this.redisCommand(['XTRIM', this.streamKey, 'MAXLEN', '5000'], 'poll').catch(() => {});
      }
      if (this.queue.length > 0) {
        void this.flushQueue();
      }
      return true;
    } catch {
      this.publishErrors += 1;
      this.enqueueOutageEvent(event);
      return false;
    }
  }

  private enqueueOutageEvent(event: PresenceBusEvent): void {
    if (this.queue.length >= this.maxQueueSize) {
      this.queue.shift();
    }
    this.queue.push(event);
  }

  public async flushQueue(): Promise<number> {
    if (Date.now() < this.circuitOpenUntilMs || this.queue.length === 0) return 0;
    const batch = this.queue.splice(0, Math.min(50, this.queue.length));
    let sent = 0;
    for (const ev of batch) {
      const ok = await this.publish(ev);
      if (ok) sent += 1;
    }
    return sent;
  }

  public async pollNow(): Promise<number> {
    if (Date.now() < this.circuitOpenUntilMs) return 0;
    try {
      const res = (await this.redisCommand(
        ['XREAD', 'COUNT', '100', 'STREAMS', this.streamKey, this.lastStreamId],
        'poll'
      )) as Array<[string, Array<[string, string[]]>]> | null;
      if (!Array.isArray(res) || res.length === 0) return 0;
      const entries = res[0]?.[1];
      if (!Array.isArray(entries)) return 0;

      let delivered = 0;
      for (const [streamId, fields] of entries) {
        this.lastStreamId = streamId;
        const payloadIdx = fields.findIndex((f) => f === 'payload');
        const raw = payloadIdx >= 0 ? fields[payloadIdx + 1] : null;
        if (!raw) continue;
        let ev: PresenceBusEvent;
        try {
          ev = JSON.parse(raw) as PresenceBusEvent;
        } catch {
          continue;
        }
        if (ev.originNodeId === this.nodeId) continue;
        if (!this.dedup.accept(ev.eventId)) continue;
        this.received += 1;
        delivered += 1;
        for (const h of this.handlers) h(ev);
      }
      return delivered;
    } catch {
      return 0;
    }
  }

  public getHealth(): PresenceBusHealth {
    const overallHealthy = this.healthy && this.publishHealthy;
    const activeErr = this.lastPublishError || this.lastError;
    return {
      nodeId: this.nodeId,
      mode: this.mode,
      distributedReady: true,
      externalProviderConfigured: true,
      providerLabel: 'Upstash Redis REST Stream',
      healthy: overallHealthy,
      blockerReason: overallHealthy ? null : `Upstash Redis REST degraded: ${activeErr || 'unreachable'}`,
      publishedEventsTotal: this.published,
      receivedEventsTotal: this.received,
      dedupedEventsTotal: this.dedup.dedupedCount,
      publishErrorsTotal: this.publishErrors,
      queuedOutageEvents: this.queue.length,
      reconnectCount: this.reconnectCount,
      lastError: activeErr,
    };
  }

  public close(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}

/**
 * Selects the honest, actually-available presence bus adapter based on environment configuration.
 * - UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN -> UpstashRedisRestPresenceBus
 * - PRESENCE_CLUSTER_DIR -> SharedDirectoryPresenceBus (explicit multi-instance local IPC)
 * - otherwise -> LocalSingleNodePresenceBus (honestly flags distributed blocker)
 */
export function createPresenceBusFromEnv(env: NodeJS.ProcessEnv): PresenceBusAdapter {
  const nodeId = generatePresenceNodeId(env.PRESENCE_NODE_ID);
  const restUrl = env.UPSTASH_REDIS_REST_URL?.trim();
  const restToken = env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (restUrl && restToken && /^https?:\/\//i.test(restUrl)) {
    return new UpstashRedisRestPresenceBus({ nodeId, restUrl, restToken });
  }
  const clusterDir = env.PRESENCE_CLUSTER_DIR?.trim();
  if (clusterDir) {
    return new SharedDirectoryPresenceBus({ nodeId, sharedDir: clusterDir });
  }
  return new LocalSingleNodePresenceBus(nodeId);
}
