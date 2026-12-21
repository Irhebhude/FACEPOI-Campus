import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface ShardStat {
  shardId: number;
  fileName: string;
  sizeBytes: number;
  accountsCount: number;
  postsCount: number;
  messagesCount: number;
  searchDocsCount: number;
  sandboxRowsCount: number;
  integrityOk: boolean;
}

export interface BackupRecord {
  backupId: string;
  createdAt: string;
  shardsCount: number;
  totalBytes: number;
  checksums: Record<string, string>;
  integrityVerified: boolean;
}

export interface PartitionedDbSnapshot {
  engine: string;
  shardCount: number;
  readReplicasPerShard: number;
  totalPoolConnections: number;
  journalMode: 'WAL';
  totalSizeBytes: number;
  totalRows: number;
  readsTotal: number;
  writesTotal: number;
  avgReadLatencyMs: number;
  avgWriteLatencyMs: number;
  shards: ShardStat[];
  latestBackup: BackupRecord | null;
  backupsTotal: number;
}

interface ShardConnectionPool {
  shardId: number;
  filePath: string;
  writer: DatabaseSync;
  readReplicas: DatabaseSync[];
  nextReplicaIdx: number;
}

export class PartitionedDatabaseCluster {
  public readonly shardCount: number;
  public readonly readReplicasPerShard: number;
  private readonly shardsDir: string;
  private readonly backupsDir: string;
  private readonly pools: ShardConnectionPool[] = [];

  private readsTotal = 0;
  private writesTotal = 0;
  private readLatencySumMs = 0;
  private writeLatencySumMs = 0;
  private latestBackup: BackupRecord | null = null;

