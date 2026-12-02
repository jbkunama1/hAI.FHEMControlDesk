import React, {useMemo, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  BatteryLow,
  CheckCircle2,
  Cpu,
  FileText,
  Loader2,
  Play,
  Radio,
  RefreshCw,
  Send,
  ShieldAlert,
  Sparkles,
  Terminal,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import type {
  AiAssistantConfig,
  AiCommandAction,
  CommandExecutionResult,
  ConnectionStatus,
  FhemDevice,
  FhemEventItem,
  FhemLogEntry,
} from '../types/fhem';
import {isAiEndpointConfigured, sendAiAssistantMessage} from '../lib/aiClient';

interface DiagnosticsViewProps {
  devices: FhemDevice[];
  status: ConnectionStatus;
  events: FhemEventItem[];
  logs: FhemLogEntry[];
  aiConfig: AiAssistantConfig;
  refreshing: boolean;
  onRefresh: () => Promise<void>;
  onReloadLogs: () => Promise<void>;
  onOpenDetail: (device: FhemDevice) => void;
  onExecuteAiCommand: (cmd: string, requiresConfirm: boolean) => Promise<CommandExecutionResult>;
  onOpenFullAssistant: () => void;
}

interface ConbeeBridgeInfo {
  device: FhemDevice;
  connectionState: 'online' | 'error' | 'unknown';
  stateLabel: string;
  host: string | null;
  firmware: string | null;
  apiVersion: string | null;
  zigbeeChannel: string | null;
  lastError: string | null;
}

interface AiDiagnosisResult {
  title: string;
  content: string;
  commands: AiCommandAction[];
  mode: 'openai' | 'local_helper';
  modelUsed?: string;
  latencyMs: number;
  timestamp: string;
}

function detectConbeeBridges(devices: FhemDevice[]): ConbeeBridgeInfo[] {
  const bridges = devices.filter((d) => {
    const typeLc = d.type.toLowerCase();
    const haystack = [
      d.name,
      d.alias,
      d.type,
      d.model || '',
      d.internals?.DEF || '',
      d.internals?.MODEL || '',
      d.internals?.NAME || '',
      d.attributes?.comment || '',
    ]
      .join(' ')
      .toLowerCase();

    if (typeLc === 'huebridge' || typeLc === 'deconz' || typeLc === 'zigbee' || typeLc === 'zigbee2mqtt') {
      return true;
    }
    if (
      /conbee|phoscon|deconz|raspbee|huebridge|zigbee.?bridge|zigbee.?coord|zigbee2mqtt/.test(
        haystack
      )
    ) {
      return true;
    }
    return false;
  });

  return bridges.map((device) => {
    const stateRaw =
      device.readings?.state?.Value ||
      device.internals?.STATE ||
      device.state ||
      'unbekannt';
    const stateLc = stateRaw.toLowerCase();

    const lastError =
      device.readings?.lastError?.Value ||
      device.readings?.lasterror?.Value ||
      device.internals?.LAST_ERROR ||
      null;

    const host =
      device.internals?.HOST ||
      device.readings?.ipaddress?.Value ||
      device.internals?.DEF ||
      null;

    const firmware =
      device.readings?.swversion?.Value ||
      device.readings?.firmware?.Value ||
      device.readings?.fwversion?.Value ||
      device.internals?.SWVERSION ||
      null;

    const apiVersion =
      device.readings?.apiversion?.Value ||
      device.internals?.APIVERSION ||
      null;

    const zigbeeChannel =
      device.readings?.zigbeechannel?.Value ||
      device.readings?.channel?.Value ||
      null;

    const hasExplicitError =
      device.statusTone === 'error' ||
      /disconnected|error|offline|unreachable|failed|timeout|closed|inactive|dead|missing/.test(
        stateLc
      ) ||
      Boolean(lastError && lastError.trim() && lastError.toLowerCase() !== 'none');

    const isExplicitOnline =
      !hasExplicitError &&
      /connected|initialized|opened|active|ok|online|ready|running|alive/.test(stateLc);

    const connectionState: 'online' | 'error' | 'unknown' = hasExplicitError
      ? 'error'
      : isExplicitOnline
        ? 'online'
        : 'unknown';

    return {
      device,
      connectionState,
      stateLabel: stateRaw,
      host,
      firmware,
      apiVersion,
      zigbeeChannel,
      lastError: lastError && lastError.trim() && lastError.toLowerCase() !== 'none' ? lastError : null,
    };
  });
}

// Safe formatted text renderer (no dangerouslySetInnerHTML)
function renderDiagnosisText(content: string): React.ReactNode {
  const segments = content.split(/(```[\s\S]*?```)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith('```') && seg.endsWith('```')) {
      const firstNl = seg.indexOf('\n');
      const lang = firstNl > 0 ? seg.slice(3, firstNl).trim().toLowerCase() : '';
      const code = (firstNl > 0 ? seg.slice(firstNl + 1, -3) : seg.slice(3, -3)).trim();
      if (!code || lang === 'fhem') return null;
      return (
        <pre
          key={idx}
          className="my-2 overflow-x-auto rounded-xl bg-[#0B0E14] p-3 font-mono text-xs text-slate-200 border border-slate-800"
        >
          <code>{code}</code>
        </pre>
      );
    }

    const lines = seg.split('\n');
    return (
      <div key={idx} className="space-y-1">
        {lines.map((line, lIdx) => {
          const trimmed = line.trim();
          if (!trimmed) return <div key={lIdx} className="h-1" />;
          const parts = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
          return (
            <p key={lIdx} className="leading-relaxed">
              {parts.map((part, pIdx) => {
                if (part.startsWith('`') && part.endsWith('`')) {
                  return (
                    <code
                      key={pIdx}
                      className="rounded-md bg-slate-200/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-900 dark:bg-white/10 dark:text-slate-100"
                    >
                      {part.slice(1, -1)}
                    </code>
                  );
                }
                if (part.startsWith('**') && part.endsWith('**')) {
                  return (
                    <strong key={pIdx} className="font-semibold text-slate-900 dark:text-slate-100">
                      {part.slice(2, -2)}
                    </strong>
                  );
                }
                return <React.Fragment key={pIdx}>{part}</React.Fragment>;
              })}
            </p>
          );
        })}
      </div>
    );
  });
}

