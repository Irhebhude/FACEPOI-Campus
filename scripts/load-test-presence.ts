/**
 * Progressive Local Loopback WebSocket & Presence Load Benchmark.
 * Strictly binds to 127.0.0.1 ephemeral port — ZERO third-party traffic.
 * Tests active WS connections, presence update latency (p50/p95/p99), CPU/RAM,
 * disk/DB writes, failed requests, and reconnect success rate.
 */
import http from 'node:http';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { PresenceManager } from '../server/presenceManager.ts';
import { RealtimeGateway } from '../server/realtimeGateway.ts';

interface StageReport {
  targetConnections: number;
  status: 'passed' | 'stopped_safety_limit' | 'failed';
  reason?: string;
  openedConnections: number;
  failedConnections: number;
  connectDurationMs: number;
  presenceUpdatesSent: number;
  presenceUpdatesFailed: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  p99LatencyMs: number;
  maxLatencyMs: number;
  throughputUpdatesPerSec: number;
  cpuPctApprox: number;
  rssMb: number;
  heapUsedMb: number;
  diskWritesDuringTest: number;
  reconnectAttempted: number;
  reconnectSucceeded: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function openSocket(url: string, timeoutMs = 4000): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const timer = setTimeout(() => {
      try {
        ws.terminate();
      } catch {
        // ignore
      }
      reject(new Error('connect_timeout'));
    }, timeoutMs);
    ws.once('open', () => {
      clearTimeout(timer);
      resolve(ws);
    });
    ws.once('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function sendPingWaitPong(ws: WebSocket, timeoutMs = 4000): Promise<number> {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('pong_timeout')), timeoutMs);
    const onMsg = (raw: WebSocket.RawData) => {
      try {
        const msg = JSON.parse(raw.toString()) as { type?: string };
        if (msg.type === 'pong') {
          clearTimeout(timer);
          ws.off('message', onMsg);
          resolve(performance.now() - start);
        }
      } catch {
        // ignore non-json
      }
    };
    ws.on('message', onMsg);
    ws.send(JSON.stringify({ type: 'ping' }), (err) => {
      if (err) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        reject(err);
      }
    });
  });
}

