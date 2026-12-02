import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {AppDatabase} from './database.ts';
import type {
  TelegramCommandPermissionRule,
  TelegramCommandPermissions,
  TelegramSlashCommandId,
  UserAccount,
} from '../src/types/fhem';

export type TelegramActivityKind = 'info' | 'command' | 'ai' | 'alert' | 'error';

export const TELEGRAM_SLASH_COMMAND_IDS: readonly TelegramSlashCommandId[] = [
  'status',
  'devices',
  'fhem',
  'save',
  'backup',
  'backups',
  'restart',
  'shutdown',
  'users',
  'clear',
] as const;

const TELEGRAM_SLASH_COMMAND_META: Record<
  TelegramSlashCommandId,
  {syntax: string; menuDesc: string; helpDesc: string}
> = {
  status: {
    syntax: '/status',
    menuDesc: 'FHEM- & Server-Status anzeigen',
    helpDesc: 'FHEM-Status, Geräte & Serverwerte',
  },
  devices: {
    syntax: '/devices [filter]',
    menuDesc: 'Geräte suchen & Status prüfen',
    helpDesc: 'Geräte nach Name oder Raum anzeigen',
  },
  fhem: {
    syntax: '/fhem &lt;befehl&gt;',
    menuDesc: 'FHEM-Befehl direkt ausführen',
    helpDesc: 'FHEM-Befehl direkt ausführen',
  },
  save: {
    syntax: '/save',
    menuDesc: 'fhem.cfg speichern',
    helpDesc: '<code>fhem.cfg</code> speichern',
  },
  backup: {
    syntax: '/backup',
    menuDesc: 'Neues FHEM-Backup starten',
    helpDesc: 'Neues FHEM-Backup anfordern',
  },
  backups: {
    syntax: '/backups',
    menuDesc: 'Letzte Server-Backups auflisten',
    helpDesc: 'Letzte Backups vom Server auflisten',
  },
  restart: {
    syntax: '/restart',
    menuDesc: 'FHEM kontrolliert neu starten',
    helpDesc: 'FHEM neu starten (mit Bestätigung)',
  },
  shutdown: {
    syntax: '/shutdown',
    menuDesc: 'FHEM herunterfahren',
    helpDesc: 'FHEM herunterfahren (mit Bestätigung)',
  },
  users: {
    syntax: '/users',
    menuDesc: 'App-Benutzer & Rollen anzeigen',
    helpDesc: 'App-Benutzer & Rollen anzeigen',
  },
  clear: {
    syntax: '/clear',
    menuDesc: 'KI-Chat-Verlauf zurücksetzen',
    helpDesc: 'KI-Chat-Verlauf zurücksetzen',
  },
};

export interface TelegramActivityItem {
  id: string;
  timestamp: string;
  kind: TelegramActivityKind;
  chatId?: string;
  summary: string;
}

export interface TelegramConfigPublic {
  enabled: boolean;
  hasBotToken: boolean;
  botTokenSource: 'saved' | 'env' | 'none';
  allowedChatIds: string[];
  allowedChatIdsSource: 'saved' | 'env' | 'none';
  notifyBackups: boolean;
  notifyServerEvents: boolean;
  notifyConnection: boolean;
  commandPermissions: TelegramCommandPermissions;
  aiBaseUrl: string;
  aiModel: string;
  hasAiApiKey: boolean;
  aiSource: 'saved' | 'env' | 'none';
  envDefaults: {
    enabled: boolean;
    hasBotToken: boolean;
    allowedChatIdsCount: number;
    hasAiConfig: boolean;
  };
  updatedAt: string | null;
}

export interface TelegramStatusSnapshot {
  running: boolean;
  state: 'running' | 'stopped' | 'error';
  botUsername: string | null;
  botFirstName: string | null;
  lastError: string | null;
  lastPollAt: string | null;
  fhemReady: boolean;
  fhemTargetDisplay: string | null;
  aiReady: boolean;
  aiModelEffective: string | null;
  pendingConfirmations: number;
  config: TelegramConfigPublic;
  activity: TelegramActivityItem[];
}

export interface TelegramConfigUpdateInput {
  enabled?: boolean;
  botToken?: string;
  clearSavedBotToken?: boolean;
  allowedChatIds?: string[];
  notifyBackups?: boolean;
  notifyServerEvents?: boolean;
  notifyConnection?: boolean;
  commandPermissions?: Partial<
    Record<TelegramSlashCommandId, Partial<TelegramCommandPermissionRule>>
  >;
  aiBaseUrl?: string;
  aiModel?: string;
  aiApiKey?: string;
  clearSavedAiApiKey?: boolean;
}

interface EncryptedSecretBlob {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredTelegramConfigFile {
  version: 1;
  enabled?: boolean;
  allowedChatIds?: string[];
  notifyBackups?: boolean;
  notifyServerEvents?: boolean;
  notifyConnection?: boolean;
  commandPermissions?: TelegramCommandPermissions;
  aiBaseUrl?: string;
  aiModel?: string;
  encryptedBotToken?: EncryptedSecretBlob | null;
  encryptedAiApiKey?: EncryptedSecretBlob | null;
  updatedAt: string;
}

interface EffectiveTelegramConfig {
  enabled: boolean;
  botToken: string;
  botTokenSource: 'saved' | 'env' | 'none';
  allowedChatIds: string[];
  allowedChatIdsSource: 'saved' | 'env' | 'none';
  notifyBackups: boolean;
  notifyServerEvents: boolean;
  notifyConnection: boolean;
  commandPermissions: TelegramCommandPermissions;
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey: string;
  aiSource: 'saved' | 'env' | 'none';
  updatedAt: string | null;
}

interface PendingConfirmation {
  id: string;
  chatId: string;
  command: string;
  description: string;
  createdAt: number;
  expiresAt: number;
}

interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface ServerFhemExecutionResult {
  ok: boolean;
  statusCode?: number;
  latencyMs: number;
  data: string;
  errorCode?: string;
  message?: string;
}

export interface ServerAiChatResult {
  ok: boolean;
  content?: string;
  model?: string;
  latencyMs?: number;
  errorCode?: string;
  message?: string;
}

export interface TelegramBotDependencies {
  dataDir: string;
  db: AppDatabase;
  hasFhemUpstream: () => boolean;
  getFhemDisplayTarget: () => string | null;
  executeFhem: (cmd: string, timeoutMs?: number) => Promise<ServerFhemExecutionResult>;
  executeAiChat: (params: {
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    messages: Array<{role: 'system' | 'user' | 'assistant'; content: string}>;
    temperature?: number;
    timeoutMs?: number;
  }) => Promise<ServerAiChatResult>;
  listUsers: () => Promise<UserAccount[]>;
}

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: {id: number; type: string; username?: string; first_name?: string};
    from?: {id: number; username?: string; first_name?: string};
    text?: string;
  };
  callback_query?: {
    id: string;
    from: {id: number; username?: string; first_name?: string};
    message?: {
      message_id: number;
      chat: {id: number; type: string};
      text?: string;
    };
    data?: string;
  };
}

const BOT_TOKEN_REGEX = /^\d{5,16}:[A-Za-z0-9_-]{20,128}$/;
const CHAT_ID_REGEX = /^-?\d{1,20}$/;
const CONFIRM_TTL_MS = 5 * 60_000;
const MAX_PENDING_CONFIRMATIONS = 100;
const MAX_ACTIVITY_ENTRIES = 25;
const MAX_CHAT_HISTORY_MESSAGES = 16; // 8 user+assistant turns
const HEALTH_POLL_INTERVAL_MS = 60_000;
const MAX_TELEGRAM_MESSAGE_LEN = 3900;

const FHEM_LIST_BACKUPS_CMD =
  '{ my $d = AttrVal("global","backupdir","./backup"); opendir(my $dh,$d) or return "ERR_DIR:$d:$!"; my @f = sort { (stat("$d/$b"))[9] <=> (stat("$d/$a"))[9] } grep { /\\.(tar\\.gz|tgz|tar|zip|gz)$/i && -f "$d/$_" } readdir($dh); closedir($dh); return "DIR:$d\\n" . join("\\n", map { my @s = stat("$d/$_"); join("|", $_, $s[7]||0, $s[9]||0) } splice(@f, 0, 20)); }';

