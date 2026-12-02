import React, {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bot,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogIn,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Server,
  Shield,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuthStatus,
  TelegramActivityKind,
  TelegramCommandPermissions,
  TelegramStatusSnapshot,
  UserAccount,
} from '../types/fhem';
import {
  adminGetTelegramStatus,
  adminSaveTelegramConfig,
  adminTestTelegram,
  adminToggleTelegram,
} from '../lib/profileClient';
import {TelegramCommandPermissionsPanel} from './TelegramCommandPermissionsPanel';

interface TelegramAdminSectionProps {
  authStatus: AuthStatus;
  currentUser: UserAccount | null;
  onOpenAccountModal: () => void;
}

function formatActivityTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('de-DE', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

function getActivityBadge(kind: TelegramActivityKind): {label: string; cls: string} {
  switch (kind) {
    case 'ai':
      return {
        label: 'KI',
        cls: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30',
      };
    case 'command':
      return {
        label: 'Befehl',
        cls: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
      };
    case 'alert':
      return {
        label: 'Alert',
        cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
      };
    case 'error':
      return {
        label: 'Fehler',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
      };
    default:
      return {
        label: 'Info',
        cls: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
      };
  }
}

export const TelegramAdminSection: React.FC<TelegramAdminSectionProps> = ({
  authStatus,
  currentUser,
  onOpenAccountModal,
}) => {
  const isAdmin = currentUser?.role === 'admin';

  const [status, setStatus] = useState<TelegramStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ok: boolean; message: string} | null>(null);

  // Form draft
  const [enabled, setEnabled] = useState(false);
  const [botTokenInput, setBotTokenInput] = useState('');
  const [showBotToken, setShowBotToken] = useState(false);
  const [allowedChatIds, setAllowedChatIds] = useState<string[]>([]);
  const [newChatId, setNewChatId] = useState('');
  const [notifyBackups, setNotifyBackups] = useState(true);
  const [notifyServerEvents, setNotifyServerEvents] = useState(true);
  const [notifyConnection, setNotifyConnection] = useState(true);

  // Optional AI Override for Telegram
  const [showAiOverride, setShowAiOverride] = useState(false);
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiModel, setAiModel] = useState('');
  const [aiApiKeyInput, setAiApiKeyInput] = useState('');
  const [showAiKey, setShowAiKey] = useState(false);

  const hydrateFromSnapshot = useCallback((snap: TelegramStatusSnapshot) => {
    setStatus(snap);
    setEnabled(snap.config.enabled);
    setAllowedChatIds(snap.config.allowedChatIds);
    setNotifyBackups(snap.config.notifyBackups);
    setNotifyServerEvents(snap.config.notifyServerEvents);
    setNotifyConnection(snap.config.notifyConnection);
    setAiBaseUrl(snap.config.aiBaseUrl || '');
    setAiModel(snap.config.aiModel || '');
    if (snap.config.aiBaseUrl || snap.config.aiModel || !snap.aiReady) {
      setShowAiOverride(true);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    const res = await adminGetTelegramStatus();
    if (res.ok && res.status) {
      hydrateFromSnapshot(res.status);
    } else {
      setFeedback({ok: false, message: res.message || 'Telegram-Status konnte nicht geladen werden.'});
    }
    setLoading(false);
  }, [isAdmin, hydrateFromSnapshot]);

  useEffect(() => {
    if (isAdmin) {
      void loadStatus();
    } else {
      setStatus(null);
    }
  }, [isAdmin, loadStatus]);

  const handleAddChatId = () => {
    const clean = newChatId.trim();
    if (!clean) return;
    if (!/^-?\d{1,20}$/.test(clean)) {
      setFeedback({
        ok: false,
        message: 'Ungültige Chat-ID: Bitte nur eine numerische Telegram Chat-ID eingeben (z. B. 123456789).',
      });
      return;
    }
    if (!allowedChatIds.includes(clean)) {
      setAllowedChatIds((prev) => [...prev, clean]);
    }
    setNewChatId('');
    setFeedback(null);
  };

  const handleRemoveChatId = (id: string) => {
    setAllowedChatIds((prev) => prev.filter((item) => item !== id));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    // Include any unsaved chat ID still typed into the input field
    let finalChatIds = [...allowedChatIds];
    const pendingId = newChatId.trim();
    if (pendingId) {
      if (!/^-?\d{1,20}$/.test(pendingId)) {
        setFeedback({
          ok: false,
          message: 'Die eingegebene Chat-ID muss numerisch sein (z. B. 123456789).',
        });
        return;
      }
      if (!finalChatIds.includes(pendingId)) {
        finalChatIds.push(pendingId);
      }
      setAllowedChatIds(finalChatIds);
      setNewChatId('');
    }

    setSaving(true);
    const res = await adminSaveTelegramConfig({
      enabled,
      botToken: botTokenInput.trim() || undefined,
      allowedChatIds: finalChatIds,
      notifyBackups,
      notifyServerEvents,
      notifyConnection,
      aiBaseUrl: aiBaseUrl.trim(),
      aiModel: aiModel.trim(),
      aiApiKey: aiApiKeyInput.trim() || undefined,
    });
    setSaving(false);

    if (!res.ok || !res.status) {
      setFeedback({ok: false, message: res.message || 'Konfiguration konnte nicht gespeichert werden.'});
      return;
    }

    setBotTokenInput('');
    setAiApiKeyInput('');
    hydrateFromSnapshot(res.status);
    setFeedback({
      ok: true,
      message: res.status.running
        ? `Telegram-Konfiguration gespeichert. Bot @${res.status.botUsername || 'Bot'} ist aktiv (Long-Polling).`
        : res.status.lastError
          ? `Gespeichert, aber Startfehler: ${res.status.lastError}`
          : 'Telegram-Konfiguration verschlüsselt auf dem Server gespeichert.',
    });
  };

  const handleClearSavedToken = async () => {
    setFeedback(null);
    setSaving(true);
    const res = await adminSaveTelegramConfig({clearSavedBotToken: true});
    setSaving(false);
    if (res.ok && res.status) {
      hydrateFromSnapshot(res.status);
      setFeedback({
        ok: true,
        message: res.status.config.envDefaults.hasBotToken
          ? 'Gespeichertes Token entfernt – Fallback auf TELEGRAM_BOT_TOKEN aus .env aktiv.'
          : 'Gespeichertes Bot-Token entfernt.',
      });
    } else {
      setFeedback({ok: false, message: res.message || 'Token konnte nicht entfernt werden.'});
    }
  };

  const handleToggleRunning = async () => {
    if (!status) return;
    setFeedback(null);
    setToggling(true);
    const nextEnabled = !status.running;
    const res = await adminToggleTelegram(nextEnabled);
    setToggling(false);
    if (res.ok && res.status) {
      hydrateFromSnapshot(res.status);
      setFeedback({
        ok: !res.status.lastError,
        message: res.status.running
          ? `Telegram-Bot @${res.status.botUsername || 'Bot'} gestartet.`
          : res.status.lastError
            ? res.status.lastError
            : 'Telegram-Bot gestoppt.',
      });
    } else {
      setFeedback({ok: false, message: res.message || 'Umschalten fehlgeschlagen.'});
    }
  };

  const handleSendTest = async () => {
    setFeedback(null);
    setTesting(true);
    const res = await adminTestTelegram();
    setTesting(false);
    if (res.status) {
      hydrateFromSnapshot(res.status);
    }
    setFeedback({ok: res.ok, message: res.message});
  };

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border theme-surface p-6 space-y-4">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl theme-tonal">
            <Lock className="h-5 w-5" />
          </span>
          <div className="space-y-1">
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
              Telegram-Bot nur für Administratoren
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Da der Telegram-Bot direkten Zugriff auf KI-Steuerung, FHEM-Admin-Befehle, Backups und Benutzerlisten hat, dürfen diese Einstellungen ausschließlich mit einem angemeldeten <strong>Administrator-Konto</strong> verwaltet werden.
            </p>
            {!authStatus.initialized && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Es ist noch kein Administrator-Profil eingerichtet – lege jetzt in wenigen Sekunden das erste Admin-Konto an.
              </p>
            )}
          </div>
        </div>
        <div>
          <button
            type="button"
            onClick={onOpenAccountModal}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl theme-btn-primary px-4 text-xs font-semibold"
          >
            <LogIn className="h-4 w-4" />
            {currentUser
              ? 'Mit Admin-Konto anmelden'
              : authStatus.initialized
                ? 'Als Administrator anmelden'
                : 'Erstes Admin-Konto einrichten'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Live Status Header Card */}
      <div className="rounded-2xl border theme-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl theme-tonal">
              <Bot className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                  Telegram-Bot (KI & Admin-Steuerung)
                </h2>
                {status && (
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[11px] font-semibold ${
                      status.state === 'running'
                        ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : status.state === 'error'
                          ? 'border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'border-slate-400/30 bg-slate-500/10 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        status.state === 'running'
                          ? 'bg-emerald-500'
                          : status.state === 'error'
                            ? 'bg-rose-500'
                            : 'bg-slate-400'
                      }`}
                    />
                    {status.state === 'running'
                      ? 'Aktiv (Long-Polling)'
                      : status.state === 'error'
                        ? 'Fehler'
                        : 'Gestoppt'}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Steuere FHEM, Backups und den KI-Assistenten direkt per Telegram – ohne offene Router-Ports.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border theme-border px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Aktualisieren
            </button>
            <button
              type="button"
              onClick={() => void handleToggleRunning()}
              disabled={toggling || !status}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                status?.running
                  ? 'border border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300'
                  : 'theme-btn-primary'
              }`}
            >
              {status?.running ? (
                <>
                  <Square className="h-3.5 w-3.5" />
                  Stoppen
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
                  Starten
                </>
              )}
            </button>
          </div>
        </div>

        {/* Status Metrics Grid */}
        {status && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 rounded-2xl border theme-border bg-[var(--m3-canvas)]/70 p-3.5 text-xs">
            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Verifizierter Bot</div>
              <div className="mt-0.5 font-mono font-semibold text-slate-900 dark:text-slate-100">
                {status.botUsername ? (
                  <a
                    href={`https://t.me/${encodeURIComponent(status.botUsername)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 hover:underline"
                  >
                    @{status.botUsername}
                    <ExternalLink className="h-3 w-3 opacity-70" />
                  </a>
                ) : (
                  <span className="font-sans font-normal text-slate-500">Noch nicht verbunden</span>
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Autorisierte Chats</div>
              <div className="mt-0.5 font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {status.config.allowedChatIds.length} Chat-ID(s){' '}
                <span className="font-normal text-slate-500">
                  (
                  {status.config.allowedChatIdsSource === 'env'
                    ? '.env'
                    : status.config.allowedChatIdsSource === 'saved'
                      ? 'Admin-UI'
                      : 'keine'}
                  )
                </span>
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">FHEM-Server (Upstream)</div>
              <div className="mt-0.5 flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <Server className="h-3.5 w-3.5 shrink-0 opacity-75" />
                <span className="truncate font-mono text-[11px]">
                  {status.fhemReady ? status.fhemTargetDisplay || 'Aktiv' : 'Nicht gesetzt'}
                </span>
              </div>
            </div>

            <div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">KI-Anbindung</div>
              <div className="mt-0.5 flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <Sparkles className="h-3.5 w-3.5 shrink-0 opacity-75" />
                <span className="truncate font-mono text-[11px]">
                  {status.aiReady ? status.aiModelEffective || 'Aktiv' : 'Nicht konfiguriert'}
                </span>
              </div>
            </div>
          </div>
        )}

        {status?.lastError && (
          <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{status.lastError}</span>
          </div>
        )}

        {status && !status.fhemReady && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              <strong>Hinweis zur FHEM-Anbindung:</strong> Damit der serverseitige Telegram-Bot FHEM-Befehle und Backups ausführen kann, setze <code className="font-mono">FHEM_UPSTREAM_URL</code> in deiner <code className="font-mono">.env</code> oder den Portainer-Umgebungsvariablen (z. B. <code className="font-mono">http://192.168.178.50:8083/fhem</code>).
            </span>
          </div>
        )}

        {feedback && (
          <div
            className={`flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs ${
              feedback.ok
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
            }`}
          >
            {feedback.ok ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}
      </div>

      {/* Main Configuration Form */}
      <form onSubmit={handleSave} className="rounded-2xl border theme-surface p-5 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Bot-Zugang & Chat-Freigabe
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Werte aus <code className="font-mono">.env</code> dienen automatisch als Vorgabe und können hier überschrieben werden.
            </p>
          </div>
          <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-xl border theme-border px-3 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--accent-solid)]"
            />
            Bot beim Start aktivieren
          </label>
        </div>

        {/* Bot Token */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Telegram Bot-Token (<code className="font-mono">@BotFather</code>)
            </label>
            <div className="flex items-center gap-2 text-[11px]">
              {status?.config.hasBotToken ? (
                <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                  <KeyRound className="h-3 w-3" />
                  Hinterlegt ({status.config.botTokenSource === 'saved' ? 'Server-Tresor' : '.env'})
                </span>
              ) : (
                <span className="text-amber-600 dark:text-amber-300 font-medium">
                  Noch kein Token hinterlegt
                </span>
              )}
              {status?.config.botTokenSource === 'saved' && (
                <button
                  type="button"
                  onClick={() => void handleClearSavedToken()}
                  className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-rose-600 hover:bg-rose-500/10 dark:text-rose-300"
                >
                  <Trash2 className="h-3 w-3" />
                  Gespeichertes löschen
                </button>
              )}
            </div>
          </div>

          <div className="relative">
            <input
              type={showBotToken ? 'text' : 'password'}
              value={botTokenInput}
              onChange={(e) => setBotTokenInput(e.target.value)}
              autoComplete="off"
              placeholder={
                status?.config.hasBotToken
                  ? 'Leer lassen, um bestehendes Token beizubehalten – oder neues Token eingeben'
                  : '123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
              }
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2A3444] dark:bg-[#0E1116] dark:text-slate-100"
            />
            <button
              type="button"
              onClick={() => setShowBotToken((v) => !v)}
              aria-label={showBotToken ? 'Token verbergen' : 'Token anzeigen'}
              className="absolute right-2 top-1/2 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
            >
              {showBotToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Das Token bleibt ausschließlich verschlüsselt auf dem Server und wird niemals im Klartext an den Browser zurückgesendet.
          </p>
        </div>

        {/* Allowed Chat IDs */}
        <div className="space-y-2.5 border-t theme-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Erlaubte Admin Chat-IDs (Zugriffsliste)
              </label>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Nur diese Telegram-Chats dürfen den Bot steuern. Ohne eingetragene Chat-ID werden alle Nachrichten blockiert.
              </p>
            </div>
            <Shield className="h-4 w-4 shrink-0 text-slate-400" />
          </div>

          <div className="flex flex-wrap gap-2">
            {allowedChatIds.length === 0 ? (
              <span className="text-xs italic text-slate-500 dark:text-slate-400">
                Keine Chat-ID freigeschaltet – Bot ignoriert alle eingehenden Nachrichten.
              </span>
            ) : (
              allowedChatIds.map((id) => (
                <span
                  key={id}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent-ring)] theme-tonal px-2.5 py-1 font-mono text-xs font-semibold"
                >
                  {id}
                  <button
                    type="button"
                    onClick={() => handleRemoveChatId(id)}
                    aria-label={`Chat-ID ${id} entfernen`}
                    className="rounded-md p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))
            )}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={newChatId}
              onChange={(e) => setNewChatId(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddChatId();
                }
              }}
              placeholder="z. B. 123456789 (über @userinfobot ermitteln)"
              className="min-h-[44px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-blue-500 focus:outline-none dark:border-[#2A3444] dark:bg-[#0E1116] dark:text-slate-100"
            />
            <button
              type="button"
              onClick={handleAddChatId}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border theme-border px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-white/[0.06]"
            >
              <Plus className="h-4 w-4" />
              Hinzufügen
            </button>
          </div>
        </div>

        {/* Proactive Push Alerts */}
        <div className="space-y-3 border-t theme-border pt-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <Bell className="h-4 w-4 opacity-80" />
            Proaktive Push-Benachrichtigungen
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border theme-border p-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
              <input
                type="checkbox"
                checked={notifyBackups}
                onChange={(e) => setNotifyBackups(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[var(--accent-solid)]"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Backup-Meldungen
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Benachrichtigt bei abgeschlossenen oder fehlgeschlagenen FHEM-Backups.
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border theme-border p-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
              <input
                type="checkbox"
                checked={notifyServerEvents}
                onChange={(e) => setNotifyServerEvents(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[var(--accent-solid)]"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Server-Ereignisse
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Informiert bei FHEM-Neustart, Shutdown und kritischen Admin-Aktionen.
                </div>
              </div>
            </label>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border theme-border p-3 hover:bg-slate-50 dark:hover:bg-white/[0.03]">
              <input
                type="checkbox"
                checked={notifyConnection}
                onChange={(e) => setNotifyConnection(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-[var(--accent-solid)]"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Verbindungs-Monitor
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Prüft FHEM alle 60s und meldet Ausfälle (nach 2 Fehlversuchen) & Entwarnung.
                </div>
              </div>
            </label>
          </div>
        </div>

        {/* Optional AI Config Override for Telegram */}
        <div className="space-y-3 border-t theme-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <Sparkles className="h-4 w-4 opacity-80" />
                KI-Anbieter für Telegram-Freitext
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {status?.config.envDefaults.hasAiConfig
                  ? 'Standardmäßig aktiv über AI_BASE_URL / AI_MODEL / AI_API_KEY aus .env. Optional hier überschreibbar.'
                  : 'Keine KI in .env gefunden – hinterlege hier optional eine OpenAI-kompatible URL (z. B. OpenAI, OpenRouter, Ollama).'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAiOverride((v) => !v)}
              className="rounded-xl border theme-border px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              {showAiOverride ? 'Ausblenden' : 'KI-Override bearbeiten'}
            </button>
          </div>

          {showAiOverride && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-2xl border theme-border bg-[var(--m3-canvas)]/60 p-3.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  KI Basis-URL (optional)
                </label>
                <input
                  type="url"
                  value={aiBaseUrl}
                  onChange={(e) => setAiBaseUrl(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-[#2A3444] dark:bg-[#0E1116] dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  Modellname (optional)
                </label>
                <input
                  type="text"
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder="gpt-4o-mini"
                  className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 dark:border-[#2A3444] dark:bg-[#0E1116] dark:text-slate-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  API-Key {status?.config.hasAiApiKey ? '(hinterlegt)' : '(optional)'}
                </label>
                <div className="relative">
                  <input
                    type={showAiKey ? 'text' : 'password'}
                    value={aiApiKeyInput}
                    onChange={(e) => setAiApiKeyInput(e.target.value)}
                    autoComplete="off"
                    placeholder={status?.config.hasAiApiKey ? '•••••••• (leer = behalten)' : 'sk-...'}
                    className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white pl-3 pr-10 font-mono text-xs text-slate-900 dark:border-[#2A3444] dark:bg-[#0E1116] dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowAiKey((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-white/[0.08]"
                  >
                    {showAiKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 border-t theme-border pt-4">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Speichere…' : 'Speichern & anwenden'}
          </button>

          <button
            type="button"
            onClick={() => void handleSendTest()}
            disabled={testing || !status?.config.hasBotToken || allowedChatIds.length === 0}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border theme-border px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 dark:text-slate-100 dark:hover:bg-white/[0.06]"
          >
            <Send className="h-4 w-4" />
            {testing ? 'Sende Testnachricht…' : 'Testnachricht senden'}
          </button>
        </div>
      </form>

      {/* Slash Commands Activation & Per-Chat-ID Permissions Manager */}
      <TelegramCommandPermissionsPanel
        permissions={status?.config.commandPermissions}
        allowedChatIds={allowedChatIds}
        onSavePermissions={async (next: TelegramCommandPermissions) => {
          const res = await adminSaveTelegramConfig({commandPermissions: next});
          if (res.ok && res.status) {
            hydrateFromSnapshot(res.status);
            return {
              ok: true,
              message:
                'Slash-Befehle & Chat-ID-Berechtigungen gespeichert und live im Bot übernommen.',
            };
          }
          return {
            ok: false,
            message: res.message || 'Berechtigungen konnten nicht gespeichert werden.',
          };
        }}
      />

      {/* Telegram Bot Profile Picture & Favicon Download Card */}
      <div className="rounded-2xl border theme-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src="/telegram-logo.png"
            alt="FHEM Control Desk Telegram-Logo"
            className="h-14 w-14 rounded-full object-cover border theme-border shadow-sm shrink-0"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
              Telegram-Bot Profilbild & App-Logo
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Lade das quadratische 512×512 PNG herunter und setze es im <code className="font-mono">@BotFather</code> mit <code className="font-mono">/setuserpic</code> als Bot-Avatar.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <a
            href="/telegram-logo.png"
            download="fhem-control-desk-telegram-logo.png"
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Telegram-Bild (.png)</span>
          </a>
          <a
            href="/favicon.ico"
            download="favicon.ico"
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Favicon (.ico)</span>
          </a>
        </div>
      </div>

      {/* Recent Activity Log */}
      <div className="rounded-2xl border theme-surface p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Aktivitätsprotokoll
              </h3>
            </div>
            {status?.lastPollAt && (
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Letzter Poll: {formatActivityTime(status.lastPollAt)}
              </span>
            )}
          </div>

          {!status || status.activity.length === 0 ? (
            <div className="rounded-xl border border-dashed theme-border p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Noch keine Bot-Ereignisse seit Serverstart.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
              {status.activity.map((item) => {
                const badge = getActivityBadge(item.kind);
                return (
                  <div
                    key={item.id}
                    className="flex items-start justify-between gap-2.5 rounded-xl border theme-border bg-[var(--m3-canvas)]/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        {item.chatId && (
                          <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            Chat {item.chatId}
                          </span>
                        )}
                      </div>
                      <div className="text-slate-800 dark:text-slate-200 break-words">
                        {item.summary}
                      </div>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-400">
                      {formatActivityTime(item.timestamp)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </div>
  );
};