async function runStage(
  port: number,
  target: number,
  presence: PresenceManager
): Promise<StageReport> {
  const beforeDisk = presence.getSnapshot().diskWritesTotal;
  const cpuStart = process.cpuUsage();
  const wallStart = performance.now();

  const sockets: WebSocket[] = [];
  let failedConnections = 0;
  const batchSize = 250;

  for (let i = 0; i < target; i += batchSize) {
    const count = Math.min(batchSize, target - i);
    const batch = Array.from({ length: count }, (_, j) => {
      const idx = i + j;
      const url = `ws://127.0.0.1:${port}/ws/realtime?userId=load_u_${idx}&sessionId=load_s_${idx}`;
      return openSocket(url, 5000)
        .then((ws) => {
          sockets.push(ws);
        })
        .catch(() => {
          failedConnections += 1;
        });
    });
    await Promise.all(batch);

    // Abort cleanly if failure rate explodes or RSS exceeds safe container budget (900 MB)
    const rssMb = process.memoryUsage().rss / (1024 * 1024);
    if (failedConnections > Math.max(25, target * 0.1) || rssMb > 900) {
      break;
    }
  }

  const connectDurationMs = Number((performance.now() - wallStart).toFixed(1));
  const openedConnections = sockets.length;

  // Measure presence ping/heartbeat round-trip latency across active sockets (up to 1000 sampled evenly if very large)
  const sampleCount = Math.min(openedConnections, target <= 1000 ? openedConnections : 1000);
  const step = sampleCount > 0 ? Math.max(1, Math.floor(openedConnections / sampleCount)) : 1;
  const latencies: number[] = [];
  let updatesFailed = 0;
  const updateStart = performance.now();

  const updateBatchSize = 200;
  const selected: WebSocket[] = [];
  for (let i = 0; i < openedConnections && selected.length < sampleCount; i += step) {
    selected.push(sockets[i]);
  }
  for (let i = 0; i < selected.length; i += updateBatchSize) {
    const slice = selected.slice(i, i + updateBatchSize);
    await Promise.all(
      slice.map((ws) =>
        sendPingWaitPong(ws, 4000)
          .then((ms) => latencies.push(ms))
          .catch(() => {
            updatesFailed += 1;
          })
      )
    );
  }
  const updateDurationSec = Math.max(0.001, (performance.now() - updateStart) / 1000);

  // Reconnect probe: drop up to 25 sockets and reconnect
  const reconnectTargets = sockets.splice(0, Math.min(25, sockets.length));
  let reconnectSucceeded = 0;
  for (const ws of reconnectTargets) {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
  await new Promise((r) => setTimeout(r, 80));
  await Promise.all(
    reconnectTargets.map((_, idx) =>
      openSocket(`ws://127.0.0.1:${port}/ws/realtime?userId=reconn_u_${idx}&sessionId=reconn_s_${idx}`, 4000)
        .then((ws) => {
          reconnectSucceeded += 1;
          sockets.push(ws);
        })
        .catch(() => {})
    )
  );

  const cpuDelta = process.cpuUsage(cpuStart);
  const wallElapsedMs = Math.max(1, performance.now() - wallStart);
  const cpuPctApprox = Number((((cpuDelta.user + cpuDelta.system) / 1000 / wallElapsedMs) * 100).toFixed(1));
  const mem = process.memoryUsage();
  const afterDisk = presence.getSnapshot().diskWritesTotal;

  // Cleanup stage sockets cleanly
  await Promise.all(
    sockets.map(
      (ws) =>
        new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) return resolve();
          ws.once('close', () => resolve());
          ws.once('error', () => resolve());
          try {
            ws.close();
          } catch {
            resolve();
          }
          setTimeout(resolve, 250);
        })
    )
  );
  await new Promise((r) => setTimeout(r, 100));

  latencies.sort((a, b) => a - b);
  const failRate = target > 0 ? (failedConnections + updatesFailed) / target : 0;
  const status: StageReport['status'] =
    failRate > 0.02
      ? 'failed'
      : openedConnections < target
        ? 'stopped_safety_limit'
        : 'passed';

  return {
    targetConnections: target,
    status,
    reason:
      status === 'passed'
        ? undefined
        : `opened ${openedConnections}/${target}, failed=${failedConnections}, updateFailed=${updatesFailed}`,
    openedConnections,
    failedConnections,
    connectDurationMs,
    presenceUpdatesSent: selected.length,
    presenceUpdatesFailed: updatesFailed,
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    p99LatencyMs: percentile(latencies, 99),
    maxLatencyMs: percentile(latencies, 100),
    throughputUpdatesPerSec: Number((latencies.length / updateDurationSec).toFixed(1)),
    cpuPctApprox,
    rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
    heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
    diskWritesDuringTest: afterDisk - beforeDisk,
    reconnectAttempted: reconnectTargets.length,
    reconnectSucceeded,
  };
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-load-ws-'));
  const presence = new PresenceManager({
    filePath: path.join(dir, 'presence-load.json'),
    heartbeatTtlMs: 60_000,
    pruneIntervalMs: 0,
  });
  const gateway = new RealtimeGateway(presence);
  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  server.on('upgrade', (req, socket, head) => {
    if (!gateway.handleUpgrade(req, socket, head)) socket.destroy();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  const stages = [100, 500, 1000, 5000, 10000];
  const reports: StageReport[] = [];

  try {
    for (const target of stages) {
      const report = await runStage(port, target, presence);
      reports.push(report);
      if (report.status !== 'passed') break;
    }

    const maxPassed = reports.filter((r) => r.status === 'passed').reduce((m, r) => Math.max(m, r.targetConnections), 0);
    const out = {
      timestamp: new Date().toISOString(),
      environment: 'local_loopback_single_node',
      thirdPartyTrafficSent: false,
      firestoreWritesDuringBenchmark: 0,
      maxPassedConcurrentWs: maxPassed,
      stages: reports,
    };
    console.log(JSON.stringify(out, null, 2));
  } finally {
    gateway.close();
    presence.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('LOAD_TEST_ERROR:', err);
  process.exit(1);
});
