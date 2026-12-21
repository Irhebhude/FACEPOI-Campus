import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';

export const PROGRESSIVE_STAGES = [100, 500, 1000, 5000, 10000, 50000, 100000] as const;

export type LoadTestStageStatus =
  | 'passed'
  | 'failed'
  | 'not_run_previous_failed';

export interface LoadTestOperationBreakdown {
  operation: string;
  count: number;
  failures: number;
  avgLatencyMs: number;
}

export interface LoadTestStageResult {
  concurrency: number;
  status: LoadTestStageStatus;
  passed: boolean;
  failureReason?: string;
  totalRequests: number;
  succeededRequests: number;
  failedRequests: number;
  errorRatePct: number;
  durationMs: number;
  measuredRps: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  maxLatencyMs: number;
  serverCpuPct: number;
  serverMemoryRssMb: number;
  operationBreakdown: LoadTestOperationBreakdown[];
}

export interface ProgressiveLoadTestReport {
  runId: string;
  startedAt: string;
  completedAt: string;
  targetBaseUrl: string;
  sandboxIsolated: boolean;
  thirdPartyTrafficSent: false;
  slaThresholds: {
    maxErrorRatePct: number;
    maxP95LatencyMs: number;
    maxP99LatencyMs: number;
    requestTimeoutMs: number;
  };
  stagesRequested: number[];
  stagesExecuted: number;
  maxPassedConcurrency: number;
  haltedAtConcurrency: number | null;
  haltReason: string | null;
  peakMeasuredRps: number;
  sandboxCleanupDeletedObjects: number;
  sandboxCleanupDeletedDbRows: number;
  sandboxCleanupDeletedNotifications: number;
  stages: LoadTestStageResult[];
}

const WORKER_SCRIPT = `
const http = require('node:http');
const { parentPort, workerData } = require('node:worker_threads');

const OPS = [
  'register',
  'login',
  'post_create',
  'photo_upload',
  'message_send',
  'notification_dispatch',
  'search_query',
  'db_read_write',
];

function runSingleRequest(agent, baseUrl, op, idx, timeoutMs, runToken) {
  return new Promise((resolve) => {
    const startNs = process.hrtime.bigint();
    const u = new URL('/api/loadtest/sandbox/exec', baseUrl);
    const body = JSON.stringify({
      op,
      vuId: 'loadtest_vu_' + idx,
      universityId: ['aau', 'uniben', 'unilag', 'ug'][idx % 4],
      seq: idx,
    });
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname,
        method: 'POST',
        agent,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'x-loadtest-sandbox': '1',
          'x-loadtest-token': runToken,
        },
      },
      (res) => {
        res.resume();
        res.on('end', () => {
          const ms = Number(process.hrtime.bigint() - startNs) / 1e6;
          resolve({ ok: res.statusCode >= 200 && res.statusCode < 400, statusCode: res.statusCode, ms, op });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('timeout'));
    });
    req.on('error', () => {
      const ms = Number(process.hrtime.bigint() - startNs) / 1e6;
      resolve({ ok: false, statusCode: 0, ms, op });
    });
    req.write(body);
    req.end();
  });
}

(async () => {
  const { baseUrl, concurrency, timeoutMs, runToken } = workerData;
  const maxSockets = Math.min(concurrency, 2048);
  const agent = new http.Agent({ keepAlive: true, maxSockets, keepAliveMsecs: 5000 });
  const t0 = process.hrtime.bigint();
  const tasks = [];
  for (let i = 0; i < concurrency; i++) {
    const op = OPS[i % OPS.length];
    tasks.push(runSingleRequest(agent, baseUrl, op, i, timeoutMs, runToken));
  }
  const results = await Promise.all(tasks);
  const durationMs = Number(process.hrtime.bigint() - t0) / 1e6;
  agent.destroy();
  parentPort.postMessage({ results, durationMs });
})();
`;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function runWorkerWave(
  baseUrl: string,
  concurrency: number,
  timeoutMs: number,
  runToken: string
): Promise<{
  results: Array<{ ok: boolean; statusCode: number; ms: number; op: string }>;
  durationMs: number;
}> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SCRIPT, {
      eval: true,
      workerData: { baseUrl, concurrency, timeoutMs, runToken },
    });
    worker.on('message', (msg) => resolve(msg));
    worker.on('error', (err) => reject(err));
    worker.on('exit', (code) => {
      if (code !== 0) reject(new Error(`Load test worker exited with code ${code}`));
    });
  });
}

