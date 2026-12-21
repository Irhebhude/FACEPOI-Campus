import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredObjectMetadata {
  key: string;
  sizeBytes: number;
  checksumSha256: string;
  contentType: string;
  replicas: string[];
  externalReplicationStatus: 'not_configured_local_only' | 'queued_for_cloud_sync' | 'replicated';
  createdAt: string;
  verifiedAt: string;
}

export interface ObjectStorageDriver {
  readonly driverName: string;
  putObject(key: string, data: Buffer, contentType: string): StoredObjectMetadata;
  getObject(key: string): { data: Buffer; meta: StoredObjectMetadata } | null;
  headObject(key: string): StoredObjectMetadata | null;
  deleteObject(key: string): boolean;
  verifyIntegrity(key: string): { ok: boolean; primaryChecksum?: string; replicaChecksum?: string; reason?: string };
}

export interface ExternalStoragePoolStatus {
  id: string;
  name: string;
  advertisedLimitGb: number;
  provisionedGb: number;
  configured: boolean;
  requiredEnvKeys: string[];
  note: string;
}

export interface StorageCapacitySnapshot {
  driverName: string;
  storageRootExists: boolean;
  filesystemTotalBytes: number;
  filesystemAvailableBytes: number;
  filesystemUsedBytes: number;
  filesystemTotalGb: number;
  filesystemTotalTb: number;
  filesystemAvailableGb: number;
  filesystemAvailableTb: number;
  provisionedObjectsCount: number;
  provisionedObjectsBytes: number;
  replicaZonesCount: number;
  integrityVerifiedCount: number;
  integrityFailuresCount: number;
  externalCloudProvisionedGb: number;
  externalPools: ExternalStoragePoolStatus[];
  writesTotal: number;
  readsTotal: number;
  bytesWrittenTotal: number;
  bytesReadTotal: number;
}