export const DiagnosticsView: React.FC<DiagnosticsViewProps> = ({
  devices,
  status,
  events,
  logs,
  aiConfig,
  refreshing,
  onRefresh,
  onReloadLogs,
  onOpenDetail,
  onExecuteAiCommand,
  onOpenFullAssistant,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'devices' | 'logs' | 'events'>('devices');
  const [onlySevereLogs, setOnlySevereLogs] = useState(true);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [diagnosis, setDiagnosis] = useState<AiDiagnosisResult | null>(null);
  const [runningCmdId, setRunningCmdId] = useState<string | null>(null);
  const [reloadingLogs, setReloadingLogs] = useState(false);

  const aiReady = useMemo(() => isAiEndpointConfigured(aiConfig), [aiConfig]);

  const conbeeBridges = useMemo(() => detectConbeeBridges(devices), [devices]);

  const zigbeeStats = useMemo(() => {
    const zigbee = devices.filter((d) => d.isZigbee);
    const errors = zigbee.filter((d) => d.statusTone === 'error');
    const lowBat = zigbee.filter((d) => typeof d.battery === 'number' && d.battery <= 20);
    return {
      total: zigbee.length,
      healthy: zigbee.length - errors.length,
      errors: errors.length,
      lowBat: lowBat.length,
    };
  }, [devices]);

  const errorDevices = useMemo(
    () => devices.filter((d) => d.statusTone === 'error'),
    [devices]
  );

  const warningDevices = useMemo(
    () =>
      devices.filter(
        (d) =>
          d.statusTone === 'warning' ||
          (d.statusTone !== 'error' && typeof d.battery === 'number' && d.battery <= 20)
      ),
    [devices]
  );

  const issueDevices = useMemo(
    () => [...errorDevices, ...warningDevices],
    [errorDevices, warningDevices]
  );

  const severeLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          l.level <= 3 ||
          /error|fail|disconnect|timeout|warning|unreachable|conbee|deconz|huebridge/i.test(
            `${l.source} ${l.message}`
          )
      ),
    [logs]
  );

  const visibleLogs = onlySevereLogs ? severeLogs : logs;

  const issueEvents = useMemo(
    () => events.filter((ev) => ev.level === 'error' || ev.level === 'warn'),
    [events]
  );

  // Overall ConBee status for header badge
  const conbeeOverallState: 'online' | 'error' | 'not_found' | 'unknown' = useMemo(() => {
    if (conbeeBridges.length === 0) return 'not_found';
    if (conbeeBridges.some((b) => b.connectionState === 'error')) return 'error';
    if (conbeeBridges.every((b) => b.connectionState === 'online')) return 'online';
    return 'unknown';
  }, [conbeeBridges]);

  const buildDiagnosticsContextSummary = (): string => {
    const bridgeLines =
      conbeeBridges.length > 0
        ? conbeeBridges
            .map(
              (b) =>
                `- ${b.device.name} (${b.device.type}): Status="${b.stateLabel}" (${b.connectionState})` +
                (b.host ? `, Host/DEF=${b.host}` : '') +
                (b.firmware ? `, Firmware=${b.firmware}` : '') +
                (b.zigbeeChannel ? `, Kanal=${b.zigbeeChannel}` : '') +
                (b.lastError ? `, lastError="${b.lastError}"` : '')
            )
            .join('\n')
        : '- Kein ConBee / deCONZ / HUEBridge-Gerät in der FHEM-Geräteliste gefunden.';

    const deviceLines =
      issueDevices.length > 0
        ? issueDevices
            .slice(0, 20)
            .map(
              (d) =>
                `- ${d.name} (${d.alias}, ${d.type}, Raum: ${d.primaryRoom}): state="${d.state}", tone=${d.statusTone}` +
                (typeof d.battery === 'number' ? `, battery=${d.battery}%` : '') +
                (typeof d.linkquality === 'number' ? `, LQI=${d.linkquality}` : '')
            )
            .join('\n')
        : '- Keine Geräte mit Fehler oder Warnung.';

    const logLines =
      severeLogs.length > 0
        ? severeLogs
            .slice(0, 12)
            .map((l) => `- [${l.timestamp}] Lvl ${l.level} (${l.source}): ${l.message}`)
            .join('\n')
        : '- Keine aktuellen Logfile-Fehler geladen.';

    return [
      `FHEM-Verbindung: ${status.online ? 'Online' : 'Offline'}${status.errorMessage ? ` (${status.errorMessage})` : ''}, Longpoll: ${status.longpollState || 'off'}`,
      `ConBee / ZigBee-Bridge Status:\n${bridgeLines}`,
      `ZigBee-Mesh: ${zigbeeStats.healthy}/${zigbeeStats.total} erreichbar, ${zigbeeStats.errors} Fehler, ${zigbeeStats.lowBat} schwache Batterien`,
      `Geräte mit Fehler/Warnung (${issueDevices.length}):\n${deviceLines}`,
      `Aktuelle Logfile-Einträge (${severeLogs.length}):\n${logLines}`,
    ].join('\n\n');
  };

  const runAiDiagnosis = async (title: string, question: string) => {
    setAiLoading(true);
    setAiError(null);
    const fullPrompt = [
      question,
      '',
      'Aktueller Diagnose-Kontext aus FHEM Control Desk:',
      buildDiagnosticsContextSummary(),
      '',
      'Bitte liefere eine klare, praxisnahe Fehleranalyse auf Deutsch (Ursache, konkrete Prüfschritte) und — falls sinnvoll — ausführbare FHEM-Befehle in ```fhem```-Codeblöcken.',
    ].join('\n');

    try {
      const response = await sendAiAssistantMessage({
        prompt: fullPrompt,
        history: [],
        devices,
        config: aiConfig,
      });

      if (!response.ok) {
        setAiError(response.errorMessage || 'KI-Analyse fehlgeschlagen.');
      } else {
        setDiagnosis({
          title,
          content: response.content,
          commands: response.commands,
          mode: response.mode,
          modelUsed: response.modelUsed,
          latencyMs: response.latencyMs,
          timestamp: new Date().toLocaleTimeString('de-DE'),
        });
      }
    } catch {
      setAiError('Netzwerkfehler bei der KI-Fehleranalyse.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleRunDiagnosisCommand = async (action: AiCommandAction) => {
    if (!diagnosis) return;
    setRunningCmdId(action.id);
    const res = await onExecuteAiCommand(action.command, action.requiresConfirm);
    setRunningCmdId(null);

    setDiagnosis((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        commands: prev.commands.map((c) =>
          c.id === action.id
            ? {
                ...c,
                executed: res.ok,
                output: res.ok ? res.data || `OK (${res.latencyMs} ms)` : undefined,
                error: res.ok ? undefined : res.errorMessage || 'Befehl fehlgeschlagen',
              }
            : c
        ),
      };
    });
  };

  const handleReloadLogsClick = async () => {
    setReloadingLogs(true);
    await onReloadLogs();
    setReloadingLogs(false);
  };

  return (
    <div className="space-y-5 pb-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 theme-text shrink-0" />
            <span>Fehlerbehandlung & Diagnose</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            ConBee-/ZigBee-Verbindungsstatus, Geräte- & Logfile-Fehler sowie integrierte KI-Fehleranalyse
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleReloadLogsClick()}
            disabled={reloadingLogs}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-surface border px-3 text-xs font-semibold text-slate-700 hover:border-[var(--accent-ring)] disabled:opacity-60 dark:text-slate-200 whitespace-nowrap"
          >
            <FileText className={`h-3.5 w-3.5 ${reloadingLogs ? 'animate-pulse' : ''}`} />
            <span>Logfile laden</span>
          </button>
          <button
            type="button"
            onClick={() => void onRefresh()}
            disabled={refreshing}
            className="flex min-h-[40px] items-center gap-1.5 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold disabled:opacity-60 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Status prüfen</span>
          </button>
        </div>
      </div>

      {/* ALWAYS-VISIBLE CONBEE / ZIGBEE BRIDGE STATUS CARD */}
      <section
        aria-label="ConBee Verbindungsstatus"
        className={`rounded-3xl border p-5 space-y-4 ${
          conbeeOverallState === 'error'
            ? 'border-red-300/80 bg-red-500/[0.06] dark:border-red-500/40 dark:bg-red-500/[0.08]'
            : conbeeOverallState === 'online'
              ? 'border-emerald-300/70 theme-surface dark:border-emerald-500/35'
              : 'theme-surface border'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                conbeeOverallState === 'error'
                  ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                  : conbeeOverallState === 'online'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
              }`}
            >
              <Radio className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  ConBee / ZigBee-Verbindungsstatus
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-0.5 text-[11px] font-semibold ${
                    conbeeOverallState === 'error'
                      ? 'bg-red-500/15 text-red-700 dark:text-red-300'
                      : conbeeOverallState === 'online'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      conbeeOverallState === 'error'
                        ? 'bg-red-500'
                        : conbeeOverallState === 'online'
                          ? 'bg-emerald-500'
                          : 'bg-amber-500'
                    }`}
                  />
                  {conbeeOverallState === 'online'
                    ? 'Verbunden'
                    : conbeeOverallState === 'error'
                      ? 'Verbindungsfehler'
                      : conbeeOverallState === 'not_found'
                        ? 'Keine Bridge erkannt'
                        : 'Status unklar'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
                {conbeeBridges.length > 0
                  ? `${conbeeBridges.length} ZigBee-/ConBee-Bridge${conbeeBridges.length > 1 ? 's' : ''} in FHEM aktiv überwacht · ${zigbeeStats.healthy}/${zigbeeStats.total} ZigBee-Geräte erreichbar`
                  : 'Überwacht FHEM-Devices vom Typ HUEBridge, deCONZ, ConBee, RaspBee & ZigBee2MQTT'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void runAiDiagnosis(
                  'ConBee / ZigBee-Verbindungsanalyse',
                  'Prüfe den aktuellen ConBee / deCONZ / ZigBee-Verbindungsstatus, mögliche Verbindungsabbrüche, Funkstörungen oder Offline-ZigBee-Geräte und gib konkrete FHEM-Diagnosebefehle an.'
                )
              }
              disabled={aiLoading}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-tonal px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-60 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>ConBee mit KI prüfen</span>
            </button>
          </div>
        </div>

        {/* Detected ConBee / ZigBee Bridges Grid */}
        {conbeeBridges.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {conbeeBridges.map((bridge) => (
              <div
                key={bridge.device.name}
                className={`rounded-2xl border p-4 space-y-2.5 ${
                  bridge.connectionState === 'error'
                    ? 'border-red-300/80 bg-white/80 dark:border-red-500/40 dark:bg-[#161B22]'
                    : 'theme-border bg-[var(--m3-canvas)]/70'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {bridge.connectionState === 'online' ? (
                        <Wifi className="h-4 w-4 shrink-0 text-emerald-500" />
                      ) : bridge.connectionState === 'error' ? (
                        <WifiOff className="h-4 w-4 shrink-0 text-red-500" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
                      )}
                      <span className="font-display text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                        {bridge.device.alias || bridge.device.name}
                      </span>
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {bridge.device.name} · {bridge.device.type}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDetail(bridge.device)}
                    className="min-h-[34px] rounded-xl theme-surface-alt px-2.5 text-[11px] font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 shrink-0"
                  >
                    Details
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div className="rounded-xl border theme-border bg-[var(--m3-surface)] px-3 py-2">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Verbindungsstatus</div>
                    <div
                      className={`mt-0.5 font-mono font-semibold truncate ${
                        bridge.connectionState === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : bridge.connectionState === 'online'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {bridge.stateLabel}
                    </div>
                  </div>
                  <div className="rounded-xl border theme-border bg-[var(--m3-surface)] px-3 py-2">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400">Host / Ziel</div>
                    <div className="mt-0.5 font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {bridge.host || '—'}
                    </div>
                  </div>
                  {(bridge.firmware || bridge.zigbeeChannel) && (
                    <>
                      <div className="rounded-xl border theme-border bg-[var(--m3-surface)] px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">Firmware / API</div>
                        <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                          {bridge.firmware || bridge.apiVersion || '—'}
                        </div>
                      </div>
                      <div className="rounded-xl border theme-border bg-[var(--m3-surface)] px-3 py-2">
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">ZigBee-Kanal</div>
                        <div className="mt-0.5 font-mono text-slate-800 dark:text-slate-200 truncate">
                          {bridge.zigbeeChannel || '—'}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {bridge.lastError && (
                  <div className="rounded-xl border border-red-300/70 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300">
                    <span className="font-semibold">Letzter Fehler: </span>
                    <span className="font-mono break-all">{bridge.lastError}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 text-xs">
              <div className="font-semibold text-slate-800 dark:text-slate-200">
                Kein ConBee- / deCONZ-Device in der aktuellen FHEM-Liste gefunden
              </div>
              <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                Sobald in FHEM ein <code className="font-mono">HUEBridge</code>-, <code className="font-mono">deCONZ</code>- oder <code className="font-mono">ConBee</code>-Device definiert ist, wird dessen Live-Verbindungsstatus hier permanent angezeigt.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void onExecuteAiCommand('list TYPE=HUEBridge', false)}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 shrink-0 whitespace-nowrap"
            >
              <Terminal className="h-3.5 w-3.5" />
              <span>Bridges abfragen</span>
            </button>
          </div>
        )}

        {/* ZigBee Mesh Quick Telemetry Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/60 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">ZigBee gesamt</div>
            <div className="mt-0.5 font-display text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
              {zigbeeStats.total}
            </div>
          </div>
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/60 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">ZigBee erreichbar</div>
            <div className="mt-0.5 font-display text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
              {zigbeeStats.healthy}
            </div>
          </div>
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/60 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">ZigBee Fehler</div>
            <div
              className={`mt-0.5 font-display text-lg font-bold tabular-nums ${
                zigbeeStats.errors > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {zigbeeStats.errors}
            </div>
          </div>
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/60 px-3.5 py-2.5">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Schwache Batterien (≤20%)</div>
            <div
              className={`mt-0.5 font-display text-lg font-bold tabular-nums ${
                zigbeeStats.lowBat > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-slate-100'
              }`}
            >
              {zigbeeStats.lowBat}
            </div>
          </div>
        </div>
      </section>

      {/* Diagnostic Overview KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border theme-surface p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Gerätefehler</span>
            <AlertTriangle className={`h-4 w-4 ${errorDevices.length > 0 ? 'text-red-500' : 'text-emerald-500'}`} />
          </div>
          <div
            className={`mt-1 font-display text-2xl font-bold tabular-nums ${
              errorDevices.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {errorDevices.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {errorDevices.length === 0 ? 'Alle Geräte ohne Fehler' : 'Sofortige Prüfung empfohlen'}
          </div>
        </div>

        <div className="rounded-2xl border theme-surface p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Warnungen & Batterien</span>
            <BatteryLow className={`h-4 w-4 ${warningDevices.length > 0 ? 'text-amber-500' : 'text-slate-400'}`} />
          </div>
          <div
            className={`mt-1 font-display text-2xl font-bold tabular-nums ${
              warningDevices.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-900 dark:text-slate-100'
            }`}
          >
            {warningDevices.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Warnmeldungen oder Batterie ≤ 20 %
          </div>
        </div>

        <div className="rounded-2xl border theme-surface p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>Logfile-Auffälligkeiten</span>
            <FileText className="h-4 w-4 theme-text" />
          </div>
          <div className="mt-1 font-display text-2xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
            {severeLogs.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            von {logs.length} geladenen Einträgen
          </div>
        </div>

        <div className="rounded-2xl border theme-surface p-4">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>FHEM-Server</span>
            {status.online ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
            ) : (
              <WifiOff className="h-4 w-4 text-red-500" />
            )}
          </div>
          <div
            className={`mt-1 font-display text-2xl font-bold ${
              status.online ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {status.online ? 'Online' : 'Getrennt'}
          </div>
          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {status.latencyMs !== null ? `${status.latencyMs} ms · ` : ''}
            {status.longpollState === 'connected' ? 'Longpoll aktiv' : 'Polling'}
          </div>
        </div>
      </div>

      {/* INTEGRATED AI TROUBLESHOOTING PANEL */}
      <section aria-label="KI-Fehleranalyse" className="rounded-3xl border theme-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl theme-tonal">
              <Sparkles className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                KI-gestützte Fehlerbehandlung
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {aiReady
                  ? `Aktiv: ${aiConfig.model} — analysiert ConBee-Status, fehlerhafte Geräte & FHEM-Logs`
                  : 'Lokaler FHEM-Diagnosehelfer aktiv (für volle KI-Analyse Endpunkt im KI-Assistenten hinterlegen)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenFullAssistant}
            className="min-h-[36px] rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 whitespace-nowrap"
          >
            KI-Assistent öffnen
          </button>
        </div>

        {/* Quick AI Diagnosis Action Buttons */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={aiLoading}
            onClick={() =>
              void runAiDiagnosis(
                'Gesamtdiagnose (System, ConBee & Geräte)',
                'Analysiere alle aktuellen Fehler, Warnungen, den ConBee/ZigBee-Status und die FHEM-Logfile-Einträge. Priorisiere die wichtigsten Ursachen und schlage konkrete Behebungsbefehle vor.'
              )
            }
            className="flex min-h-[40px] items-center gap-2 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold disabled:opacity-60"
          >
            {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wrench className="h-4 w-4" />}
            <span>Alle Fehler mit KI analysieren</span>
          </button>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() =>
              void runAiDiagnosis(
                'Logfile-Ursachenanalyse',
                'Werte die aktuellen FHEM-Logfile-Fehler und Warnungen aus, erkläre die wahrscheinlichste Ursache und nenne passende FHEM-Befehle zur Behebung.'
              )
            }
            className="flex min-h-[40px] items-center gap-2 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 disabled:opacity-60 dark:text-slate-200"
          >
            <FileText className="h-3.5 w-3.5 theme-text" />
            <span>Logfile-Fehler auswerten</span>
          </button>

          <button
            type="button"
            disabled={aiLoading}
            onClick={() =>
              void runAiDiagnosis(
                'ZigBee-Mesh & Batteriewarnungen',
                'Prüfe mein ZigBee-Netzwerk, nicht erreichbare Geräte und schwache Batterien und empfehle konkrete Schritte zur Stabilisierung.'
              )
            }
            className="flex min-h-[40px] items-center gap-2 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 disabled:opacity-60 dark:text-slate-200"
          >
            <Radio className="h-3.5 w-3.5 theme-text" />
            <span>ZigBee-Mesh prüfen</span>
          </button>
        </div>

        {/* Custom Question Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = aiPrompt.trim();
            if (!q || aiLoading) return;
            setAiPrompt('');
            void runAiDiagnosis('Individuelle KI-Fehleranalyse', q);
          }}
          className="flex gap-2"
        >
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder="Fehlerfrage an die KI (z. B. Warum meldet mein ConBee-Stick disconnected?)..."
            className="min-h-[44px] flex-1 rounded-xl border theme-border bg-[var(--m3-canvas)] px-3.5 text-xs sm:text-sm text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:text-slate-100"
          />
          <button
            type="submit"
            disabled={aiLoading || !aiPrompt.trim()}
            className="flex min-h-[44px] items-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-50 shrink-0"
          >
            {aiLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span className="hidden sm:inline">Analysieren</span>
          </button>
        </form>

        {aiError && (
          <div className="rounded-2xl border border-red-300/80 bg-red-500/10 px-4 py-3 text-xs text-red-700 dark:border-red-500/40 dark:text-red-300">
            {aiError}
          </div>
        )}

        {/* AI Diagnosis Output */}
        {diagnosis && (
          <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b theme-border pb-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Sparkles className="h-4 w-4 theme-text" />
                <span>{diagnosis.title}</span>
              </div>
              <div className="flex items-center gap-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                <span>{diagnosis.modelUsed || (diagnosis.mode === 'openai' ? 'KI' : 'Lokaler Helfer')}</span>
                <span>·</span>
                <span>{diagnosis.latencyMs} ms</span>
                <span>·</span>
                <span>{diagnosis.timestamp}</span>
              </div>
            </div>

            <div className="text-xs sm:text-[13px] text-slate-700 dark:text-slate-200">
              {renderDiagnosisText(diagnosis.content)}
            </div>

            {diagnosis.commands.length > 0 && (
              <div className="space-y-2 pt-2 border-t theme-border">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Vorgeschlagene FHEM-Befehle
                </div>
                {diagnosis.commands.map((cmd) => (
                  <div
                    key={cmd.id}
                    className="rounded-xl border theme-border bg-[var(--m3-surface)] p-3 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <code className="font-mono text-xs text-slate-900 dark:text-slate-100 break-all">
                        {cmd.command}
                      </code>
                      <button
                        type="button"
                        disabled={runningCmdId === cmd.id}
                        onClick={() => void handleRunDiagnosisCommand(cmd)}
                        className="flex min-h-[34px] items-center gap-1.5 rounded-lg theme-btn-primary px-3 text-xs font-semibold disabled:opacity-60 shrink-0"
                      >
                        {runningCmdId === cmd.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Play className="h-3.5 w-3.5" />
                        )}
                        <span>{cmd.requiresConfirm ? 'Prüfen & ausführen' : 'Ausführen'}</span>
                      </button>
                    </div>
                    {cmd.output && (
                      <pre className="max-h-36 overflow-auto rounded-lg bg-[#0B0E14] p-2.5 font-mono text-[11px] text-emerald-300">
                        {cmd.output}
                      </pre>
                    )}
                    {cmd.error && (
                      <div className="rounded-lg bg-red-500/10 px-2.5 py-1.5 text-xs text-red-600 dark:text-red-400">
                        {cmd.error}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {/* PROBLEM DETAILS TABS */}
      <section className="rounded-3xl border theme-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl border theme-border bg-[var(--m3-canvas)] p-1">
            <button
              type="button"
              onClick={() => setActiveSubTab('devices')}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                activeSubTab === 'devices' ? 'theme-tonal' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>Geräte ({issueDevices.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('logs')}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                activeSubTab === 'logs' ? 'theme-tonal' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Logfile ({severeLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('events')}
              className={`flex min-h-[38px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                activeSubTab === 'events' ? 'theme-tonal' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>Fehler-Events ({issueEvents.length})</span>
            </button>
          </div>

          {activeSubTab === 'logs' && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={onlySevereLogs}
                onChange={(e) => setOnlySevereLogs(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--accent-primary)]"
              />
              <span>Nur Fehler & Warnungen</span>
            </label>
          )}
        </div>

        {/* SUBTAB 1: DEVICE ISSUES */}
        {activeSubTab === 'devices' && (
          <>
            {issueDevices.length === 0 ? (
              <div className="rounded-2xl border border-dashed theme-border p-8 text-center space-y-1.5">
                <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-500" />
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Keine Gerätefehler oder Batteriewarnungen erkannt
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Alle {devices.length} Geräte melden aktuell einen unauffälligen Betriebszustand.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {issueDevices.map((dev) => {
                  const isErr = dev.statusTone === 'error';
                  return (
                    <div
                      key={dev.name}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl border p-3.5 ${
                        isErr
                          ? 'border-red-300/70 bg-red-500/[0.05] dark:border-red-500/35'
                          : 'border-amber-300/70 bg-amber-500/[0.05] dark:border-amber-500/35'
                      }`}
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`h-2 w-2 rounded-full shrink-0 ${
                              isErr ? 'bg-red-500' : 'bg-amber-500'
                            }`}
                          />
                          <span className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {dev.alias || dev.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {dev.name} · {dev.type}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                          <span>Raum: {dev.primaryRoom}</span>
                          <span className="font-mono font-semibold">Status: {dev.state}</span>
                          {typeof dev.battery === 'number' && (
                            <span
                              className={
                                dev.battery <= 20
                                  ? 'font-semibold text-amber-600 dark:text-amber-400'
                                  : ''
                              }
                            >
                              Batterie: {dev.battery}%
                            </span>
                          )}
                          {typeof dev.linkquality === 'number' && <span>LQI: {dev.linkquality}</span>}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenDetail(dev)}
                          className="min-h-[36px] rounded-xl theme-surface border px-3 text-xs font-semibold text-slate-700 hover:border-[var(--accent-ring)] dark:text-slate-200"
                        >
                          Details
                        </button>
                        <button
                          type="button"
                          disabled={aiLoading}
                          onClick={() =>
                            void runAiDiagnosis(
                              `KI-Hilfe für ${dev.alias || dev.name}`,
                              `Das FHEM-Gerät "${dev.name}" (Typ: ${dev.type}, Raum: ${dev.primaryRoom}, Status: "${dev.state}"${typeof dev.battery === 'number' ? `, Batterie: ${dev.battery}%` : ''}${typeof dev.linkquality === 'number' ? `, LQI: ${dev.linkquality}` : ''}) meldet ein Problem. Was ist die wahrscheinlichste Ursache und wie behebe ich es in FHEM?`
                            )
                          }
                          className="flex min-h-[36px] items-center gap-1.5 rounded-xl theme-tonal px-3 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>KI-Hilfe</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}

        {/* SUBTAB 2: LOGFILE ERRORS */}
        {activeSubTab === 'logs' && (
          <div className="max-h-[420px] overflow-y-auto rounded-2xl bg-[#0B0E14] p-3 font-mono text-xs divide-y divide-slate-800/70">
            {visibleLogs.length === 0 ? (
              <div className="py-8 text-center text-slate-400 font-sans text-xs">
                Keine passenden Logfile-Einträge geladen. Klicke oben auf „Logfile laden“, um aktuelle Einträge abzurufen.
              </div>
            ) : (
              visibleLogs.map((entry) => (
                <div key={entry.id} className="py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <span className="tabular-nums">{entry.timestamp}</span>
                      <span
                        className={`font-semibold ${
                          entry.level <= 1
                            ? 'text-red-400'
                            : entry.level === 2
                              ? 'text-amber-400'
                              : 'text-blue-400'
                        }`}
                      >
                        Level {entry.level}
                      </span>
                      <span className="text-slate-300">[{entry.source}]</span>
                    </div>
                    <div className="text-slate-200 leading-relaxed break-words">{entry.message}</div>
                  </div>
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={() =>
                      void runAiDiagnosis(
                        `Log-Erklärung (${entry.source})`,
                        `Erkläre diesen FHEM-Logeintrag und wie ich das Problem beheben kann:\n[${entry.timestamp}] Level ${entry.level} [${entry.source}]: ${entry.message}`
                      )
                    }
                    className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1.5 font-sans text-[11px] font-semibold text-slate-200 hover:bg-white/20 disabled:opacity-50"
                  >
                    KI-Hilfe
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {/* SUBTAB 3: ERROR EVENTS */}
        {activeSubTab === 'events' && (
          <div className="max-h-[420px] overflow-y-auto rounded-2xl bg-[#0B0E14] p-3 font-mono text-xs divide-y divide-slate-800/70">
            {issueEvents.length === 0 ? (
              <div className="py-8 text-center text-slate-400 font-sans text-xs">
                Keine Warnungs- oder Fehler-Events in dieser Sitzung aufgezeichnet.
              </div>
            ) : (
              issueEvents.map((ev) => (
                <div key={ev.id} className="py-2 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-3">
                  <span className="text-[11px] tabular-nums text-slate-500 shrink-0">{ev.timestamp}</span>
                  <span className="text-blue-400 shrink-0">{ev.deviceType}</span>
                  <span className="font-semibold text-slate-100 shrink-0">{ev.device}</span>
                  <span
                    className={`break-all ${
                      ev.level === 'error' ? 'text-red-400' : 'text-amber-300'
                    }`}
                  >
                    {ev.event}
                  </span>
                </div>
              ))
            )}
          </div>
        )}
      </section>
    </div>
  );
};
