import crypto from 'node:crypto';
import { validateSafeHttpsUrl } from './providerAdapters.ts';

interface EncryptedEntry {
  iv: string;
  authTag: string;
  ciphertext: string;
  updatedAt: string;
  updatedByEmail: string;
}

export interface RedactedCredentialStatus {
  envKey: string;
  configured: boolean;
  source: 'env' | 'vault' | 'none';
  updatedAt: string | null;
  updatedByEmail: string | null;
}

function deriveMasterKey(raw?: string): { key: Buffer; persistent: boolean } {
  const trimmed = raw?.trim();
  if (!trimmed) {
    return { key: crypto.randomBytes(32), persistent: false };
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return { key: Buffer.from(trimmed, 'hex'), persistent: true };
  }
  const hashed = crypto.createHash('sha256').update(trimmed, 'utf8').digest();
  return { key: hashed, persistent: true };
}

function isUrlEnvKey(envKey: string): boolean {
  return /(_URL|_HOST|_ENDPOINT)$/i.test(envKey);
}

/**
 * Server-side encrypted credential store using AES-256-GCM.
 * - Never writes plaintext secrets to disk.
 * - Never returns decrypted secret values through any status method.
 * - Enforces a strict per-provider allowlist on environment key names.
 * - Validates HTTPS URL values against private/loopback network ranges.
 */
export class ServerCredentialVault {
  private masterKey: Buffer;
  private persistent: boolean;
  private store = new Map<string, EncryptedEntry>();

  constructor(masterKeyInput?: string) {
    const derived = deriveMasterKey(masterKeyInput ?? process.env.CREDENTIAL_VAULT_MASTER_KEY);
    this.masterKey = derived.key;
    this.persistent = derived.persistent;
  }

  public isVaultPersistent(): boolean {
    return this.persistent;
  }

  private slotKey(providerId: string, envKey: string): string {
    return `${providerId}::${envKey}`;
  }

  private encrypt(plaintext: string): { iv: string; authTag: string; ciphertext: string } {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return {
      iv: iv.toString('base64'),
      authTag: authTag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
  }

  private decrypt(entry: EncryptedEntry): string {
    const iv = Buffer.from(entry.iv, 'base64');
    const authTag = Buffer.from(entry.authTag, 'base64');
    const ciphertext = Buffer.from(entry.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  }

  public setCredential(
    providerId: string,
    envKey: string,
    value: string,
    allowedKeys: string[],
    actorEmail: string
  ): RedactedCredentialStatus {
    const cleanProvider = providerId.trim();
    const cleanKey = envKey.trim();
    const cleanValue = value.trim();

    if (!cleanProvider || !cleanKey) {
      throw new Error('Provider ID and credential key name are required.');
    }
    if (!allowedKeys.includes(cleanKey)) {
      throw new Error(`Credential key "${cleanKey}" is not permitted for provider "${cleanProvider}".`);
    }
    if (!cleanValue) {
      throw new Error('Credential value cannot be empty.');
    }
    if (cleanValue.length > 4096) {
      throw new Error('Credential value exceeds maximum allowed length (4,096 characters).');
    }
    // Reject CR/LF/NUL control characters that could inject HTTP headers
    if (/[\x00-\x1f\x7f]/.test(cleanValue)) {
      throw new Error('Credential value contains invalid control characters.');
    }

    if (isUrlEnvKey(cleanKey)) {
      // Allow Turso libsql:// scheme by validating its https equivalent
      const toValidate = cleanValue.replace(/^libsql:\/\//i, 'https://');
      validateSafeHttpsUrl(toValidate);
    }

    const encrypted = this.encrypt(cleanValue);
    const updatedAt = new Date().toISOString();
    const safeActor = actorEmail.trim().toLowerCase() || 'admin';
    this.store.set(this.slotKey(cleanProvider, cleanKey), {
      ...encrypted,
      updatedAt,
      updatedByEmail: safeActor,
    });

    return {
      envKey: cleanKey,
      configured: true,
      source: 'vault',
      updatedAt,
      updatedByEmail: safeActor,
    };
  }

  public deleteCredential(providerId: string, envKey: string): boolean {
    return this.store.delete(this.slotKey(providerId.trim(), envKey.trim()));
  }

  public getEffectiveEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const merged: NodeJS.ProcessEnv = { ...baseEnv };
    for (const [slot, entry] of this.store.entries()) {
      const sep = slot.indexOf('::');
      if (sep < 0) continue;
      const envKey = slot.slice(sep + 2);
      // Server environment secrets always take precedence when configured
      if (!merged[envKey]?.trim()) {
        try {
          merged[envKey] = this.decrypt(entry);
        } catch {
          // ignore corrupted slot safely
        }
      }
    }
    return merged;
  }

  public getCredentialStatus(
    providerId: string,
    envKeysRequired: string[],
    baseEnv: NodeJS.ProcessEnv
  ): RedactedCredentialStatus[] {
    return envKeysRequired.map((envKey) => {
      if (baseEnv[envKey]?.trim()) {
        return {
          envKey,
          configured: true,
          source: 'env',
          updatedAt: null,
          updatedByEmail: null,
        };
      }
      const saved = this.store.get(this.slotKey(providerId, envKey));
      if (saved) {
        return {
          envKey,
          configured: true,
          source: 'vault',
          updatedAt: saved.updatedAt,
          updatedByEmail: saved.updatedByEmail,
        };
      }
      return {
        envKey,
        configured: false,
        source: 'none',
        updatedAt: null,
        updatedByEmail: null,
      };
    });
  }

  public getProviderCredentialSource(
    providerId: string,
    envKeysRequired: string[],
    baseEnv: NodeJS.ProcessEnv
  ): 'env' | 'vault' | 'none' | 'not_required' {
    if (envKeysRequired.length === 0) return 'not_required';
    const statuses = this.getCredentialStatus(providerId, envKeysRequired, baseEnv);
    if (!statuses.every((s) => s.configured)) return 'none';
    return statuses.some((s) => s.source === 'vault') ? 'vault' : 'env';
  }
}
