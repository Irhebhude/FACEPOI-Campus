import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BoundedEventDeduplicator,
  LocalSingleNodePresenceBus,
  SharedDirectoryPresenceBus,
} from '../../server/distributedPresenceBus.ts';
import { PresenceManager } from '../../server/presenceManager.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('LocalSingleNodePresenceBus honestly reports distributed blocker when Redis is unset', () => {
  const bus = new LocalSingleNodePresenceBus('node_local_1');
  const health = bus.getHealth();
  assert.equal(health.mode, 'single_node_local');
  assert.equal(health.distributedReady, false);
  assert.equal(health.externalProviderConfigured, false);
  assert.ok(health.blockerReason && health.blockerReason.includes('UPSTASH_REDIS_REST_URL'));
  bus.close();
});

test('BoundedEventDeduplicator suppresses duplicate event IDs within capacity', () => {
  const dedup = new BoundedEventDeduplicator(3);
  assert.equal(dedup.accept('ev1'), true);
  assert.equal(dedup.accept('ev1'), false);
  assert.equal(dedup.dedupedCount, 1);
  assert.equal(dedup.accept('ev2'), true);
  assert.equal(dedup.accept('ev3'), true);
  assert.equal(dedup.accept('ev4'), true);
  // ev1 evicted after capacity 3 exceeded
  assert.equal(dedup.accept('ev1'), true);
});