export class ProgressiveLoadTestManager {
  private readonly reportPath: string;
  private lastReport: ProgressiveLoadTestReport | null = null;
  private running = false;
  private activeStageConcurrency: number | null = null;
  private activeRunToken: string | null = null;

  constructor(dataDir?: string) {
    const base = dataDir || path.resolve(process.cwd(), '.facepoi-data');
    this.reportPath = path.join(base, 'last-loadtest-report.json');
    this.loadReport();
  }

  private loadReport(): void {
    try {
      if (fs.existsSync(this.reportPath)) {
        this.lastReport = JSON.parse(fs.readFileSync(this.reportPath, 'utf8')) as ProgressiveLoadTestReport;
      }
    } catch {
      this.lastReport = null;
    }
  }

  private saveReport(report: ProgressiveLoadTestReport): void {
    try {
      const dir = path.dirname(this.reportPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.reportPath, JSON.stringify(report, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving loadtest report:', err);
    }
  }

  public getStatus(): {
    running: boolean;
    activeStageConcurrency: number | null;
    lastReport: ProgressiveLoadTestReport | null;
  } {
    return {
      running: this.running,
      activeStageConcurrency: this.activeStageConcurrency,
      lastReport: this.lastReport,
    };
  }

  public isValidRunToken(token: string | undefined | null): boolean {
    if (!this.running || !this.activeRunToken || !token) return false;
    return token === this.activeRunToken;
  }

  public async runProgressiveSuite(options: {
    baseUrl: string;
    maxStageConcurrency?: number;
    sampleTelemetry: () => { cpuPct: number; memoryRssMb: number };
    cleanupSandbox: () => { deletedObjects: number; deletedDbRows: number; deletedNotifications: number };
  }): Promise<ProgressiveLoadTestReport> {
    if (this.running) {
      throw new Error('A progressive load test is already running.');
    }
    this.running = true;
    const runToken = randomBytes(24).toString('hex');
    this.activeRunToken = runToken;
    const startedAt = new Date().toISOString();
    const runId = `lt_${Date.now()}`;
    const slaThresholds = {
      maxErrorRatePct: 1.0,
      maxP95LatencyMs: 1000,
      maxP99LatencyMs: 2500,
      requestTimeoutMs: 4000,
    };

    const capConcurrency = options.maxStageConcurrency ?? 100_000;
    const targetStages = PROGRESSIVE_STAGES.filter((n) => n <= capConcurrency);
    const stages: LoadTestStageResult[] = [];
    let halted = false;
    let maxPassedConcurrency = 0;
    let haltedAtConcurrency: number | null = null;
    let haltReason: string | null = null;
    let peakMeasuredRps = 0;

    try {
      for (const concurrency of targetStages) {
        if (halted) {
          stages.push({
            concurrency,
            status: 'not_run_previous_failed',
            passed: false,
            failureReason: `Skipped because stage ${haltedAtConcurrency} did not pass SLA gates.`,
            totalRequests: 0,
            succeededRequests: 0,
            failedRequests: 0,
            errorRatePct: 0,
            durationMs: 0,
            measuredRps: 0,
            p50LatencyMs: 0,
            p95LatencyMs: 0,
            p99LatencyMs: 0,
            maxLatencyMs: 0,
            serverCpuPct: 0,
            serverMemoryRssMb: 0,
            operationBreakdown: [],
          });
          continue;
        }

        this.activeStageConcurrency = concurrency;
        const { results, durationMs } = await runWorkerWave(
          options.baseUrl,
          concurrency,
          slaThresholds.requestTimeoutMs,
          runToken
        );
        const telemetry = options.sampleTelemetry();

        const succeededRequests = results.filter((r) => r.ok).length;
        const failedRequests = results.length - succeededRequests;
        const errorRatePct = results.length > 0 ? Math.round((failedRequests / results.length) * 10000) / 100 : 100;
        const latencies = results.map((r) => r.ms).sort((a, b) => a - b);
        const p50LatencyMs = percentile(latencies, 50);
        const p95LatencyMs = percentile(latencies, 95);
        const p99LatencyMs = percentile(latencies, 99);
        const maxLatencyMs = latencies.length > 0 ? Math.round(latencies[latencies.length - 1] * 100) / 100 : 0;
        const measuredRps = durationMs > 0 ? Math.round((results.length / (durationMs / 1000)) * 10) / 10 : 0;
        if (measuredRps > peakMeasuredRps) peakMeasuredRps = measuredRps;

        const opMap = new Map<string, { count: number; failures: number; sumMs: number }>();
        for (const r of results) {
          const cur = opMap.get(r.op) || { count: 0, failures: 0, sumMs: 0 };
          cur.count += 1;
          if (!r.ok) cur.failures += 1;
          cur.sumMs += r.ms;
          opMap.set(r.op, cur);
        }
        const operationBreakdown: LoadTestOperationBreakdown[] = Array.from(opMap.entries()).map(([op, s]) => ({
          operation: op,
          count: s.count,
          failures: s.failures,
          avgLatencyMs: Math.round((s.sumMs / s.count) * 100) / 100,
        }));

        const failReasons: string[] = [];
        if (errorRatePct > slaThresholds.maxErrorRatePct) {
          failReasons.push(`Error rate ${errorRatePct}% exceeded ${slaThresholds.maxErrorRatePct}% limit`);
        }
        if (p95LatencyMs > slaThresholds.maxP95LatencyMs) {
          failReasons.push(`p95 latency ${p95LatencyMs}ms exceeded ${slaThresholds.maxP95LatencyMs}ms SLA`);
        }
        if (p99LatencyMs > slaThresholds.maxP99LatencyMs) {
          failReasons.push(`p99 latency ${p99LatencyMs}ms exceeded ${slaThresholds.maxP99LatencyMs}ms SLA`);
        }

        const passed = failReasons.length === 0;
        if (passed) {
          maxPassedConcurrency = concurrency;
        } else {
          halted = true;
          haltedAtConcurrency = concurrency;
          haltReason = failReasons.join('; ');
        }

        stages.push({
          concurrency,
          status: passed ? 'passed' : 'failed',
          passed,
          ...(failReasons.length > 0 ? { failureReason: failReasons.join('; ') } : {}),
          totalRequests: results.length,
          succeededRequests,
          failedRequests,
          errorRatePct,
          durationMs: Math.round(durationMs * 100) / 100,
          measuredRps,
          p50LatencyMs,
          p95LatencyMs,
          p99LatencyMs,
          maxLatencyMs,
          serverCpuPct: telemetry.cpuPct,
          serverMemoryRssMb: telemetry.memoryRssMb,
          operationBreakdown,
        });

        // Brief cooldown between stages so sockets clear cleanly
        await new Promise((r) => setTimeout(r, 150));
      }
    } finally {
      this.activeStageConcurrency = null;
      this.activeRunToken = null;
      this.running = false;
    }

    const cleanup = options.cleanupSandbox();
    const report: ProgressiveLoadTestReport = {
      runId,
      startedAt,
      completedAt: new Date().toISOString(),
      targetBaseUrl: options.baseUrl,
      sandboxIsolated: true,
      thirdPartyTrafficSent: false,
      slaThresholds,
      stagesRequested: [...targetStages],
      stagesExecuted: stages.filter((s) => s.status !== 'not_run_previous_failed').length,
      maxPassedConcurrency,
      haltedAtConcurrency,
      haltReason,
      peakMeasuredRps,
      sandboxCleanupDeletedObjects: cleanup.deletedObjects,
      sandboxCleanupDeletedDbRows: cleanup.deletedDbRows,
      sandboxCleanupDeletedNotifications: cleanup.deletedNotifications,
      stages,
    };
    this.lastReport = report;
    this.saveReport(report);
    return report;
  }
}

export function getOsNetworkLimits(): {
  cpuCores: number;
  totalRamMb: number;
  freeRamMb: number;
  ulimitFd: number;
  somaxconn: number;
} {
  let ulimitFd = 25000;
  let somaxconn = 1024;
  try {
    if (fs.existsSync('/proc/sys/net/core/somaxconn')) {
      somaxconn = Number(fs.readFileSync('/proc/sys/net/core/somaxconn', 'utf8').trim()) || 1024;
    }
  } catch {
    // ignore
  }
  return {
    cpuCores: Math.max(1, os.cpus().length),
    totalRamMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeRamMb: Math.round(os.freemem() / (1024 * 1024)),
    ulimitFd,
    somaxconn,
  };
}
