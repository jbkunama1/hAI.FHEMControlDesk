import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync, type SQLInputValue} from 'node:sqlite';

export interface DbUserRow {
  id: string;
  username: string;
  usernameLower: string;
  displayName: string;
  role: 'admin' | 'user';
  passwordSalt: string;
  passwordHash: string;
  vaultSalt: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface DbSessionRow {
  tokenHash: string;
  userId: string;
  role: 'admin' | 'user';
  wrappedVaultKeyJson: string;
  expiresAt: number;
}

export interface DbProfileRow {
  userId: string;
  updatedAt: string;
  fhemConfigPublicJson: string;
  fhemSecretsEncryptedJson: string | null;
  aiConfigPublicJson: string | null;
  aiSecretsEncryptedJson: string | null;
  preferencesJson: string | null;
  customMediaJson: string | null;
}

export interface DbTelegramActivityRow {
  id: string;
  timestamp: string;
  kind: 'info' | 'command' | 'ai' | 'alert' | 'error';
  chatId: string | null;
  summary: string;
}

export interface AppDbBackupItem {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface AppDbStatusSnapshot {
  engine: 'sqlite';
  sqliteVersion: string;
  journalMode: string;
  filename: string;
  sizeBytes: number;
  walSizeBytes: number;
  counts: {
    users: number;
    sessions: number;
    profiles: number;
    settings: number;
    telegramActivity: number;
  };
  migratedLegacyFiles: string[];
  backups: AppDbBackupItem[];
  lastBackupAt: string | null;
}

const DB_FILENAME = 'fhem-desk.sqlite';
const DB_BACKUPS_DIRNAME = 'db-backups';
const MAX_STORED_BACKUPS = 30;
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SAFE_SQLITE_BACKUP_NAME_RE =
  /^fhem-desk-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}(?:-[a-f0-9]{4,8})?\.sqlite$/;

function safeChmodSync(targetPath: string, mode: number): void {
  try {
    fs.chmodSync(targetPath, mode);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod
  }
}

async function safeChmod(targetPath: string, mode: number): Promise<void> {
  try {
    await fsp.chmod(targetPath, mode);
  } catch {
    // Ignore on filesystems that do not support POSIX chmod
  }
}

function formatTimestampForFilename(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class AppDatabase {
  private readonly dataDir: string;
  private readonly dbPath: string;
  private readonly backupsDir: string;
  private readonly db: DatabaseSync;
  private readonly migratedLegacyFiles: string[] = [];
  private closed = false;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.dbPath = path.resolve(this.dataDir, DB_FILENAME);
    this.backupsDir = path.resolve(this.dataDir, DB_BACKUPS_DIRNAME);

    fs.mkdirSync(this.dataDir, {recursive: true, mode: 0o700});
    fs.mkdirSync(this.backupsDir, {recursive: true, mode: 0o700});
    safeChmodSync(this.dataDir, 0o700);
    safeChmodSync(this.backupsDir, 0o700);

    this.db = new DatabaseSync(this.dbPath);
    safeChmodSync(this.dbPath, 0o600);

    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
    `);

    this.initSchema();
    this.migrateLegacyJsonFilesIfNeeded();
  }

  public getDataDir(): string {
    return this.dataDir;
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        username_lower TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        password_salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        vault_salt TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
        wrapped_vault_key_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS profiles (
        user_id TEXT PRIMARY KEY,
        updated_at TEXT NOT NULL,
        fhem_config_public_json TEXT NOT NULL,
        fhem_secrets_encrypted_json TEXT,
        ai_config_public_json TEXT,
        ai_secrets_encrypted_json TEXT,
        preferences_json TEXT,
        custom_media_json TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS app_kv (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS telegram_activity (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        kind TEXT NOT NULL,
        chat_id TEXT,
        summary TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_telegram_activity_ts ON telegram_activity(timestamp DESC);
    `);
  }