test('Two PresenceManager instances sync multi-device sessions, privacy, blocks, and deduplicate events', async () => {
  const dir = makeTempDir('facepoi-dp-sync-');
  const busA = new SharedDirectoryPresenceBus({ nodeId: 'node-A', sharedDir: dir, pollIntervalMs: 0 });
  const busB = new SharedDirectoryPresenceBus({ nodeId: 'node-B', sharedDir: dir, pollIntervalMs: 0 });

  const deltasOnB: string[] = [];
  const nodeA = new PresenceManager({
    filePath: path.join(dir, 'nodeA.json'),
    bus: busA,
    heartbeatTtlMs: 30_000,
    pruneIntervalMs: 0,
  });
  const nodeB = new PresenceManager({
    filePath: path.join(dir, 'nodeB.json'),
    bus: busB,
    heartbeatTtlMs: 30_000,
    pruneIntervalMs: 0,
    onPresenceChanged: (uid) => deltasOnB.push(uid),
  });

  try {
    nodeB.subscribeConnection('conn-viewer-1', 'viewer-1', ['student-1']);

    // Device 1 connects on Node A
    const t0 = Date.now();
    nodeA.touchSession({ userId: 'student-1', sessionId: 'dev-1', nowMs: t0 });
    await busB.pollNow();

    assert.equal(nodeB.isUserOnline('student-1', t0), true);
    assert.equal(nodeB.getActiveSessionCount('student-1', t0), 1);
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0).status, 'online');
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0).dotColorClass, 'bg-emerald-500');
    assert.equal(deltasOnB.length, 1);

    // Device 2 connects on Node B -> total across cluster is 2, NO duplicate online delta
    nodeB.touchSession({ userId: 'student-1', sessionId: 'dev-2', nowMs: t0 + 100 });
    await busA.pollNow();
    assert.equal(nodeA.getActiveSessionCount('student-1', t0 + 100), 2);
    assert.equal(nodeB.getActiveSessionCount('student-1', t0 + 100), 2);
    assert.equal(deltasOnB.length, 1);

    // Disconnect Device 1 on Node A -> student STILL GREEN because Device 2 on Node B is alive!
    nodeA.disconnectSession('dev-1', t0 + 200);
    await busB.pollNow();
    assert.equal(nodeB.isUserOnline('student-1', t0 + 200), true);
    assert.equal(nodeB.getActiveSessionCount('student-1', t0 + 200), 1);
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 200).status, 'online');

    // Privacy change on Node A propagates to Node B -> viewer sees GREY hidden dot
    nodeA.setPrivacy('student-1', { activeStatusEnabled: false });
    await busB.pollNow();
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 300).status, 'hidden');
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 300).dotColorClass, 'bg-slate-400');

    // Re-enable privacy, then block viewer on Node A -> viewer sees GREY hidden dot on Node B
    nodeA.setPrivacy('student-1', { activeStatusEnabled: true });
    nodeA.setBlockedStatus('student-1', 'viewer-1', true);
    await busB.pollNow();
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 400).status, 'hidden');
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-2', t0 + 400).status, 'online');

    // Unblock, disconnect Device 2 -> student transitions offline (RED) across cluster
    nodeA.setBlockedStatus('student-1', 'viewer-1', false);
    nodeB.disconnectSession('dev-2', t0 + 500);
    await busA.pollNow();
    await busB.pollNow();
    assert.equal(nodeA.isUserOnline('student-1', t0 + 500), false);
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 500).status, 'offline');
    assert.equal(nodeB.resolveForViewer('student-1', 'viewer-1', t0 + 500).dotColorClass, 'bg-rose-500');
  } finally {
    nodeA.close();
    nodeB.close();
    busA.close();
    busB.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Presence cluster degrades gracefully during pub/sub outage and recovers on reconnect + restart', async () => {
  const dir = makeTempDir('facepoi-dp-outage-');
  const busA = new SharedDirectoryPresenceBus({ nodeId: 'node-A', sharedDir: dir, pollIntervalMs: 0 });
  const busB = new SharedDirectoryPresenceBus({ nodeId: 'node-B', sharedDir: dir, pollIntervalMs: 0 });

  const nodeA = new PresenceManager({
    filePath: path.join(dir, 'nodeA.json'),
    bus: busA,
    heartbeatTtlMs: 30_000,
    pruneIntervalMs: 0,
  });
  const nodeB = new PresenceManager({
    filePath: path.join(dir, 'nodeB.json'),
    bus: busB,
    heartbeatTtlMs: 30_000,
    pruneIntervalMs: 0,
  });

  try {
    const t0 = Date.now();
    // Simulate outage on Node A
    busA.setSimulatedOutage(true, 'Redis unreachable');
    nodeA.touchSession({ userId: 'resilient-user', sessionId: 'sess-outage', nowMs: t0 });
    assert.equal(nodeA.isUserOnline('resilient-user', t0), true);
    assert.equal(busA.getHealth().healthy, false);
    assert.equal(busA.getHealth().queuedOutageEvents, 1);

    // Recover pub/sub -> queued event flushes to Node B automatically
    busA.setSimulatedOutage(false);
    await new Promise((r) => setTimeout(r, 20));
    await busB.pollNow();
    assert.equal(busA.getHealth().healthy, true);
    assert.equal(busA.getHealth().reconnectCount, 1);
    assert.equal(nodeB.isUserOnline('resilient-user', t0), true);

    // Persist privacy & restart Node A from scratch -> resync recovers active session from Node B
    nodeB.touchSession({ userId: 'peer-on-b', sessionId: 'sess-b', nowMs: t0 + 50 });
    nodeA.setPrivacy('resilient-user', { onlineVisibility: 'contacts' });
    nodeA.close();
    busA.close();

    const busA2 = new SharedDirectoryPresenceBus({ nodeId: 'node-A2', sharedDir: dir, pollIntervalMs: 0 });
    const nodeA2 = new PresenceManager({
      filePath: path.join(dir, 'nodeA.json'),
      bus: busA2,
      heartbeatTtlMs: 30_000,
      pruneIntervalMs: 0,
    });
    assert.equal(nodeA2.getPrivacy('resilient-user').onlineVisibility, 'contacts');

    nodeA2.requestClusterResync();
    await busB.pollNow();
    await busA2.pollNow();
    assert.equal(nodeA2.isUserOnline('peer-on-b', t0 + 100), true);

    nodeA2.close();
    busA2.close();
  } finally {
    nodeB.close();
    busB.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
