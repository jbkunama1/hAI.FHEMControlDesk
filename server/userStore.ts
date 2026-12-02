import crypto from 'node:crypto';
import type {AppDatabase, DbUserRow} from './database.ts';

export type UserRole = 'admin' | 'user';

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string | null;
}

interface EncryptedSecretBlob {
  v: 1;
  alg: 'aes-256-gcm';
  iv: string;
  tag: string;
  ciphertext: string;
}

export interface SyncedProfilePayload {
  config?: Record<string, unknown>;
  aiConfig?: Record<string, unknown>;
  preferences?: Record<string, unknown>;
  customMedia?: {
    rooms: Record<string, string>;
    devices: Record<string, string>;
    floorplan?: string;
  };
  updatedAt?: string;
}

interface ActiveSession {
  tokenHash: string;
  userId: string;
  role: UserRole;
  vaultKey: Buffer;
  expiresAt: number;
  rememberMe: boolean;
}

const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours (non-persistent browser session)
const REMEMBER_ME_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days (stay signed in)
const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const LOGIN_MAX_FAILURES = 10;
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;

const FHEM_SECRET_KEYS = [
  'password',
  'apiKey',
  'customHeaderValue',
  'queryTokenValue',
  'csrfToken',
] as const;

const AI_SECRET_KEYS = ['apiKey'] as const;

