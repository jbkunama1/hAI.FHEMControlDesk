import React, {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Grid2x2,
  ListChecks,
  Lock,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  Terminal,
  Users,
} from 'lucide-react';
import type {
  TelegramCommandPermissionRule,
  TelegramCommandPermissions,
  TelegramSlashCommandId,
} from '../types/fhem';

type CommandCategory = 'read' | 'control' | 'admin' | 'ai';

interface CommandDefinition {
  id: TelegramSlashCommandId;
  syntax: string;
  label: string;
  description: string;
  category: CommandCategory;
  requiresConfirm?: boolean;
}

const COMMAND_DEFINITIONS: readonly CommandDefinition[] = [
  {
    id: 'status',
    syntax: '/status',
    label: 'Systemstatus',
    description: 'FHEM-Erreichbarkeit, Gerätezahl, Störungen & SYSMON-Serverwerte abrufen',
    category: 'read',
  },
  {
    id: 'devices',
    syntax: '/devices [filter]',
    label: 'Geräteübersicht',
    description: 'Geräte nach Raum, Alias oder Name suchen und aktuellen Zustand anzeigen',
    category: 'read',
  },
  {
    id: 'backups',
    syntax: '/backups',
    label: 'Backup-Liste',
    description: 'Letzte erstellte Backup-Archive vom FHEM-Server auflisten',
    category: 'read',
  },
  {
    id: 'clear',
    syntax: '/clear',
    label: 'KI-Verlauf leeren',
    description: 'Aktuellen KI-Gesprächsverlauf für den eigenen Chat zurücksetzen',
    category: 'ai',
  },
  {
    id: 'fhem',
    syntax: '/fhem <befehl>',
    label: 'Direkter FHEM-Befehl',
    description: 'Beliebigen FHEM-Befehl direkt ausführen (kritische Befehle mit Bestätigung)',
    category: 'control',
    requiresConfirm: true,
  },
  {
    id: 'save',
    syntax: '/save',
    label: 'fhem.cfg speichern',
    description: 'Aktuelle FHEM-Konfiguration dauerhaft auf dem Server sichern',
    category: 'control',
  },
  {
    id: 'backup',
    syntax: '/backup',
    label: 'Backup erstellen',
    description: 'Neues FHEM-Server-Backup anfordern',
    category: 'admin',
  },
  {
    id: 'users',
    syntax: '/users',
    label: 'Benutzerliste',
    description: 'Angelegte Benutzerkonten und Rollen aus FHEM Control Desk anzeigen',
    category: 'admin',
  },
  {
    id: 'restart',
    syntax: '/restart',
    label: 'FHEM neu starten',
    description: 'Kontrollierter FHEM-Neustart (erfordert Inline-Bestätigung im Chat)',
    category: 'admin',
    requiresConfirm: true,
  },
  {
    id: 'shutdown',
    syntax: '/shutdown',
    label: 'FHEM herunterfahren',
    description: 'FHEM-Server komplett beenden (erfordert Inline-Bestätigung im Chat)',
    category: 'admin',
    requiresConfirm: true,
  },
] as const;

