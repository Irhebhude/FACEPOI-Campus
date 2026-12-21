import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { ApiGatewayEngine } from '../../server/apiGateway.ts';
import { buildCapacityOverview, generateFinalCapacityReport } from '../../server/capacityEngine.ts';
import { PartitionedLocalObjectStore } from '../../server/distributedStorage.ts';
import { ProgressiveLoadTestManager } from '../../server/loadTestEngine.ts';
import { ServerNotificationEngine } from '../../server/notificationEngine.ts';
import { PartitionedDatabaseCluster } from '../../server/partitionedDb.ts';
import { ServerProviderEngine } from '../../server/providerEngine.ts';
import { RealtimeGateway } from '../../server/realtimeGateway.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('PartitionedLocalObjectStore writes replicated SHA-256 objects, heals corrupted primary from replica, blocks traversal, and cleans sandbox', () => {
  const dir = makeTempDir('facepoi-obj-');
  try {
    const store = new PartitionedLocalObjectStore(dir);
    const payload = Buffer.from('facepoi-student-id-binary-sample');
    const meta = store.putObject('media/aau/avatar_1.bin', payload, 'application/octet-stream');
    assert.equal(meta.replicas.length, 2);
    assert.equal(meta.sizeBytes, payload.length);

    const check1 = store.verifyIntegrity('media/aau/avatar_1.bin');
    assert.equal(check1.ok, true);
    assert.equal(check1.primaryChecksum, check1.replicaChecksum);

    // Corrupt primary copy on disk directly and verify transparent replica healing on getObject()
    const primaryWalk = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? primaryWalk(path.join(d, e.name)) : [path.join(d, e.name)]
      );
    const primaryFiles = primaryWalk(path.join(dir, 'primary'));
    assert.equal(primaryFiles.length, 1);
    fs.writeFileSync(primaryFiles[0], Buffer.from('CORRUPTED_BYTES'));

    const checkCorrupt = store.verifyIntegrity('media/aau/avatar_1.bin');
    assert.equal(checkCorrupt.ok, false);

    const readBack = store.getObject('media/aau/avatar_1.bin');
    assert.ok(readBack);
    assert.equal(readBack.data.toString('utf8'), payload.toString('utf8'));
    // Primary should now be healed
    assert.equal(store.verifyIntegrity('media/aau/avatar_1.bin').ok, true);

    // Reject path traversal
    assert.throws(() => store.putObject('../escape.txt', Buffer.from('x')), /Invalid object storage key/);

    // Sandbox put + cleanup preserves real object
    store.putSandboxObject('vu_1', Buffer.from('sandbox'));
    const deleted = store.cleanupSandbox();
    assert.equal(deleted, 1);
    assert.ok(store.headObject('media/aau/avatar_1.bin'));

    // Zero external cloud provisioned when env keys are absent
    const snap = store.getCapacitySnapshot({});
    assert.equal(snap.externalCloudProvisionedGb, 0);
    assert.equal(snap.provisionedObjectsCount, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PartitionedDatabaseCluster partitions consistently, verifies backups + detects tampering, and isolates sandbox cleanup', () => {
  const dir = makeTempDir('facepoi-db-');
  const db = new PartitionedDatabaseCluster({ baseDir: dir, shardCount: 4, readReplicasPerShard: 2 });
  try {
    const s1 = db.getShardIndex('aau');
    const s2 = db.getShardIndex('aau');
    assert.equal(s1, s2);
    assert.ok(s1 >= 0 && s1 < 4);

    db.indexSearchDocument({
      docId: 'stu_101',
      universityId: 'aau',
      kind: 'student',
      tokens: 'Prosper Irhebhude AAU/CSC/23/001 Computer Science',
      title: 'Prosper Irhebhude',
    });
    const searchRes = db.querySearchPartition('aau', 'prosper', 10);
    assert.equal(searchRes.rows.length, 1);
    assert.equal(searchRes.rows[0].title, 'Prosper Irhebhude');

    // Create backup and confirm SHA-256 + PRAGMA integrity_check passes
    const backup = db.createVerifiedBackup();
    assert.equal(backup.integrityVerified, true);
    assert.equal(backup.shardsCount, 4);
    const verifyOk = db.verifyBackupIntegrity(backup.backupId);
    assert.equal(verifyOk.ok, true);
    assert.equal(verifyOk.verifiedFiles, 4);

    // Tamper with backed-up shard and ensure verifyBackupIntegrity flags it
    const backupFile = path.join(dir, 'db-backups', backup.backupId, 'campus_shard_0.sqlite');
    fs.appendFileSync(backupFile, Buffer.from('tamper'));
    const verifyFail = db.verifyBackupIntegrity(backup.backupId);
    assert.equal(verifyFail.ok, false);
    assert.ok(verifyFail.failedFiles.some((f) => f.includes('campus_shard_0.sqlite')));

    // Sandbox write + cleanup
    db.executeSandboxOp({ id: 'sb_1', universityId: 'aau', opType: 'post_create', payloadHash: 'abcd' });
    const cleaned = db.cleanupSandboxRows();
    assert.equal(cleaned, 1);

    const snap = db.getSnapshot();
    assert.equal(snap.journalMode, 'WAL');
    assert.equal(snap.totalPoolConnections, 12);
    assert.equal(snap.totalRows, 1);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('RealtimeGateway tracks SSE connections & peak concurrent connections cleanly', () => {
  const gw = new RealtimeGateway();
  try {
    const u1 = gw.registerSseClient('sse_1', 'user_1', 'aau');
    const u2 = gw.registerSseClient('sse_2', 'user_2', 'uniben');
    let snap = gw.getSnapshot({});
    assert.equal(snap.activeSseConnections, 2);
    assert.equal(snap.peakConcurrentConnections, 2);
    assert.equal(snap.horizontalBusMode, 'single_node_local_bus');

    u1();
    u2();
    snap = gw.getSnapshot({});
    assert.equal(snap.activeSseConnections, 0);
    assert.equal(snap.peakConcurrentConnections, 2);
  } finally {
    gw.close();
  }
});

test('ApiGatewayEngine caches hot lookups, executes async background tasks, and builds honest 9-section report', async () => {
  const dir = makeTempDir('facepoi-cap-');
  const objStore = new PartitionedLocalObjectStore(path.join(dir, 'obj'));
  const db = new PartitionedDatabaseCluster({ baseDir: dir, shardCount: 4, readReplicasPerShard: 2 });
  const rt = new RealtimeGateway();
  const gateway = new ApiGatewayEngine();
  const providerEngine = new ServerProviderEngine({}, { stateFilePath: path.join(dir, 'prov.json') });

  try {
    const first = gateway.getCachedOrCompute('unis', 10_000, () => ['aau', 'uniben']);
    const second = gateway.getCachedOrCompute('unis', 10_000, () => ['should_not_recompute']);
    assert.equal(first.hit, false);
    assert.equal(second.hit, true);
    assert.deepEqual(second.value, ['aau', 'uniben']);

    let workerRan = false;
    gateway.enqueueBackgroundTask({
      kind: 'search_reindex',
      execute: () => {
        workerRan = true;
      },
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(workerRan, true);

    const overview = buildCapacityOverview({
      effectiveEnv: {},
      storage: objStore.getCapacitySnapshot({}),
      database: db.getSnapshot(),
      realtime: rt.getSnapshot({}),
      gateway: gateway.getMetricsSnapshot(),
      engine: providerEngine,
      registeredLocalProfiles: 4,
      verifiedStudents: 2,
      lastLoadTestReport: null,
      firestoreDatabaseId: 'ai-studio-f2539513-5e33-43c8-a955-7f6061646dc8',
    });

    assert.equal(overview.paidServicesActive, false);
    assert.equal(overview.storage.externalCloudProvisionedGb, 0);
    assert.equal(overview.capacityMatrix.length, 5);

    const report = generateFinalCapacityReport(overview);
    assert.equal(report.sections.length, 9);
    const sec9 = report.sections[8];
    assert.equal(sec9.metrics.productionReadyFor100kUsers, false);
    assert.equal(sec9.metrics.productionReadyFor100mUsers, false);
  } finally {
    rt.close();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ProgressiveLoadTestManager enforces per-run token guard, benchmarks HTTP stages, and cleans sandbox artifacts', async () => {
  const dir = makeTempDir('facepoi-lt-');
  const objStore = new PartitionedLocalObjectStore(path.join(dir, 'obj'));
  const db = new PartitionedDatabaseCluster({ baseDir: dir, shardCount: 4, readReplicasPerShard: 2 });
  const notifEngine = new ServerNotificationEngine(dir);
  const gateway = new ApiGatewayEngine();
  const manager = new ProgressiveLoadTestManager(dir);

  const app = express();
  app.use(express.json());
  app.use(gateway.middleware());
  app.post('/api/loadtest/sandbox/exec', (req, res) => {
    const token = String(req.headers['x-loadtest-token'] || '');
    if (!manager.isValidRunToken(token)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const { op, vuId, universityId, seq } = req.body;
    if (op === 'photo_upload') {
      objStore.putSandboxObject(`${vuId}_${seq}`, Buffer.from('sample'));
    } else if (op === 'notification_dispatch') {
      notifEngine.dispatchNotification({
        recipientId: `loadtest_sandbox_${vuId}`,
        eventType: 'system_general',
        title: 'Test',
        body: 'Test',
      });
    }
    db.executeSandboxOp({ id: `${vuId}_${op}`, universityId, opType: op, payloadHash: 'hash' });
    return res.json({ ok: true });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    // Unauthorized caller without valid runToken must be rejected
    const unauthRes = await fetch(`${baseUrl}/api/loadtest/sandbox/exec`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'login', vuId: 'bad', universityId: 'aau', seq: 1 }),
    });
    assert.equal(unauthRes.status, 403);

    const report = await manager.runProgressiveSuite({
      baseUrl,
      maxStageConcurrency: 500,
      sampleTelemetry: () => {
        const s = gateway.getMetricsSnapshot();
        return { cpuPct: s.cpuUtilizationPct, memoryRssMb: s.memoryRssMb };
      },
      cleanupSandbox: () => ({
        deletedObjects: objStore.cleanupSandbox(),
        deletedDbRows: db.cleanupSandboxRows(),
        deletedNotifications: notifEngine.cleanupSandboxNotifications(),
      }),
    });

    assert.equal(report.thirdPartyTrafficSent, false);
    assert.equal(report.sandboxIsolated, true);
    assert.equal(report.maxPassedConcurrency, 500);
    assert.equal(report.stagesExecuted, 2);
    assert.ok(report.peakMeasuredRps > 0);
    assert.ok(report.sandboxCleanupDeletedDbRows > 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
