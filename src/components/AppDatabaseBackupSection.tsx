import React, {useCallback, useEffect, useState} from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Database,
  Download,
  FileJson,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {AppDbStatusSnapshot, AuthStatus, UserAccount} from '../types/fhem';
import {
  adminCreateDbBackup,
  adminDeleteDbBackup,
  adminDownloadDbBackup,
  adminExportDb,
  adminGetDbStatus,
} from '../lib/profileClient';

interface AppDatabaseBackupSectionProps {
  authStatus: AuthStatus;
  currentUser: UserAccount | null;
  onOpenAccountModal: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1).replace('.', ',')} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2).replace('.', ',')} MB`;
  return `${(mb / 1024).toFixed(2).replace('.', ',')} GB`;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Noch keins';
  try {
    return new Date(iso).toLocaleString('de-DE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export const AppDatabaseBackupSection: React.FC<AppDatabaseBackupSectionProps> = ({
  authStatus,
  currentUser,
  onOpenAccountModal,
}) => {
  const isAdmin = currentUser?.role === 'admin';

  const [dbStatus, setDbStatus] = useState<AppDbStatusSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'sqlite' | 'json' | null>(null);
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);
  const [deletingName, setDeletingName] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{type: 'ok' | 'err'; text: string} | null>(null);

  const loadStatus = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    const res = await adminGetDbStatus();
    if (res.ok && res.db) {
      setDbStatus(res.db);
    } else {
      setFeedback({type: 'err', text: res.message || 'Datenbank-Status konnte nicht geladen werden.'});
    }
    setLoading(false);
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void loadStatus();
    } else {
      setDbStatus(null);
    }
  }, [isAdmin, loadStatus]);

  const handleCreateBackup = async () => {
    setCreatingBackup(true);
    setFeedback(null);
    const res = await adminCreateDbBackup();
    if (res.ok && res.db) {
      setDbStatus(res.db);
      setFeedback({
        type: 'ok',
        text: `SQLite-Backup „${res.backup?.filename || ''}“ erfolgreich auf dem Server erstellt (${formatBytes(res.backup?.sizeBytes || 0)}).`,
      });
    } else {
      setFeedback({type: 'err', text: res.message || 'SQLite-Backup fehlgeschlagen.'});
    }
    setCreatingBackup(false);
  };

  const handleExport = async (format: 'sqlite' | 'json') => {
    setExportingFormat(format);
    setFeedback(null);
    const res = await adminExportDb(format);
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text:
          format === 'sqlite'
            ? `Konsistenter SQLite-Export (${res.filename || '.sqlite'}) wurde heruntergeladen.`
            : `Struktur-Export ohne Geheimnisse (${res.filename || '.json'}) wurde heruntergeladen.`,
      });
    } else {
      setFeedback({type: 'err', text: res.message || 'Export fehlgeschlagen.'});
    }
    setExportingFormat(null);
  };

  const handleDownloadBackup = async (filename: string) => {
    setDownloadingName(filename);
    setFeedback(null);
    const res = await adminDownloadDbBackup(filename);
    if (!res.ok) {
      setFeedback({type: 'err', text: res.message || 'Download fehlgeschlagen.'});
    }
    setDownloadingName(null);
  };

  const handleDeleteBackup = async (filename: string) => {
    setDeletingName(filename);
    setFeedback(null);
    const res = await adminDeleteDbBackup(filename);
    if (res.ok && res.db) {
      setDbStatus(res.db);
      setConfirmDeleteName(null);
      setFeedback({type: 'ok', text: `SQLite-Backup „${filename}“ gelöscht.`});
    } else {
      setFeedback({type: 'err', text: res.message || 'Backup konnte nicht gelöscht werden.'});
    }
    setDeletingName(null);
  };

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border theme-surface p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl theme-tonal">
              <Database className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                App-Datenbank (SQLite) – Backup & Export
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Benutzerkonten, verschlüsselte Profil-Tresore, Sitzungen und Telegram-Bot-Einstellungen liegen zentral in einer lokalen SQLite-Datenbank (<code className="font-mono">fhem-desk.sqlite</code>).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenAccountModal}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold whitespace-nowrap"
          >
            <Lock className="h-3.5 w-3.5" />
            {authStatus.authenticated ? 'Admin-Konto wechseln' : 'Als Admin anmelden'}
          </button>
        </div>
        <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 px-3.5 py-2.5 text-xs text-slate-600 dark:text-slate-300">
          Nur Administratoren können SQLite-Sicherungen erstellen, herunterladen oder exportieren.
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border theme-surface p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl theme-tonal">
            <Database className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                App-Datenbank (SQLite) – Backup & Export
              </h2>
              {dbStatus && (
                <span className="rounded-lg theme-tonal px-2 py-0.5 font-mono text-[11px] font-semibold">
                  SQLite {dbStatus.sqliteVersion} · {dbStatus.journalMode}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Speichert alle Benutzerkonten, verschlüsselten Profile, Sitzungen sowie die Telegram-Konfiguration & Befehlsrechte zentral in <code className="font-mono">{dbStatus?.filename || 'fhem-desk.sqlite'}</code> im persistenten <code className="font-mono">DATA_DIR</code>.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="flex min-h-[40px] items-center gap-1.5 rounded-xl border theme-border px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:text-slate-200 dark:hover:bg-white/[0.06]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Aktualisieren
        </button>
      </div>

      {/* KPI Metrics */}
      {dbStatus && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Datenbank-Größe</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {formatBytes(dbStatus.sizeBytes + dbStatus.walSizeBytes)}
            </div>
          </div>
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Benutzer</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {dbStatus.counts.users}
            </div>
          </div>
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Sync-Profile</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {dbStatus.counts.profiles}
            </div>
          </div>
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Dauer-Sessions</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {dbStatus.counts.sessions}
            </div>
          </div>
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Einträge (KV / Log)</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {dbStatus.counts.settings} / {dbStatus.counts.telegramActivity}
            </div>
          </div>
          <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">DB-Backups</div>
            <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {dbStatus.backups.length}
            </div>
          </div>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => void handleCreateBackup()}
          disabled={creatingBackup}
          className="flex min-h-[44px] items-center gap-2 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-60"
        >
          {creatingBackup ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Archive className="h-4 w-4" />
          )}
          SQLite-Backup auf Server erstellen
        </button>

        <button
          type="button"
          onClick={() => void handleExport('sqlite')}
          disabled={exportingFormat !== null}
          className="flex min-h-[44px] items-center gap-2 rounded-xl theme-tonal px-4 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
        >
          {exportingFormat === 'sqlite' ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          Live-DB exportieren (.sqlite)
        </button>

        <button
          type="button"
          onClick={() => void handleExport('json')}
          disabled={exportingFormat !== null}
          className="flex min-h-[44px] items-center gap-2 rounded-xl border theme-border px-4 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 dark:text-slate-200 dark:hover:bg-white/[0.06]"
        >
          {exportingFormat === 'json' ? (
            <RefreshCw className="h-4 w-4 animate-spin" />
          ) : (
            <FileJson className="h-4 w-4" />
          )}
          Struktur-Export (.json)
        </button>
      </div>

      {/* Security & Format Note */}
      <div className="flex items-start gap-2.5 rounded-xl border theme-border bg-[var(--m3-canvas)]/70 px-3.5 py-2.5 text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
        <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 theme-text" />
        <span>
          <strong>Hinweis zu Export-Formaten:</strong> Der <strong>SQLite-Export (.sqlite)</strong> erstellt via <code className="font-mono">VACUUM INTO</code> eine konsistente, kompakte Einzeldatei inkl. verschlüsselter Tresore (ideal für 1:1-Wiederherstellung im <code className="font-mono">DATA_DIR</code>). Der <strong>JSON-Export (.json)</strong> enthält ausschließlich Struktur-, Benutzer-, Profil- und Telegram-Berechtigungsdaten <em>ohne</em> Passwort-Hashes oder API-Tokens.
        </span>
      </div>

      {dbStatus && dbStatus.migratedLegacyFiles.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Bestehende JSON-Dateien wurden automatisch in SQLite übernommen:{' '}
            <span className="font-mono">{dbStatus.migratedLegacyFiles.join(', ')}</span>.
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
              : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Saved Backups List */}
      <div className="space-y-2.5 border-t theme-border pt-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            <HardDrive className="h-4 w-4 theme-text" />
            Gespeicherte SQLite-Sicherungen auf dem Server ({dbStatus?.backups.length ?? 0})
          </div>
          {dbStatus?.lastBackupAt && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Letztes Backup: {formatDateTime(dbStatus.lastBackupAt)}
            </span>
          )}
        </div>

        {!dbStatus || dbStatus.backups.length === 0 ? (
          <div className="rounded-xl border border-dashed theme-border px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
            Noch keine serverseitigen SQLite-Backups vorhanden. Klicke oben auf „SQLite-Backup auf Server erstellen“, um eine erste Sicherung anzulegen.
          </div>
        ) : (
          <div className="divide-y theme-border overflow-hidden rounded-xl border theme-border bg-[var(--m3-canvas)]/50">
            {dbStatus.backups.map((item) => {
              const isConfirming = confirmDeleteName === item.filename;
              const isDownloading = downloadingName === item.filename;
              const isDeleting = deletingName === item.filename;
              return (
                <div
                  key={item.filename}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {item.filename}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{formatDateTime(item.createdAt)}</span>
                      <span className="font-mono tabular-nums">{formatBytes(item.sizeBytes)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDownloadBackup(item.filename)}
                      disabled={isDownloading}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-lg theme-tonal px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                    >
                      {isDownloading ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Download
                    </button>

                    {isConfirming ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleDeleteBackup(item.filename)}
                          disabled={isDeleting}
                          className="min-h-[36px] rounded-lg bg-red-600 px-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                        >
                          {isDeleting ? 'Löscht…' : 'Bestätigen'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteName(null)}
                          className="min-h-[36px] rounded-lg border theme-border px-2.5 text-xs font-medium text-slate-600 dark:text-slate-300"
                        >
                          Abbrechen
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteName(item.filename)}
                        aria-label={`Backup ${item.filename} löschen`}
                        className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg border theme-border text-slate-500 hover:border-red-400 hover:bg-red-500/10 hover:text-red-500 dark:text-slate-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