function scryptHash(secret: string, saltHex: string, keyLen = 64): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(secret, Buffer.from(saltHex, 'hex'), keyLen, {N: 16384, r: 8, p: 1}, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function encryptWithVaultKey(payload: Record<string, string>, vaultKey: Buffer): EncryptedSecretBlob {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function deriveSessionWrapKey(rawToken: string): Buffer {
  return crypto.createHash('sha256').update('fhem-session-wrap:v1:', 'utf8').update(rawToken, 'utf8').digest();
}

function wrapVaultKey(vaultKey: Buffer, rawToken: string): EncryptedSecretBlob {
  const wrapKey = deriveSessionWrapKey(rawToken);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', wrapKey, iv);
  const encrypted = Buffer.concat([cipher.update(vaultKey), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function unwrapVaultKey(blob: EncryptedSecretBlob | null | undefined, rawToken: string): Buffer | null {
  if (!blob || blob.v !== 1 || !blob.iv || !blob.tag || !blob.ciphertext) return null;
  try {
    const wrapKey = deriveSessionWrapKey(rawToken);
    const iv = Buffer.from(blob.iv, 'base64');
    const tag = Buffer.from(blob.tag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', wrapKey, iv);
    decipher.setAuthTag(tag);
    const key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return key.length === 32 ? key : null;
  } catch {
    return null;
  }
}

function decryptWithVaultKey(blob: EncryptedSecretBlob | null | undefined, vaultKey: Buffer): Record<string, string> {
  if (!blob || blob.v !== 1 || !blob.iv || !blob.tag || !blob.ciphertext) {
    return {};
  }
  try {
    const iv = Buffer.from(blob.iv, 'base64');
    const tag = Buffer.from(blob.tag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', vaultKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function isSafeImageSrc(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > 2_000_000) return false;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://') || trimmed.startsWith('/')) {
    return true;
  }
  if (/^data:image\/(png|jpeg|jpg|webp|avif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function sanitizeMediaMap(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= 120) break;
    if (typeof k === 'string' && k.length > 0 && k.length <= 120 && isSafeImageSrc(v)) {
      out[k] = v.trim();
      count++;
    }
  }
  return out;
}

export class UserProfileStore {
  private readonly db: AppDatabase;
  private readonly sessions = new Map<string, ActiveSession>();
  private readonly loginAttempts = new Map<string, {count: number; resetAt: number}>();
  private writeLock: Promise<void> = Promise.resolve();

  constructor(db: AppDatabase) {
    this.db = db;
  }

  private withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLock;
    let release!: () => void;
    this.writeLock = new Promise<void>((resolve) => {
      release = resolve;
    });
    return prev.then(fn).finally(() => release());
  }

  private toPublicUser(rec: DbUserRow): PublicUser {
    return {
      id: rec.id,
      username: rec.username,
      displayName: rec.displayName,
      role: rec.role,
      createdAt: rec.createdAt,
      lastLoginAt: rec.lastLoginAt,
    };
  }

  private pruneExpiredSessions(): void {
    const now = Date.now();
    for (const [hash, session] of this.sessions.entries()) {
      if (session.expiresAt <= now) {
        this.sessions.delete(hash);
      }
    }
  }

  private createSession(
    userId: string,
    role: UserRole,
    vaultKey: Buffer,
    rememberMe = false
  ): string {
    this.pruneExpiredSessions();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(rawToken);
    const ttl = rememberMe ? REMEMBER_ME_TTL_MS : SESSION_TTL_MS;
    const expiresAt = Date.now() + ttl;

    this.sessions.set(tokenHash, {
      tokenHash,
      userId,
      role,
      vaultKey,
      expiresAt,
      rememberMe,
    });

    if (rememberMe) {
      this.db.upsertSession({
        tokenHash,
        userId,
        role,
        wrappedVaultKeyJson: JSON.stringify(wrapVaultKey(vaultKey, rawToken)),
        expiresAt,
      });
    }

    return rawToken;
  }

  private revokeUserSessions(userId: string, keepTokenHash?: string): void {
    for (const [hash, session] of this.sessions.entries()) {
      if (session.userId === userId && hash !== keepTokenHash) {
        this.sessions.delete(hash);
      }
    }
    this.db.deleteUserSessions(userId, keepTokenHash);
  }

  async getSessionFromToken(rawToken: string | null | undefined): Promise<{
    session: ActiveSession;
    user: PublicUser;
  } | null> {
    if (!rawToken || rawToken.length > 256) return null;
    const tokenHash = sha256Hex(rawToken);
    let session = this.sessions.get(tokenHash);

    if (!session) {
      // Attempt restore from persistent remember-me sessions in SQLite (e.g. after server/container restart)
      const record = this.db.getSessionByHash(tokenHash);
      if (!record || record.expiresAt <= Date.now()) {
        if (record) {
          this.db.deleteSessionByHash(tokenHash);
        }
        return null;
      }
      const wrapped = safeJsonParse<EncryptedSecretBlob | null>(record.wrappedVaultKeyJson, null);
      const unwrappedKey = unwrapVaultKey(wrapped, rawToken);
      if (!unwrappedKey) {
        return null;
      }
      session = {
        tokenHash: record.tokenHash,
        userId: record.userId,
        role: record.role,
        vaultKey: unwrappedKey,
        expiresAt: record.expiresAt,
        rememberMe: true,
      };
      this.sessions.set(tokenHash, session);
    }

    if (session.expiresAt <= Date.now()) {
      this.sessions.delete(tokenHash);
      return null;
    }

    const found = this.db.getUserById(session.userId);
    if (!found) {
      this.sessions.delete(tokenHash);
      return null;
    }

    // Keep role synced and slide expiry
    session.role = found.role;
    const ttl = session.rememberMe ? REMEMBER_ME_TTL_MS : SESSION_TTL_MS;
    session.expiresAt = Date.now() + ttl;
    return {session, user: this.toPublicUser(found)};
  }

  async logoutToken(rawToken: string | null | undefined): Promise<void> {
    if (!rawToken) return;
    const tokenHash = sha256Hex(rawToken);
    this.sessions.delete(tokenHash);
    await this.withLock(async () => {
      this.db.deleteSessionByHash(tokenHash);
    });
  }

  async getStatus(rawToken?: string | null): Promise<{
    initialized: boolean;
    userCount: number;
    authenticated: boolean;
    user: PublicUser | null;
  }> {
    const userCount = this.db.countUsers();
    const auth = await this.getSessionFromToken(rawToken);
    return {
      initialized: userCount > 0,
      userCount,
      authenticated: Boolean(auth),
      user: auth ? auth.user : null,
    };
  }

  validateCredentialsInput(username: string, displayName: string, password: string): string | null {
    const cleanUser = username.trim();
    if (!USERNAME_RE.test(cleanUser)) {
      return 'Benutzername muss 3–32 Zeichen lang sein (Buchstaben, Zahlen, Punkt, Unterstrich oder Bindestrich).';
    }
    const cleanDisplay = displayName.trim();
    if (cleanDisplay.length > 60) {
      return 'Anzeigename darf maximal 60 Zeichen lang sein.';
    }
    if (password.length < 8 || password.length > 128) {
      return 'Passwort muss zwischen 8 und 128 Zeichen lang sein.';
    }
    return null;
  }

  async bootstrapFirstAdmin(params: {
    username: string;
    displayName?: string;
    password: string;
    rememberMe?: boolean;
  }): Promise<{ok: true; token: string; user: PublicUser; rememberMe: boolean} | {ok: false; status: number; errorCode: string; message: string}> {
    const cleanUser = params.username.trim();
    const cleanDisplay = (params.displayName || '').trim() || cleanUser;
    const rememberMe = params.rememberMe !== false;
    const err = this.validateCredentialsInput(cleanUser, cleanDisplay, params.password);
    if (err) {
      return {ok: false, status: 400, errorCode: 'VALIDATION_ERROR', message: err};
    }

    return this.withLock(async () => {
      if (this.db.countUsers() > 0) {
        return {
          ok: false,
          status: 409,
          errorCode: 'ALREADY_INITIALIZED',
          message: 'Es existiert bereits ein Admin-Profil. Bitte melde dich normal an.',
        };
      }

      const passwordSalt = crypto.randomBytes(16).toString('hex');
      const vaultSalt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scryptHash(params.password, passwordSalt, 64)).toString('hex');
      const vaultKey = await scryptHash(params.password, vaultSalt, 32);
      const nowIso = new Date().toISOString();

      const record: DbUserRow = {
        id: crypto.randomUUID(),
        username: cleanUser,
        usernameLower: cleanUser.toLowerCase(),
        displayName: cleanDisplay,
        role: 'admin',
        passwordSalt,
        passwordHash,
        vaultSalt,
        createdAt: nowIso,
        lastLoginAt: nowIso,
      };

      this.db.insertUser(record);
      const token = this.createSession(record.id, record.role, vaultKey, rememberMe);
      return {ok: true, token, user: this.toPublicUser(record), rememberMe};
    });
  }

  async login(params: {
    username: string;
    password: string;
    clientKey: string;
    rememberMe?: boolean;
  }): Promise<{ok: true; token: string; user: PublicUser; rememberMe: boolean} | {ok: false; status: number; errorCode: string; message: string}> {
    const cleanUser = params.username.trim();
    const rateKey = `${params.clientKey}:${cleanUser.toLowerCase()}`;
    const now = Date.now();
    const bucket = this.loginAttempts.get(rateKey);
    if (bucket && bucket.resetAt > now && bucket.count >= LOGIN_MAX_FAILURES) {
      return {
        ok: false,
        status: 429,
        errorCode: 'RATE_LIMITED',
        message: 'Zu viele fehlgeschlagene Anmeldeversuche. Bitte warte einige Minuten.',
      };
    }

    if (!cleanUser || !params.password || params.password.length > 128) {
      return {
        ok: false,
        status: 401,
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Benutzername oder Passwort ungültig.',
      };
    }

    const found = this.db.getUserByUsernameLower(cleanUser.toLowerCase());

    if (!found) {
      // Perform dummy scrypt work to reduce timing distinction for nonexistent users
      await scryptHash(params.password, '00112233445566778899aabbccddeeff', 64);
      this.recordLoginFailure(rateKey, now);
      return {
        ok: false,
        status: 401,
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Benutzername oder Passwort ungültig.',
      };
    }

    const derived = await scryptHash(params.password, found.passwordSalt, 64);
    const expected = Buffer.from(found.passwordHash, 'hex');
    const valid = derived.length === expected.length && crypto.timingSafeEqual(derived, expected);

    if (!valid) {
      this.recordLoginFailure(rateKey, now);
      return {
        ok: false,
        status: 401,
        errorCode: 'INVALID_CREDENTIALS',
        message: 'Benutzername oder Passwort ungültig.',
      };
    }

    this.loginAttempts.delete(rateKey);
    const vaultKey = await scryptHash(params.password, found.vaultSalt, 32);

    const rememberMe = Boolean(params.rememberMe);
    const {updatedUser, token} = await this.withLock(async () => {
      const lastLoginAt = new Date().toISOString();
      this.db.updateUserLastLogin(found.id, lastLoginAt);
      const latest = this.db.getUserById(found.id) || {...found, lastLoginAt};
      const pub = this.toPublicUser(latest);
      const nextToken = this.createSession(found.id, pub.role, vaultKey, rememberMe);
      return {updatedUser: pub, token: nextToken};
    });

    return {ok: true, token, user: updatedUser, rememberMe};
  }

  private recordLoginFailure(rateKey: string, now: number): void {
    const existing = this.loginAttempts.get(rateKey);
    if (!existing || existing.resetAt <= now) {
      this.loginAttempts.set(rateKey, {count: 1, resetAt: now + LOGIN_WINDOW_MS});
    } else {
      existing.count += 1;
    }
  }

  async changeOwnPassword(
    session: ActiveSession,
    currentPassword: string,
    newPassword: string,
    currentRawToken?: string | null
  ): Promise<{ok: true} | {ok: false; status: number; errorCode: string; message: string}> {
    if (newPassword.length < 8 || newPassword.length > 128) {
      return {
        ok: false,
        status: 400,
        errorCode: 'VALIDATION_ERROR',
        message: 'Neues Passwort muss zwischen 8 und 128 Zeichen lang sein.',
      };
    }

    return this.withLock(async () => {
      const user = this.db.getUserById(session.userId);
      if (!user) {
        return {ok: false, status: 404, errorCode: 'NOT_FOUND', message: 'Benutzer nicht gefunden.'};
      }

      const derivedCurrent = await scryptHash(currentPassword, user.passwordSalt, 64);
      const expected = Buffer.from(user.passwordHash, 'hex');
      if (derivedCurrent.length !== expected.length || !crypto.timingSafeEqual(derivedCurrent, expected)) {
        return {
          ok: false,
          status: 401,
          errorCode: 'INVALID_CREDENTIALS',
          message: 'Aktuelles Passwort ist nicht korrekt.',
        };
      }

      const oldVaultKey = session.vaultKey;
      const newPasswordSalt = crypto.randomBytes(16).toString('hex');
      const newVaultSalt = crypto.randomBytes(16).toString('hex');
      const newPasswordHash = (await scryptHash(newPassword, newPasswordSalt, 64)).toString('hex');
      const newVaultKey = await scryptHash(newPassword, newVaultSalt, 32);

      // Re-encrypt stored profile secrets in SQLite with the new vault key so nothing is lost
      const storedProfile = this.db.getProfileByUserId(user.id);
      if (storedProfile) {
        let nextFhemEnc = storedProfile.fhemSecretsEncryptedJson;
        if (storedProfile.fhemSecretsEncryptedJson) {
          const oldBlob = safeJsonParse<EncryptedSecretBlob | null>(
            storedProfile.fhemSecretsEncryptedJson,
            null
          );
          const plainFhem = decryptWithVaultKey(oldBlob, oldVaultKey);
          nextFhemEnc = Object.keys(plainFhem).length
            ? JSON.stringify(encryptWithVaultKey(plainFhem, newVaultKey))
            : null;
        }
        let nextAiEnc = storedProfile.aiSecretsEncryptedJson;
        if (storedProfile.aiSecretsEncryptedJson) {
          const oldBlob = safeJsonParse<EncryptedSecretBlob | null>(
            storedProfile.aiSecretsEncryptedJson,
            null
          );
          const plainAi = decryptWithVaultKey(oldBlob, oldVaultKey);
          nextAiEnc = Object.keys(plainAi).length
            ? JSON.stringify(encryptWithVaultKey(plainAi, newVaultKey))
            : null;
        }
        this.db.upsertProfile({
          ...storedProfile,
          updatedAt: new Date().toISOString(),
          fhemSecretsEncryptedJson: nextFhemEnc,
          aiSecretsEncryptedJson: nextAiEnc,
        });
      }

      this.db.updateUserRecord(user.id, {
        passwordSalt: newPasswordSalt,
        passwordHash: newPasswordHash,
        vaultSalt: newVaultSalt,
      });

      // Update active session vault key and revoke all other sessions (RAM & SQLite)
      const rawCurrent = typeof currentRawToken === 'string' && currentRawToken ? currentRawToken : null;
      for (const [hash, s] of this.sessions.entries()) {
        if (s.userId === user.id) {
          if (hash === session.tokenHash) {
            s.vaultKey = newVaultKey;
          } else {
            this.sessions.delete(hash);
          }
        }
      }

      if (rawCurrent) {
        this.db.deleteUserSessions(user.id, session.tokenHash);
        const existingPersisted = this.db.getSessionByHash(session.tokenHash);
        if (existingPersisted) {
          this.db.updateSessionWrappedVaultKey(
            session.tokenHash,
            JSON.stringify(wrapVaultKey(newVaultKey, rawCurrent))
          );
        }
      } else {
        this.db.deleteUserSessions(user.id);
      }

      return {ok: true};
    });
  }

  async getProfile(session: ActiveSession): Promise<{hasProfile: boolean; profile: SyncedProfilePayload | null}> {
    if (!UUID_RE.test(session.userId)) {
      return {hasProfile: false, profile: null};
    }
    const stored = this.db.getProfileByUserId(session.userId);
    if (!stored) {
      return {hasProfile: false, profile: null};
    }

    const fhemEnc = safeJsonParse<EncryptedSecretBlob | null>(stored.fhemSecretsEncryptedJson, null);
    const aiEnc = safeJsonParse<EncryptedSecretBlob | null>(stored.aiSecretsEncryptedJson, null);
    const fhemSecrets = decryptWithVaultKey(fhemEnc, session.vaultKey);
    const aiSecrets = decryptWithVaultKey(aiEnc, session.vaultKey);

    const fhemPublic = safeJsonParse<Record<string, unknown>>(stored.fhemConfigPublicJson, {});
    const aiPublic = safeJsonParse<Record<string, unknown> | null>(stored.aiConfigPublicJson, null);
    const preferences = safeJsonParse<Record<string, unknown> | null>(stored.preferencesJson, null);
    const customMedia = safeJsonParse<SyncedProfilePayload['customMedia'] | null>(
      stored.customMediaJson,
      null
    );

    const mergedConfig = fhemPublic ? {...fhemPublic, ...fhemSecrets} : undefined;
    const mergedAi = aiPublic ? {...aiPublic, ...aiSecrets} : undefined;

    return {
      hasProfile: true,
      profile: {
        config: mergedConfig,
        aiConfig: mergedAi,
        preferences: preferences || undefined,
        customMedia: customMedia || undefined,
        updatedAt: stored.updatedAt,
      },
    };
  }

  async saveProfile(
    session: ActiveSession,
    incoming: SyncedProfilePayload
  ): Promise<{updatedAt: string}> {
    if (!UUID_RE.test(session.userId)) {
      throw new Error('INVALID_USER_ID');
    }
    const updatedAt = new Date().toISOString();

    const fhemPublic: Record<string, unknown> = {};
    const fhemSecrets: Record<string, string> = {};
    if (incoming.config && typeof incoming.config === 'object' && !Array.isArray(incoming.config)) {
      for (const [k, v] of Object.entries(incoming.config)) {
        if ((FHEM_SECRET_KEYS as readonly string[]).includes(k)) {
          if (typeof v === 'string' && v.length > 0 && v.length <= 2048) {
            fhemSecrets[k] = v;
          }
        } else if (
          typeof v === 'string' ||
          typeof v === 'number' ||
          typeof v === 'boolean'
        ) {
          fhemPublic[k] = typeof v === 'string' ? v.slice(0, 512) : v;
        }
      }
    }

    const aiPublic: Record<string, unknown> = {};
    const aiSecrets: Record<string, string> = {};
    if (incoming.aiConfig && typeof incoming.aiConfig === 'object' && !Array.isArray(incoming.aiConfig)) {
      for (const [k, v] of Object.entries(incoming.aiConfig)) {
        if ((AI_SECRET_KEYS as readonly string[]).includes(k)) {
          if (typeof v === 'string' && v.length > 0 && v.length <= 2048) {
            aiSecrets[k] = v;
          }
        } else if (
          typeof v === 'string' ||
          typeof v === 'number' ||
          typeof v === 'boolean'
        ) {
          aiPublic[k] = typeof v === 'string' ? v.slice(0, 4096) : v;
        }
      }
    }

    const cleanMedia = incoming.customMedia
      ? {
          rooms: sanitizeMediaMap(incoming.customMedia.rooms),
          devices: sanitizeMediaMap(incoming.customMedia.devices),
          floorplan: isSafeImageSrc(incoming.customMedia.floorplan)
            ? incoming.customMedia.floorplan.trim()
            : undefined,
        }
      : null;

    const preferences =
      incoming.preferences && typeof incoming.preferences === 'object' && !Array.isArray(incoming.preferences)
        ? incoming.preferences
        : null;

    this.db.upsertProfile({
      userId: session.userId,
      updatedAt,
      fhemConfigPublicJson: JSON.stringify(fhemPublic),
      fhemSecretsEncryptedJson: Object.keys(fhemSecrets).length
        ? JSON.stringify(encryptWithVaultKey(fhemSecrets, session.vaultKey))
        : null,
      aiConfigPublicJson: Object.keys(aiPublic).length ? JSON.stringify(aiPublic) : null,
      aiSecretsEncryptedJson: Object.keys(aiSecrets).length
        ? JSON.stringify(encryptWithVaultKey(aiSecrets, session.vaultKey))
        : null,
      preferencesJson: preferences ? JSON.stringify(preferences) : null,
      customMediaJson: cleanMedia ? JSON.stringify(cleanMedia) : null,
    });

    return {updatedAt};
  }

  async listUsers(): Promise<PublicUser[]> {
    return this.db.listUsers().map((u) => this.toPublicUser(u));
  }

  async createUser(params: {
    username: string;
    displayName?: string;
    password: string;
    role: UserRole;
  }): Promise<{ok: true; user: PublicUser} | {ok: false; status: number; errorCode: string; message: string}> {
    const cleanUser = params.username.trim();
    const cleanDisplay = (params.displayName || '').trim() || cleanUser;
    const role: UserRole = params.role === 'admin' ? 'admin' : 'user';
    const err = this.validateCredentialsInput(cleanUser, cleanDisplay, params.password);
    if (err) {
      return {ok: false, status: 400, errorCode: 'VALIDATION_ERROR', message: err};
    }

    return this.withLock(async () => {
      if (this.db.countUsers() >= 50) {
        return {
          ok: false,
          status: 400,
          errorCode: 'USER_LIMIT',
          message: 'Maximale Anzahl von 50 Benutzerprofilen erreicht.',
        };
      }
      if (this.db.getUserByUsernameLower(cleanUser.toLowerCase())) {
        return {
          ok: false,
          status: 409,
          errorCode: 'USERNAME_EXISTS',
          message: `Benutzername „${cleanUser}“ ist bereits vergeben.`,
        };
      }

      const passwordSalt = crypto.randomBytes(16).toString('hex');
      const vaultSalt = crypto.randomBytes(16).toString('hex');
      const passwordHash = (await scryptHash(params.password, passwordSalt, 64)).toString('hex');

      const record: DbUserRow = {
        id: crypto.randomUUID(),
        username: cleanUser,
        usernameLower: cleanUser.toLowerCase(),
        displayName: cleanDisplay,
        role,
        passwordSalt,
        passwordHash,
        vaultSalt,
        createdAt: new Date().toISOString(),
        lastLoginAt: null,
      };

      this.db.insertUser(record);
      return {ok: true, user: this.toPublicUser(record)};
    });
  }

  async updateUser(
    targetUserId: string,
    patch: {displayName?: string; role?: UserRole; newPassword?: string}
  ): Promise<{ok: true; user: PublicUser} | {ok: false; status: number; errorCode: string; message: string}> {
    if (!UUID_RE.test(targetUserId)) {
      return {ok: false, status: 400, errorCode: 'INVALID_ID', message: 'Ungültige Benutzer-ID.'};
    }

    return this.withLock(async () => {
      const user = this.db.getUserById(targetUserId);
      if (!user) {
        return {ok: false, status: 404, errorCode: 'NOT_FOUND', message: 'Benutzer nicht gefunden.'};
      }

      const updates: {
        displayName?: string;
        role?: UserRole;
        passwordSalt?: string;
        passwordHash?: string;
        vaultSalt?: string;
      } = {};

      if (patch.role && patch.role !== user.role) {
        if (user.role === 'admin' && patch.role === 'user') {
          if (this.db.countAdmins() <= 1) {
            return {
              ok: false,
              status: 400,
              errorCode: 'LAST_ADMIN',
              message: 'Mindestens ein Administrator-Konto muss erhalten bleiben.',
            };
          }
        }
        updates.role = patch.role === 'admin' ? 'admin' : 'user';
      }

      if (typeof patch.displayName === 'string') {
        const cleanDisplay = patch.displayName.trim();
        if (cleanDisplay.length > 0 && cleanDisplay.length <= 60) {
          updates.displayName = cleanDisplay;
        }
      }

      if (typeof patch.newPassword === 'string' && patch.newPassword.length > 0) {
        if (patch.newPassword.length < 8 || patch.newPassword.length > 128) {
          return {
            ok: false,
            status: 400,
            errorCode: 'VALIDATION_ERROR',
            message: 'Neues Passwort muss zwischen 8 und 128 Zeichen lang sein.',
          };
        }
        const passwordSalt = crypto.randomBytes(16).toString('hex');
        const vaultSalt = crypto.randomBytes(16).toString('hex');
        const passwordHash = (await scryptHash(patch.newPassword, passwordSalt, 64)).toString('hex');
        updates.passwordSalt = passwordSalt;
        updates.vaultSalt = vaultSalt;
        updates.passwordHash = passwordHash;

        // Clear undecryptable encrypted secrets after admin password reset while keeping public preferences intact
        this.db.clearProfileSecrets(user.id, new Date().toISOString());
        this.revokeUserSessions(user.id);
      }

      this.db.updateUserRecord(user.id, updates);
      const updated = this.db.getUserById(user.id) || user;
      return {ok: true, user: this.toPublicUser(updated)};
    });
  }

  async deleteUser(
    targetUserId: string
  ): Promise<{ok: true} | {ok: false; status: number; errorCode: string; message: string}> {
    if (!UUID_RE.test(targetUserId)) {
      return {ok: false, status: 400, errorCode: 'INVALID_ID', message: 'Ungültige Benutzer-ID.'};
    }

    return this.withLock(async () => {
      const target = this.db.getUserById(targetUserId);
      if (!target) {
        return {ok: false, status: 404, errorCode: 'NOT_FOUND', message: 'Benutzer nicht gefunden.'};
      }

      if (target.role === 'admin' && this.db.countAdmins() <= 1) {
        return {
          ok: false,
          status: 400,
          errorCode: 'LAST_ADMIN',
          message: 'Der letzte Administrator kann nicht gelöscht werden.',
        };
      }

      this.revokeUserSessions(targetUserId);
      this.db.deleteUserById(targetUserId);
      return {ok: true};
    });
  }
}