const CATEGORY_META: Record<CommandCategory, {label: string; badgeCls: string}> = {
  read: {
    label: 'Lesen',
    badgeCls: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  },
  control: {
    label: 'Steuerung',
    badgeCls: 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  },
  admin: {
    label: 'Admin',
    badgeCls: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
  },
  ai: {
    label: 'KI',
    badgeCls: 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
};

function buildFallbackPermissions(
  incoming?: TelegramCommandPermissions
): TelegramCommandPermissions {
  const out = {} as TelegramCommandPermissions;
  for (const def of COMMAND_DEFINITIONS) {
    const existing = incoming?.[def.id];
    out[def.id] = existing
      ? {
          enabled: Boolean(existing.enabled),
          scope: existing.scope === 'specific' ? 'specific' : 'all',
          allowedChatIds: Array.isArray(existing.allowedChatIds)
            ? [...existing.allowedChatIds]
            : [],
        }
      : {enabled: true, scope: 'all', allowedChatIds: []};
  }
  return out;
}

function permissionsEqual(
  a: TelegramCommandPermissions,
  b: TelegramCommandPermissions
): boolean {
  for (const def of COMMAND_DEFINITIONS) {
    const ra = a[def.id];
    const rb = b[def.id];
    if (!ra || !rb) return false;
    if (ra.enabled !== rb.enabled || ra.scope !== rb.scope) return false;
    if (ra.allowedChatIds.length !== rb.allowedChatIds.length) return false;
    for (let i = 0; i < ra.allowedChatIds.length; i++) {
      if (ra.allowedChatIds[i] !== rb.allowedChatIds[i]) return false;
    }
  }
  return true;
}

interface TelegramCommandPermissionsPanelProps {
  permissions?: TelegramCommandPermissions;
  allowedChatIds: string[];
  onSavePermissions: (
    next: TelegramCommandPermissions
  ) => Promise<{ok: boolean; message?: string}>;
}

export const TelegramCommandPermissionsPanel: React.FC<
  TelegramCommandPermissionsPanelProps
> = ({permissions, allowedChatIds, onSavePermissions}) => {
  const baseline = useMemo(() => buildFallbackPermissions(permissions), [permissions]);
  const [draft, setDraft] = useState<TelegramCommandPermissions>(baseline);
  const [viewMode, setViewMode] = useState<'list' | 'matrix'>('list');
  const [categoryFilter, setCategoryFilter] = useState<'all' | CommandCategory>('all');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ok: boolean; message: string} | null>(null);

  useEffect(() => {
    setDraft(baseline);
  }, [baseline]);

  const isDirty = useMemo(() => !permissionsEqual(draft, baseline), [draft, baseline]);

  const activeCount = useMemo(
    () => COMMAND_DEFINITIONS.filter((def) => draft[def.id]?.enabled).length,
    [draft]
  );

  const restrictedCount = useMemo(
    () =>
      COMMAND_DEFINITIONS.filter(
        (def) => draft[def.id]?.enabled && draft[def.id]?.scope === 'specific'
      ).length,
    [draft]
  );

  const visibleDefinitions = useMemo(() => {
    if (categoryFilter === 'all') return COMMAND_DEFINITIONS;
    return COMMAND_DEFINITIONS.filter((def) => def.category === categoryFilter);
  }, [categoryFilter]);

  const updateRule = (
    cmdId: TelegramSlashCommandId,
    updater: (prev: TelegramCommandPermissionRule) => TelegramCommandPermissionRule
  ) => {
    setFeedback(null);
    setDraft((prev) => ({
      ...prev,
      [cmdId]: updater(prev[cmdId] || {enabled: true, scope: 'all', allowedChatIds: []}),
    }));
  };

  const handleToggleEnabled = (cmdId: TelegramSlashCommandId) => {
    updateRule(cmdId, (rule) => ({...rule, enabled: !rule.enabled}));
  };

  const handleSetScope = (cmdId: TelegramSlashCommandId, scope: 'all' | 'specific') => {
    updateRule(cmdId, (rule) => {
      if (scope === 'specific') {
        const validExisting = rule.allowedChatIds.filter((id) => allowedChatIds.includes(id));
        return {
          ...rule,
          scope: 'specific',
          // When switching from 'all' to 'specific' with nothing selected yet, prefill with existing allowed chats so nothing breaks accidentally
          allowedChatIds:
            rule.scope === 'all' && validExisting.length === 0
              ? [...allowedChatIds]
              : validExisting,
        };
      }
      return {...rule, scope: 'all'};
    });
  };

  const handleToggleChatForCommand = (cmdId: TelegramSlashCommandId, chatId: string) => {
    updateRule(cmdId, (rule) => {
      const currentAllowed =
        rule.scope === 'all'
          ? [...allowedChatIds]
          : rule.allowedChatIds.filter((id) => allowedChatIds.includes(id));

      const exists = currentAllowed.includes(chatId);
      const nextChats = exists
        ? currentAllowed.filter((id) => id !== chatId)
        : [...currentAllowed, chatId];

      // If every configured chat ID is selected, normalize cleanly to 'all'
      const allSelected =
        allowedChatIds.length > 0 && allowedChatIds.every((id) => nextChats.includes(id));

      return {
        ...rule,
        enabled: !exists && !rule.enabled ? true : rule.enabled,
        scope: allSelected ? 'all' : 'specific',
        allowedChatIds: nextChats,
      };
    });
  };

  const applyPresetAllEnabled = () => {
    setFeedback(null);
    const next = {} as TelegramCommandPermissions;
    for (const def of COMMAND_DEFINITIONS) {
      next[def.id] = {enabled: true, scope: 'all', allowedChatIds: []};
    }
    setDraft(next);
  };

  const applyPresetReadOnly = () => {
    setFeedback(null);
    const next = {} as TelegramCommandPermissions;
    for (const def of COMMAND_DEFINITIONS) {
      const safeRead = def.category === 'read' || def.category === 'ai';
      next[def.id] = {
        enabled: safeRead,
        scope: 'all',
        allowedChatIds: [],
      };
    }
    setDraft(next);
  };

  const handleSave = async () => {
    setFeedback(null);
    setSaving(true);
    const res = await onSavePermissions(draft);
    setSaving(false);
    setFeedback({
      ok: res.ok,
      message:
        res.message ||
        (res.ok
          ? 'Slash-Befehle & Chat-Berechtigungen gespeichert und im Telegram-Menü aktualisiert.'
          : 'Berechtigungen konnten nicht gespeichert werden.'),
    });
  };

  const isChatPermitted = (cmdId: TelegramSlashCommandId, chatId: string): boolean => {
    const rule = draft[cmdId];
    if (!rule || !rule.enabled) return false;
    if (rule.scope === 'all') return true;
    return rule.allowedChatIds.includes(chatId);
  };

  return (
    <div className="rounded-2xl border theme-surface p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl theme-tonal">
            <Terminal className="h-5 w-5" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Slash-Befehle & Chat-ID-Berechtigungen
              </h3>
              <span className="rounded-lg border theme-border bg-[var(--m3-canvas)]/80 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                {activeCount}/{COMMAND_DEFINITIONS.length} aktiv
              </span>
              {restrictedCount > 0 && (
                <span className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                  {restrictedCount} eingeschränkt
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Aktiviere oder deaktiviere vordefinierte Bot-Befehle und lege pro Chat-ID genau fest, wer kritische Admin-Befehle ausführen darf.
            </p>
          </div>
        </div>

        {/* View Mode Switch */}
        <div className="inline-flex rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-1">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
              viewMode === 'list'
                ? 'theme-btn-primary'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5" />
            Befehlsliste
          </button>
          <button
            type="button"
            onClick={() => setViewMode('matrix')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
              viewMode === 'matrix'
                ? 'theme-btn-primary'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            <Grid2x2 className="h-3.5 w-3.5" />
            Chat-ID-Matrix
          </button>
        </div>
      </div>

      {/* Filter & Quick Presets Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-y theme-border py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              {id: 'all', label: 'Alle'},
              {id: 'read', label: 'Lesen'},
              {id: 'control', label: 'Steuerung'},
              {id: 'admin', label: 'Admin'},
              {id: 'ai', label: 'KI'},
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                categoryFilter === tab.id
                  ? 'theme-tonal border border-[var(--accent-ring)]'
                  : 'border border-transparent text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={applyPresetAllEnabled}
            className="min-h-[34px] rounded-lg border theme-border px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.06]"
          >
            Alle aktivieren
          </button>
          <button
            type="button"
            onClick={applyPresetReadOnly}
            className="min-h-[34px] rounded-lg border theme-border px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.06]"
          >
            Nur Lese-Befehle
          </button>
        </div>
      </div>

      {allowedChatIds.length === 0 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            Füge oben unter <strong>Erlaubte Admin Chat-IDs</strong> mindestens eine Chat-ID hinzu, um einzelne Chat-ID-Berechtigungen gezielt zuzuweisen.
          </span>
        </div>
      )}

      {/* VIEW MODE 1: DETAILED COMMAND LIST */}
      {viewMode === 'list' && (
        <div className="space-y-2.5">
          {visibleDefinitions.map((def) => {
            const rule = draft[def.id] || {enabled: true, scope: 'all', allowedChatIds: []};
            const cat = CATEGORY_META[def.category];
            const validSpecificChats = rule.allowedChatIds.filter((id) =>
              allowedChatIds.includes(id)
            );
            const hasNoChatWarning =
              rule.enabled && rule.scope === 'specific' && validSpecificChats.length === 0;

            return (
              <div
                key={def.id}
                className={`rounded-2xl border p-3.5 transition-colors ${
                  rule.enabled
                    ? 'theme-border bg-[var(--m3-canvas)]/55'
                    : 'border-dashed theme-border bg-slate-100/50 opacity-75 dark:bg-white/[0.02]'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {/* Left: Toggle + Command Info */}
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      aria-label={`${def.syntax} ${rule.enabled ? 'deaktivieren' : 'aktivieren'}`}
                      onClick={() => handleToggleEnabled(def.id)}
                      className={`mt-0.5 relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none ${
                        rule.enabled
                          ? 'bg-emerald-500'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                          rule.enabled ? 'translate-x-6' : 'translate-x-1'
                        }`}
                      />
                    </button>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code
                          className={`font-mono text-xs font-bold ${
                            rule.enabled
                              ? 'text-slate-900 dark:text-slate-100'
                              : 'line-through text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {def.syntax}
                        </code>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${cat.badgeCls}`}
                        >
                          {cat.label}
                        </span>
                        {def.requiresConfirm && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            <ShieldAlert className="h-2.5 w-2.5" />
                            Chat-Bestätigung
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                        {def.description}
                      </p>
                    </div>
                  </div>

                  {/* Right: Permission Scope Selector */}
                  {rule.enabled ? (
                    <div className="inline-flex shrink-0 rounded-xl border theme-border bg-white p-0.5 dark:bg-[#0E1116]">
                      <button
                        type="button"
                        onClick={() => handleSetScope(def.id, 'all')}
                        className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                          rule.scope === 'all'
                            ? 'theme-tonal'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <Users className="h-3 w-3" />
                        Alle Chats
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetScope(def.id, 'specific')}
                        className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                          rule.scope === 'specific'
                            ? 'theme-tonal'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <Lock className="h-3 w-3" />
                        Ausgewählte ({validSpecificChats.length})
                      </button>
                    </div>
                  ) : (
                    <span className="rounded-lg border theme-border px-2.5 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Deaktiviert
                    </span>
                  )}
                </div>

                {/* Per-Chat-ID Picker when scope === 'specific' */}
                {rule.enabled && rule.scope === 'specific' && (
                  <div className="mt-3 border-t theme-border pt-3 pl-0 sm:pl-14 space-y-2">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Berechtigte Chat-IDs für <code className="font-mono">{def.syntax}</code>:
                    </div>
                    {allowedChatIds.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {allowedChatIds.map((chatId) => {
                          const selected = rule.allowedChatIds.includes(chatId);
                          return (
                            <button
                              key={chatId}
                              type="button"
                              onClick={() => handleToggleChatForCommand(def.id, chatId)}
                              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border px-2.5 font-mono text-xs font-semibold transition-colors ${
                                selected
                                  ? 'border-[var(--accent-ring)] theme-tonal'
                                  : 'theme-border bg-white text-slate-500 hover:bg-slate-50 dark:bg-[#0E1116] dark:text-slate-400 dark:hover:bg-white/[0.05]'
                              }`}
                            >
                              <span
                                className={`flex h-4 w-4 items-center justify-center rounded-md border ${
                                  selected
                                    ? 'border-transparent bg-emerald-500 text-white'
                                    : 'border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {selected && <Check className="h-3 w-3" />}
                              </span>
                              {chatId}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-[11px] italic text-slate-500 dark:text-slate-400">
                        Keine global erlaubten Chat-IDs vorhanden.
                      </p>
                    )}

                    {hasNoChatWarning && (
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        Aktuell darf keine Chat-ID diesen Befehl ausführen (mindestens eine Chat-ID wählen).
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* VIEW MODE 2: CHAT-ID PERMISSION MATRIX */}
      {viewMode === 'matrix' && (
        <div className="overflow-x-auto rounded-2xl border theme-border">
          <table className="w-full text-left text-xs">
            <thead className="border-b theme-border bg-[var(--m3-canvas)]/80 text-[11px] text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5 font-semibold">Befehl</th>
                <th className="px-3 py-2.5 text-center font-semibold">Aktiv</th>
                {allowedChatIds.length === 0 ? (
                  <th className="px-3.5 py-2.5 font-normal italic">Keine Chat-IDs konfiguriert</th>
                ) : (
                  allowedChatIds.map((chatId) => (
                    <th key={chatId} className="px-3 py-2.5 text-center font-mono font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <Shield className="h-3 w-3 opacity-70" />
                        {chatId}
                      </span>
                    </th>
                  ))
                )}
              </tr>
            </thead>
            <tbody className="divide-y theme-border">
              {visibleDefinitions.map((def) => {
                const rule = draft[def.id] || {enabled: true, scope: 'all', allowedChatIds: []};
                const cat = CATEGORY_META[def.category];
                return (
                  <tr
                    key={def.id}
                    className={
                      rule.enabled
                        ? 'hover:bg-slate-50/70 dark:hover:bg-white/[0.02]'
                        : 'opacity-60 bg-slate-50/40 dark:bg-white/[0.01]'
                    }
                  >
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <code className="font-mono font-bold text-slate-900 dark:text-slate-100">
                          /{def.id}
                        </code>
                        <span
                          className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${cat.badgeCls}`}
                        >
                          {cat.label}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {def.label}
                      </div>
                    </td>

                    <td className="px-3 py-2.5 text-center">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`/${def.id} umschalten`}
                        onClick={() => handleToggleEnabled(def.id)}
                        className={`relative inline-flex h-5 w-9 cursor-pointer items-center rounded-full transition-colors ${
                          rule.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            rule.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </td>

                    {allowedChatIds.length === 0 ? (
                      <td className="px-3.5 py-2.5 text-[11px] text-slate-400">–</td>
                    ) : (
                      allowedChatIds.map((chatId) => {
                        const permitted = isChatPermitted(def.id, chatId);
                        return (
                          <td key={chatId} className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              disabled={!rule.enabled}
                              onClick={() => handleToggleChatForCommand(def.id, chatId)}
                              aria-label={`/${def.id} für Chat ${chatId} ${permitted ? 'entziehen' : 'erlauben'}`}
                              className={`inline-flex h-8 w-8 items-center justify-center rounded-xl border transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                                permitted
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300'
                                  : 'theme-border bg-white text-slate-400 hover:bg-slate-100 dark:bg-[#0E1116] dark:hover:bg-white/[0.06]'
                              }`}
                            >
                              {permitted ? (
                                <Check className="h-4 w-4" />
                              ) : (
                                <Lock className="h-3.5 w-3.5 opacity-60" />
                              )}
                            </button>
                          </td>
                        );
                      })
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Feedback Banner */}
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

      {/* Footer Save Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t theme-border pt-4">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          {isDirty ? (
            <span className="font-semibold text-amber-600 dark:text-amber-300">
              Ungespeicherte Änderungen an Befehlsberechtigungen
            </span>
          ) : (
            <span>
              <code className="font-mono">/start</code> und <code className="font-mono">/help</code> zeigen jedem Chat automatisch nur seine erlaubten Befehle.
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isDirty && (
            <button
              type="button"
              onClick={() => {
                setDraft(baseline);
                setFeedback(null);
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border theme-border px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-white/[0.06]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Zurücksetzen
            </button>
          )}
          <button
            type="button"
            disabled={saving || !isDirty}
            onClick={() => void handleSave()}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Speichere…' : 'Berechtigungen speichern'}
          </button>
        </div>
      </div>
    </div>
  );
};
