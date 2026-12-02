import React, {useEffect, useMemo, useState} from 'react';
import {
  Check,
  Code2,
  Copy,
  FileCode2,
  List,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Terminal,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type {FhemDevice} from '../types/fhem';
import {buildDeviceRawDefinition, splitFhemRawDefinitionCommands} from '../lib/fhemAdminParser';

interface DeviceFhemAdminPanelProps {
  device: FhemDevice;
  unsavedChanges?: boolean;
  onExecuteCommand: (cmd: string) => Promise<{ok: boolean; data: string; errorMessage?: string}>;
  onSelectDeviceName?: (deviceName: string) => void;
  onSaveConfig?: () => void;
}

interface CommandFeedback {
  ok: boolean;
  command: string;
  output: string;
}

const PRIORITY_INTERNALS = ['NAME', 'TYPE', 'DEF', 'STATE', 'NR', 'FUUID', 'CFGFN', 'IODev', 'CHANGED'];

export const DeviceFhemAdminPanel: React.FC<DeviceFhemAdminPanelProps> = ({
  device,
  unsavedChanges = false,
  onExecuteCommand,
  onSelectDeviceName,
  onSaveConfig,
}) => {
  // DEF / defmod editor
  const [defDraft, setDefDraft] = useState(device.def || '');
  const [defModMode, setDefModMode] = useState(false);
  const [typeDraft, setTypeDraft] = useState(device.type || '');
  const [savingDef, setSavingDef] = useState(false);

  // Rename / Copy / setstate / trigger
  const [renameDraft, setRenameDraft] = useState(device.name);
  const [copyDraft, setCopyDraft] = useState(`${device.name}_Kopie`);
  const [copiedDeviceName, setCopiedDeviceName] = useState<string | null>(null);
  const [setstateDraft, setSetstateDraft] = useState(device.state || '');
  const [triggerEventDraft, setTriggerEventDraft] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Internals copy feedback & filter
  const [copiedInternalKey, setCopiedInternalKey] = useState<string | null>(null);

  // list <device> output viewer
  const [listOutput, setListOutput] = useState<string | null>(null);

  // Raw Definition editor (FHEMWEB "Raw definition")
  const [rawDefText, setRawDefText] = useState(() => buildDeviceRawDefinition(device));
  const [loadingRawDef, setLoadingRawDef] = useState(false);
  const [executingRawDef, setExecutingRawDef] = useState(false);
  const [rawDefLog, setRawDefLog] = useState<Array<{cmd: string; ok: boolean; msg: string}>>([]);

  // Free raw FHEM command
  const [freeCmd, setFreeCmd] = useState('');
  const [feedback, setFeedback] = useState<CommandFeedback | null>(null);

  useEffect(() => {
    setDefDraft(device.def || '');
    setTypeDraft(device.type || '');
    setRenameDraft(device.name);
    setCopyDraft(`${device.name}_Kopie`);
    setSetstateDraft(device.state || '');
    setRawDefText(buildDeviceRawDefinition(device));
    setListOutput(null);
    setRawDefLog([]);
    setCopiedDeviceName(null);
    setFeedback(null);
  }, [device.name]);

  // Keep DEF draft synced when device.def updates remotely (only if user hasn't modified it)
  useEffect(() => {
    setDefDraft(device.def || '');
    setTypeDraft(device.type || '');
  }, [device.def, device.type]);

  const sortedInternals = useMemo(() => {
    const entries = Object.entries(device.internals || {});
    return entries.sort(([a], [b]) => {
      const idxA = PRIORITY_INTERNALS.indexOf(a);
      const idxB = PRIORITY_INTERNALS.indexOf(b);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return a.localeCompare(b, 'en');
    });
  }, [device.internals]);

  const defCommandPreview = defModMode
    ? `defmod ${device.name} ${typeDraft.trim() || device.type}${defDraft.trim() ? ` ${defDraft.trim()}` : ''}`
    : `modify ${device.name} ${defDraft.trim()}`;

  const handleSaveDef = async () => {
    const trimmedDef = defDraft.trim();
    const trimmedType = typeDraft.trim() || device.type;
    if (!defModMode && !trimmedDef) return;
    if (defModMode && !trimmedType) return;

    setSavingDef(true);
    const cmd = defModMode
      ? `defmod ${device.name} ${trimmedType}${trimmedDef ? ` ${trimmedDef}` : ''}`
      : `modify ${device.name} ${trimmedDef}`;
    const res = await onExecuteCommand(cmd);
    setSavingDef(false);
    setFeedback({
      ok: res.ok,
      command: cmd,
      output: res.ok ? res.data || 'DEF erfolgreich geändert.' : res.errorMessage || 'DEF konnte nicht geändert werden.',
    });
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    const nextName = renameDraft.trim();
    if (!nextName || nextName === device.name) return;
    if (!/^[A-Za-z0-9._-]+$/.test(nextName)) {
      setFeedback({
        ok: false,
        command: `rename ${device.name} ${nextName}`,
        output: 'Ungültiger FHEM-Gerätename. Erlaubt sind Buchstaben, Zahlen, Punkt, Unterstrich und Bindestrich.',
      });
      return;
    }
    setBusyAction('rename');
    const cmd = `rename ${device.name} ${nextName}`;
    const res = await onExecuteCommand(cmd);
    setBusyAction(null);
    setFeedback({
      ok: res.ok,
      command: cmd,
      output: res.ok ? res.data || `Gerät erfolgreich in "${nextName}" umbenannt.` : res.errorMessage || 'Umbenennen fehlgeschlagen.',
    });
    if (res.ok && onSelectDeviceName) {
      onSelectDeviceName(nextName);
    }
  };

  const handleCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetName = copyDraft.trim();
    if (!targetName || targetName === device.name) return;
    if (!/^[A-Za-z0-9._-]+$/.test(targetName)) {
      setFeedback({
        ok: false,
        command: `copy ${device.name} ${targetName}`,
        output: 'Ungültiger Zielname. Erlaubt sind Buchstaben, Zahlen, Punkt, Unterstrich und Bindestrich.',
      });
      return;
    }
    setBusyAction('copy');
    const cmd = `copy ${device.name} ${targetName}`;
    const res = await onExecuteCommand(cmd);
    setBusyAction(null);
    setFeedback({
      ok: res.ok,
      command: cmd,
      output: res.ok ? res.data || `Kopie "${targetName}" wurde angelegt.` : res.errorMessage || 'Kopieren fehlgeschlagen.',
    });
    if (res.ok) {
      setCopiedDeviceName(targetName);
    }
  };

  const handleListDevice = async () => {
    setBusyAction('list');
    const cmd = `list ${device.name}`;
    const res = await onExecuteCommand(cmd);
    setBusyAction(null);
    if (res.ok) {
      setListOutput(res.data || '(keine Ausgabe)');
    } else {
      setFeedback({
        ok: false,
        command: cmd,
        output: res.errorMessage || 'list fehlgeschlagen.',
      });
    }
  };

  const handleTrigger = async () => {
    setBusyAction('trigger');
    const extra = triggerEventDraft.trim();
    const cmd = extra ? `trigger ${device.name} ${extra}` : `trigger ${device.name}`;
    const res = await onExecuteCommand(cmd);
    setBusyAction(null);
    setFeedback({
      ok: res.ok,
      command: cmd,
      output: res.ok ? res.data || 'Event ausgelöst (trigger).' : res.errorMessage || 'trigger fehlgeschlagen.',
    });
  };

  const handleSetState = async () => {
    const val = setstateDraft.trim();
    if (!val) return;
    setBusyAction('setstate');
    const cmd = `setstate ${device.name} ${val}`;
    const res = await onExecuteCommand(cmd);
    setBusyAction(null);
    setFeedback({
      ok: res.ok,
      command: cmd,
      output: res.ok ? res.data || `STATE ohne Event auf "${val}" gesetzt.` : res.errorMessage || 'setstate fehlgeschlagen.',
    });
  };

  const handleLoadRawDefinition = async () => {
    setLoadingRawDef(true);
    const res = await onExecuteCommand(`list -r ${device.name}`);
    setLoadingRawDef(false);
    if (res.ok && res.data.trim()) {
      setRawDefText(res.data.trim());
      setFeedback({
        ok: true,
        command: `list -r ${device.name}`,
        output: 'Aktuelle Raw Definition vom FHEM-Server geladen.',
      });
    } else {
      const fallback = buildDeviceRawDefinition(device);
      setRawDefText(fallback);
      setFeedback({
        ok: true,
        command: `list -r ${device.name}`,
        output: 'Raw Definition aus den aktuellen Gerätedaten generiert.',
      });
    }
  };

  const handleExecuteRawDefinition = async () => {
    const cmds = splitFhemRawDefinitionCommands(rawDefText);
    if (cmds.length === 0) return;

    setExecutingRawDef(true);
    const logs: Array<{cmd: string; ok: boolean; msg: string}> = [];
    for (const cmd of cmds) {
      const res = await onExecuteCommand(cmd);
      logs.push({
        cmd,
        ok: res.ok,
        msg: res.ok ? res.data.trim() || 'OK' : res.errorMessage || 'Fehler',
      });
    }
    setRawDefLog(logs);
    setExecutingRawDef(false);
    const failed = logs.filter((l) => !l.ok).length;
    setFeedback({
      ok: failed === 0,
      command: `Raw definition (${cmds.length} Befehle)`,
      output:
        failed === 0
          ? `Alle ${cmds.length} Befehle der Raw Definition erfolgreich ausgeführt.`
          : `${cmds.length - failed} von ${cmds.length} Befehlen erfolgreich, ${failed} mit Fehler.`,
    });
  };

  const handleRunFreeCmd = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = freeCmd.trim();
    if (!trimmed) return;
    setBusyAction('free');
    const res = await onExecuteCommand(trimmed);
    setBusyAction(null);
    setFeedback({
      ok: res.ok,
      command: trimmed,
      output: res.ok ? res.data.trim() || 'Befehl ausgeführt (OK).' : res.errorMessage || 'Befehl fehlgeschlagen.',
    });
    if (res.ok) setFreeCmd('');
  };

  const copyText = (key: string, val: string) => {
    void navigator.clipboard?.writeText(val);
    setCopiedInternalKey(key);
    window.setTimeout(() => setCopiedInternalKey(null), 1500);
  };

  return (
    <div className="space-y-4">
      {/* Live Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-2xl border p-3.5 text-xs ${
            feedback.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
              : 'border-red-500/30 bg-red-500/10 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="font-mono text-[11px] font-semibold opacity-80 truncate">{feedback.command}</div>
              <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-xs">{feedback.output}</pre>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Meldung schließen"
              className="rounded-lg p-1 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 1. DEF Editor (modify / defmod) */}
      <div className="rounded-2xl border theme-border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Pencil className="h-4 w-4 theme-text" />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Definition (DEF) bearbeiten
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Wie in FHEMWEB: DEF direkt über <span className="font-mono">modify</span> oder <span className="font-mono">defmod</span> ändern
              </div>
            </div>
          </div>
          <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={defModMode}
              onChange={(e) => setDefModMode(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--accent-primary)]"
            />
            TYPE + DEF (<span className="font-mono">defmod</span>)
          </label>
        </div>

        {defModMode && (
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              FHEM-Modultyp (TYPE)
            </label>
            <input
              type="text"
              value={typeDraft}
              onChange={(e) => setTypeDraft(e.target.value)}
              placeholder="z. B. DOIF, at, notify, MQTT2_DEVICE, HUEDevice"
              className="min-h-[40px] w-full rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
            />
          </div>
        )}

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            DEF-Ausdruck (mehrzeilig möglich für DOIF, notify, at, Perl-Code)
          </label>
          <textarea
            rows={Math.min(10, Math.max(3, (defDraft.match(/\n/g)?.length ?? 0) + 2))}
            value={defDraft}
            onChange={(e) => setDefDraft(e.target.value)}
            placeholder="DEF-Parameter eingeben..."
            spellCheck={false}
            className="w-full rounded-xl border theme-border bg-white p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
          />
        </div>

        <div className="rounded-xl bg-slate-100/90 px-3 py-2 font-mono text-[11px] text-slate-600 break-all dark:bg-white/[0.04] dark:text-slate-300">
          {defCommandPreview}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSaveDef}
            disabled={savingDef || (!defModMode && !defDraft.trim())}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            {savingDef ? 'Wird gespeichert...' : defModMode ? 'defmod ausführen' : 'DEF speichern (modify)'}
          </button>
          <button
            type="button"
            onClick={() => {
              setDefDraft(device.def || '');
              setTypeDraft(device.type || '');
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Zurücksetzen
          </button>
        </div>
      </div>

      {/* 2. FHEM Device Actions: rename, copy, setstate, trigger, list, save */}
      <div className="rounded-2xl border theme-border p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 theme-text" />
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Geräte-Aktionen (Original FHEM)
            </div>
          </div>
          {onSaveConfig && (
            <button
              type="button"
              onClick={onSaveConfig}
              className={`flex min-h-[34px] items-center gap-1.5 rounded-xl px-3 text-[11px] font-semibold transition-colors ${
                unsavedChanges
                  ? 'bg-amber-500 text-white hover:bg-amber-600'
                  : 'theme-tonal hover:opacity-90'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              save (fhem.cfg){unsavedChanges ? ' *' : ''}
            </button>
          )}
        </div>

        {/* Rename */}
        <form onSubmit={handleRename} className="space-y-1.5">
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Umbenennen (<span className="font-mono">rename {device.name} &lt;neu&gt;</span>)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Neuer FHEM-Gerätename"
              className="min-h-[40px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busyAction === 'rename' || !renameDraft.trim() || renameDraft.trim() === device.name}
              className="min-h-[40px] rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-800 hover:opacity-85 disabled:opacity-45 dark:text-slate-100 whitespace-nowrap"
            >
              Umbenennen
            </button>
          </div>
        </form>

        {/* Copy */}
        <form onSubmit={handleCopy} className="space-y-1.5">
          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Duplizieren (<span className="font-mono">copy {device.name} &lt;kopie&gt;</span>)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              value={copyDraft}
              onChange={(e) => setCopyDraft(e.target.value)}
              placeholder="Name für Kopie"
              className="min-h-[40px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busyAction === 'copy' || !copyDraft.trim() || copyDraft.trim() === device.name}
              className="min-h-[40px] rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-800 hover:opacity-85 disabled:opacity-45 dark:text-slate-100 whitespace-nowrap"
            >
              Kopieren
            </button>
          </div>
          {copiedDeviceName && onSelectDeviceName && (
            <button
              type="button"
              onClick={() => onSelectDeviceName(copiedDeviceName)}
              className="text-[11px] font-semibold theme-text hover:underline"
            >
              → Kopie „{copiedDeviceName}“ jetzt öffnen
            </button>
          )}
        </form>

        {/* setstate & trigger */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-slate-100 dark:border-white/[0.06]">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Status setzen ohne Event (<span className="font-mono">setstate</span>)
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={setstateDraft}
                onChange={(e) => setSetstateDraft(e.target.value)}
                placeholder="z. B. off, initialized"
                className="min-h-[38px] min-w-0 flex-1 rounded-xl border theme-border bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleSetState}
                disabled={busyAction === 'setstate' || !setstateDraft.trim()}
                className="min-h-[38px] rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 disabled:opacity-45 dark:text-slate-200"
              >
                Setzen
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Event auslösen (<span className="font-mono">trigger</span>)
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={triggerEventDraft}
                onChange={(e) => setTriggerEventDraft(e.target.value)}
                placeholder="Event (optional)"
                className="min-h-[38px] min-w-0 flex-1 rounded-xl border theme-border bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleTrigger}
                disabled={busyAction === 'trigger'}
                className="flex min-h-[38px] items-center gap-1 rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
              >
                <Zap className="h-3.5 w-3.5" />
                Trigger
              </button>
            </div>
          </div>
        </div>

        {/* list <device> quick button */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleListDevice}
            disabled={busyAction === 'list'}
            className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-tonal px-3.5 text-xs font-semibold hover:opacity-90"
          >
            <List className="h-3.5 w-3.5" />
            {busyAction === 'list' ? 'Lade list...' : `list ${device.name} anzeigen`}
          </button>
          {listOutput !== null && (
            <button
              type="button"
              onClick={() => setListOutput(null)}
              className="min-h-[38px] rounded-xl px-3 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
            >
              Ausgabe ausblenden
            </button>
          )}
        </div>

        {listOutput !== null && (
          <pre className="max-h-64 overflow-auto rounded-xl border theme-border bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
            {listOutput}
          </pre>
        )}
      </div>

      {/* 3. Internals Table */}
      <div className="rounded-2xl border theme-border overflow-hidden">
        <div className="flex items-center justify-between border-b theme-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Code2 className="h-4 w-4 theme-text" />
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Internals ({sortedInternals.length})
            </span>
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">Nur lesbar (FHEM-Systemwerte)</span>
        </div>
        <div className="divide-y divide-slate-100 dark:divide-white/[0.06] max-h-64 overflow-y-auto">
          {sortedInternals.length === 0 ? (
            <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">Keine Internals vorhanden.</div>
          ) : (
            sortedInternals.map(([iKey, iVal]) => (
              <div key={iKey} className="flex items-start justify-between gap-3 px-4 py-2 text-xs">
                <span className="font-mono font-semibold text-slate-600 dark:text-slate-300 shrink-0 min-w-[90px]">
                  {iKey}
                </span>
                <span className="flex-1 break-all font-mono text-slate-900 dark:text-slate-100 text-right">
                  {iVal}
                </span>
                <button
                  type="button"
                  onClick={() => copyText(iKey, iVal)}
                  aria-label={`${iKey} kopieren`}
                  title="Wert kopieren"
                  className="shrink-0 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/[0.08] dark:hover:text-slate-200"
                >
                  {copiedInternalKey === iKey ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 4. Raw Definition Editor (FHEMWEB "Raw definition") */}
      <div className="rounded-2xl border theme-border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCode2 className="h-4 w-4 theme-text" />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Raw Definition (wie FHEMWEB)
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Komplette <span className="font-mono">defmod</span>- &amp; <span className="font-mono">attr</span>-Definition bearbeiten oder einfügen
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLoadRawDefinition}
            disabled={loadingRawDef}
            className="flex min-h-[34px] items-center gap-1.5 rounded-xl theme-surface-alt px-3 text-[11px] font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingRawDef ? 'animate-spin' : ''}`} />
            list -r laden
          </button>
        </div>

        <textarea
          rows={9}
          value={rawDefText}
          onChange={(e) => setRawDefText(e.target.value)}
          spellCheck={false}
          className="w-full rounded-xl border theme-border bg-white p-3 font-mono text-[11px] leading-relaxed text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExecuteRawDefinition}
            disabled={executingRawDef || !rawDefText.trim()}
            className="flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5" />
            {executingRawDef ? 'Führe Befehle aus...' : 'Raw Definition ausführen'}
          </button>
          <button
            type="button"
            onClick={() => {
              setRawDefText(buildDeviceRawDefinition(device));
              setRawDefLog([]);
            }}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Neu generieren
          </button>
        </div>

        {rawDefLog.length > 0 && (
          <div className="rounded-xl border theme-border bg-slate-50 p-2.5 space-y-1 max-h-40 overflow-y-auto dark:bg-black/25">
            {rawDefLog.map((entry, idx) => (
              <div key={`${entry.cmd}-${idx}`} className="flex items-start gap-2 font-mono text-[11px]">
                <span className={entry.ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                  {entry.ok ? '✓' : '✕'}
                </span>
                <span className="min-w-0 flex-1 break-all text-slate-700 dark:text-slate-300">
                  {entry.cmd}
                  {entry.msg && entry.msg !== 'OK' && (
                    <span className="ml-1.5 opacity-75">→ {entry.msg}</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 5. Free FHEM Command Line */}
      <form onSubmit={handleRunFreeCmd} className="rounded-2xl border theme-border p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <Terminal className="h-4 w-4 theme-text" />
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Freier FHEM-Befehl (Konsole)
          </div>
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={freeCmd}
            onChange={(e) => setFreeCmd(e.target.value)}
            placeholder={`z. B. setreading ${device.name} info ok oder attr ${device.name} verbose 3`}
            className="min-h-[42px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={busyAction === 'free' || !freeCmd.trim()}
            className="flex min-h-[42px] items-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="h-3.5 w-3.5" />
            Ausführen
          </button>
        </div>
      </form>
    </div>
  );
};