function parseBoolEnv(name: string, defaultValue: boolean): boolean {
  const raw = (process.env[name] || '').trim().toLowerCase();
  if (!raw) return defaultValue;
  if (raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on') return true;
  if (raw === 'false' || raw === '0' || raw === 'no' || raw === 'off') return false;
  return defaultValue;
}

function parseChatIdsList(input: string | string[] | undefined): string[] {
  const rawItems = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(/[\s,;]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawItems) {
    const clean = String(item || '').trim();
    if (!clean || !CHAT_ID_REGEX.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= 25) break;
  }
  return out;
}

function createDefaultCommandPermissions(): TelegramCommandPermissions {
  const result = {} as TelegramCommandPermissions;
  for (const id of TELEGRAM_SLASH_COMMAND_IDS) {
    result[id] = {enabled: true, scope: 'all', allowedChatIds: []};
  }
  return result;
}

function sanitizeCommandPermissions(
  raw: unknown,
  fallback?: TelegramCommandPermissions
): TelegramCommandPermissions {
  const base = fallback ? {...fallback} : createDefaultCommandPermissions();
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result = {} as TelegramCommandPermissions;
  for (const id of TELEGRAM_SLASH_COMMAND_IDS) {
    const prevRule = base[id] || {enabled: true, scope: 'all' as const, allowedChatIds: []};
    const entry = obj[id];
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const enabled = typeof rec.enabled === 'boolean' ? rec.enabled : prevRule.enabled;
      const scope: 'all' | 'specific' =
        rec.scope === 'specific' ? 'specific' : rec.scope === 'all' ? 'all' : prevRule.scope;
      const allowedChatIds = Array.isArray(rec.allowedChatIds)
        ? parseChatIdsList(rec.allowedChatIds as string[])
        : prevRule.allowedChatIds;
      result[id] = {enabled, scope, allowedChatIds};
    } else {
      result[id] = {
        enabled: prevRule.enabled,
        scope: prevRule.scope,
        allowedChatIds: [...prevRule.allowedChatIds],
      };
    }
  }
  return result;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatBytesDe(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '–';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2).replace('.', ',')} MB`;
  return `${(mb / 1024).toFixed(2).replace('.', ',')} GB`;
}

function splitTelegramChunks(text: string, limit = MAX_TELEGRAM_MESSAGE_LEN): string[] {
  if (text.length <= limit) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > limit) {
    let splitAt = remaining.lastIndexOf('\n', limit);
    if (splitAt < Math.floor(limit * 0.4)) {
      splitAt = limit;
    }
    chunks.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function isCriticalFhemCommand(rawCmd: string): boolean {
  const cmd = rawCmd.trim();
  if (!cmd) return false;
  // Split chained FHEM commands by `;` (outside quotes as best-effort) and inspect every segment
  const segments = cmd
    .split(/;+/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (
      /^delete(\s|$)/.test(lower) ||
      /^deletereading(\s|$)/.test(lower) ||
      /^deleteattr(\s|$)/.test(lower) ||
      /^shutdown(\s|$)/.test(lower) ||
      /^rereadcfg(\s|$)/.test(lower) ||
      /^update(\s|$)/.test(lower) ||
      /^restore(\s|$)/.test(lower) ||
      /^cmdalias(\s|$)/.test(lower) ||
      /^reload(\s|$)/.test(lower) ||
      /^fhemweb(\s|$)/.test(lower) ||
      seg.startsWith('{') ||
      seg.startsWith('"')
    ) {
      return true;
    }
  }
  return false;
}

function extractFhemCommandsFromAiReply(reply: string): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const codeBlockRegex = /```(?:fhem|bash|sh|text)?\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = codeBlockRegex.exec(reply)) !== null) {
    const lines = match[1]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#') && !l.startsWith('//'));
    for (const line of lines) {
      if (
        /^(set|get|list|attr|define|defmod|delete|deleteattr|deletereading|rename|save|backup|shutdown|version|uptime|jsonlist2|trigger|setreading)\b/i.test(
          line
        )
      ) {
        if (!seen.has(line)) {
          seen.add(line);
          results.push(line);
        }
      }
    }
  }
  return results.slice(0, 8);
}

function stripFhemCodeBlocks(reply: string): string {
  return reply.replace(/```(?:fhem|bash|sh|text)?\s*\n[\s\S]*?```/gi, '').trim();
}

export class TelegramBotService {
  private readonly deps: TelegramBotDependencies;
  private readonly keyPath: string;

  private masterKey: Buffer | null = null;
  private storedConfig: StoredTelegramConfigFile | null = null;
  private loaded = false;

  private running = false;
  private state: 'running' | 'stopped' | 'error' = 'stopped';
  private botUsername: string | null = null;
  private botFirstName: string | null = null;
  private lastError: string | null = null;
  private lastPollAt: string | null = null;
  private lastUpdateId = 0;

  private pollAbort: AbortController | null = null;
  private pollLoopPromise: Promise<void> | null = null;
  private healthTimer: ReturnType<typeof setInterval> | null = null;
  private consecutiveHealthFailures = 0;
  private fhemKnownOffline = false;

  private readonly pendingConfirmations = new Map<string, PendingConfirmation>();
  private readonly chatHistories = new Map<string, ChatTurn[]>();
  private readonly activity: TelegramActivityItem[] = [];

  constructor(deps: TelegramBotDependencies) {
    this.deps = deps;
    this.keyPath = path.join(deps.dataDir, '.telegram.key');
  }

  private async ensureInitialized(): Promise<void> {
    if (this.loaded) return;
    await fs.mkdir(this.deps.dataDir, {recursive: true, mode: 0o700});
    this.masterKey = await this.loadOrCreateMasterKey();
    const saved = this.deps.db.getKv<StoredTelegramConfigFile>('telegram_config');
    if (saved && saved.version === 1) {
      this.storedConfig = saved;
    } else {
      this.storedConfig = null;
    }
    try {
      const persistedActivity = this.deps.db.listTelegramActivity(MAX_ACTIVITY_ENTRIES);
      this.activity.length = 0;
      for (const item of persistedActivity) {
        this.activity.push({
          id: item.id,
          timestamp: item.timestamp,
          kind: item.kind,
          chatId: item.chatId ?? undefined,
          summary: item.summary,
        });
      }
    } catch {
      // non-fatal
    }
    this.loaded = true;
  }

