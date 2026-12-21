import os from 'node:os';
import type { Request, Response, NextFunction } from 'express';
import { LRUCache } from 'lru-cache';

export interface AsyncQueueTask {
  id: string;
  kind: 'storage_integrity' | 'search_reindex' | 'backup_snapshot' | 'notification_fanout';
  createdAt: string;
  execute: () => Promise<void> | void;
}

export interface ApiGatewayMetricsSnapshot {
  dayKey: string;
  requestsTodayTotal: number;
  requestsTodaySucceeded: number;
  requestsTodayFailed: number;
  currentRps: number;
  peakRpsObserved: number;
  latencySampleCount: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  cacheEntriesCount: number;
  cacheMaxEntries: number;
  cacheHitsToday: number;
  cacheMissesToday: number;
  cacheHitRatioPct: number;
  workerQueueDepth: number;
  workerProcessedTotal: number;
  workerFailedTotal: number;
  cpuUtilizationPct: number;
  cpuCores: number;
  memoryRssMb: number;
  memoryHeapUsedMb: number;
  systemTotalMemoryMb: number;
  systemFreeMemoryMb: number;
  activeTcpConnections: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

export class ApiGatewayEngine {
  private dayKey = new Date().toISOString().slice(0, 10);
  private requestsTodayTotal = 0;
  private requestsTodaySucceeded = 0;
  private requestsTodayFailed = 0;

  private readonly maxLatencySamples = 4000;
  private latencySamples: number[] = [];
  private recentTimestampsMs: number[] = [];
  private peakRpsObserved = 0;

  // Multi-tier L1 cache (10,000 hot campus entries)
  public readonly responseCache = new LRUCache<string, any>({
    max: 10_000,
    ttl: 60_000,
  });
  private cacheHitsToday = 0;
  private cacheMissesToday = 0;

  // Bounded async background worker queue
  private readonly maxQueueDepth = 5000;
  private taskQueue: AsyncQueueTask[] = [];
  private workerRunning = false;
  private workerProcessedTotal = 0;
  private workerFailedTotal = 0;

  // CPU measurement interval state
  private lastCpuUsage = process.cpuUsage();
  private lastCpuHrNs = process.hrtime.bigint();
  private lastCpuPct = 0;
  private activeTcpConnections = 0;

  private ensureCurrentDay(): void {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.dayKey) {
      this.dayKey = today;
      this.requestsTodayTotal = 0;
      this.requestsTodaySucceeded = 0;
      this.requestsTodayFailed = 0;
      this.cacheHitsToday = 0;
      this.cacheMissesToday = 0;
    }
  }

  public setActiveTcpConnections(count: number): void {
    this.activeTcpConnections = count;
  }

  public middleware() {
    return (req: Request, res: Response, next: NextFunction) => {
      if (!req.path.startsWith('/api')) {
        return next();
      }
      const startNs = process.hrtime.bigint();
      res.on('finish', () => {
        this.ensureCurrentDay();
        const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;
        const nowMs = Date.now();

        this.requestsTodayTotal += 1;
        if (res.statusCode >= 500) {
          this.requestsTodayFailed += 1;
        } else {
          this.requestsTodaySucceeded += 1;
        }

        this.latencySamples.push(elapsedMs);
        if (this.latencySamples.length > this.maxLatencySamples) {
          this.latencySamples.shift();
        }

        this.recentTimestampsMs.push(nowMs);
        const cutoff = nowMs - 5000;
        while (this.recentTimestampsMs.length > 0 && this.recentTimestampsMs[0] < cutoff) {
          this.recentTimestampsMs.shift();
        }
        const currentRps = Math.round((this.recentTimestampsMs.length / 5) * 10) / 10;
        if (currentRps > this.peakRpsObserved) {
          this.peakRpsObserved = currentRps;
        }
      });
      next();
    };
  }