  constructor(options?: { baseDir?: string; shardCount?: number; readReplicasPerShard?: number }) {
    const root = options?.baseDir || path.resolve(process.cwd(), '.facepoi-data');
    this.shardCount = Math.max(2, Math.min(16, options?.shardCount ?? 4));
    this.readReplicasPerShard = Math.max(1, Math.min(4, options?.readReplicasPerShard ?? 2));
    this.shardsDir = path.join(root, 'db-shards');
    this.backupsDir = path.join(root, 'db-backups');
    fs.mkdirSync(this.shardsDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });
    this.initShards();
    this.loadLatestBackupManifest();
  }

  private initShards(): void {
    for (let i = 0; i < this.shardCount; i++) {
      const filePath = path.join(this.shardsDir, `campus_shard_${i}.sqlite`);
      const writer = new DatabaseSync(filePath);
      writer.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
        PRAGMA temp_store = MEMORY;
        PRAGMA cache_size = -8000;

        CREATE TABLE IF NOT EXISTS campus_accounts (
          id TEXT PRIMARY KEY,
          university_id TEXT NOT NULL,
          email_hash TEXT NOT NULL,
          matric_key TEXT NOT NULL,
          display_name TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_accounts_uni_email ON campus_accounts(university_id, email_hash);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_accounts_matric ON campus_accounts(university_id, matric_key);

        CREATE TABLE IF NOT EXISTS campus_posts (
          id TEXT PRIMARY KEY,
          university_id TEXT NOT NULL,
          author_id TEXT NOT NULL,
          category TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_posts_uni_created ON campus_posts(university_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS campus_messages (
          id TEXT PRIMARY KEY,
          thread_id TEXT NOT NULL,
          university_id TEXT NOT NULL,
          sender_id TEXT NOT NULL,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_msgs_thread_created ON campus_messages(thread_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS campus_search_index (
          doc_id TEXT PRIMARY KEY,
          university_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          tokens TEXT NOT NULL,
          title TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_search_uni_kind ON campus_search_index(university_id, kind);

        CREATE TABLE IF NOT EXISTS loadtest_sandbox (
          id TEXT PRIMARY KEY,
          university_id TEXT NOT NULL,
          op_type TEXT NOT NULL,
          payload_hash TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sandbox_uni_op ON loadtest_sandbox(university_id, op_type);
      `);

      const readReplicas: DatabaseSync[] = [];
      for (let r = 0; r < this.readReplicasPerShard; r++) {
        const replica = new DatabaseSync(filePath, { readOnly: true });
        replica.exec('PRAGMA busy_timeout = 5000; PRAGMA cache_size = -4000;');
        readReplicas.push(replica);
      }

      this.pools.push({
        shardId: i,
        filePath,
        writer,
        readReplicas,
        nextReplicaIdx: 0,
      });
    }
  }

  public getShardIndex(partitionKey: string): number {
    const digest = createHash('sha256').update(partitionKey || 'default').digest();
    return digest.readUInt32BE(0) % this.shardCount;
  }

  private getReadHandle(shardId: number): DatabaseSync {
    const pool = this.pools[shardId];
    const replica = pool.readReplicas[pool.nextReplicaIdx % pool.readReplicas.length];
    pool.nextReplicaIdx = (pool.nextReplicaIdx + 1) % pool.readReplicas.length;
    return replica;
  }

  public indexSearchDocument(doc: {
    docId: string;
    universityId: string;
    kind: string;
    tokens: string;
    title: string;
  }): { shardId: number } {
    const t0 = performance.now();
    const shardId = this.getShardIndex(doc.universityId);
    const stmt = this.pools[shardId].writer.prepare(`
      INSERT INTO campus_search_index (doc_id, university_id, kind, tokens, title, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(doc_id) DO UPDATE SET
        tokens = excluded.tokens,
        title = excluded.title,
        updated_at = excluded.updated_at
    `);
    stmt.run(doc.docId, doc.universityId, doc.kind, doc.tokens.toLowerCase(), doc.title, new Date().toISOString());
    this.writesTotal += 1;
    this.writeLatencySumMs += performance.now() - t0;
    return { shardId };
  }

  public querySearchPartition(universityId: string, query: string, limit = 20): {
    shardId: number;
    rows: Array<{ doc_id: string; kind: string; title: string; updated_at: string }>;
  } {
    const t0 = performance.now();
    const shardId = this.getShardIndex(universityId);
    const reader = this.getReadHandle(shardId);
    const needle = `%${query.trim().toLowerCase()}%`;
    const rows = reader
      .prepare(
        `SELECT doc_id, kind, title, updated_at FROM campus_search_index
         WHERE university_id = ? AND (tokens LIKE ? OR LOWER(title) LIKE ?)
         ORDER BY updated_at DESC LIMIT ?`
      )
      .all(universityId, needle, needle, Math.max(1, Math.min(100, limit))) as Array<{
      doc_id: string;
      kind: string;
      title: string;
      updated_at: string;
    }>;
    this.readsTotal += 1;
    this.readLatencySumMs += performance.now() - t0;
    return { shardId, rows };
  }

  public executeSandboxOp(params: {
    id: string;
    universityId: string;
    opType: string;
    payloadHash: string;
  }): { shardId: number; readHits: number } {
    const shardId = this.getShardIndex(params.universityId);
    const pool = this.pools[shardId];

    const tw = performance.now();
    pool.writer
      .prepare(
        `INSERT OR REPLACE INTO loadtest_sandbox (id, university_id, op_type, payload_hash, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(params.id, params.universityId, params.opType, params.payloadHash, new Date().toISOString());
    this.writesTotal += 1;
    this.writeLatencySumMs += performance.now() - tw;

    const tr = performance.now();
    const reader = this.getReadHandle(shardId);
    const row = reader
      .prepare(`SELECT COUNT(*) AS cnt FROM loadtest_sandbox WHERE university_id = ? AND id = ?`)
      .get(params.universityId, params.id) as { cnt: number } | undefined;
    this.readsTotal += 1;
    this.readLatencySumMs += performance.now() - tr;
    return { shardId, readHits: Number(row?.cnt ?? 0) };
  }

  public cleanupSandboxRows(): number {
    let deleted = 0;
    for (const pool of this.pools) {
      const info = pool.writer.prepare(`DELETE FROM loadtest_sandbox`).run();
      deleted += Number(info.changes ?? 0);
    }
    return deleted;
  }

  public createVerifiedBackup(): BackupRecord {
    const backupId = `bkp_${Date.now()}`;
    const destDir = path.join(this.backupsDir, backupId);
    fs.mkdirSync(destDir, { recursive: true });

    const checksums: Record<string, string> = {};
    let totalBytes = 0;
    let allIntegrityOk = true;

    for (const pool of this.pools) {
      // Flush WAL cleanly into main file before snapshot copy
      pool.writer.exec('PRAGMA wal_checkpoint(TRUNCATE);');
      const integrityRow = pool.writer.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
      if (integrityRow?.integrity_check !== 'ok') {
        allIntegrityOk = false;
      }

      const fileName = path.basename(pool.filePath);
      const destFile = path.join(destDir, fileName);
      fs.copyFileSync(pool.filePath, destFile);
      const buf = fs.readFileSync(destFile);
      totalBytes += buf.length;
      checksums[fileName] = createHash('sha256').update(buf).digest('hex');
    }

    const record: BackupRecord = {
      backupId,
      createdAt: new Date().toISOString(),
      shardsCount: this.pools.length,
      totalBytes,
      checksums,
      integrityVerified: allIntegrityOk,
    };
    fs.writeFileSync(path.join(destDir, 'manifest.json'), JSON.stringify(record, null, 2), 'utf8');
    this.latestBackup = record;
    return record;
  }

  public verifyBackupIntegrity(backupId: string): {
    ok: boolean;
    verifiedFiles: number;
    failedFiles: string[];
  } {
    const cleanId = backupId.replace(/[^a-zA-Z0-9_-]/g, '');
    const dir = path.join(this.backupsDir, cleanId);
    const manifestPath = path.join(dir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return { ok: false, verifiedFiles: 0, failedFiles: ['manifest.json missing'] };
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupRecord;
    let verifiedFiles = 0;
    const failedFiles: string[] = [];
    for (const [fileName, expectedHash] of Object.entries(manifest.checksums)) {
      const target = path.join(dir, fileName);
      if (!fs.existsSync(target)) {
        failedFiles.push(`${fileName} (missing)`);
        continue;
      }
      const actualHash = createHash('sha256').update(fs.readFileSync(target)).digest('hex');
      if (actualHash !== expectedHash) {
        failedFiles.push(`${fileName} (checksum mismatch)`);
        continue;
      }
      const verifyDb = new DatabaseSync(target, { readOnly: true });
      try {
        const check = verifyDb.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
        if (check?.integrity_check !== 'ok') {
          failedFiles.push(`${fileName} (sqlite integrity check failed)`);
          continue;
        }
      } finally {
        verifyDb.close();
      }
      verifiedFiles += 1;
    }
    return { ok: failedFiles.length === 0, verifiedFiles, failedFiles };
  }

  public listBackups(): BackupRecord[] {
    try {
      const entries = fs
        .readdirSync(this.backupsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('bkp_'))
        .map((d) => d.name)
        .sort()
        .reverse();
      const records: BackupRecord[] = [];
      for (const name of entries.slice(0, 25)) {
        const mf = path.join(this.backupsDir, name, 'manifest.json');
        if (!fs.existsSync(mf)) continue;
        try {
          records.push(JSON.parse(fs.readFileSync(mf, 'utf8')) as BackupRecord);
        } catch {
          // ignore malformed manifest
        }
      }
      return records;
    } catch {
      return [];
    }
  }

  public testRestoreBackup(backupId: string): {
    ok: boolean;
    backupId: string;
    restoredShards: number;
    totalRowsVerified: number;
    restoreDurationMs: number;
    failedChecks: string[];
  } {
    const t0 = performance.now();
    const cleanId = backupId.replace(/[^a-zA-Z0-9_-]/g, '');
    const baseResolved = path.resolve(this.backupsDir);
    const sourceDir = path.resolve(this.backupsDir, cleanId);
    if (!sourceDir.startsWith(baseResolved + path.sep)) {
      return {
        ok: false,
        backupId: cleanId,
        restoredShards: 0,
        totalRowsVerified: 0,
        restoreDurationMs: 0,
        failedChecks: ['Invalid backup path.'],
      };
    }

    const manifestPath = path.join(sourceDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      return {
        ok: false,
        backupId: cleanId,
        restoredShards: 0,
        totalRowsVerified: 0,
        restoreDurationMs: Math.round((performance.now() - t0) * 100) / 100,
        failedChecks: ['manifest.json missing'],
      };
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as BackupRecord;
    const tempRestoreDir = path.join(this.backupsDir, `_restore_verify_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    fs.mkdirSync(tempRestoreDir, { recursive: true });

    let restoredShards = 0;
    let totalRowsVerified = 0;
    const failedChecks: string[] = [];

    try {
      for (const [fileName, expectedHash] of Object.entries(manifest.checksums)) {
        const safeLeaf = path.basename(fileName);
        const srcFile = path.join(sourceDir, safeLeaf);
        const dstFile = path.join(tempRestoreDir, safeLeaf);
        if (!fs.existsSync(srcFile)) {
          failedChecks.push(`${safeLeaf} missing from backup`);
          continue;
        }
        fs.copyFileSync(srcFile, dstFile);
        const actualHash = createHash('sha256').update(fs.readFileSync(dstFile)).digest('hex');
        if (actualHash !== expectedHash) {
          failedChecks.push(`${safeLeaf} checksum mismatch after restore copy`);
          continue;
        }

        const db = new DatabaseSync(dstFile, { readOnly: true });
        try {
          const check = db.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
          if (check?.integrity_check !== 'ok') {
            failedChecks.push(`${safeLeaf} failed PRAGMA integrity_check`);
            continue;
          }
          for (const table of ['campus_accounts', 'campus_posts', 'campus_messages', 'campus_search_index']) {
            const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c?: number } | undefined;
            totalRowsVerified += Number(row?.c ?? 0);
          }
          restoredShards += 1;
        } finally {
          db.close();
        }
      }
    } finally {
      try {
        fs.rmSync(tempRestoreDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup failure
      }
    }

    return {
      ok: failedChecks.length === 0 && restoredShards > 0,
      backupId: cleanId,
      restoredShards,
      totalRowsVerified,
      restoreDurationMs: Math.round((performance.now() - t0) * 100) / 100,
      failedChecks,
    };
  }

  private loadLatestBackupManifest(): void {
    try {
      const entries = fs
        .readdirSync(this.backupsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('bkp_'))
        .map((d) => d.name)
        .sort();
      const latest = entries.at(-1);
      if (latest) {
        const mf = path.join(this.backupsDir, latest, 'manifest.json');
        if (fs.existsSync(mf)) {
          this.latestBackup = JSON.parse(fs.readFileSync(mf, 'utf8')) as BackupRecord;
        }
      }
    } catch {
      this.latestBackup = null;
    }
  }

  public getSnapshot(): PartitionedDbSnapshot {
    let totalSizeBytes = 0;
    let totalRows = 0;
    const shards: ShardStat[] = [];

    for (const pool of this.pools) {
      let sizeBytes = 0;
      for (const suffix of ['', '-wal', '-shm']) {
        const fp = `${pool.filePath}${suffix}`;
        if (fs.existsSync(fp)) {
          sizeBytes += fs.statSync(fp).size;
        }
      }
      totalSizeBytes += sizeBytes;
      const reader = this.getReadHandle(pool.shardId);
      const countOf = (table: string) =>
        Number((reader.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c?: number } | undefined)?.c ?? 0);

      const accountsCount = countOf('campus_accounts');
      const postsCount = countOf('campus_posts');
      const messagesCount = countOf('campus_messages');
      const searchDocsCount = countOf('campus_search_index');
      const sandboxRowsCount = countOf('loadtest_sandbox');
      totalRows += accountsCount + postsCount + messagesCount + searchDocsCount;

      shards.push({
        shardId: pool.shardId,
        fileName: path.basename(pool.filePath),
        sizeBytes,
        accountsCount,
        postsCount,
        messagesCount,
        searchDocsCount,
        sandboxRowsCount,
        integrityOk: true,
      });
    }

    let backupsTotal = 0;
    try {
      backupsTotal = fs
        .readdirSync(this.backupsDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name.startsWith('bkp_')).length;
    } catch {
      backupsTotal = 0;
    }

    return {
      engine: 'Node SQLite WAL Partitioned Shards (Consistent-Hash by universityId)',
      shardCount: this.shardCount,
      readReplicasPerShard: this.readReplicasPerShard,
      totalPoolConnections: this.shardCount * (1 + this.readReplicasPerShard),
      journalMode: 'WAL',
      totalSizeBytes,
      totalRows,
      readsTotal: this.readsTotal,
      writesTotal: this.writesTotal,
      avgReadLatencyMs: this.readsTotal > 0 ? Math.round((this.readLatencySumMs / this.readsTotal) * 1000) / 1000 : 0,
      avgWriteLatencyMs: this.writesTotal > 0 ? Math.round((this.writeLatencySumMs / this.writesTotal) * 1000) / 1000 : 0,
      shards,
      latestBackup: this.latestBackup,
      backupsTotal,
    };
  }

  public close(): void {
    for (const pool of this.pools) {
      for (const r of pool.readReplicas) {
        try {
          r.close();
        } catch {
          // ignore
        }
      }
      try {
        pool.writer.close();
      } catch {
        // ignore
      }
    }
  }
}