  private async loadOrCreateMasterKey(): Promise<Buffer> {
    const envSecret = (process.env.TELEGRAM_STORE_KEY || '').trim();
    if (envSecret) {
      return crypto.createHash('sha256').update(`fhem-telegram-key:v1:${envSecret}`, 'utf8').digest();
    }
    try {
      const hex = (await fs.readFile(this.keyPath, 'utf8')).trim();
      if (/^[0-9a-f]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    } catch {
      // create fresh random key below
    }
    const key = crypto.randomBytes(32);
    const tmp = `${this.keyPath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    await fs.writeFile(tmp, key.toString('hex'), {mode: 0o600});
    await fs.rename(tmp, this.keyPath);
    try {
      await fs.chmod(this.keyPath, 0o600);
    } catch {
      // ignore chmod failures on non-POSIX filesystems
    }
    return key;
  }

  private encryptSecret(plaintext: string): EncryptedSecretBlob {
    if (!this.masterKey) {
      throw new Error('Telegram encryption key not initialized');
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.masterKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: encrypted.toString('base64'),
    };
  }

  private decryptSecret(blob: EncryptedSecretBlob | null | undefined): string {
    if (!blob || !this.masterKey) return '';
    try {
      const iv = Buffer.from(blob.iv, 'base64');
      const tag = Buffer.from(blob.tag, 'base64');
      const ciphertext = Buffer.from(blob.ciphertext, 'base64');
      const decipher = crypto.createDecipheriv('aes-256-gcm', this.masterKey, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
      return '';
    }
  }

  private async persistStoredConfig(next: StoredTelegramConfigFile): Promise<void> {
    this.deps.db.setKv('telegram_config', next);
    this.storedConfig = next;
  }

  private getEnvDefaults() {
    const envBotToken = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const envChatIds = parseChatIdsList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
    const envEnabled = parseBoolEnv('TELEGRAM_ENABLED', Boolean(envBotToken && envChatIds.length > 0));
    const envNotifyBackups = parseBoolEnv('TELEGRAM_NOTIFY_BACKUPS', true);
    const envNotifyServerEvents = parseBoolEnv('TELEGRAM_NOTIFY_SERVER_EVENTS', true);
    const envNotifyConnection = parseBoolEnv('TELEGRAM_NOTIFY_CONNECTION', true);
    const envAiBaseUrl = (process.env.AI_BASE_URL || '').trim();
    const envAiApiKey = (process.env.AI_API_KEY || '').trim();
    const envAiModel = (process.env.AI_MODEL || '').trim();
    return {
      envBotToken,
      envChatIds,
      envEnabled,
      envNotifyBackups,
      envNotifyServerEvents,
      envNotifyConnection,
      envAiBaseUrl,
      envAiApiKey,
      envAiModel,
    };
  }

  private resolveEffectiveConfig(): EffectiveTelegramConfig {
    const env = this.getEnvDefaults();
    const saved = this.storedConfig;

    const savedToken = this.decryptSecret(saved?.encryptedBotToken);
    const botToken = savedToken || env.envBotToken;
    const botTokenSource: 'saved' | 'env' | 'none' = savedToken
      ? 'saved'
      : env.envBotToken
        ? 'env'
        : 'none';

    const hasSavedChatIds = Array.isArray(saved?.allowedChatIds);
    const allowedChatIds = hasSavedChatIds
      ? parseChatIdsList(saved!.allowedChatIds)
      : env.envChatIds;
    const allowedChatIdsSource: 'saved' | 'env' | 'none' = hasSavedChatIds
      ? allowedChatIds.length > 0
        ? 'saved'
        : 'none'
      : env.envChatIds.length > 0
        ? 'env'
        : 'none';

    const savedAiKey = this.decryptSecret(saved?.encryptedAiApiKey);
    const savedAiBase = (saved?.aiBaseUrl || '').trim();
    const savedAiModel = (saved?.aiModel || '').trim();
    const hasSavedAi = Boolean(savedAiBase || savedAiModel || savedAiKey);
    const aiBaseUrl = savedAiBase || env.envAiBaseUrl;
    const aiModel = savedAiModel || env.envAiModel;
    const aiApiKey = savedAiKey || env.envAiApiKey;
    const aiSource: 'saved' | 'env' | 'none' = hasSavedAi
      ? 'saved'
      : env.envAiBaseUrl && env.envAiModel
        ? 'env'
        : 'none';

    return {
      enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : env.envEnabled,
      botToken,
      botTokenSource,
      allowedChatIds,
      allowedChatIdsSource,
      notifyBackups:
        typeof saved?.notifyBackups === 'boolean' ? saved.notifyBackups : env.envNotifyBackups,
      notifyServerEvents:
        typeof saved?.notifyServerEvents === 'boolean'
          ? saved.notifyServerEvents
          : env.envNotifyServerEvents,
      notifyConnection:
        typeof saved?.notifyConnection === 'boolean'
          ? saved.notifyConnection
          : env.envNotifyConnection,
      commandPermissions: sanitizeCommandPermissions(saved?.commandPermissions),
      aiBaseUrl,
      aiModel,
      aiApiKey,
      aiSource,
      updatedAt: saved?.updatedAt || null,
    };
  }

  private pushActivity(kind: TelegramActivityKind, summary: string, chatId?: string): void {
    const clean = summary.replace(/[\r\n]+/g, ' ').slice(0, 220);
    const entry: TelegramActivityItem = {
      id: crypto.randomBytes(6).toString('hex'),
      timestamp: new Date().toISOString(),
      kind,
      chatId,
      summary: clean,
    };
    this.activity.unshift(entry);
    if (this.activity.length > MAX_ACTIVITY_ENTRIES) {
      this.activity.length = MAX_ACTIVITY_ENTRIES;
    }
    try {
      this.deps.db.insertTelegramActivity(
        {
          id: entry.id,
          timestamp: entry.timestamp,
          kind: entry.kind,
          chatId: entry.chatId ?? null,
          summary: entry.summary,
        },
        50
      );
    } catch {
      // non-fatal
    }
  }

  public async bootstrap(): Promise<void> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (cfg.enabled && cfg.botToken) {
      await this.start();
    }
  }

  public async getStatus(): Promise<TelegramStatusSnapshot> {
    await this.ensureInitialized();
    const env = this.getEnvDefaults();
    const eff = this.resolveEffectiveConfig();
    this.pruneExpiredConfirmations();

    return {
      running: this.running,
      state: this.state,
      botUsername: this.botUsername,
      botFirstName: this.botFirstName,
      lastError: this.lastError,
      lastPollAt: this.lastPollAt,
      fhemReady: this.deps.hasFhemUpstream(),
      fhemTargetDisplay: this.deps.getFhemDisplayTarget(),
      aiReady: Boolean(eff.aiBaseUrl && eff.aiModel),
      aiModelEffective: eff.aiModel || null,
      pendingConfirmations: this.pendingConfirmations.size,
      config: {
        enabled: eff.enabled,
        hasBotToken: Boolean(eff.botToken),
        botTokenSource: eff.botTokenSource,
        allowedChatIds: eff.allowedChatIds,
        allowedChatIdsSource: eff.allowedChatIdsSource,
        notifyBackups: eff.notifyBackups,
        notifyServerEvents: eff.notifyServerEvents,
        notifyConnection: eff.notifyConnection,
        commandPermissions: eff.commandPermissions,
        aiBaseUrl: this.storedConfig?.aiBaseUrl ?? '',
        aiModel: this.storedConfig?.aiModel ?? '',
        hasAiApiKey: Boolean(eff.aiApiKey),
        aiSource: eff.aiSource,
        envDefaults: {
          enabled: env.envEnabled,
          hasBotToken: Boolean(env.envBotToken),
          allowedChatIdsCount: env.envChatIds.length,
          hasAiConfig: Boolean(env.envAiBaseUrl && env.envAiModel),
        },
        updatedAt: eff.updatedAt,
      },
      activity: [...this.activity],
    };
  }

  public async updateConfig(
    input: TelegramConfigUpdateInput
  ): Promise<{ok: true; status: TelegramStatusSnapshot} | {ok: false; status: number; message: string}> {
    await this.ensureInitialized();

    if (typeof input.botToken === 'string' && input.botToken.trim()) {
      const candidate = input.botToken.trim();
      if (!BOT_TOKEN_REGEX.test(candidate)) {
        return {
          ok: false,
          status: 400,
          message:
            'Ungültiges Telegram Bot-Token-Format. Erwartet wird das Format vom @BotFather (z. B. 123456789:AAH...).',
        };
      }
    }

    if (typeof input.aiBaseUrl === 'string' && input.aiBaseUrl.trim()) {
      try {
        const parsed = new URL(input.aiBaseUrl.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return {
            ok: false,
            status: 400,
            message: 'Die KI-Basis-URL muss mit http:// oder https:// beginnen.',
          };
        }
      } catch {
        return {
          ok: false,
          status: 400,
          message: 'Ungültige KI-Basis-URL.',
        };
      }
    }

    const prev = this.storedConfig;
    const next: StoredTelegramConfigFile = {
      version: 1,
      enabled: typeof input.enabled === 'boolean' ? input.enabled : prev?.enabled,
      allowedChatIds: Array.isArray(input.allowedChatIds)
        ? parseChatIdsList(input.allowedChatIds)
        : prev?.allowedChatIds,
      notifyBackups:
        typeof input.notifyBackups === 'boolean' ? input.notifyBackups : prev?.notifyBackups,
      notifyServerEvents:
        typeof input.notifyServerEvents === 'boolean'
          ? input.notifyServerEvents
          : prev?.notifyServerEvents,
      notifyConnection:
        typeof input.notifyConnection === 'boolean'
          ? input.notifyConnection
          : prev?.notifyConnection,
      commandPermissions:
        input.commandPermissions !== undefined
          ? sanitizeCommandPermissions(input.commandPermissions, prev?.commandPermissions)
          : prev?.commandPermissions,
      aiBaseUrl:
        typeof input.aiBaseUrl === 'string' ? input.aiBaseUrl.trim() : prev?.aiBaseUrl,
      aiModel: typeof input.aiModel === 'string' ? input.aiModel.trim() : prev?.aiModel,
      encryptedBotToken: prev?.encryptedBotToken ?? null,
      encryptedAiApiKey: prev?.encryptedAiApiKey ?? null,
      updatedAt: new Date().toISOString(),
    };

    if (input.clearSavedBotToken) {
      next.encryptedBotToken = null;
    } else if (typeof input.botToken === 'string' && input.botToken.trim()) {
      next.encryptedBotToken = this.encryptSecret(input.botToken.trim());
    }

    if (input.clearSavedAiApiKey) {
      next.encryptedAiApiKey = null;
    } else if (typeof input.aiApiKey === 'string' && input.aiApiKey.trim()) {
      next.encryptedAiApiKey = this.encryptSecret(input.aiApiKey.trim());
    }

    const tokenChanged = Boolean(
      input.clearSavedBotToken || (typeof input.botToken === 'string' && input.botToken.trim())
    );
    const enabledExplicitlyChanged = typeof input.enabled === 'boolean';

    await this.persistStoredConfig(next);
    this.pushActivity(
      'info',
      input.commandPermissions !== undefined && !tokenChanged && !enabledExplicitlyChanged
        ? 'Telegram-Befehlsberechtigungen durch Administrator aktualisiert.'
        : 'Telegram-Konfiguration durch Administrator aktualisiert.'
    );

    const eff = this.resolveEffectiveConfig();
    if (!tokenChanged && this.running && eff.enabled && eff.botToken) {
      // Keep Long-Polling alive seamlessly and refresh Telegram's command menu immediately
      void this.registerBotCommands(eff.botToken, eff.commandPermissions);
    } else {
      await this.stop();
      if (eff.enabled) {
        if (!eff.botToken) {
          this.state = 'error';
          this.lastError = 'Bot aktiviert, aber kein Telegram Bot-Token konfiguriert.';
        } else {
          await this.start();
        }
      }
    }

    return {ok: true, status: await this.getStatus()};
  }

  public async toggleEnabled(
    enabled: boolean
  ): Promise<{ok: true; status: TelegramStatusSnapshot} | {ok: false; status: number; message: string}> {
    return this.updateConfig({enabled});
  }

  public async start(): Promise<void> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (!cfg.enabled) {
      await this.stop();
      return;
    }
    if (!cfg.botToken || !BOT_TOKEN_REGEX.test(cfg.botToken)) {
      this.running = false;
      this.state = 'error';
      this.lastError = 'Kein gültiges Telegram Bot-Token konfiguriert.';
      return;
    }

    if (this.running) {
      return;
    }

    this.lastError = null;
    const me = await this.callTelegramApi<{id: number; username?: string; first_name?: string}>(
      cfg.botToken,
      'getMe',
      undefined,
      undefined,
      10_000
    );

    if (!me.ok || !me.result) {
      this.running = false;
      this.state = 'error';
      this.botUsername = null;
      this.botFirstName = null;
      this.lastError = me.description || 'Verbindung zur Telegram Bot API (getMe) fehlgeschlagen.';
      this.pushActivity('error', `Start fehlgeschlagen: ${this.lastError}`);
      return;
    }

    this.botUsername = me.result.username || null;
    this.botFirstName = me.result.first_name || null;
    this.running = true;
    this.state = 'running';
    this.lastError = null;

    this.pushActivity(
      'info',
      `Telegram-Bot @${this.botUsername || 'Bot'} gestartet (Long-Polling aktiv, ${cfg.allowedChatIds.length} Chat-IDs).`
    );

    // Register enabled slash commands in Telegram menu (non-fatal)
    void this.registerBotCommands(cfg.botToken, cfg.commandPermissions);

    this.pollAbort = new AbortController();
    this.pollLoopPromise = this.runPollingLoop(this.pollAbort.signal);
    this.startHealthMonitor();
  }

  public async stop(): Promise<void> {
    this.running = false;
    this.state = 'stopped';
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    if (this.pollAbort) {
      this.pollAbort.abort();
      this.pollAbort = null;
    }
    if (this.pollLoopPromise) {
      try {
        await this.pollLoopPromise;
      } catch {
        // ignore abort errors
      }
      this.pollLoopPromise = null;
    }
  }

  private async registerBotCommands(
    token: string,
    permissions: TelegramCommandPermissions
  ): Promise<void> {
    const commands: Array<{command: string; description: string}> =
      TELEGRAM_SLASH_COMMAND_IDS.filter((id) => permissions[id]?.enabled).map((id) => ({
        command: id,
        description: TELEGRAM_SLASH_COMMAND_META[id].menuDesc,
      }));
    commands.push({command: 'help', description: 'Verfügbare Befehle anzeigen'});

    await this.callTelegramApi(
      token,
      'setMyCommands',
      {commands},
      undefined,
      10_000
    );
  }

  private async runPollingLoop(signal: AbortSignal): Promise<void> {
    let backoffMs = 2000;

    while (this.running && !signal.aborted) {
      const cfg = this.resolveEffectiveConfig();
      if (!cfg.enabled || !cfg.botToken) {
        this.running = false;
        this.state = 'stopped';
        return;
      }

      const res = await this.callTelegramApi<TelegramUpdate[]>(
        cfg.botToken,
        'getUpdates',
        {
          offset: this.lastUpdateId > 0 ? this.lastUpdateId + 1 : undefined,
          timeout: 25,
          allowed_updates: ['message', 'callback_query'],
        },
        signal,
        35_000
      );

      if (signal.aborted || !this.running) return;

      if (!res.ok) {
        const errMsg = res.description || 'Telegram Long-Polling Fehler.';
        this.lastError = errMsg;
        if (res.statusCode === 401 || res.statusCode === 404) {
          // Invalid token — stop polling rather than hammering API
          this.state = 'error';
          this.running = false;
          this.pushActivity('error', `Bot gestoppt (Token ungültig): ${errMsg}`);
          return;
        }
        if (res.statusCode === 409) {
          this.state = 'error';
          this.pushActivity(
            'error',
            'Konflikt (HTTP 409): Derselbe Bot-Token wird bereits von einer anderen Instanz abgefragt.'
          );
        } else {
          this.state = 'error';
        }
        await this.sleepWithAbort(backoffMs, signal);
        backoffMs = Math.min(30_000, backoffMs * 2);
        continue;
      }

      backoffMs = 2000;
      this.state = 'running';
      this.lastError = null;
      this.lastPollAt = new Date().toISOString();

      const updates = Array.isArray(res.result) ? res.result : [];
      for (const upd of updates) {
        if (upd.update_id >= this.lastUpdateId) {
          this.lastUpdateId = upd.update_id;
        }
        try {
          await this.handleUpdate(upd, cfg);
        } catch {
          this.pushActivity('error', 'Unerwarteter Fehler beim Verarbeiten einer Telegram-Nachricht.');
        }
      }
    }
  }

  private sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal.aborted) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        resolve();
      };
      signal.addEventListener('abort', onAbort, {once: true});
    });
  }

  private isChatAuthorized(chatId: string, cfg: EffectiveTelegramConfig): boolean {
    if (cfg.allowedChatIds.length === 0) return false;
    return cfg.allowedChatIds.includes(chatId);
  }

  private async handleUpdate(upd: TelegramUpdate, cfg: EffectiveTelegramConfig): Promise<void> {
    if (upd.callback_query) {
      await this.handleCallbackQuery(upd.callback_query, cfg);
      return;
    }

    const msg = upd.message;
    if (!msg || typeof msg.text !== 'string') return;
    const chatId = String(msg.chat.id);
    const text = msg.text.trim();
    if (!text) return;

    // Strict fail-closed allowlist check
    if (!this.isChatAuthorized(chatId, cfg)) {
      this.pushActivity('alert', `Unautorisierte Nachricht von Chat-ID ${chatId} ignoriert.`, chatId);
      return;
    }

    if (text.startsWith('/')) {
      await this.handleSlashCommand(chatId, text, cfg);
      return;
    }

    await this.handleAiFreeText(chatId, text, cfg);
  }

  private isCommandAllowedForChat(
    cmdId: TelegramSlashCommandId,
    chatId: string,
    cfg: EffectiveTelegramConfig
  ): {allowed: true} | {allowed: false; reason: 'disabled' | 'forbidden'} {
    const rule = cfg.commandPermissions[cmdId];
    if (!rule || !rule.enabled) {
      return {allowed: false, reason: 'disabled'};
    }
    if (rule.scope === 'specific' && !rule.allowedChatIds.includes(chatId)) {
      return {allowed: false, reason: 'forbidden'};
    }
    return {allowed: true};
  }

  private async handleSlashCommand(
    chatId: string,
    rawText: string,
    cfg: EffectiveTelegramConfig
  ): Promise<void> {
    const spaceIdx = rawText.indexOf(' ');
    const rawCmd = (spaceIdx === -1 ? rawText : rawText.slice(0, spaceIdx)).toLowerCase();
    // Strip optional @BotUsername suffix in group/command menus
    const cmd = rawCmd.split('@')[0];
    const arg = spaceIdx === -1 ? '' : rawText.slice(spaceIdx + 1).trim();

    const cmdKey = cmd.slice(1) as TelegramSlashCommandId;
    if ((TELEGRAM_SLASH_COMMAND_IDS as readonly string[]).includes(cmdKey)) {
      const check = this.isCommandAllowedForChat(cmdKey, chatId, cfg);
      if (!check.allowed) {
        this.pushActivity(
          'alert',
          check.reason === 'disabled'
            ? `Deaktivierter Befehl ${cmd} blockiert.`
            : `Befehl ${cmd} für Chat-ID ${chatId} nicht freigegeben.`,
          chatId
        );
        await this.sendTelegramMessage(
          cfg.botToken,
          chatId,
          check.reason === 'disabled'
            ? `🚫 Der Befehl <code>${escapeHtml(cmd)}</code> ist in den Admin-Einstellungen deaktiviert.`
            : `🔒 Keine Berechtigung für <code>${escapeHtml(cmd)}</code> in diesem Chat.`
        );
        return;
      }
    }

    this.pushActivity('command', `Befehl ${cmd}${arg ? ` ${arg.slice(0, 60)}` : ''}`, chatId);

    switch (cmd) {
      case '/start':
      case '/help': {
        const permittedCmdLines = TELEGRAM_SLASH_COMMAND_IDS.filter(
          (id) => this.isCommandAllowedForChat(id, chatId, cfg).allowed
        ).map((id) => {
          const meta = TELEGRAM_SLASH_COMMAND_META[id];
          return `• <code>${meta.syntax}</code> – ${meta.helpDesc}`;
        });

        const helpText = [
          '<b>FHEM Control Desk · Admin-Bot</b>',
          '',
          'Schreibe einfach eine <b>Freitext-Nachricht</b>, um direkt mit der KI dein Smart Home zu steuern oder abzufragen.',
          '',
          '<b>Für diesen Chat freigegebene Befehle:</b>',
          ...(permittedCmdLines.length > 0
            ? permittedCmdLines
            : ['<i>Aktuell sind keine Slash-Befehle für diesen Chat aktiviert.</i>']),
        ].join('\n');
        await this.sendTelegramMessage(cfg.botToken, chatId, helpText);
        return;
      }

      case '/clear': {
        this.chatHistories.delete(chatId);
        await this.sendTelegramMessage(
          cfg.botToken,
          chatId,
          '🧹 KI-Gesprächsverlauf für diesen Chat wurde zurückgesetzt.'
        );
        return;
      }

      case '/users': {
        const users = await this.deps.listUsers();
        if (users.length === 0) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            '👥 Es sind noch keine Benutzerkonten in FHEM Control Desk angelegt.'
          );
          return;
        }
        const lines = [
          `<b>👥 Benutzerkonten (${users.length})</b>`,
          '',
          ...users.map((u) => {
            const roleBadge = u.role === 'admin' ? '🛡️ Admin' : '👤 Benutzer';
            const last = u.lastLoginAt
              ? new Date(u.lastLoginAt).toLocaleString('de-DE')
              : 'noch nie';
            return `• <b>${escapeHtml(u.displayName)}</b> (<code>${escapeHtml(u.username)}</code>) · ${roleBadge}\n   Letzter Login: ${escapeHtml(last)}`;
          }),
        ];
        await this.sendTelegramMessage(cfg.botToken, chatId, lines.join('\n'));
        return;
      }

      case '/status': {
        await this.sendChatAction(cfg.botToken, chatId, 'typing');
        if (!this.deps.hasFhemUpstream()) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            '⚠️ <b>Kein FHEM-Upstream konfiguriert.</b>\nBitte setze <code>FHEM_UPSTREAM_URL</code> in deiner <code>.env</code> bzw. Portainer-Umgebung, damit der Telegram-Bot auf FHEM zugreifen kann.'
          );
          return;
        }
        const res = await this.deps.executeFhem('jsonlist2', 12_000);
        if (!res.ok) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            `🔴 <b>FHEM nicht erreichbar</b>\nZiel: <code>${escapeHtml(this.deps.getFhemDisplayTarget() || '')}</code>\nFehler: ${escapeHtml(res.message || 'Unbekannter Fehler')}`
          );
          return;
        }
        const summary = this.summarizeJsonList2ForStatus(res.data, res.latencyMs, cfg);
        await this.sendTelegramMessage(cfg.botToken, chatId, summary);
        return;
      }

      case '/devices': {
        await this.sendChatAction(cfg.botToken, chatId, 'typing');
        if (!this.deps.hasFhemUpstream()) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            '⚠️ Kein <code>FHEM_UPSTREAM_URL</code> auf dem Server konfiguriert.'
          );
          return;
        }
        const res = await this.deps.executeFhem('jsonlist2', 12_000);
        if (!res.ok) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            `🔴 Geräte konnten nicht geladen werden: ${escapeHtml(res.message || 'Fehler')}`
          );
          return;
        }
        const msg = this.formatDeviceListForTelegram(res.data, arg);
        await this.sendTelegramMessage(cfg.botToken, chatId, msg);
        return;
      }

      case '/save': {
        await this.executeDirectOrConfirm(chatId, 'save', 'fhem.cfg speichern', cfg, false);
        return;
      }

      case '/backup': {
        await this.sendChatAction(cfg.botToken, chatId, 'typing');
        if (!this.deps.hasFhemUpstream()) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            '⚠️ Kein <code>FHEM_UPSTREAM_URL</code> konfiguriert.'
          );
          return;
        }
        const backupCmd = arg.toLowerCase() === 'symlink' ? 'backup symlink' : 'backup';
        const res = await this.deps.executeFhem(backupCmd, 30_000);
        if (res.ok) {
          const out = (res.data || 'Backup-Befehl an FHEM übergeben.').trim();
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            `✅ <b>FHEM-Backup angefordert</b> (<code>${escapeHtml(backupCmd)}</code> · ${res.latencyMs} ms)\n<pre>${escapeHtml(out.slice(0, 1200))}</pre>`
          );
          await this.notifyBackup({
            ok: true,
            trigger: 'Telegram (/backup)',
            detail: out.slice(0, 220),
            excludeChatId: chatId,
          });
        } else {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            `❌ <b>Backup fehlgeschlagen:</b> ${escapeHtml(res.message || 'Unbekannter Fehler')}`
          );
          await this.notifyBackup({
            ok: false,
            trigger: 'Telegram (/backup)',
            detail: res.message || 'Unbekannter Fehler',
            excludeChatId: chatId,
          });
        }
        return;
      }

      case '/backups': {
        await this.sendChatAction(cfg.botToken, chatId, 'typing');
        if (!this.deps.hasFhemUpstream()) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            '⚠️ Kein <code>FHEM_UPSTREAM_URL</code> konfiguriert.'
          );
          return;
        }
        const res = await this.deps.executeFhem(FHEM_LIST_BACKUPS_CMD, 12_000);
        if (!res.ok) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            `❌ Backup-Liste konnte nicht abgerufen werden: ${escapeHtml(res.message || 'Fehler')}`
          );
          return;
        }
        await this.sendTelegramMessage(cfg.botToken, chatId, this.formatBackupListForTelegram(res.data));
        return;
      }

      case '/restart': {
        await this.requestConfirmation(
          chatId,
          'shutdown restart',
          'FHEM-Server kontrolliert neu starten',
          cfg
        );
        return;
      }

      case '/shutdown': {
        await this.requestConfirmation(
          chatId,
          'shutdown',
          'FHEM-Server komplett herunterfahren',
          cfg
        );
        return;
      }

      case '/fhem': {
        if (!arg) {
          await this.sendTelegramMessage(
            cfg.botToken,
            chatId,
            'ℹ️ Verwendung: <code>/fhem &lt;FHEM-Befehl&gt;</code>\nBeispiele:\n<code>/fhem version</code>\n<code>/fhem set Licht_WZ on</code>'
          );
          return;
        }
        await this.executeDirectOrConfirm(chatId, arg, `FHEM-Befehl ausführen`, cfg, true);
        return;
      }

      default: {
        await this.sendTelegramMessage(
          cfg.botToken,
          chatId,
          `❓ Unbekannter Befehl <code>${escapeHtml(cmd)}</code>. Nutze <code>/help</code> für alle Befehle oder schreibe direkt ohne Schrägstrich an die KI.`
        );
      }
    }
  }

  private async executeDirectOrConfirm(
    chatId: string,
    cmd: string,
    description: string,
    cfg: EffectiveTelegramConfig,
    allowCriticalConfirm: boolean
  ): Promise<void> {
    if (!this.deps.hasFhemUpstream()) {
      await this.sendTelegramMessage(
        cfg.botToken,
        chatId,
        '⚠️ Kein <code>FHEM_UPSTREAM_URL</code> auf dem Server konfiguriert.'
      );
      return;
    }

    if (allowCriticalConfirm && isCriticalFhemCommand(cmd)) {
      await this.requestConfirmation(chatId, cmd, description, cfg);
      return;
    }

    await this.sendChatAction(cfg.botToken, chatId, 'typing');
    const res = await this.deps.executeFhem(cmd, 15_000);
    if (!res.ok) {
      await this.sendTelegramMessage(
        cfg.botToken,
        chatId,
        `❌ <b>Befehl fehlgeschlagen</b>\n<code>${escapeHtml(cmd)}</code>\n${escapeHtml(res.message || 'Fehler')}`
      );
      return;
    }

    const body = (res.data || '').trim();
    const formatted = body
      ? `✅ <code>${escapeHtml(cmd)}</code> (${res.latencyMs} ms)\n<pre>${escapeHtml(body.slice(0, 2600))}</pre>`
      : `✅ <code>${escapeHtml(cmd)}</code> erfolgreich ausgeführt (${res.latencyMs} ms).`;
    await this.sendTelegramMessage(cfg.botToken, chatId, formatted);
  }

  private pruneExpiredConfirmations(): void {
    const now = Date.now();
    for (const [id, item] of this.pendingConfirmations.entries()) {
      if (item.expiresAt <= now) {
        this.pendingConfirmations.delete(id);
      }
    }
  }

  private async requestConfirmation(
    chatId: string,
    command: string,
    description: string,
    cfg: EffectiveTelegramConfig
  ): Promise<void> {
    this.pruneExpiredConfirmations();
    if (this.pendingConfirmations.size >= MAX_PENDING_CONFIRMATIONS) {
      const oldestKey = this.pendingConfirmations.keys().next().value;
      if (oldestKey) this.pendingConfirmations.delete(oldestKey);
    }

    const confirmId = crypto.randomBytes(12).toString('hex');
    const now = Date.now();
    this.pendingConfirmations.set(confirmId, {
      id: confirmId,
      chatId,
      command,
      description,
      createdAt: now,
      expiresAt: now + CONFIRM_TTL_MS,
    });

    const text = [
      '⚠️ <b>Kritischer FHEM-Befehl – Bestätigung erforderlich</b>',
      '',
      `${escapeHtml(description)}:`,
      `<code>${escapeHtml(command)}</code>`,
      '',
      '<i>Diese Anfrage ist 5 Minuten gültig und nur in diesem Chat ausführbar.</i>',
    ].join('\n');

    await this.callTelegramApi(cfg.botToken, 'sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: 'HTML',
      reply_markup: {
        inline_keyboard: [
          [
            {text: '✅ Bestätigen & ausführen', callback_data: `ok:${confirmId}`},
            {text: '❌ Abbrechen', callback_data: `no:${confirmId}`},
          ],
        ],
      },
    });
  }

  private async handleCallbackQuery(
    cb: NonNullable<TelegramUpdate['callback_query']>,
    cfg: EffectiveTelegramConfig
  ): Promise<void> {
    const chatId = cb.message?.chat?.id !== undefined ? String(cb.message.chat.id) : '';
    const messageId = cb.message?.message_id;
    const data = cb.data || '';

    if (!chatId || !this.isChatAuthorized(chatId, cfg)) {
      await this.callTelegramApi(cfg.botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Nicht autorisiert.',
        show_alert: true,
      });
      return;
    }

    const match = data.match(/^(ok|no):([0-9a-f]{16,32})$/);
    if (!match) {
      await this.callTelegramApi(cfg.botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Ungültige Aktion.',
      });
      return;
    }

    const [, decision, confirmId] = match;
    this.pruneExpiredConfirmations();
    const pending = this.pendingConfirmations.get(confirmId);

    if (!pending || pending.chatId !== chatId) {
      await this.callTelegramApi(cfg.botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Anfrage abgelaufen oder bereits verarbeitet.',
        show_alert: true,
      });
      if (messageId) {
        await this.callTelegramApi(cfg.botToken, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: '⏱️ Diese Bestätigungsanfrage ist abgelaufen oder wurde bereits ausgeführt.',
          parse_mode: 'HTML',
        });
      }
      return;
    }

    // Consume immediately (single-use)
    this.pendingConfirmations.delete(confirmId);

    if (decision === 'no') {
      await this.callTelegramApi(cfg.botToken, 'answerCallbackQuery', {
        callback_query_id: cb.id,
        text: 'Abgebrochen.',
      });
      if (messageId) {
        await this.callTelegramApi(cfg.botToken, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: `❌ <b>Abgebrochen</b>\n<code>${escapeHtml(pending.command)}</code> wurde nicht ausgeführt.`,
          parse_mode: 'HTML',
        });
      }
      this.pushActivity('command', `Kritischer Befehl abgebrochen: ${pending.command.slice(0, 60)}`, chatId);
      return;
    }

    await this.callTelegramApi(cfg.botToken, 'answerCallbackQuery', {
      callback_query_id: cb.id,
      text: 'Befehl wird ausgeführt…',
    });

    if (!this.deps.hasFhemUpstream()) {
      if (messageId) {
        await this.callTelegramApi(cfg.botToken, 'editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          text: '⚠️ Ausführung nicht möglich: Kein FHEM-Upstream konfiguriert.',
          parse_mode: 'HTML',
        });
      }
      return;
    }

    const res = await this.deps.executeFhem(pending.command, 20_000);
    this.pushActivity(
      res.ok ? 'command' : 'error',
      `Bestätigter Befehl ${res.ok ? 'ausgeführt' : 'fehlgeschlagen'}: ${pending.command.slice(0, 60)}`,
      chatId
    );

    const out = (res.data || '').trim();
    const updatedText = res.ok
      ? `✅ <b>Bestätigt & ausgeführt</b> (${res.latencyMs} ms)\n<code>${escapeHtml(pending.command)}</code>${
          out ? `\n<pre>${escapeHtml(out.slice(0, 1800))}</pre>` : ''
        }`
      : `❌ <b>Ausführung fehlgeschlagen</b>\n<code>${escapeHtml(pending.command)}</code>\n${escapeHtml(
          res.message || 'Unbekannter Fehler'
        )}`;

    if (messageId) {
      await this.callTelegramApi(cfg.botToken, 'editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text: updatedText,
        parse_mode: 'HTML',
      });
    } else {
      await this.sendTelegramMessage(cfg.botToken, chatId, updatedText);
    }

    if (res.ok && /^shutdown\b/i.test(pending.command.trim())) {
      await this.notifyServerEvent({
        action: pending.command.trim(),
        trigger: 'Telegram (bestätigt)',
        detail: out.slice(0, 160),
        excludeChatId: chatId,
      });
    }
  }

  private async handleAiFreeText(
    chatId: string,
    prompt: string,
    cfg: EffectiveTelegramConfig
  ): Promise<void> {
    this.pushActivity('ai', `KI-Anfrage: ${prompt.slice(0, 70)}`, chatId);
    await this.sendChatAction(cfg.botToken, chatId, 'typing');

    if (!cfg.aiBaseUrl || !cfg.aiModel) {
      await this.sendTelegramMessage(
        cfg.botToken,
        chatId,
        '⚠️ <b>Kein KI-Anbieter konfiguriert.</b>\nSetze <code>AI_BASE_URL</code>, <code>AI_API_KEY</code> und <code>AI_MODEL</code> in deiner <code>.env</code> oder hinterlege sie in den Admin-Einstellungen unter <b>Telegram-Bot</b>.\n\nTipp: Direkte Admin-Befehle wie <code>/status</code>, <code>/fhem</code> oder <code>/backup</code> funktionieren auch ohne KI.'
      );
      return;
    }

    // Fetch compact live FHEM device context if upstream is available
    let deviceContextBlock = 'FHEM-Server aktuell nicht als Upstream konfiguriert.';
    if (this.deps.hasFhemUpstream()) {
      const fhemRes = await this.deps.executeFhem('jsonlist2', 10_000);
      if (fhemRes.ok) {
        deviceContextBlock = this.buildCompactAiDeviceContext(fhemRes.data, prompt);
      } else {
        deviceContextBlock = `FHEM-Server momentan nicht erreichbar (${fhemRes.message || 'Fehler'}).`;
      }
    }

    const systemPrompt = [
      'Du bist der integrierte Smart-Home- und FHEM-Admin-KI-Assistent von FHEM Control Desk (Bedienung per Telegram).',
      'Antworte immer präzise, knapp und auf Deutsch.',
      'Der Telegram-Benutzer hat volle Administrator-Rechte.',
      'Wenn der Benutzer eine Aktion in FHEM auslösen möchte (schalten, dimmen, Temperatur setzen, Timer/DOIF/at anlegen, Attribute setzen, speichern, Backup, löschen, Neustart):',
      '- Gib die exakten FHEM-Befehle in genau einem ```fhem ... ``` Codeblock aus (ein Befehl pro Zeile, ohne Kommentare).',
      '- Verwende ausschließlich echte Gerätenamen aus der unten stehenden Live-Geräteliste (erfinde keine Namen).',
      '- Sichere Befehle (set, get, list, attr, define, save, backup) werden nach deiner Antwort automatisch direkt auf dem FHEM-Server ausgeführt; kritische Befehle (delete, shutdown, shutdown restart) erhalten automatisch einen Bestätigungs-Button im Telegram-Chat.',
      '- Wenn der Benutzer nur eine Frage stellt oder Status abfragt, gib keinen ```fhem```-Block aus, sondern beantworte die Frage direkt anhand der Live-Daten.',
      '',
      '=== AKTUELLER FHEM LIVE-KONTEXT ===',
      deviceContextBlock,
    ].join('\n');

    const history = this.chatHistories.get(chatId) || [];
    const messages: Array<{role: 'system' | 'user' | 'assistant'; content: string}> = [
      {role: 'system', content: systemPrompt},
      ...history.slice(-MAX_CHAT_HISTORY_MESSAGES),
      {role: 'user', content: prompt.slice(0, 4000)},
    ];

    const aiRes = await this.deps.executeAiChat({
      baseUrl: cfg.aiBaseUrl,
      apiKey: cfg.aiApiKey,
      model: cfg.aiModel,
      messages,
      temperature: 0.2,
      timeoutMs: 45_000,
    });

    if (!aiRes.ok || !aiRes.content) {
      await this.sendTelegramMessage(
        cfg.botToken,
        chatId,
        `❌ <b>KI-Fehler:</b> ${escapeHtml(aiRes.message || 'Keine Antwort vom KI-Endpunkt erhalten.')}`
      );
      this.pushActivity('error', `KI-Fehler: ${aiRes.message || 'unbekannt'}`, chatId);
      return;
    }

    const aiText = aiRes.content.trim();
    const updatedHistory: ChatTurn[] = [
      ...history,
      {role: 'user' as const, content: prompt.slice(0, 2000)},
      {role: 'assistant' as const, content: aiText.slice(0, 2500)},
    ].slice(-MAX_CHAT_HISTORY_MESSAGES);
    this.chatHistories.set(chatId, updatedHistory);

    const commands = extractFhemCommandsFromAiReply(aiText);
    const prose = stripFhemCodeBlocks(aiText);

    if (commands.length === 0 || !this.deps.hasFhemUpstream()) {
      const replyBody = prose || aiText;
      const suffix =
        commands.length > 0 && !this.deps.hasFhemUpstream()
          ? '\n\n⚠️ <i>Befehle wurden nicht ausgeführt, da kein FHEM_UPSTREAM_URL konfiguriert ist.</i>'
          : '';
      await this.sendTelegramMessage(
        cfg.botToken,
        chatId,
        `${escapeHtml(replyBody)}${suffix}`
      );
      return;
    }

    const safeCommands = commands.filter((c) => !isCriticalFhemCommand(c));
    const criticalCommands = commands.filter((c) => isCriticalFhemCommand(c));

    const executionLines: string[] = [];
    for (const cmd of safeCommands) {
      const execRes = await this.deps.executeFhem(cmd, 15_000);
      if (execRes.ok) {
        const out = (execRes.data || '').trim();
        executionLines.push(
          out
            ? `✅ <code>${escapeHtml(cmd)}</code>\n<pre>${escapeHtml(out.slice(0, 500))}</pre>`
            : `✅ <code>${escapeHtml(cmd)}</code>`
        );
        if (/^backup(\s|$)/i.test(cmd)) {
          await this.notifyBackup({
            ok: true,
            trigger: 'Telegram KI',
            detail: out.slice(0, 180),
            excludeChatId: chatId,
          });
        }
      } else {
        executionLines.push(
          `❌ <code>${escapeHtml(cmd)}</code>: ${escapeHtml(execRes.message || 'Fehler')}`
        );
      }
    }

    const parts: string[] = [];
    if (prose) {
      parts.push(escapeHtml(prose));
    }
    if (executionLines.length > 0) {
      parts.push(`<b>Ausgeführte FHEM-Befehle:</b>\n${executionLines.join('\n')}`);
    }

    if (parts.length > 0) {
      await this.sendTelegramMessage(cfg.botToken, chatId, parts.join('\n\n'));
    }

    for (const critCmd of criticalCommands) {
      await this.requestConfirmation(
        chatId,
        critCmd,
        'Von KI vorgeschlagener kritischer FHEM-Befehl',
        cfg
      );
    }
  }

  private summarizeJsonList2ForStatus(
    rawJson: string,
    latencyMs: number,
    cfg: EffectiveTelegramConfig
  ): string {
    try {
      const parsed = JSON.parse(rawJson) as {
        Results?: Array<{
          Name: string;
          Internals?: Record<string, string>;
          Readings?: Record<string, {Value?: string}>;
          Attributes?: Record<string, string>;
        }>;
      };
      const results = Array.isArray(parsed?.Results) ? parsed.Results : [];
      let globalVersion = 'Unbekannt';
      let unsaved = false;
      let errorCount = 0;
      let activeLights = 0;
      let sysmonLines: string[] = [];

      for (const dev of results) {
        const type = dev.Internals?.TYPE || '';
        const state = dev.Readings?.state?.Value || dev.Internals?.STATE || '';
        if (dev.Name === 'global') {
          globalVersion = dev.Internals?.version || globalVersion;
          const mod = dev.Internals?.motd || '';
          unsaved = Boolean(dev.Internals?.nrarchive) && false;
          if (mod.toLowerCase().includes('unsaved')) unsaved = true;
          if (dev.Readings?.state?.Value === 'modified' || dev.Internals?.STATE === 'modified') {
            unsaved = true;
          }
        }
        if (/^(disconnected|error|offline|dead|missing)$/i.test(state.trim())) {
          errorCount++;
        }
        if (
          (type === 'HUEDevice' || type === 'MQTT2_DEVICE') &&
          /^(on|dim\d+|pct\s*[1-9])/i.test(state.trim())
        ) {
          activeLights++;
        }
        if (type === 'SYSMON') {
          const cpuTemp = dev.Readings?.cpu_temp?.Value;
          const load = dev.Readings?.loadavg?.Value;
          const ram = dev.Readings?.ram?.Value;
          const uptime = dev.Readings?.uptime_text?.Value;
          if (uptime) sysmonLines.push(`• Uptime: <code>${escapeHtml(uptime)}</code>`);
          if (load) sysmonLines.push(`• Load: <code>${escapeHtml(load)}</code>`);
          if (cpuTemp) sysmonLines.push(`• CPU-Temp: <code>${escapeHtml(cpuTemp)} °C</code>`);
          if (ram) sysmonLines.push(`• RAM: <code>${escapeHtml(ram.slice(0, 60))}</code>`);
        }
      }

      const lines = [
        '🟢 <b>FHEM Control Desk · Systemstatus</b>',
        '',
        `• FHEM-Server: <b>Online</b> (${latencyMs} ms)`,
        `• Ziel: <code>${escapeHtml(this.deps.getFhemDisplayTarget() || 'Server-Upstream')}</code>`,
        `• Geräte gesamt: <b>${results.length}</b> (Störungen: <b>${errorCount}</b>, aktive Lichter: <b>${activeLights}</b>)`,
        `• Konfiguration: ${unsaved ? '⚠️ Ungespeicherte Änderungen (/save)' : '✅ Gespeichert'}`,
        `• Version: <code>${escapeHtml(globalVersion.slice(0, 60))}</code>`,
        `• KI-Assistent: ${cfg.aiBaseUrl && cfg.aiModel ? `✅ ${escapeHtml(cfg.aiModel)}` : '⚪ Nicht konfiguriert'}`,
      ];
      if (sysmonLines.length > 0) {
        lines.push('', '<b>Server-Metriken (SYSMON):</b>', ...sysmonLines);
      }
      return lines.join('\n');
    } catch {
      return `🟢 <b>FHEM Online</b> (${latencyMs} ms), aber <code>jsonlist2</code> konnte nicht geparst werden.`;
    }
  }

  private formatDeviceListForTelegram(rawJson: string, filter: string): string {
    try {
      const parsed = JSON.parse(rawJson) as {
        Results?: Array<{
          Name: string;
          Internals?: Record<string, string>;
          Readings?: Record<string, {Value?: string}>;
          Attributes?: Record<string, string>;
        }>;
      };
      const results = Array.isArray(parsed?.Results) ? parsed.Results : [];
      const q = filter.trim().toLowerCase();
      const filtered = results.filter((d) => {
        if (d.Name === 'global') return false;
        if (!q) return true;
        const alias = (d.Attributes?.alias || '').toLowerCase();
        const room = (d.Attributes?.room || '').toLowerCase();
        const type = (d.Internals?.TYPE || '').toLowerCase();
        return (
          d.Name.toLowerCase().includes(q) ||
          alias.includes(q) ||
          room.includes(q) ||
          type.includes(q)
        );
      });

      if (filtered.length === 0) {
        return `🔍 Keine FHEM-Geräte gefunden${q ? ` für „${escapeHtml(filter)}“` : ''}.`;
      }

      const shown = filtered.slice(0, 28);
      const lines = [
        `<b>📟 FHEM-Geräte (${filtered.length}${q ? ` Treffer für „${escapeHtml(filter)}“` : ''})</b>`,
        '',
        ...shown.map((d) => {
          const alias = d.Attributes?.alias ? `${d.Attributes.alias} · ` : '';
          const room = d.Attributes?.room ? ` [${d.Attributes.room}]` : '';
          const state = d.Readings?.state?.Value || d.Internals?.STATE || '–';
          return `• ${escapeHtml(alias)}<code>${escapeHtml(d.Name)}</code>${escapeHtml(room)}: <b>${escapeHtml(String(state).slice(0, 45))}</b>`;
        }),
      ];
      if (filtered.length > shown.length) {
        lines.push('', `<i>… und ${filtered.length - shown.length} weitere. Nutze /devices &lt;raum/name&gt; zum Filtern.</i>`);
      }
      return lines.join('\n');
    } catch {
      return '❌ Geräteliste konnte nicht ausgewertet werden.';
    }
  }

  private formatBackupListForTelegram(rawOutput: string): string {
    const trimmed = (rawOutput || '').trim();
    if (!trimmed) {
      return '📦 Keine Backups im FHEM-Backup-Verzeichnis gefunden.';
    }
    if (trimmed.startsWith('ERR_DIR:')) {
      return `⚠️ Backup-Verzeichnis nicht lesbar: <code>${escapeHtml(trimmed.slice(8))}</code>`;
    }
    if (!trimmed.includes('DIR:') && /unknown command|forbidden|not allowed/i.test(trimmed)) {
      return '⚠️ FHEM blockiert das Auslesen des Backup-Verzeichnisses (Perl-Ausdruck nicht erlaubt). Neue Backups kannst du trotzdem mit <code>/backup</code> anfordern.';
    }

    const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let dir = './backup';
    const items: Array<{name: string; size: number; mtime: number}> = [];
    for (const line of lines) {
      if (line.startsWith('DIR:')) {
        dir = line.slice(4).trim() || dir;
        continue;
      }
      const [name, sizeStr, mtimeStr] = line.split('|');
      if (name && sizeStr !== undefined) {
        items.push({name: name.trim(), size: Number(sizeStr) || 0, mtime: Number(mtimeStr) || 0});
      }
    }

    if (items.length === 0) {
      return `📦 Verzeichnis <code>${escapeHtml(dir)}</code> enthält aktuell keine Backup-Archive.\nStarte eins mit <code>/backup</code>.`;
    }

    const out = [
      `<b>📦 Letzte FHEM-Backups (${items.length})</b>`,
      `Verzeichnis: <code>${escapeHtml(dir)}</code>`,
      '',
      ...items.slice(0, 12).map((b) => {
        const dt = b.mtime ? new Date(b.mtime * 1000).toLocaleString('de-DE') : '–';
        return `• <code>${escapeHtml(b.name)}</code>\n   ${formatBytesDe(b.size)} · ${escapeHtml(dt)}`;
      }),
    ];
    return out.join('\n');
  }

  private buildCompactAiDeviceContext(rawJson: string, userPrompt: string): string {
    try {
      const parsed = JSON.parse(rawJson) as {
        Results?: Array<{
          Name: string;
          PossibleSets?: string;
          Internals?: Record<string, string>;
          Readings?: Record<string, {Value?: string}>;
          Attributes?: Record<string, string>;
        }>;
      };
      const results = Array.isArray(parsed?.Results) ? parsed.Results : [];
      const tokens = userPrompt
        .toLowerCase()
        .split(/[^a-z0-9äöüß_-]+/i)
        .filter((t) => t.length >= 2);

      const scored = results
        .filter((d) => d.Name !== 'global')
        .map((d) => {
          const alias = d.Attributes?.alias || '';
          const room = d.Attributes?.room || '';
          const type = d.Internals?.TYPE || '';
          const haystack = `${d.Name} ${alias} ${room} ${type}`.toLowerCase();
          let score = 0;
          for (const t of tokens) {
            if (haystack.includes(t)) score += 5;
          }
          if (room && !room.toLowerCase().includes('hidden')) score += 1;
          return {d, score};
        })
        .sort((a, b) => b.score - a.score);

      const selected = scored.slice(0, 50).map(({d}) => {
        const alias = d.Attributes?.alias ? ` (${d.Attributes.alias})` : '';
        const room = d.Attributes?.room ? ` [Raum: ${d.Attributes.room}]` : '';
        const type = d.Internals?.TYPE || 'Device';
        const state = d.Readings?.state?.Value || d.Internals?.STATE || '';
        const extras: string[] = [];
        if (d.Readings?.temperature?.Value) extras.push(`temp=${d.Readings.temperature.Value}°C`);
        if (d.Readings?.['desired-temp']?.Value) extras.push(`soll=${d.Readings['desired-temp'].Value}°C`);
        if (d.Readings?.humidity?.Value) extras.push(`hum=${d.Readings.humidity.Value}%`);
        if (d.Readings?.pct?.Value) extras.push(`pct=${d.Readings.pct.Value}%`);
        if (d.Readings?.contact?.Value) extras.push(`contact=${d.Readings.contact.Value}`);
        if (d.Readings?.batteryPercent?.Value) extras.push(`bat=${d.Readings.batteryPercent.Value}%`);
        const extraStr = extras.length ? ` {${extras.join(', ')}}` : '';
        return `- ${d.Name}${alias} [${type}]${room}: state=${String(state).slice(0, 40)}${extraStr}`;
      });

      return `Gesamtgeräte: ${results.length}. Relevanteste Geräte:\n${selected.join('\n')}`;
    } catch {
      return 'FHEM-Geräteliste konnte nicht als JSON geparst werden.';
    }
  }

  private startHealthMonitor(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    this.consecutiveHealthFailures = 0;
    this.fhemKnownOffline = false;

    this.healthTimer = setInterval(() => {
      void this.runConnectionHealthCheck();
    }, HEALTH_POLL_INTERVAL_MS);
    this.healthTimer.unref?.();
  }

  private async runConnectionHealthCheck(): Promise<void> {
    if (!this.running || !this.deps.hasFhemUpstream()) return;
    const cfg = this.resolveEffectiveConfig();
    if (!cfg.enabled || !cfg.notifyConnection || !cfg.botToken || cfg.allowedChatIds.length === 0) {
      return;
    }

    const res = await this.deps.executeFhem('version', 6000);
    if (res.ok) {
      this.consecutiveHealthFailures = 0;
      if (this.fhemKnownOffline) {
        this.fhemKnownOffline = false;
        await this.notifyConnectionChange({
          online: true,
          detail: `Antwortzeit ${res.latencyMs} ms`,
        });
      }
      return;
    }

    this.consecutiveHealthFailures++;
    if (this.consecutiveHealthFailures >= 2 && !this.fhemKnownOffline) {
      this.fhemKnownOffline = true;
      await this.notifyConnectionChange({
        online: false,
        detail: res.message || 'FHEM-Server antwortet nicht.',
      });
    }
  }

  public async sendTestMessage(): Promise<{
    ok: boolean;
    message: string;
    deliveredCount?: number;
    botUsername?: string | null;
  }> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (!cfg.botToken) {
      return {ok: false, message: 'Bitte zuerst ein Telegram Bot-Token hinterlegen.'};
    }
    if (cfg.allowedChatIds.length === 0) {
      return {ok: false, message: 'Bitte mindestens eine erlaubte Chat-ID hinzufügen.'};
    }

    const me = await this.callTelegramApi<{username?: string; first_name?: string}>(
      cfg.botToken,
      'getMe',
      undefined,
      undefined,
      10_000
    );
    if (!me.ok || !me.result) {
      return {
        ok: false,
        message: me.description || 'Bot-Token ungültig oder Telegram API nicht erreichbar.',
      };
    }

    this.botUsername = me.result.username || this.botUsername;
    this.botFirstName = me.result.first_name || this.botFirstName;

    const text = [
      '✅ <b>FHEM Control Desk · Testnachricht</b>',
      '',
      `Bot: <code>@${escapeHtml(me.result.username || 'FHEM_Bot')}</code>`,
      `FHEM-Upstream: ${this.deps.hasFhemUpstream() ? `<code>${escapeHtml(this.deps.getFhemDisplayTarget() || 'aktiv')}</code>` : '<i>nicht gesetzt</i>'}`,
      `KI-Assistent: ${cfg.aiBaseUrl && cfg.aiModel ? `<code>${escapeHtml(cfg.aiModel)}</code>` : '<i>nicht gesetzt</i>'}`,
      `Zeitpunkt: ${escapeHtml(new Date().toLocaleString('de-DE'))}`,
    ].join('\n');

    let delivered = 0;
    let firstErr: string | null = null;
    for (const chatId of cfg.allowedChatIds) {
      const sent = await this.sendTelegramMessage(cfg.botToken, chatId, text);
      if (sent.ok) {
        delivered++;
      } else if (!firstErr) {
        firstErr = sent.description || `Zustellung an Chat ${chatId} fehlgeschlagen.`;
      }
    }

    if (delivered === 0) {
      this.pushActivity('error', `Testnachricht fehlgeschlagen: ${firstErr || 'unbekannt'}`);
      return {
        ok: false,
        message:
          firstErr ||
          'Nachricht konnte nicht zugestellt werden. Hast du den Bot in Telegram bereits mit /start angeschrieben?',
      };
    }

    this.pushActivity(
      'alert',
      `Testnachricht erfolgreich an ${delivered}/${cfg.allowedChatIds.length} Chat(s) gesendet.`
    );
    return {
      ok: true,
      deliveredCount: delivered,
      botUsername: me.result.username || null,
      message: `Testnachricht erfolgreich an ${delivered} von ${cfg.allowedChatIds.length} Chat(s) gesendet.`,
    };
  }

  public async notifyBackup(params: {
    ok: boolean;
    trigger: string;
    detail?: string;
    excludeChatId?: string;
  }): Promise<void> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (!cfg.enabled || !cfg.notifyBackups || !cfg.botToken || cfg.allowedChatIds.length === 0) {
      return;
    }
    const text = [
      params.ok ? '📦 <b>FHEM-Backup abgeschlossen</b>' : '❌ <b>FHEM-Backup fehlgeschlagen</b>',
      `Auslöser: ${escapeHtml(params.trigger)}`,
      params.detail ? `Details: <code>${escapeHtml(params.detail.slice(0, 220))}</code>` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.broadcastAlert(cfg, text, params.excludeChatId);
    this.pushActivity('alert', `Backup-Meldung gesendet (${params.ok ? 'OK' : 'Fehler'}, ${params.trigger}).`);
  }

  public async notifyServerEvent(params: {
    action: string;
    trigger: string;
    detail?: string;
    excludeChatId?: string;
  }): Promise<void> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (
      !cfg.enabled ||
      !cfg.notifyServerEvents ||
      !cfg.botToken ||
      cfg.allowedChatIds.length === 0
    ) {
      return;
    }
    const text = [
      '⚙️ <b>FHEM Server-Ereignis</b>',
      `Aktion: <code>${escapeHtml(params.action)}</code>`,
      `Auslöser: ${escapeHtml(params.trigger)}`,
      params.detail ? `Antwort: <code>${escapeHtml(params.detail.slice(0, 200))}</code>` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.broadcastAlert(cfg, text, params.excludeChatId);
    this.pushActivity('alert', `Server-Alert gesendet: ${params.action} (${params.trigger}).`);
  }

  public async notifyConnectionChange(params: {online: boolean; detail?: string}): Promise<void> {
    await this.ensureInitialized();
    const cfg = this.resolveEffectiveConfig();
    if (
      !cfg.enabled ||
      !cfg.notifyConnection ||
      !cfg.botToken ||
      cfg.allowedChatIds.length === 0
    ) {
      return;
    }
    const text = [
      params.online
        ? '🟢 <b>FHEM-Server wieder erreichbar</b>'
        : '🔴 <b>FHEM-Verbindung unterbrochen</b>',
      `Ziel: <code>${escapeHtml(this.deps.getFhemDisplayTarget() || 'FHEM-Upstream')}</code>`,
      params.detail ? `Info: ${escapeHtml(params.detail.slice(0, 200))}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    await this.broadcastAlert(cfg, text);
    this.pushActivity(
      params.online ? 'alert' : 'error',
      params.online ? 'FHEM-Server wieder online (Entwarnung gesendet).' : 'FHEM-Ausfall gemeldet.'
    );
  }

  private async broadcastAlert(
    cfg: EffectiveTelegramConfig,
    htmlText: string,
    excludeChatId?: string
  ): Promise<void> {
    const targets = cfg.allowedChatIds.filter((id) => id !== excludeChatId);
    for (const chatId of targets) {
      await this.sendTelegramMessage(cfg.botToken, chatId, htmlText);
    }
  }

  private async sendChatAction(token: string, chatId: string, action: 'typing'): Promise<void> {
    await this.callTelegramApi(token, 'sendChatAction', {chat_id: chatId, action}, undefined, 6000);
  }

  private async sendTelegramMessage(
    token: string,
    chatId: string,
    htmlText: string
  ): Promise<{ok: boolean; description?: string}> {
    const chunks = splitTelegramChunks(htmlText);
    let lastRes: {ok: boolean; description?: string} = {ok: true};
    for (const chunk of chunks) {
      const res = await this.callTelegramApi(
        token,
        'sendMessage',
        {
          chat_id: chatId,
          text: chunk,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        },
        undefined,
        15_000
      );
      if (!res.ok && res.statusCode === 400) {
        // Fallback to plain text if HTML tags were truncated across chunk boundaries
        const plain = chunk.replace(/<[^>]+>/g, '');
        lastRes = await this.callTelegramApi(
          token,
          'sendMessage',
          {chat_id: chatId, text: plain, disable_web_page_preview: true},
          undefined,
          15_000
        );
      } else {
        lastRes = res;
      }
    }
    return lastRes;
  }

  private async callTelegramApi<T = unknown>(
    token: string,
    method: string,
    payload?: Record<string, unknown>,
    externalSignal?: AbortSignal,
    timeoutMs = 15_000
  ): Promise<{ok: boolean; result?: T; statusCode?: number; description?: string}> {
    if (!BOT_TOKEN_REGEX.test(token)) {
      return {ok: false, description: 'Ungültiges Bot-Token-Format.'};
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onExternalAbort = () => controller.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, {once: true});

    try {
      const url = `https://api.telegram.org/bot${token}/${method}`;
      const res = await fetch(url, {
        method: payload ? 'POST' : 'GET',
        headers: payload ? {'Content-Type': 'application/json', Accept: 'application/json'} : {Accept: 'application/json'},
        body: payload ? JSON.stringify(payload) : undefined,
        signal: controller.signal,
      });

      let json: {ok?: boolean; result?: T; description?: string} | null = null;
      try {
        json = (await res.json()) as {ok?: boolean; result?: T; description?: string};
      } catch {
        json = null;
      }

      if (!res.ok || !json?.ok) {
        return {
          ok: false,
          statusCode: res.status,
          description: json?.description || `Telegram API HTTP ${res.status}`,
        };
      }

      return {ok: true, statusCode: res.status, result: json.result};
    } catch (err: unknown) {
      const e = err as {name?: string};
      if (e?.name === 'AbortError') {
        return {ok: false, description: 'Telegram-Anfrage abgebrochen oder Zeitüberschreitung.'};
      }
      return {ok: false, description: 'Netzwerkfehler bei Verbindung zur Telegram Bot API.'};
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