function sanitizeObjectKey(rawKey: string): string {
  const clean = rawKey.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean || clean.includes('..') || clean.includes('\0') || clean.length > 240) {
    throw new Error('Invalid object storage key.');
  }
  if (!/^[a-zA-Z0-9/_\-.]+$/.test(clean)) {
    throw new Error('Object key contains disallowed characters.');
  }
  return clean;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export class PartitionedLocalObjectStore implements ObjectStorageDriver {
  public readonly driverName = 'PartitionedLocalObjectStore (Primary + Replica Zone, SHA-256 Content-Addressed)';
  private readonly primaryDir: string;
  private readonly replicaDir: string;
  private readonly resumableDir: string;
  private readonly manifestPath: string;
  private manifest: Record<string, StoredObjectMetadata> = {};

  private writesTotal = 0;
  private readsTotal = 0;
  private bytesWrittenTotal = 0;
  private bytesReadTotal = 0;
  private integrityVerifiedCount = 0;
  private integrityFailuresCount = 0;

  constructor(baseDir?: string) {
    const root = baseDir || path.resolve(process.cwd(), '.facepoi-data', 'object-storage');
    this.primaryDir = path.join(root, 'primary');
    this.replicaDir = path.join(root, 'replica');
    this.resumableDir = path.join(root, 'resumable');
    this.manifestPath = path.join(root, 'manifest.json');
    fs.mkdirSync(this.primaryDir, { recursive: true });
    fs.mkdirSync(this.replicaDir, { recursive: true });
    fs.mkdirSync(this.resumableDir, { recursive: true });
    this.loadManifest();
  }

  private loadManifest(): void {
    try {
      if (fs.existsSync(this.manifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.manifestPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          this.manifest = parsed as Record<string, StoredObjectMetadata>;
        }
      }
    } catch {
      this.manifest = {};
    }
  }

  private saveManifest(): void {
    try {
      const dir = path.dirname(this.manifestPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.manifestPath, JSON.stringify(this.manifest, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving object storage manifest:', err);
    }
  }

  private resolvePaths(key: string): { safeKey: string; primaryPath: string; replicaPath: string } {
    const safeKey = sanitizeObjectKey(key);
    const shardPrefix = sha256Hex(Buffer.from(safeKey)).slice(0, 2);
    const safeLeaf = safeKey.replace(/\//g, '__');
    const primaryPath = path.join(this.primaryDir, shardPrefix, safeLeaf);
    const replicaPath = path.join(this.replicaDir, shardPrefix, safeLeaf);
    return { safeKey, primaryPath, replicaPath };
  }

  public putObject(
    key: string,
    data: Buffer,
    contentType = 'application/octet-stream',
    options?: { skipManifestPersist?: boolean }
  ): StoredObjectMetadata {
    const { safeKey, primaryPath, replicaPath } = this.resolvePaths(key);
    const checksum = sha256Hex(data);

    fs.mkdirSync(path.dirname(primaryPath), { recursive: true });
    fs.mkdirSync(path.dirname(replicaPath), { recursive: true });
    fs.writeFileSync(primaryPath, data);
    fs.writeFileSync(replicaPath, data);

    const now = new Date().toISOString();
    const meta: StoredObjectMetadata = {
      key: safeKey,
      sizeBytes: data.length,
      checksumSha256: checksum,
      contentType,
      replicas: ['local-primary', 'local-replica'],
      externalReplicationStatus: 'not_configured_local_only',
      createdAt: this.manifest[safeKey]?.createdAt ?? now,
      verifiedAt: now,
    };
    this.manifest[safeKey] = meta;
    if (!options?.skipManifestPersist) {
      this.saveManifest();
    }
    this.writesTotal += 1;
    this.bytesWrittenTotal += data.length;
    return meta;
  }

  public getObject(key: string): { data: Buffer; meta: StoredObjectMetadata } | null {
    const { safeKey, primaryPath, replicaPath } = this.resolvePaths(key);
    const meta = this.manifest[safeKey];
    if (!meta) return null;

    let buf: Buffer | null = null;
    if (fs.existsSync(primaryPath)) {
      const candidate = fs.readFileSync(primaryPath);
      if (sha256Hex(candidate) === meta.checksumSha256) {
        buf = candidate;
      }
    }
    // Automatic storage read failover to local replica if primary corrupted/missing
    if (!buf && fs.existsSync(replicaPath)) {
      const repCandidate = fs.readFileSync(replicaPath);
      if (sha256Hex(repCandidate) === meta.checksumSha256) {
        buf = repCandidate;
        fs.mkdirSync(path.dirname(primaryPath), { recursive: true });
        fs.writeFileSync(primaryPath, repCandidate);
      }
    }
    if (!buf) return null;

    this.readsTotal += 1;
    this.bytesReadTotal += buf.length;
    return { data: buf, meta };
  }

  public headObject(key: string): StoredObjectMetadata | null {
    const safeKey = sanitizeObjectKey(key);
    return this.manifest[safeKey] || null;
  }

  public deleteObject(key: string, options?: { skipManifestPersist?: boolean }): boolean {
    const { safeKey, primaryPath, replicaPath } = this.resolvePaths(key);
    let deleted = false;
    if (fs.existsSync(primaryPath)) {
      fs.unlinkSync(primaryPath);
      deleted = true;
    }
    if (fs.existsSync(replicaPath)) {
      fs.unlinkSync(replicaPath);
      deleted = true;
    }
    if (this.manifest[safeKey]) {
      delete this.manifest[safeKey];
      if (!options?.skipManifestPersist) {
        this.saveManifest();
      }
      deleted = true;
    }
    return deleted;
  }

  public verifyIntegrity(key: string): {
    ok: boolean;
    primaryChecksum?: string;
    replicaChecksum?: string;
    reason?: string;
  } {
    const { safeKey, primaryPath, replicaPath } = this.resolvePaths(key);
    const meta = this.manifest[safeKey];
    if (!meta) {
      return { ok: false, reason: 'Object not found in manifest.' };
    }
    if (!fs.existsSync(primaryPath) || !fs.existsSync(replicaPath)) {
      this.integrityFailuresCount += 1;
      return { ok: false, reason: 'Primary or replica object file missing.' };
    }
    const primaryChecksum = sha256Hex(fs.readFileSync(primaryPath));
    const replicaChecksum = sha256Hex(fs.readFileSync(replicaPath));
    const ok = primaryChecksum === meta.checksumSha256 && replicaChecksum === meta.checksumSha256;
    if (ok) {
      this.integrityVerifiedCount += 1;
      meta.verifiedAt = new Date().toISOString();
    } else {
      this.integrityFailuresCount += 1;
    }
    return {
      ok,
      primaryChecksum,
      replicaChecksum,
      ...(ok ? {} : { reason: 'Checksum mismatch detected against manifest.' }),
    };
  }

  public verifyAllStoredObjects(): { total: number; verified: number; failed: number } {
    const keys = Object.keys(this.manifest);
    let verified = 0;
    let failed = 0;
    for (const k of keys) {
      if (k.startsWith('sandbox/')) continue;
      const check = this.verifyIntegrity(k);
      if (check.ok) verified += 1;
      else failed += 1;
    }
    this.saveManifest();
    return { total: verified + failed, verified, failed };
  }

  public listObjects(limit = 50): StoredObjectMetadata[] {
    return Object.values(this.manifest)
      .filter((m) => !m.key.startsWith('sandbox/'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, Math.min(200, limit)));
  }

  public putSandboxObject(id: string, payloadBytes: Buffer): StoredObjectMetadata {
    return this.putObject(`sandbox/${id}.bin`, payloadBytes, 'application/octet-stream', {
      skipManifestPersist: true,
    });
  }

  public cleanupSandbox(): number {
    const sandboxKeys = Object.keys(this.manifest).filter((k) => k.startsWith('sandbox/'));
    for (const k of sandboxKeys) {
      this.deleteObject(k, { skipManifestPersist: true });
    }
    this.saveManifest();
    return sandboxKeys.length;
  }

  public initResumableUpload(params: {
    key: string;
    contentType: string;
    totalChunks: number;
    totalSizeBytes: number;
    ownerId?: string;
  }): { uploadId: string; receivedChunks: number[]; totalChunks: number } {
    const safeKey = sanitizeObjectKey(params.key);
    const totalChunks = Math.max(1, Math.min(200, Math.floor(params.totalChunks)));
    const uploadId = `upl_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    const sessionDir = path.join(this.resumableDir, uploadId);
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, 'meta.json'),
      JSON.stringify({
        uploadId,
        key: safeKey,
        contentType: params.contentType || 'application/octet-stream',
        totalChunks,
        totalSizeBytes: Math.max(0, Math.floor(params.totalSizeBytes)),
        ownerId: params.ownerId || 'anon',
        createdAt: new Date().toISOString(),
        receivedChunks: [],
      }),
      'utf8'
    );
    return { uploadId, receivedChunks: [], totalChunks };
  }

  private resolveResumableDir(uploadId: string): string {
    const cleanId = uploadId.replace(/[^a-zA-Z0-9_-]/g, '');
    const base = path.resolve(this.resumableDir);
    const dir = path.resolve(this.resumableDir, cleanId);
    if (!dir.startsWith(base + path.sep)) {
      throw new Error('Invalid resumable upload session ID.');
    }
    return dir;
  }

  public getResumableUploadStatus(uploadId: string): {
    uploadId: string;
    key: string;
    totalChunks: number;
    receivedChunks: number[];
    complete: boolean;
  } | null {
    try {
      const dir = this.resolveResumableDir(uploadId);
      const mf = path.join(dir, 'meta.json');
      if (!fs.existsSync(mf)) return null;
      const meta = JSON.parse(fs.readFileSync(mf, 'utf8')) as {
        uploadId: string;
        key: string;
        totalChunks: number;
        receivedChunks: number[];
      };
      return {
        uploadId: meta.uploadId,
        key: meta.key,
        totalChunks: meta.totalChunks,
        receivedChunks: meta.receivedChunks,
        complete: meta.receivedChunks.length >= meta.totalChunks,
      };
    } catch {
      return null;
    }
  }

  public putUploadChunk(uploadId: string, chunkIndex: number, data: Buffer): {
    ok: boolean;
    receivedChunks: number[];
    totalChunks: number;
    checksumSha256: string;
  } {
    const dir = this.resolveResumableDir(uploadId);
    const mf = path.join(dir, 'meta.json');
    if (!fs.existsSync(mf)) throw new Error('Resumable upload session not found.');
    const meta = JSON.parse(fs.readFileSync(mf, 'utf8')) as {
      totalChunks: number;
      receivedChunks: number[];
    };
    const idx = Math.floor(chunkIndex);
    if (idx < 0 || idx >= meta.totalChunks) {
      throw new Error('Chunk index out of bounds.');
    }
    fs.writeFileSync(path.join(dir, `chunk_${idx}.part`), data);
    if (!meta.receivedChunks.includes(idx)) {
      meta.receivedChunks.push(idx);
      meta.receivedChunks.sort((a, b) => a - b);
      fs.writeFileSync(mf, JSON.stringify(meta), 'utf8');
    }
    return {
      ok: true,
      receivedChunks: meta.receivedChunks,
      totalChunks: meta.totalChunks,
      checksumSha256: sha256Hex(data),
    };
  }

  public completeResumableUpload(uploadId: string): StoredObjectMetadata {
    const dir = this.resolveResumableDir(uploadId);
    const mf = path.join(dir, 'meta.json');
    if (!fs.existsSync(mf)) throw new Error('Resumable upload session not found.');
    const meta = JSON.parse(fs.readFileSync(mf, 'utf8')) as {
      key: string;
      contentType: string;
      totalChunks: number;
      receivedChunks: number[];
    };
    if (meta.receivedChunks.length < meta.totalChunks) {
      throw new Error(`Upload incomplete (${meta.receivedChunks.length}/${meta.totalChunks} chunks received).`);
    }
    const parts: Buffer[] = [];
    for (let i = 0; i < meta.totalChunks; i += 1) {
      const partPath = path.join(dir, `chunk_${i}.part`);
      if (!fs.existsSync(partPath)) {
        throw new Error(`Missing chunk ${i}.`);
      }
      parts.push(fs.readFileSync(partPath));
    }
    const combined = Buffer.concat(parts);
    const stored = this.putObject(meta.key, combined, meta.contentType);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup failure
    }
    return stored;
  }

  /**
   * Simulates and verifies automatic primary-to-replica failover & self-repair on a sandbox object.
   */
  public testReplicaFailoverSelfHeal(): { ok: boolean; durationMs: number; detail: string } {
    const t0 = performance.now();
    const key = `sandbox/selfheal_${Date.now()}.bin`;
    const sample = Buffer.from(`FACEPOI-REPLICA-SELF-HEAL-${Date.now()}`);
    try {
      const meta = this.putObject(key, sample, 'application/octet-stream', { skipManifestPersist: true });
      const { primaryPath } = this.resolvePaths(key);
      // Corrupt primary intentionally inside sandbox key only
      fs.writeFileSync(primaryPath, Buffer.from('CORRUPTED_SANDBOX_BYTES'));
      const healed = this.getObject(key);
      const afterCheck = this.verifyIntegrity(key);
      const ok = Boolean(
        healed &&
          healed.data.equals(sample) &&
          afterCheck.ok &&
          afterCheck.primaryChecksum === meta.checksumSha256
      );
      return {
        ok,
        durationMs: Math.round((performance.now() - t0) * 100) / 100,
        detail: ok
          ? 'Detected corrupted primary via SHA-256, served clean replica, and auto-repaired primary file.'
          : 'Replica failover self-repair verification failed.',
      };
    } finally {
      this.deleteObject(key, { skipManifestPersist: true });
    }
  }

  public getCapacitySnapshot(effectiveEnv: NodeJS.ProcessEnv): StorageCapacitySnapshot {
    let totalBytes = 0;
    let availBytes = 0;
    try {
      const stat = fs.statfsSync(this.primaryDir);
      totalBytes = Number(stat.blocks) * Number(stat.bsize);
      availBytes = Number(stat.bavail) * Number(stat.bsize);
    } catch {
      totalBytes = 0;
      availBytes = 0;
    }
    const usedBytes = Math.max(0, totalBytes - availBytes);

    const allMeta = Object.values(this.manifest).filter((m) => !m.key.startsWith('sandbox/'));
    const objectsBytes = allMeta.reduce((sum, m) => sum + m.sizeBytes, 0);

    const hasR2 = Boolean(effectiveEnv.R2_ACCOUNT_ID?.trim() && effectiveEnv.R2_API_TOKEN?.trim());
    const hasB2 = Boolean(effectiveEnv.B2_KEY_ID?.trim() && effectiveEnv.B2_APPLICATION_KEY?.trim());
    const hasTigris = Boolean(effectiveEnv.TIGRIS_ACCESS_KEY_ID?.trim() && effectiveEnv.TIGRIS_SECRET_ACCESS_KEY?.trim());
    const hasSupabase = Boolean(effectiveEnv.SUPABASE_URL?.trim() && effectiveEnv.SUPABASE_SERVICE_ROLE_KEY?.trim());
    const hasUploadThing = Boolean(effectiveEnv.UPLOADTHING_TOKEN?.trim());

    const externalPools: ExternalStoragePoolStatus[] = [
      {
        id: 'cloudflare-r2-obj',
        name: 'Cloudflare R2 (Zero-Egress S3)',
        advertisedLimitGb: 10,
        provisionedGb: hasR2 ? 10 : 0,
        configured: hasR2,
        requiredEnvKeys: ['R2_ACCOUNT_ID', 'R2_API_TOKEN'],
        note: hasR2
          ? 'Credentials configured — 10 GB/mo free pool eligible.'
          : 'Awaiting R2_ACCOUNT_ID & R2_API_TOKEN (0 GB provisioned externally).',
      },
      {
        id: 'backblaze-b2-obj',
        name: 'Backblaze B2 (S3-Compatible)',
        advertisedLimitGb: 10,
        provisionedGb: hasB2 ? 10 : 0,
        configured: hasB2,
        requiredEnvKeys: ['B2_KEY_ID', 'B2_APPLICATION_KEY'],
        note: hasB2
          ? 'Credentials configured — 10 GB free pool eligible.'
          : 'Awaiting B2_KEY_ID & B2_APPLICATION_KEY (0 GB provisioned externally).',
      },
      {
        id: 'tigris-s3-free',
        name: 'Tigris Data (Global S3)',
        advertisedLimitGb: 5,
        provisionedGb: hasTigris ? 5 : 0,
        configured: hasTigris,
        requiredEnvKeys: ['TIGRIS_ACCESS_KEY_ID', 'TIGRIS_SECRET_ACCESS_KEY'],
        note: hasTigris ? 'Credentials configured — 5 GB free pool.' : 'Awaiting Tigris keys (0 GB provisioned externally).',
      },
      {
        id: 'uploadthing-free',
        name: 'UploadThing Free Tier',
        advertisedLimitGb: 2,
        provisionedGb: hasUploadThing ? 2 : 0,
        configured: hasUploadThing,
        requiredEnvKeys: ['UPLOADTHING_TOKEN'],
        note: hasUploadThing ? 'Token configured — 2 GB free pool.' : 'Awaiting UPLOADTHING_TOKEN (0 GB provisioned externally).',
      },
      {
        id: 'supabase-storage-obj',
        name: 'Supabase Object Storage',
        advertisedLimitGb: 1,
        provisionedGb: hasSupabase ? 1 : 0,
        configured: hasSupabase,
        requiredEnvKeys: ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY'],
        note: hasSupabase ? 'Configured — 1 GB free pool (pauses after 7d idle).' : 'Awaiting Supabase service key (0 GB provisioned externally).',
      },
    ];

    const externalCloudProvisionedGb = externalPools.reduce((sum, p) => sum + p.provisionedGb, 0);

    return {
      driverName: this.driverName,
      storageRootExists: fs.existsSync(this.primaryDir),
      filesystemTotalBytes: totalBytes,
      filesystemAvailableBytes: availBytes,
      filesystemUsedBytes: usedBytes,
      filesystemTotalGb: Math.round((totalBytes / 1e9) * 100) / 100,
      filesystemTotalTb: Math.round((totalBytes / 1e12) * 10000) / 10000,
      filesystemAvailableGb: Math.round((availBytes / 1e9) * 100) / 100,
      filesystemAvailableTb: Math.round((availBytes / 1e12) * 10000) / 10000,
      provisionedObjectsCount: allMeta.length,
      provisionedObjectsBytes: objectsBytes,
      replicaZonesCount: 2,
      integrityVerifiedCount: this.integrityVerifiedCount,
      integrityFailuresCount: this.integrityFailuresCount,
      externalCloudProvisionedGb,
      externalPools,
      writesTotal: this.writesTotal,
      readsTotal: this.readsTotal,
      bytesWrittenTotal: this.bytesWrittenTotal,
      bytesReadTotal: this.bytesReadTotal,
    };
  }
}