  private migrateLegacyJsonFilesIfNeeded(): void {
    // 1. Migrate legacy users.json, sessions.json, and profiles/<uuid>.json if users table is empty
    const userCountRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as
      | {cnt?: number}
      | undefined;
    const existingUsers = Number(userCountRow?.cnt || 0);

    const legacyUsersPath = path.resolve(this.dataDir, 'users.json');
    if (existingUsers === 0 && fs.existsSync(legacyUsersPath)) {
      try {
        const raw = fs.readFileSync(legacyUsersPath, 'utf8');
        const parsed = JSON.parse(raw) as {users?: Array<Record<string, unknown>>};
        const legacyUsers = Array.isArray(parsed?.users) ? parsed.users : [];
        if (legacyUsers.length > 0) {
          this.db.exec('BEGIN');
          try {
            const insertUser = this.db.prepare(`
              INSERT OR IGNORE INTO users (
                id, username, username_lower, display_name, role,
                password_salt, password_hash, vault_salt, created_at, last_login_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);

            const validUserIds = new Set<string>();
            for (const u of legacyUsers) {
              const id = typeof u.id === 'string' ? u.id : '';
              const username = typeof u.username === 'string' ? u.username : '';
              const usernameLower =
                typeof u.usernameLower === 'string' ? u.usernameLower : username.toLowerCase();
              const displayName = typeof u.displayName === 'string' ? u.displayName : username;
              const role = u.role === 'admin' ? 'admin' : 'user';
              const passwordSalt = typeof u.passwordSalt === 'string' ? u.passwordSalt : '';
              const passwordHash = typeof u.passwordHash === 'string' ? u.passwordHash : '';
              const vaultSalt = typeof u.vaultSalt === 'string' ? u.vaultSalt : '';
              const createdAt =
                typeof u.createdAt === 'string' ? u.createdAt : new Date().toISOString();
              const lastLoginAt = typeof u.lastLoginAt === 'string' ? u.lastLoginAt : null;

              if (!id || !username || !passwordSalt || !passwordHash || !vaultSalt) continue;
              insertUser.run(
                id,
                username,
                usernameLower,
                displayName,
                role,
                passwordSalt,
                passwordHash,
                vaultSalt,
                createdAt,
                lastLoginAt
              );
              validUserIds.add(id);
            }

            // Migrate legacy sessions.json
            const legacySessionsPath = path.resolve(this.dataDir, 'sessions.json');
            if (fs.existsSync(legacySessionsPath)) {
              const rawSess = fs.readFileSync(legacySessionsPath, 'utf8');
              const parsedSess = JSON.parse(rawSess) as {sessions?: Array<Record<string, unknown>>};
              const sessions = Array.isArray(parsedSess?.sessions) ? parsedSess.sessions : [];
              const now = Date.now();
              const insertSess = this.db.prepare(`
                INSERT OR IGNORE INTO sessions (
                  token_hash, user_id, role, wrapped_vault_key_json, expires_at
                ) VALUES (?, ?, ?, ?, ?)
              `);
              for (const s of sessions) {
                const tokenHash = typeof s.tokenHash === 'string' ? s.tokenHash : '';
                const userId = typeof s.userId === 'string' ? s.userId : '';
                const role = s.role === 'admin' ? 'admin' : 'user';
                const expiresAt = typeof s.expiresAt === 'number' ? s.expiresAt : 0;
                if (!tokenHash || !validUserIds.has(userId) || expiresAt <= now || !s.wrappedVaultKey) {
                  continue;
                }
                insertSess.run(tokenHash, userId, role, JSON.stringify(s.wrappedVaultKey), expiresAt);
              }
              this.migratedLegacyFiles.push('sessions.json');
            }

            // Migrate legacy profiles/<uuid>.json
            const legacyProfilesDir = path.resolve(this.dataDir, 'profiles');
            if (fs.existsSync(legacyProfilesDir)) {
              const insertProfile = this.db.prepare(`
                INSERT OR IGNORE INTO profiles (
                  user_id, updated_at, fhem_config_public_json, fhem_secrets_encrypted_json,
                  ai_config_public_json, ai_secrets_encrypted_json, preferences_json, custom_media_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              `);
              const entries = fs.readdirSync(legacyProfilesDir);
              let migratedProfilesCount = 0;
              for (const entry of entries) {
                if (!entry.endsWith('.json')) continue;
                const userId = entry.slice(0, -5);
                if (!UUID_RE.test(userId) || !validUserIds.has(userId)) continue;
                const candidate = path.resolve(legacyProfilesDir, entry);
                if (!candidate.startsWith(legacyProfilesDir + path.sep)) continue;
                try {
                  const profRaw = fs.readFileSync(candidate, 'utf8');
                  const prof = JSON.parse(profRaw) as Record<string, unknown>;
                  insertProfile.run(
                    userId,
                    typeof prof.updatedAt === 'string' ? prof.updatedAt : new Date().toISOString(),
                    JSON.stringify(prof.fhemConfigPublic || {}),
                    prof.fhemSecretsEncrypted ? JSON.stringify(prof.fhemSecretsEncrypted) : null,
                    prof.aiConfigPublic ? JSON.stringify(prof.aiConfigPublic) : null,
                    prof.aiSecretsEncrypted ? JSON.stringify(prof.aiSecretsEncrypted) : null,
                    prof.preferences ? JSON.stringify(prof.preferences) : null,
                    prof.customMedia ? JSON.stringify(prof.customMedia) : null
                  );
                  migratedProfilesCount++;
                } catch {
                  // Skip corrupt legacy profile file
                }
              }
              if (migratedProfilesCount > 0) {
                this.migratedLegacyFiles.push(`profiles/ (${migratedProfilesCount})`);
              }
            }

            this.db.exec('COMMIT');
            this.migratedLegacyFiles.push('users.json');
            console.log(
              `FHEM Control Desk: Bestehende JSON-Daten (${validUserIds.size} Benutzer) automatisch in SQLite (${DB_FILENAME}) migriert.`
            );
          } catch (err) {
            this.db.exec('ROLLBACK');
            console.warn('FHEM Control Desk: Legacy-Benutzermigration fehlgeschlagen:', err);
          }
        }
      } catch (err) {
        console.warn('FHEM Control Desk: Konnte legacy users.json nicht lesen:', err);
      }
    }

    // 2. Migrate legacy telegram.json into app_kv if not yet present in SQLite
    const existingTg = this.getKv('telegram_config');
    const legacyTelegramPath = path.resolve(this.dataDir, 'telegram.json');
    if (!existingTg && fs.existsSync(legacyTelegramPath)) {
      try {
        const raw = fs.readFileSync(legacyTelegramPath, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (parsed && parsed.version === 1) {
          this.setKv('telegram_config', parsed);
          this.migratedLegacyFiles.push('telegram.json');
          console.log(
            `FHEM Control Desk: Bestehende telegram.json automatisch in SQLite (${DB_FILENAME}) migriert.`
          );
        }
      } catch (err) {
        console.warn('FHEM Control Desk: Konnte legacy telegram.json nicht migrieren:', err);
      }
    }
  }

  // -------------------- USERS --------------------

  public countUsers(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as {cnt?: number} | undefined;
    return Number(row?.cnt || 0);
  }

  public countAdmins(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'")
      .get() as {cnt?: number} | undefined;
    return Number(row?.cnt || 0);
  }

  private mapUserRow(row: Record<string, unknown>): DbUserRow {
    return {
      id: String(row.id),
      username: String(row.username),
      usernameLower: String(row.username_lower),
      displayName: String(row.display_name),
      role: row.role === 'admin' ? 'admin' : 'user',
      passwordSalt: String(row.password_salt),
      passwordHash: String(row.password_hash),
      vaultSalt: String(row.vault_salt),
      createdAt: String(row.created_at),
      lastLoginAt: row.last_login_at ? String(row.last_login_at) : null,
    };
  }

  public listUsers(): DbUserRow[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY created_at ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUserRow(r));
  }

  public getUserById(id: string): DbUserRow | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  public getUserByUsernameLower(usernameLower: string): DbUserRow | null {
    const row = this.db
      .prepare('SELECT * FROM users WHERE username_lower = ?')
      .get(usernameLower) as Record<string, unknown> | undefined;
    return row ? this.mapUserRow(row) : null;
  }

  public insertUser(user: DbUserRow): void {
    this.db
      .prepare(
        `INSERT INTO users (
          id, username, username_lower, display_name, role,
          password_salt, password_hash, vault_salt, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        user.id,
        user.username,
        user.usernameLower,
        user.displayName,
        user.role,
        user.passwordSalt,
        user.passwordHash,
        user.vaultSalt,
        user.createdAt,
        user.lastLoginAt
      );
  }

  public updateUserLastLogin(id: string, lastLoginAt: string): void {
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(lastLoginAt, id);
  }

  public updateUserRecord(
    id: string,
    fields: {
      displayName?: string;
      role?: 'admin' | 'user';
      passwordSalt?: string;
      passwordHash?: string;
      vaultSalt?: string;
    }
  ): void {
    const sets: string[] = [];
    const params: SQLInputValue[] = [];
    if (fields.displayName !== undefined) {
      sets.push('display_name = ?');
      params.push(fields.displayName);
    }
    if (fields.role !== undefined) {
      sets.push('role = ?');
      params.push(fields.role);
    }
    if (fields.passwordSalt !== undefined) {
      sets.push('password_salt = ?');
      params.push(fields.passwordSalt);
    }
    if (fields.passwordHash !== undefined) {
      sets.push('password_hash = ?');
      params.push(fields.passwordHash);
    }
    if (fields.vaultSalt !== undefined) {
      sets.push('vault_salt = ?');
      params.push(fields.vaultSalt);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  }

  public deleteUserById(id: string): void {
    // ON DELETE CASCADE automatically deletes associated sessions and profiles
    this.db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  // -------------------- PERSISTENT SESSIONS --------------------

  public getSessionByHash(tokenHash: string): DbSessionRow | null {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      tokenHash: String(row.token_hash),
      userId: String(row.user_id),
      role: row.role === 'admin' ? 'admin' : 'user',
      wrappedVaultKeyJson: String(row.wrapped_vault_key_json),
      expiresAt: Number(row.expires_at),
    };
  }

  public upsertSession(session: DbSessionRow): void {
    const now = Date.now();
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
    this.db
      .prepare(
        `INSERT OR REPLACE INTO sessions (
          token_hash, user_id, role, wrapped_vault_key_json, expires_at
        ) VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        session.tokenHash,
        session.userId,
        session.role,
        session.wrappedVaultKeyJson,
        session.expiresAt
      );
    // Keep at most 200 most recent persistent sessions
    this.db
      .prepare(
        `DELETE FROM sessions WHERE token_hash NOT IN (
          SELECT token_hash FROM sessions ORDER BY expires_at DESC LIMIT 200
        )`
      )
      .run();
  }

  public updateSessionWrappedVaultKey(tokenHash: string, wrappedVaultKeyJson: string): void {
    this.db
      .prepare('UPDATE sessions SET wrapped_vault_key_json = ? WHERE token_hash = ?')
      .run(wrappedVaultKeyJson, tokenHash);
  }

  public deleteSessionByHash(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  public deleteUserSessions(userId: string, keepTokenHash?: string): void {
    if (keepTokenHash) {
      this.db
        .prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?')
        .run(userId, keepTokenHash);
    } else {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
  }

  // -------------------- USER PROFILES --------------------

  public getProfileByUserId(userId: string): DbProfileRow | null {
    const row = this.db
      .prepare('SELECT * FROM profiles WHERE user_id = ?')
      .get(userId) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      userId: String(row.user_id),
      updatedAt: String(row.updated_at),
      fhemConfigPublicJson: String(row.fhem_config_public_json),
      fhemSecretsEncryptedJson: row.fhem_secrets_encrypted_json
        ? String(row.fhem_secrets_encrypted_json)
        : null,
      aiConfigPublicJson: row.ai_config_public_json ? String(row.ai_config_public_json) : null,
      aiSecretsEncryptedJson: row.ai_secrets_encrypted_json
        ? String(row.ai_secrets_encrypted_json)
        : null,
      preferencesJson: row.preferences_json ? String(row.preferences_json) : null,
      customMediaJson: row.custom_media_json ? String(row.custom_media_json) : null,
    };
  }

  public upsertProfile(profile: DbProfileRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO profiles (
          user_id, updated_at, fhem_config_public_json, fhem_secrets_encrypted_json,
          ai_config_public_json, ai_secrets_encrypted_json, preferences_json, custom_media_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        profile.userId,
        profile.updatedAt,
        profile.fhemConfigPublicJson,
        profile.fhemSecretsEncryptedJson,
        profile.aiConfigPublicJson,
        profile.aiSecretsEncryptedJson,
        profile.preferencesJson,
        profile.customMediaJson
      );
  }

  public clearProfileSecrets(userId: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE profiles
         SET fhem_secrets_encrypted_json = NULL,
             ai_secrets_encrypted_json = NULL,
             updated_at = ?
         WHERE user_id = ?`
      )
      .run(updatedAt, userId);
  }

  // -------------------- KEY-VALUE SETTINGS (e.g. TELEGRAM CONFIG) --------------------

  public getKv<T = unknown>(key: string): T | null {
    const row = this.db.prepare('SELECT value_json FROM app_kv WHERE key = ?').get(key) as
      | {value_json?: string}
      | undefined;
    if (!row?.value_json) return null;
    return safeJsonParse<T | null>(row.value_json, null);
  }

  public setKv(key: string, value: unknown): void {
    const updatedAt = new Date().toISOString();
    this.db
      .prepare('INSERT OR REPLACE INTO app_kv (key, value_json, updated_at) VALUES (?, ?, ?)')
      .run(key, JSON.stringify(value), updatedAt);
  }

  // -------------------- TELEGRAM ACTIVITY LOG --------------------

  public listTelegramActivity(limit = 25): DbTelegramActivityRow[] {
    const clamped = Math.min(100, Math.max(1, Math.floor(limit)));
    const rows = this.db
      .prepare('SELECT id, timestamp, kind, chat_id, summary FROM telegram_activity ORDER BY timestamp DESC LIMIT ?')
      .all(clamped) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      timestamp: String(r.timestamp),
      kind: (r.kind as DbTelegramActivityRow['kind']) || 'info',
      chatId: r.chat_id ? String(r.chat_id) : undefined,
      summary: String(r.summary),
    })) as DbTelegramActivityRow[];
  }

  public insertTelegramActivity(item: DbTelegramActivityRow, maxRows = 50): void {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO telegram_activity (id, timestamp, kind, chat_id, summary) VALUES (?, ?, ?, ?, ?)'
      )
      .run(item.id, item.timestamp, item.kind, item.chatId ?? null, item.summary);
    this.db
      .prepare(
        `DELETE FROM telegram_activity WHERE id NOT IN (
          SELECT id FROM telegram_activity ORDER BY timestamp DESC LIMIT ?
        )`
      )
      .run(Math.max(10, maxRows));
  }

  // -------------------- BACKUPS & EXPORTS --------------------

  public isSafeBackupFilename(filename: string): boolean {
    if (!filename || filename.length > 120) return false;
    if (filename.includes('/') || filename.includes('\\') || filename.includes('..')) return false;
    return SAFE_SQLITE_BACKUP_NAME_RE.test(filename);
  }

  private resolveBackupPath(filename: string): string {
    if (!this.isSafeBackupFilename(filename)) {
      throw new Error('INVALID_BACKUP_FILENAME');
    }
    const resolved = path.resolve(this.backupsDir, filename);
    if (!resolved.startsWith(this.backupsDir + path.sep)) {
      throw new Error('INVALID_BACKUP_PATH');
    }
    return resolved;
  }

  public async listBackups(): Promise<AppDbBackupItem[]> {
    await fsp.mkdir(this.backupsDir, {recursive: true, mode: 0o700});
    const entries = await fsp.readdir(this.backupsDir);
    const items: AppDbBackupItem[] = [];
    for (const entry of entries) {
      if (!this.isSafeBackupFilename(entry)) continue;
      const fullPath = path.resolve(this.backupsDir, entry);
      if (!fullPath.startsWith(this.backupsDir + path.sep)) continue;
      try {
        const stat = await fsp.stat(fullPath);
        if (!stat.isFile()) continue;
        items.push({
          filename: entry,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        });
      } catch {
        // Skip disappearing file
      }
    }
    items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return items;
  }

  public async createBackup(): Promise<AppDbBackupItem> {
    await fsp.mkdir(this.backupsDir, {recursive: true, mode: 0o700});
    const now = new Date();
    const suffix = crypto.randomBytes(3).toString('hex');
    const filename = `fhem-desk-${formatTimestampForFilename(now)}-${suffix}.sqlite`;
    const destPath = this.resolveBackupPath(filename);

    // VACUUM INTO creates a transactionally consistent, compacted single-file SQLite snapshot (WAL flushed)
    this.db.prepare('VACUUM INTO ?').run(destPath);
    await safeChmod(destPath, 0o600);

    const stat = await fsp.stat(destPath);
    const created: AppDbBackupItem = {
      filename,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    };

    // Prune oldest backups beyond MAX_STORED_BACKUPS
    const all = await this.listBackups();
    if (all.length > MAX_STORED_BACKUPS) {
      const toRemove = all.slice(MAX_STORED_BACKUPS);
      for (const old of toRemove) {
        try {
          const oldPath = this.resolveBackupPath(old.filename);
          await fsp.unlink(oldPath);
        } catch {
          // ignore
        }
      }
    }

    return created;
  }

  public async readBackupBuffer(filename: string): Promise<Buffer | null> {
    const fullPath = this.resolveBackupPath(filename);
    try {
      const stat = await fsp.stat(fullPath);
      if (!stat.isFile()) return null;
      return await fsp.readFile(fullPath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  public async deleteBackup(filename: string): Promise<boolean> {
    const fullPath = this.resolveBackupPath(filename);
    try {
      await fsp.unlink(fullPath);
      return true;
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw err;
    }
  }

  public async exportLiveSqliteBuffer(): Promise<{filename: string; buffer: Buffer}> {
    await fsp.mkdir(this.backupsDir, {recursive: true, mode: 0o700});
    const tempName = `.export-${crypto.randomBytes(8).toString('hex')}.sqlite.tmp`;
    const tempPath = path.resolve(this.backupsDir, tempName);
    if (!tempPath.startsWith(this.backupsDir + path.sep)) {
      throw new Error('INVALID_EXPORT_PATH');
    }

    try {
      this.db.prepare('VACUUM INTO ?').run(tempPath);
      await safeChmod(tempPath, 0o600);
      const buffer = await fsp.readFile(tempPath);
      const stamp = formatTimestampForFilename(new Date());
      return {
        filename: `fhem-desk-export-${stamp}.sqlite`,
        buffer,
      };
    } finally {
      await fsp.unlink(tempPath).catch(() => undefined);
    }
  }

  /**
   * Produces a sanitized, secret-free JSON export of the database structure and public metadata.
   * Never includes password hashes, salts, wrapped session keys, or encrypted/decrypted API tokens.
   */
  public exportSafeJsonSnapshot(): {filename: string; payload: Record<string, unknown>} {
    const users = this.listUsers().map((u) => ({
      id: u.id,
      username: u.username,
      displayName: u.displayName,
      role: u.role,
      createdAt: u.createdAt,
      lastLoginAt: u.lastLoginAt,
    }));

    const profileRows = this.db
      .prepare(
        `SELECT user_id, updated_at, fhem_config_public_json, ai_config_public_json,
                preferences_json, custom_media_json,
                (fhem_secrets_encrypted_json IS NOT NULL) AS has_fhem_secrets,
                (ai_secrets_encrypted_json IS NOT NULL) AS has_ai_secrets
         FROM profiles`
      )
      .all() as Array<Record<string, unknown>>;

    const profiles = profileRows.map((p) => ({
      userId: String(p.user_id),
      updatedAt: String(p.updated_at),
      fhemConfigPublic: safeJsonParse<Record<string, unknown>>(
        String(p.fhem_config_public_json || '{}'),
        {}
      ),
      aiConfigPublic: p.ai_config_public_json
        ? safeJsonParse<Record<string, unknown> | null>(String(p.ai_config_public_json), null)
        : null,
      preferences: p.preferences_json
        ? safeJsonParse<Record<string, unknown> | null>(String(p.preferences_json), null)
        : null,
      customMediaCount: (() => {
        const media = p.custom_media_json
          ? safeJsonParse<{rooms?: Record<string, string>; devices?: Record<string, string>; floorplan?: string} | null>(
              String(p.custom_media_json),
              null
            )
          : null;
        return {
          rooms: media?.rooms ? Object.keys(media.rooms).length : 0,
          devices: media?.devices ? Object.keys(media.devices).length : 0,
          hasFloorplan: Boolean(media?.floorplan),
        };
      })(),
      hasEncryptedFhemSecrets: Boolean(p.has_fhem_secrets),
      hasEncryptedAiSecrets: Boolean(p.has_ai_secrets),
    }));

    const rawTelegram = this.getKv<Record<string, unknown>>('telegram_config');
    const telegramSanitized = rawTelegram
      ? {
          enabled: rawTelegram.enabled,
          allowedChatIds: rawTelegram.allowedChatIds,
          notifyBackups: rawTelegram.notifyBackups,
          notifyServerEvents: rawTelegram.notifyServerEvents,
          notifyConnection: rawTelegram.notifyConnection,
          commandPermissions: rawTelegram.commandPermissions,
          aiBaseUrl: rawTelegram.aiBaseUrl,
          aiModel: rawTelegram.aiModel,
          hasEncryptedBotToken: Boolean(rawTelegram.encryptedBotToken),
          hasEncryptedAiApiKey: Boolean(rawTelegram.encryptedAiApiKey),
          updatedAt: rawTelegram.updatedAt,
        }
      : null;

    const activity = this.listTelegramActivity(50);
    const stamp = formatTimestampForFilename(new Date());

    return {
      filename: `fhem-desk-export-${stamp}.json`,
      payload: {
        exportFormat: 'fhem-control-desk-safe-json-v1',
        exportedAt: new Date().toISOString(),
        note: 'Dieser Struktur-Export enthält bewusst keine Passwort-Hashes, Sitzungsschlüssel oder API-Tokens. Für ein vollständiges Backup inkl. verschlüsselter Tresore nutze den SQLite-Export (.sqlite).',
        users,
        profiles,
        telegramConfig: telegramSanitized,
        telegramActivity: activity,
      },
    };
  }

  public async getStatus(): Promise<AppDbStatusSnapshot> {
    const verRow = this.db.prepare('SELECT sqlite_version() AS v').get() as {v?: string} | undefined;
    const modeRow = this.db.prepare('PRAGMA journal_mode').get() as
      | {journal_mode?: string}
      | undefined;

    const countTable = (table: 'users' | 'sessions' | 'profiles' | 'app_kv' | 'telegram_activity') => {
      const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as
        | {cnt?: number}
        | undefined;
      return Number(row?.cnt || 0);
    };

    let sizeBytes = 0;
    let walSizeBytes = 0;
    try {
      sizeBytes = (await fsp.stat(this.dbPath)).size;
    } catch {
      sizeBytes = 0;
    }
    try {
      walSizeBytes = (await fsp.stat(`${this.dbPath}-wal`)).size;
    } catch {
      walSizeBytes = 0;
    }

    const backups = await this.listBackups();

    return {
      engine: 'sqlite',
      sqliteVersion: String(verRow?.v || '3.x'),
      journalMode: String(modeRow?.journal_mode || 'wal').toUpperCase(),
      filename: DB_FILENAME,
      sizeBytes,
      walSizeBytes,
      counts: {
        users: countTable('users'),
        sessions: countTable('sessions'),
        profiles: countTable('profiles'),
        settings: countTable('app_kv'),
        telegramActivity: countTable('telegram_activity'),
      },
      migratedLegacyFiles: [...this.migratedLegacyFiles],
      backups,
      lastBackupAt: backups.length > 0 ? backups[0].createdAt : null,
    };
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch {
      // ignore close errors during shutdown
    }
  }
}