  public getCachedOrCompute<T>(key: string, ttlMs: number, compute: () => T): { value: T; hit: boolean } {
    this.ensureCurrentDay();
    const existing = this.responseCache.get(key) as T | undefined;
    if (existing !== undefined) {
      this.cacheHitsToday += 1;
      return { value: existing, hit: true };
    }
    this.cacheMissesToday += 1;
    const computed = compute();
    this.responseCache.set(key, computed, { ttl: ttlMs });
    return { value: computed, hit: false };
  }

  public enqueueBackgroundTask(task: Omit<AsyncQueueTask, 'id' | 'createdAt'>): boolean {
    if (this.taskQueue.length >= this.maxQueueDepth) {
      return false;
    }
    this.taskQueue.push({
      id: `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      ...task,
    });
    if (!this.workerRunning) {
      void this.drainWorkerQueue();
    }
    return true;
  }

  private async drainWorkerQueue(): Promise<void> {
    this.workerRunning = true;
    try {
      while (this.taskQueue.length > 0) {
        const job = this.taskQueue.shift();
        if (!job) continue;
        try {
          await job.execute();
          this.workerProcessedTotal += 1;
        } catch {
          this.workerFailedTotal += 1;
        }
      }
    } finally {
      this.workerRunning = false;
    }
  }

  public sampleCpuUtilizationPct(): number {
    const nowNs = process.hrtime.bigint();
    const elapsedNs = Number(nowNs - this.lastCpuHrNs);
    if (elapsedNs >= 250_000_000) {
      const delta = process.cpuUsage(this.lastCpuUsage);
      const totalCpuUs = delta.user + delta.system;
      const elapsedUs = elapsedNs / 1000;
      const cores = Math.max(1, os.cpus().length);
      const pct = Math.min(100, Math.round(((totalCpuUs / (elapsedUs * cores)) * 100) * 10) / 10);
      this.lastCpuUsage = process.cpuUsage();
      this.lastCpuHrNs = nowNs;
      this.lastCpuPct = pct;
    }
    return this.lastCpuPct;
  }

  public getMetricsSnapshot(): ApiGatewayMetricsSnapshot {
    this.ensureCurrentDay();
    const nowMs = Date.now();
    const cutoff = nowMs - 5000;
    while (this.recentTimestampsMs.length > 0 && this.recentTimestampsMs[0] < cutoff) {
      this.recentTimestampsMs.shift();
    }
    const currentRps = Math.round((this.recentTimestampsMs.length / 5) * 10) / 10;
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const mem = process.memoryUsage();
    const totalCacheOps = this.cacheHitsToday + this.cacheMissesToday;

    return {
      dayKey: this.dayKey,
      requestsTodayTotal: this.requestsTodayTotal,
      requestsTodaySucceeded: this.requestsTodaySucceeded,
      requestsTodayFailed: this.requestsTodayFailed,
      currentRps,
      peakRpsObserved: Math.max(this.peakRpsObserved, currentRps),
      latencySampleCount: sorted.length,
      p50LatencyMs: percentile(sorted, 50),
      p95LatencyMs: percentile(sorted, 95),
      p99LatencyMs: percentile(sorted, 99),
      cacheEntriesCount: this.responseCache.size,
      cacheMaxEntries: this.responseCache.max,
      cacheHitsToday: this.cacheHitsToday,
      cacheMissesToday: this.cacheMissesToday,
      cacheHitRatioPct: totalCacheOps > 0 ? Math.round((this.cacheHitsToday / totalCacheOps) * 1000) / 10 : 0,
      workerQueueDepth: this.taskQueue.length,
      workerProcessedTotal: this.workerProcessedTotal,
      workerFailedTotal: this.workerFailedTotal,
      cpuUtilizationPct: this.sampleCpuUtilizationPct(),
      cpuCores: Math.max(1, os.cpus().length),
      memoryRssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      memoryHeapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      systemTotalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
      systemFreeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
      activeTcpConnections: this.activeTcpConnections,
    };
  }
}
