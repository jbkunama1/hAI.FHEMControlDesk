import React, {useEffect, useMemo, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ImagePlus,
  LineChart,
  Minus,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Save,
  Send,
  Square,
  Star,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {FhemDevice} from '../types/fhem';
import {generateDeviceHistory} from '../lib/fhemSeedData';
import {extractChartableReadings} from '../lib/sensorHistory';
import {buildAllAvailableAttrs, parseFhemSpecList} from '../lib/fhemAdminParser';
import {SmartVisualImage} from './SmartVisualImage';
import {ColorPickerControl} from './ColorPickerControl';
import {DeviceFhemAdminPanel} from './DeviceFhemAdminPanel';

interface DeviceDetailSheetProps {
  device: FhemDevice | null;
  isFavorite: boolean;
  deviceImage?: string | null;
  unsavedChanges?: boolean;
  onClose: () => void;
  onSelectDeviceName?: (deviceName: string) => void;
  onSaveConfig?: () => void;
  onToggleFavorite: (deviceName: string) => void;
  onEditDeviceImage?: (device: FhemDevice) => void;
  onOpenChart?: (deviceName: string, readingKey?: string) => void;
  onExecuteCommand: (cmd: string) => Promise<{ok: boolean; data: string; errorMessage?: string}>;
  onRequestDeleteDevice: (device: FhemDevice) => void;
}

type DetailTab = 'control' | 'readings' | 'attributes' | 'admin';

export const DeviceDetailSheet: React.FC<DeviceDetailSheetProps> = ({
  device,
  isFavorite,
  deviceImage = null,
  unsavedChanges = false,
  onClose,
  onSelectDeviceName,
  onSaveConfig,
  onToggleFavorite,
  onEditDeviceImage,
  onOpenChart,
  onExecuteCommand,
  onRequestDeleteDevice,
}) => {
  const [activeTab, setActiveTab] = useState<DetailTab>('control');
  const [pctVal, setPctVal] = useState(0);
  const [ctVal, setCtVal] = useState(2900);

  // FHEMWEB `set <device>` bar state
  const [selectedSetCmd, setSelectedSetCmd] = useState('');
  const [setArgVal, setSetArgVal] = useState('');
  const [rawSetMode, setRawSetMode] = useState(false);
  const [customSetCmd, setCustomSetCmd] = useState('');
  const [setFeedback, setSetFeedback] = useState<string | null>(null);

  // Readings + FHEMWEB `get <device>` + `setreading` state
  const [readingFilter, setReadingFilter] = useState('');
  const [selectedGetCmd, setSelectedGetCmd] = useState('');
  const [getArgVal, setGetArgVal] = useState('');
  const [getResultBanner, setGetResultBanner] = useState<string | null>(null);
  const [showSetReadingForm, setShowSetReadingForm] = useState(false);
  const [newReadingKey, setNewReadingKey] = useState('');
  const [newReadingVal, setNewReadingVal] = useState('');

  // Complete FHEMWEB Attribute editor state
  const [attrFilter, setAttrFilter] = useState('');
  const [customAttrMode, setCustomAttrMode] = useState(false);
  const [newAttrKey, setNewAttrKey] = useState('alias');
  const [newAttrVal, setNewAttrVal] = useState('');
  const [attrUseFreeText, setAttrUseFreeText] = useState(false);
  const [attrFeedback, setAttrFeedback] = useState<string | null>(null);
  const [editingAttrKey, setEditingAttrKey] = useState<string | null>(null);
  const [editingAttrVal, setEditingAttrVal] = useState('');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const parsedSetSpecs = useMemo(
    () => (device ? parseFhemSpecList(device.possibleSets) : []),
    [device?.possibleSets]
  );

  const parsedGetSpecs = useMemo(
    () => (device ? parseFhemSpecList(device.possibleGets) : []),
    [device?.possibleGets]
  );

  const allAvailableAttrs = useMemo(
    () => (device ? buildAllAvailableAttrs(device) : []),
    [device?.possibleAttrs, device?.attributes]
  );

  const attrSpecByName = useMemo(() => {
    const map = new Map<string, (typeof allAvailableAttrs)[number]>();
    for (const item of allAvailableAttrs) {
      map.set(item.name, item);
    }
    return map;
  }, [allAvailableAttrs]);

  useEffect(() => {
    if (device) {
      setPctVal(device.pct ?? 0);
      setCtVal(device.ct ?? 2900);
      setGetResultBanner(null);
      setSetFeedback(null);
      setAttrFeedback(null);
      setEditingAttrKey(null);
      setShowSetReadingForm(false);
      setNewReadingKey('');
      setNewReadingVal('');
      setAttrFilter('');
      setCustomAttrMode(false);
      setAttrUseFreeText(false);
      setRawSetMode(false);
      setActiveTab('control');

      const sets = parseFhemSpecList(device.possibleSets);
      if (sets.length > 0) {
        setSelectedSetCmd(sets[0].name);
        setSetArgVal(
          sets[0].kind === 'select'
            ? (sets[0].options?.[0] ?? '')
            : sets[0].kind === 'slider'
              ? String(sets[0].slider?.min ?? 0)
              : ''
        );
      } else {
        setSelectedSetCmd('');
        setSetArgVal('');
      }

      const gets = parseFhemSpecList(device.possibleGets);
      setSelectedGetCmd(gets[0]?.name || '');
      setGetArgVal('');

      setNewAttrKey('alias');
      setNewAttrVal(device.attributes.alias ?? '');
    }
  }, [device?.name]);

  const historyKind: 'temperature' | 'pct' | 'power' | 'binary' = useMemo(() => {
    if (!device) return 'binary';
    if (device.temperature !== undefined) return 'temperature';
    if (device.isDimmable || device.isShutter) return 'pct';
    if (device.power !== undefined) return 'power';
    return 'binary';
  }, [device]);

  const historyPoints = useMemo(() => {
    if (!device) return [];
    const cur =
      historyKind === 'temperature'
        ? (device.temperature ?? 21)
        : historyKind === 'pct'
          ? (device.pct ?? 0)
          : historyKind === 'power'
            ? (device.power ?? 0)
            : device.statusTone === 'active'
              ? 1
              : 0;
    return generateDeviceHistory(device.name, historyKind, cur);
  }, [device, historyKind]);

  const chartableReadings = useMemo(
    () => (device ? extractChartableReadings(device) : []),
    [device]
  );

  const chartableReadingSet = useMemo(
    () => new Set(chartableReadings.map((r) => r.key)),
    [chartableReadings]
  );

  if (!device) return null;

  const isActive = device.statusTone === 'active';
  const filteredReadings = Object.entries(device.readings).filter(([k, r]) => {
    const q = readingFilter.trim().toLowerCase();
    if (!q) return true;
    return k.toLowerCase().includes(q) || r.Value.toLowerCase().includes(q);
  });

  // Chart calculations
  const values = historyPoints.map((p) => p.value);
  const minVal = Math.min(...values, 0);
  const maxVal = Math.max(...values, historyKind === 'pct' ? 100 : historyKind === 'binary' ? 1 : 10);
  const range = Math.max(0.5, maxVal - minVal);
  const chartW = 560;
  const chartH = 140;
  const padX = 12;
  const padY = 14;

  const svgPoints = historyPoints.map((pt, i) => {
    const x = padX + (i / Math.max(1, historyPoints.length - 1)) * (chartW - padX * 2);
    const y = chartH - padY - ((pt.value - minVal) / range) * (chartH - padY * 2);
    return {x, y, pt};
  });

  const linePath = svgPoints.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath =
    svgPoints.length > 1
      ? `${linePath} L ${svgPoints[svgPoints.length - 1].x.toFixed(1)} ${chartH - padY} L ${svgPoints[0].x.toFixed(1)} ${chartH - padY} Z`
      : '';

  const activePoint = hoverIdx !== null && svgPoints[hoverIdx] ? svgPoints[hoverIdx] : svgPoints[svgPoints.length - 1];

  const selectedSetSpec = parsedSetSpecs.find((s) => s.name === selectedSetCmd) || null;
  const selectedGetSpec = parsedGetSpecs.find((g) => g.name === selectedGetCmd) || null;
  const selectedAttrSpec = attrSpecByName.get(newAttrKey) || null;

  const filteredAvailableAttrs = allAvailableAttrs.filter((item) => {
    const q = attrFilter.trim().toLowerCase();
    if (!q) return true;
    return item.name.toLowerCase().includes(q);
  });

  const handleSelectSetCmd = (cmdName: string) => {
    setSelectedSetCmd(cmdName);
    const spec = parsedSetSpecs.find((s) => s.name === cmdName);
    if (!spec || spec.kind === 'noArg') {
      setSetArgVal('');
    } else if (spec.kind === 'select') {
      setSetArgVal(spec.options?.[0] ?? '');
    } else if (spec.kind === 'slider') {
      setSetArgVal(String(spec.slider?.min ?? 0));
    } else {
      setSetArgVal('');
    }
  };

  const handleSelectAttrKey = (attrName: string) => {
    setNewAttrKey(attrName);
    setAttrUseFreeText(false);
    const existing = device.attributes[attrName];
    if (existing !== undefined) {
      setNewAttrVal(existing);
      const spec = attrSpecByName.get(attrName);
      if (spec?.kind === 'select' && spec.options && !spec.options.includes(existing)) {
        setAttrUseFreeText(true);
      }
    } else {
      const spec = attrSpecByName.get(attrName);
      setNewAttrVal(spec?.kind === 'select' ? (spec.options?.[0] ?? '') : '');
    }
  };

  const handleGetReading = async (readingName: string, extraArg?: string) => {
    const cleanArg = extraArg?.trim();
    const cmd = cleanArg
      ? `get ${device.name} ${readingName} ${cleanArg}`
      : `get ${device.name} ${readingName}`;
    const res = await onExecuteCommand(cmd);
    if (res.ok) {
      setGetResultBanner(`${cmd} → ${res.data.trim() || 'OK'}`);
    } else {
      setGetResultBanner(`Fehler (${cmd}): ${res.errorMessage || 'Abfrage fehlgeschlagen'}`);
    }
  };

  const handleSetReading = async (e: React.FormEvent) => {
    e.preventDefault();
    const rKey = newReadingKey.trim();
    const rVal = newReadingVal.trim();
    if (!rKey || !rVal) return;
    const cmd = `setreading ${device.name} ${rKey} ${rVal}`;
    const res = await onExecuteCommand(cmd);
    if (res.ok) {
      setGetResultBanner(`${cmd} → OK`);
      setNewReadingKey('');
      setNewReadingVal('');
      setShowSetReadingForm(false);
    } else {
      setGetResultBanner(`Fehler: ${res.errorMessage || 'setreading fehlgeschlagen'}`);
    }
  };

  const handleDeleteReading = async (readingName: string) => {
    const cmd = `deletereading ${device.name} ${readingName}`;
    const res = await onExecuteCommand(cmd);
    if (res.ok) {
      setGetResultBanner(`${cmd} → entfernt`);
    } else {
      setGetResultBanner(`Fehler: ${res.errorMessage || 'deletereading fehlgeschlagen'}`);
    }
  };

  const handleSaveAttr = async (key: string, val: string) => {
    const cleanKey = key.trim();
    const cleanVal = val.trim();
    if (!cleanKey || !cleanVal) return;
    const cmd = `attr ${device.name} ${cleanKey} ${cleanVal}`;
    const res = await onExecuteCommand(cmd);
    setEditingAttrKey(null);
    if (res.ok) {
      setAttrFeedback(`Gesetzt: attr ${device.name} ${cleanKey} ${cleanVal}`);
    } else {
      setAttrFeedback(`Fehler: ${res.errorMessage || 'Attribut konnte nicht gesetzt werden'}`);
    }
  };

  const handleDeleteAttr = async (key: string) => {
    const res = await onExecuteCommand(`deleteattr ${device.name} ${key}`);
    if (res.ok) {
      setAttrFeedback(`Entfernt: deleteattr ${device.name} ${key}`);
      if (newAttrKey === key) setNewAttrVal('');
    } else {
      setAttrFeedback(`Fehler: ${res.errorMessage || 'Attribut konnte nicht entfernt werden'}`);
    }
  };

  const handleFhemSetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    let fullCmd = '';
    if (rawSetMode || parsedSetSpecs.length === 0) {
      const trimmed = customSetCmd.trim();
      if (!trimmed) return;
      fullCmd = `set ${device.name} ${trimmed}`;
    } else {
      if (!selectedSetCmd) return;
      const arg = selectedSetSpec?.kind === 'noArg' ? '' : setArgVal.trim();
      fullCmd = arg ? `set ${device.name} ${selectedSetCmd} ${arg}` : `set ${device.name} ${selectedSetCmd}`;
    }
    const res = await onExecuteCommand(fullCmd);
    setSetFeedback(
      res.ok
        ? `${fullCmd} → ${res.data.trim() || 'OK'}`
        : `Fehler: ${res.errorMessage || 'set-Befehl fehlgeschlagen'}`
    );
    if (rawSetMode && res.ok) setCustomSetCmd('');
  };

  const statusTextColor =
    device.statusTone === 'active'
      ? 'text-emerald-600 dark:text-emerald-400'
      : device.statusTone === 'error'
        ? 'text-red-600 dark:text-red-400'
        : device.statusTone === 'warning'
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-slate-500 dark:text-slate-400';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end lg:items-stretch lg:justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Details für ${device.alias}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] lg:max-h-full w-full lg:max-w-2xl flex-col overflow-hidden rounded-t-3xl lg:rounded-none lg:rounded-l-3xl border-t lg:border-t-0 lg:border-l theme-surface shadow-2xl">
        {/* Mobile drag handle */}
        <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700 lg:hidden" />

        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b theme-border px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              {device.alias}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-mono">{device.name}</span>
              <span aria-hidden="true">·</span>
              <span>{device.type}</span>
              <span aria-hidden="true">·</span>
              <span className={`font-semibold ${statusTextColor}`}>{device.statusLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onOpenChart && chartableReadings.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenChart(device.name, chartableReadings[0]?.key)}
                aria-label="Verlaufsdiagramm öffnen"
                title="Sensor-Verlauf im Diagramm öffnen"
                className="flex h-11 w-11 items-center justify-center rounded-xl theme-text hover:bg-slate-100 dark:hover:bg-white/[0.08]"
              >
                <LineChart className="h-5 w-5" />
              </button>
            )}
            {onEditDeviceImage && (
              <button
                type="button"
                onClick={() => onEditDeviceImage(device)}
                aria-label="Gerätebild ändern"
                title="Gerätebild hinzufügen oder ändern"
                className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.08]"
              >
                <ImagePlus className="h-5 w-5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onToggleFavorite(device.name)}
              aria-label={isFavorite ? 'Aus Favoriten entfernen' : 'Als Favorit markieren'}
              className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.08]"
            >
              <Star className={`h-5 w-5 ${isFavorite ? 'fill-amber-400 text-amber-400' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Details schließen"
              className="flex h-11 w-11 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.08]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Optional Device Custom Photo Banner */}
        {deviceImage && (
          <div className="px-5 pt-3">
            <div className="relative h-32 w-full overflow-hidden rounded-2xl border theme-border">
              <SmartVisualImage
                src={deviceImage}
                alt={`Foto von ${device.alias}`}
                label={device.primaryRoom}
                className="h-full w-full"
              />
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
              {onEditDeviceImage && (
                <button
                  type="button"
                  onClick={() => onEditDeviceImage(device)}
                  className="absolute bottom-2.5 right-2.5 flex min-h-[34px] items-center gap-1.5 rounded-xl bg-black/60 px-3 text-[11px] font-semibold text-white backdrop-blur-xs hover:bg-black/75"
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  Bild ändern
                </button>
              )}
            </div>
          </div>
        )}

        {/* Segmented Tab Control */}
        <div className="px-5 pt-3">
          <div className="grid grid-cols-4 gap-1 rounded-2xl theme-surface-alt p-1">
            {(
              [
                {id: 'control', label: 'Steuerung'},
                {id: 'readings', label: `Readings (${Object.keys(device.readings).length})`},
                {id: 'attributes', label: `Attribute (${Object.keys(device.attributes).length})`},
                {id: 'admin', label: 'FHEM Admin'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`min-h-[40px] rounded-xl px-1.5 text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
                  activeTab === tab.id
                    ? 'bg-[var(--m3-surface)] text-slate-900 shadow-xs dark:text-slate-100'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {activeTab === 'control' && (
            <>
              {/* Primary Power / State Controls */}
              {device.isSwitchable && (
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => onExecuteCommand(`set ${device.name} on`)}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-colors ${
                      isActive
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-200'
                    }`}
                  >
                    <Power className="h-4 w-4" />
                    Ein (on)
                  </button>
                  <button
                    type="button"
                    onClick={() => onExecuteCommand(`set ${device.name} off`)}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-2xl text-sm font-semibold transition-colors ${
                      !isActive
                        ? 'bg-slate-800 text-white dark:bg-slate-200 dark:text-slate-900'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-200'
                    }`}
                  >
                    Aus (off)
                  </button>
                  <button
                    type="button"
                    onClick={() => onExecuteCommand(`set ${device.name} toggle`)}
                    className="flex min-h-[48px] items-center justify-center rounded-2xl bg-slate-100 text-sm font-semibold text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-200"
                  >
                    Toggle
                  </button>
                </div>
              )}

              {/* Dimmable & RGB Color Light Controls */}
              {(device.isDimmable || device.isColorLight) && (
                <div className="space-y-4 rounded-2xl border border-slate-200/80 p-4 dark:border-[#242D3B]">
                  {device.isDimmable && (
                    <div>
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Helligkeit (pct)</span>
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {pctVal}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={pctVal}
                        onChange={(e) => setPctVal(Number(e.target.value))}
                        onMouseUp={() => onExecuteCommand(`set ${device.name} pct ${pctVal}`)}
                        onTouchEnd={() => onExecuteCommand(`set ${device.name} pct ${pctVal}`)}
                        className="m3-slider w-full"
                        style={{
                          background: `linear-gradient(to right, #22C55E ${pctVal}%, rgba(148,163,184,0.28) ${pctVal}%)`,
                          borderRadius: '9999px',
                          height: '10px',
                        }}
                      />
                      <div className="mt-2.5 grid grid-cols-5 gap-1.5">
                        {[0, 25, 50, 75, 100].map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => {
                              setPctVal(v);
                              onExecuteCommand(`set ${device.name} pct ${v}`);
                            }}
                            className="min-h-[38px] rounded-xl bg-slate-100 font-mono text-xs font-medium text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-300 dark:hover:bg-[#232C3A]"
                          >
                            {v}%
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {device.isColorLight && (
                    <ColorPickerControl
                      deviceAlias={device.alias}
                      rgb={device.rgb}
                      variant="full"
                      onChangeRgb={(hex) => {
                        void onExecuteCommand(`set ${device.name} rgb ${hex}`);
                      }}
                    />
                  )}

                  {device.possibleSets.includes('ct') && (
                    <div className="border-t border-slate-100 pt-3.5 dark:border-[#1F2734]">
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-600 dark:text-slate-300">Farbtemperatur (ct)</span>
                        <span className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                          {ctVal} K
                        </span>
                      </div>
                      <input
                        type="range"
                        min={2200}
                        max={6500}
                        step={100}
                        value={ctVal}
                        onChange={(e) => setCtVal(Number(e.target.value))}
                        onMouseUp={() => onExecuteCommand(`set ${device.name} ct ${ctVal}`)}
                        onTouchEnd={() => onExecuteCommand(`set ${device.name} ct ${ctVal}`)}
                        className="m3-slider w-full"
                        style={{
                          background: 'linear-gradient(to right, #F59E0B, #FEF3C7, #93C5FD)',
                          borderRadius: '9999px',
                          height: '10px',
                        }}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Shutter Controls */}
              {device.isShutter && (
                <div className="space-y-4 rounded-2xl border border-slate-200/80 p-4 dark:border-[#242D3B]">
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => onExecuteCommand(`set ${device.name} up`)}
                      className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-slate-100 text-sm font-semibold text-slate-800 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-100"
                    >
                      <ArrowUp className="h-4 w-4" />
                      Auf
                    </button>
                    <button
                      type="button"
                      onClick={() => onExecuteCommand(`set ${device.name} stop`)}
                      className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-slate-100 text-sm font-semibold text-slate-800 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-100"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Stop
                    </button>
                    <button
                      type="button"
                      onClick={() => onExecuteCommand(`set ${device.name} down`)}
                      className="flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-slate-100 text-sm font-semibold text-slate-800 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-100"
                    >
                      <ArrowDown className="h-4 w-4" />
                      Ab
                    </button>
                  </div>
                  <div>
                    <div className="mb-2 flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-300">Position (pct)</span>
                      <span className="font-mono font-bold tabular-nums">{pctVal}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={pctVal}
                      onChange={(e) => setPctVal(Number(e.target.value))}
                      onMouseUp={() => onExecuteCommand(`set ${device.name} pct ${pctVal}`)}
                      onTouchEnd={() => onExecuteCommand(`set ${device.name} pct ${pctVal}`)}
                      className="m3-slider w-full"
                      style={{
                        background: `linear-gradient(to right, var(--accent-primary) ${pctVal}%, rgba(148,163,184,0.28) ${pctVal}%)`,
                        borderRadius: '9999px',
                        height: '10px',
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Thermostat Controls */}
              {device.isThermostat && (
                <div className="space-y-4 rounded-2xl border theme-border p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs text-slate-500 dark:text-slate-400">Soll-Temperatur</div>
                      <div className="font-display text-3xl font-bold tabular-nums text-slate-900 dark:text-slate-100">
                        {device.desiredTemp?.toFixed(1) ?? '21.0'} °C
                      </div>
                      <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                        Ist: {device.temperature?.toFixed(1) ?? '--'} °C · Ventil: {device.readings.valve?.Value ?? '0'}% · Modus: {device.readings.controlMode?.Value ?? 'auto'}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          const next = Math.max(12, Math.round(((device.desiredTemp ?? 21) - 0.5) * 2) / 2);
                          onExecuteCommand(`set ${device.name} desired-temp ${next.toFixed(1)}`);
                        }}
                        className="flex h-12 w-12 items-center justify-center rounded-2xl theme-surface-alt text-slate-800 hover:opacity-85 dark:text-slate-100"
                      >
                        <Minus className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next = Math.min(28, Math.round(((device.desiredTemp ?? 21) + 0.5) * 2) / 2);
                          onExecuteCommand(`set ${device.name} desired-temp ${next.toFixed(1)}`);
                        }}
                        className="flex h-12 w-12 items-center justify-center rounded-2xl theme-btn-primary transition-colors"
                      >
                        <Plus className="h-5 w-5" />
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(['auto', 'manual', 'boost'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => onExecuteCommand(`set ${device.name} ${mode}`)}
                        className={`min-h-[42px] rounded-xl text-xs font-semibold capitalize transition-colors ${
                          device.readings.controlMode?.Value === mode
                            ? 'theme-btn-primary'
                            : 'theme-surface-alt text-slate-700 hover:opacity-85 dark:text-slate-300'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Clickable Sensor Readings → Direct Jump to ChartsView */}
              {onOpenChart && chartableReadings.length > 0 && (
                <div className="rounded-2xl border theme-border p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Sensor-Messwerte & Verlauf
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Tippen, um das zugehörige Verlaufsdiagramm direkt zu öffnen
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenChart(device.name, chartableReadings[0]?.key)}
                      className="flex min-h-[36px] items-center gap-1.5 rounded-xl theme-tonal px-3 text-xs font-semibold hover:opacity-90 whitespace-nowrap shrink-0"
                    >
                      <LineChart className="h-3.5 w-3.5" />
                      Diagramm
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {chartableReadings.slice(0, 6).map((reading) => (
                      <button
                        key={reading.key}
                        type="button"
                        onClick={() => onOpenChart(device.name, reading.key)}
                        className="group flex items-center justify-between gap-2 rounded-xl border theme-border bg-[var(--m3-canvas)] px-3 py-2.5 text-left transition-colors hover:border-[var(--accent-ring)]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                            <span
                              className="h-2 w-2 rounded-full shrink-0"
                              style={{backgroundColor: reading.color}}
                              aria-hidden="true"
                            />
                            <span className="truncate">{reading.label}</span>
                          </div>
                          <div className="mt-0.5 font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {reading.formattedValue}
                          </div>
                        </div>
                        <LineChart className="h-4 w-4 shrink-0 text-slate-400 transition-colors group-hover:text-[var(--accent-primary)]" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick webCmd / Scene Actions */}
              {device.webCmds.length > 0 && (
                <div>
                  <div className="mb-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    Schnellbefehle (webCmd)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {device.webCmds
                      .filter((w) => !['pct', 'ct', 'desired-temp', 'scene'].includes(w))
                      .map((cmdItem) => (
                        <button
                          key={cmdItem}
                          type="button"
                          onClick={() => {
                            const isLightScene = device.type === 'LightScene';
                            onExecuteCommand(
                              isLightScene
                                ? `set ${device.name} scene ${cmdItem}`
                                : `set ${device.name} ${cmdItem}`
                            );
                          }}
                          className="min-h-[40px] rounded-xl bg-slate-100 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-200 dark:hover:bg-[#232C3A]"
                        >
                          {cmdItem}
                        </button>
                      ))}
                  </div>
                </div>
              )}

              {/* FHEMWEB-style `set <device>` command selector */}
              <form onSubmit={handleFhemSetSubmit} className="rounded-2xl border theme-border p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    FHEM set-Befehl (<span className="font-mono">set {device.name}</span>)
                  </label>
                  {parsedSetSpecs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRawSetMode((v) => !v)}
                      className="text-[11px] font-semibold theme-text hover:underline"
                    >
                      {rawSetMode ? 'Auswahl-Liste nutzen' : 'Freitext eingeben'}
                    </button>
                  )}
                </div>

                {!rawSetMode && parsedSetSpecs.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        value={selectedSetCmd}
                        onChange={(e) => handleSelectSetCmd(e.target.value)}
                        aria-label="FHEM set Befehl wählen"
                        className="min-h-[42px] sm:w-48 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                      >
                        {parsedSetSpecs.map((spec) => (
                          <option key={spec.name} value={spec.name}>
                            {spec.name}
                          </option>
                        ))}
                      </select>

                      {selectedSetSpec?.kind === 'select' && selectedSetSpec.options ? (
                        <select
                          value={setArgVal}
                          onChange={(e) => setSetArgVal(e.target.value)}
                          aria-label="Argument wählen"
                          className="min-h-[42px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                        >
                          {selectedSetSpec.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : selectedSetSpec?.kind === 'slider' && selectedSetSpec.slider ? (
                        <div className="flex flex-1 items-center gap-2.5 rounded-xl border theme-border bg-white px-3 dark:bg-[var(--m3-canvas)]">
                          <input
                            type="range"
                            min={selectedSetSpec.slider.min}
                            max={selectedSetSpec.slider.max}
                            step={selectedSetSpec.slider.step}
                            value={Number(setArgVal) || selectedSetSpec.slider.min}
                            onChange={(e) => setSetArgVal(e.target.value)}
                            className="flex-1 accent-[var(--accent-primary)]"
                          />
                          <span className="font-mono text-xs font-semibold tabular-nums text-slate-800 dark:text-slate-200 min-w-[38px] text-right">
                            {setArgVal || selectedSetSpec.slider.min}
                          </span>
                        </div>
                      ) : selectedSetSpec?.kind === 'noArg' ? (
                        <div className="flex min-h-[42px] flex-1 items-center rounded-xl theme-surface-alt px-3 text-[11px] text-slate-500 dark:text-slate-400">
                          Kein Parameter erforderlich (<span className="ml-1 font-mono">noArg</span>)
                        </div>
                      ) : (
                        <input
                          type="text"
                          value={setArgVal}
                          onChange={(e) => setSetArgVal(e.target.value)}
                          placeholder="Parameter (optional)"
                          className="min-h-[42px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                        />
                      )}

                      <button
                        type="submit"
                        className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold transition-colors whitespace-nowrap"
                      >
                        <Send className="h-3.5 w-3.5" />
                        set
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={customSetCmd}
                      onChange={(e) => setCustomSetCmd(e.target.value)}
                      placeholder={`z. B. ${device.possibleSets.split(' ')[0] || 'on'}`}
                      className="min-h-[44px] flex-1 rounded-xl border theme-border bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      className="flex min-h-[44px] items-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold transition-colors whitespace-nowrap"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Senden
                    </button>
                  </div>
                )}

                {setFeedback && (
                  <div className="rounded-xl theme-tonal px-3 py-2 font-mono text-[11px] break-all">
                    {setFeedback}
                  </div>
                )}
              </form>

              {/* Device Info & Definition */}
              <div className="rounded-2xl border border-slate-200/80 p-4 text-xs space-y-2 dark:border-[#242D3B]">
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Räume</span>
                  <span className="font-medium text-slate-900 dark:text-slate-100 text-right">{device.rooms.join(', ')}</span>
                </div>
                {device.model && (
                  <div className="flex justify-between gap-4">
                    <span className="text-slate-500 dark:text-slate-400">Modell</span>
                    <span className="font-medium text-slate-900 dark:text-slate-100 text-right">{device.model}</span>
                  </div>
                )}
                <div className="flex justify-between gap-4">
                  <span className="text-slate-500 dark:text-slate-400">Letzte Änderung</span>
                  <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{device.stateTime || '—'}</span>
                </div>
                <div className="pt-2 border-t border-slate-100 dark:border-[#1F2734]">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-slate-500 dark:text-slate-400">Definition (DEF)</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('admin')}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold theme-text hover:underline"
                    >
                      <Pencil className="h-3 w-3" />
                      DEF bearbeiten →
                    </button>
                  </div>
                  <code className="block whitespace-pre-wrap break-all rounded-xl bg-slate-100 p-2.5 font-mono text-[11px] text-slate-800 dark:bg-[#0E1116] dark:text-slate-200">
                    {device.def || '(kein DEF gesetzt)'}
                  </code>
                </div>
              </div>
            </>
          )}

          {activeTab === 'readings' && (
            <>
              {/* 24h History Visualization */}
              <div className="rounded-2xl border border-slate-200/80 p-4 dark:border-[#242D3B]">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Verlauf (letzte 24 Stunden)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {activePoint ? `${activePoint.pt.time} Uhr · ${activePoint.pt.label}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                      Min {Math.min(...values).toFixed(historyKind === 'temperature' ? 1 : 0)} · Max{' '}
                      {Math.max(...values).toFixed(historyKind === 'temperature' ? 1 : 0)}
                    </span>
                    {onOpenChart && chartableReadings.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onOpenChart(device.name, chartableReadings[0]?.key)}
                        className="flex min-h-[34px] items-center gap-1 rounded-xl theme-tonal px-2.5 text-[11px] font-semibold hover:opacity-90 whitespace-nowrap"
                      >
                        <LineChart className="h-3.5 w-3.5" />
                        Vollbild-Chart
                      </button>
                    )}
                  </div>
                </div>

                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="h-36 w-full overflow-visible"
                  onMouseLeave={() => setHoverIdx(null)}
                >
                  <defs>
                    <linearGradient id="fhemHistGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--accent-ring)" stopOpacity="0.32" />
                      <stop offset="100%" stopColor="var(--accent-ring)" stopOpacity="0.02" />
                    </linearGradient>
                  </defs>
                  {areaPath && <path d={areaPath} fill="url(#fhemHistGrad)" />}
                  {linePath && (
                    <path
                      d={linePath}
                      fill="none"
                      stroke="var(--accent-ring)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {svgPoints.map((p, idx) => (
                    <g key={p.pt.timestamp}>
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={hoverIdx === idx ? 5 : 2.5}
                        fill="var(--accent-ring)"
                        className="transition-all"
                      />
                      <rect
                        x={p.x - 10}
                        y={0}
                        width={20}
                        height={chartH}
                        fill="transparent"
                        onMouseEnter={() => setHoverIdx(idx)}
                        onClick={() => setHoverIdx(idx)}
                      />
                    </g>
                  ))}
                </svg>

                <div className="mt-1 flex justify-between font-mono text-[10px] tabular-nums text-slate-400">
                  <span>{historyPoints[0]?.time}</span>
                  <span>{historyPoints[Math.floor(historyPoints.length / 2)]?.time}</span>
                  <span>Jetzt</span>
                </div>
              </div>

              {/* FHEMWEB `get <device>` bar */}
              {parsedGetSpecs.length > 0 && (
                <div className="rounded-2xl border theme-border p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    FHEM get-Abfrage (<span className="font-mono">get {device.name}</span>)
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <select
                      value={selectedGetCmd}
                      onChange={(e) => setSelectedGetCmd(e.target.value)}
                      aria-label="FHEM get Befehl wählen"
                      className="min-h-[40px] sm:w-48 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    >
                      {parsedGetSpecs.map((g) => (
                        <option key={g.name} value={g.name}>
                          {g.name}
                        </option>
                      ))}
                    </select>
                    {selectedGetSpec?.kind !== 'noArg' && (
                      <input
                        type="text"
                        value={getArgVal}
                        onChange={(e) => setGetArgVal(e.target.value)}
                        placeholder="Argument (optional)"
                        className="min-h-[40px] flex-1 rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedGetCmd) void handleGetReading(selectedGetCmd, getArgVal);
                      }}
                      className="min-h-[40px] rounded-xl theme-btn-primary px-4 text-xs font-semibold whitespace-nowrap"
                    >
                      get ausführen
                    </button>
                  </div>
                </div>
              )}

              {getResultBanner && (
                <div className="rounded-xl theme-tonal px-3.5 py-2.5 font-mono text-xs whitespace-pre-wrap break-all">
                  {getResultBanner}
                </div>
              )}

              {/* Search Readings + setreading toggle */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={readingFilter}
                  onChange={(e) => setReadingFilter(e.target.value)}
                  placeholder="Readings filtern..."
                  className="min-h-[44px] flex-1 rounded-xl border theme-border bg-white px-3.5 text-sm text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowSetReadingForm((v) => !v)}
                  className="flex min-h-[44px] items-center gap-1.5 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  setreading
                </button>
              </div>

              {showSetReadingForm && (
                <form
                  onSubmit={handleSetReading}
                  className="rounded-2xl border theme-border p-3.5 space-y-2.5"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Reading manuell setzen (<span className="font-mono">setreading {device.name}</span>)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={newReadingKey}
                      onChange={(e) => setNewReadingKey(e.target.value)}
                      placeholder="Reading-Name"
                      className="min-h-[40px] rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    />
                    <input
                      type="text"
                      value={newReadingVal}
                      onChange={(e) => setNewReadingVal(e.target.value)}
                      placeholder="Wert"
                      className="min-h-[40px] rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!newReadingKey.trim() || !newReadingVal.trim()}
                    className="min-h-[38px] w-full rounded-xl theme-btn-primary text-xs font-semibold disabled:opacity-50"
                  >
                    setreading ausführen
                  </button>
                </form>
              )}

              {/* Readings Table */}
              <div className="overflow-hidden rounded-2xl border border-slate-200/80 divide-y divide-slate-100 dark:border-[#242D3B] dark:divide-[#1F2734]">
                {filteredReadings.map(([rKey, reading]) => {
                  const isChartable = Boolean(onOpenChart && chartableReadingSet.has(rKey));
                  return (
                    <div
                      key={rKey}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 ${
                        isChartable ? 'hover:bg-slate-50/90 dark:hover:bg-white/[0.03] transition-colors' : ''
                      }`}
                    >
                      {isChartable ? (
                        <button
                          type="button"
                          onClick={() => onOpenChart?.(device.name, rKey)}
                          className="min-w-0 flex-1 text-left focus-visible:outline-none"
                          title={`Diagramm für ${rKey} öffnen`}
                        >
                          <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                            <span>{rKey}</span>
                            <LineChart className="h-3.5 w-3.5 theme-text shrink-0" />
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
                            {reading.Time} · Tippen für Verlauf
                          </div>
                        </button>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <div className="font-mono text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {rKey}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
                            {reading.Time}
                          </div>
                        </div>
                      )}
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="max-w-[140px] truncate font-mono text-xs font-medium tabular-nums text-slate-900 dark:text-slate-100">
                          {reading.Value}
                        </span>
                        {isChartable && (
                          <button
                            type="button"
                            onClick={() => onOpenChart?.(device.name, rKey)}
                            title={`Verlaufsdiagramm für ${rKey} öffnen`}
                            aria-label={`Diagramm für ${rKey} öffnen`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg theme-text hover:bg-slate-100 dark:hover:bg-[#1B222D]"
                          >
                            <LineChart className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleGetReading(rKey)}
                          title={`get ${device.name} ${rKey}`}
                          aria-label={`Reading ${rKey} neu abfragen`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-[#1B222D] dark:hover:text-blue-400"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteReading(rKey)}
                          title={`deletereading ${device.name} ${rKey}`}
                          aria-label={`Reading ${rKey} löschen`}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/12 hover:text-red-600 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {activeTab === 'attributes' && (
            <>
              {/* Full FHEMWEB Attribute Workbench (all PossibleAttrs + global FHEM attrs) */}
              <div className="rounded-2xl border theme-border p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Attribut setzen (<span className="font-mono">attr {device.name}</span>)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {allAvailableAttrs.length} verfügbare FHEM-Attribute für {device.type} (inkl. globaler &amp; Modul-Attribute)
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomAttrMode((v) => !v);
                      setAttrUseFreeText(false);
                    }}
                    className="text-[11px] font-semibold theme-text hover:underline"
                  >
                    {customAttrMode ? 'Aus FHEM-Liste wählen' : 'Eigenes Attribut / userattr'}
                  </button>
                </div>

                {!customAttrMode ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={attrFilter}
                        onChange={(e) => setAttrFilter(e.target.value)}
                        placeholder="Attribute filtern (z. B. event, DbLog, icon)..."
                        className="min-h-[40px] rounded-xl border theme-border bg-white px-3 text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                      />
                      <select
                        value={
                          filteredAvailableAttrs.some((a) => a.name === newAttrKey)
                            ? newAttrKey
                            : filteredAvailableAttrs[0]?.name || ''
                        }
                        onChange={(e) => handleSelectAttrKey(e.target.value)}
                        aria-label="FHEM Attribut wählen"
                        className="min-h-[40px] rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                      >
                        {filteredAvailableAttrs.map((item) => (
                          <option key={item.name} value={item.name}>
                            {item.name}
                            {device.attributes[item.name] !== undefined ? ' ✓' : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                ) : (
                  <input
                    type="text"
                    value={newAttrKey}
                    onChange={(e) => setNewAttrKey(e.target.value)}
                    placeholder="Beliebiger Attributname (z. B. userattr, myCustomAttr)"
                    className="min-h-[40px] w-full rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                  />
                )}

                {/* Smart Value Widget based on FHEM spec */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Wert für <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{newAttrKey || '…'}</span>
                      {selectedAttrSpec && selectedAttrSpec.kind !== 'text' && (
                        <span className="ml-1.5 font-mono text-[10px] opacity-75">({selectedAttrSpec.kind})</span>
                      )}
                    </label>
                    {selectedAttrSpec?.kind === 'select' && (
                      <button
                        type="button"
                        onClick={() => setAttrUseFreeText((v) => !v)}
                        className="text-[11px] font-semibold theme-text hover:underline"
                      >
                        {attrUseFreeText ? 'Auswahl-Dropdown' : 'Freitext'}
                      </button>
                    )}
                  </div>

                  {!customAttrMode && !attrUseFreeText && selectedAttrSpec?.kind === 'select' && selectedAttrSpec.options ? (
                    <select
                      value={newAttrVal}
                      onChange={(e) => setNewAttrVal(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    >
                      {selectedAttrSpec.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : selectedAttrSpec?.kind === 'textarea' || newAttrVal.includes('\n') ? (
                    <textarea
                      rows={4}
                      value={newAttrVal}
                      onChange={(e) => setNewAttrVal(e.target.value)}
                      placeholder="Mehrzeiliger Wert (z. B. userReadings, eventMap, devStateIcon, comment)..."
                      spellCheck={false}
                      className="w-full rounded-xl border theme-border bg-white p-3 font-mono text-xs leading-relaxed text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    />
                  ) : selectedAttrSpec?.kind === 'slider' && selectedAttrSpec.slider ? (
                    <div className="flex items-center gap-3 rounded-xl border theme-border bg-white px-3 py-2 dark:bg-[var(--m3-canvas)]">
                      <input
                        type="range"
                        min={selectedAttrSpec.slider.min}
                        max={selectedAttrSpec.slider.max}
                        step={selectedAttrSpec.slider.step}
                        value={Number(newAttrVal) || selectedAttrSpec.slider.min}
                        onChange={(e) => setNewAttrVal(e.target.value)}
                        className="flex-1 accent-[var(--accent-primary)]"
                      />
                      <input
                        type="text"
                        value={newAttrVal}
                        onChange={(e) => setNewAttrVal(e.target.value)}
                        className="w-20 rounded-lg border theme-border bg-transparent px-2 py-1 text-right font-mono text-xs"
                      />
                    </div>
                  ) : (
                    <input
                      type="text"
                      value={newAttrVal}
                      onChange={(e) => setNewAttrVal(e.target.value)}
                      placeholder="Wert eingeben..."
                      className="min-h-[42px] w-full rounded-xl border theme-border bg-white px-3 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                    />
                  )}
                </div>

                {/* Live attr command preview */}
                {newAttrKey.trim() && (
                  <div className="rounded-xl bg-slate-100/90 px-3 py-1.5 font-mono text-[11px] text-slate-600 break-all dark:bg-white/[0.04] dark:text-slate-300">
                    attr {device.name} {newAttrKey.trim()} {newAttrVal.trim() || '<wert>'}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleSaveAttr(newAttrKey, newAttrVal)}
                  disabled={!newAttrKey.trim() || !newAttrVal.trim()}
                  className="min-h-[42px] w-full rounded-xl theme-btn-primary text-xs font-semibold transition-colors disabled:opacity-50"
                >
                  attr anwenden
                </button>

                {attrFeedback && (
                  <div className="rounded-xl theme-tonal px-3 py-2 font-mono text-[11px] break-all">
                    {attrFeedback}
                  </div>
                )}
              </div>

              {/* Existing Attributes List */}
              <div className="overflow-hidden rounded-2xl border theme-border divide-y divide-slate-100 dark:divide-white/[0.06]">
                {Object.entries(device.attributes)
                  .sort(([a], [b]) => a.localeCompare(b, 'en'))
                  .map(([aKey, aVal]) => {
                    const isEditing = editingAttrKey === aKey;
                    const editSpec = attrSpecByName.get(aKey);
                    const isMultiline = editSpec?.kind === 'textarea' || editingAttrVal.includes('\n') || aVal.includes('\n');
                    return (
                      <div key={aKey} className="px-3.5 py-3">
                        {isEditing ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-xs font-semibold theme-text">{aKey}</span>
                              <span className="font-mono text-[10px] text-slate-400">attr {device.name} {aKey}</span>
                            </div>
                            {editSpec?.kind === 'select' && editSpec.options && editSpec.options.includes(editingAttrVal) ? (
                              <div className="flex gap-2">
                                <select
                                  value={editingAttrVal}
                                  onChange={(e) => setEditingAttrVal(e.target.value)}
                                  className="min-h-[40px] flex-1 rounded-xl border border-[var(--accent-ring)] bg-white px-3 font-mono text-xs text-slate-900 focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                                >
                                  {editSpec.options.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  type="button"
                                  onClick={() => handleSaveAttr(aKey, editingAttrVal)}
                                  aria-label="Speichern"
                                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white"
                                >
                                  <Check className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingAttrKey(null)}
                                  aria-label="Abbrechen"
                                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-[#1B222D] dark:text-slate-300"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            ) : isMultiline ? (
                              <div className="space-y-2">
                                <textarea
                                  rows={Math.min(8, Math.max(3, (editingAttrVal.match(/\n/g)?.length ?? 0) + 2))}
                                  value={editingAttrVal}
                                  onChange={(e) => setEditingAttrVal(e.target.value)}
                                  spellCheck={false}
                                  className="w-full rounded-xl border border-[var(--accent-ring)] bg-white p-2.5 font-mono text-xs text-slate-900 focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingAttrKey(null)}
                                    className="min-h-[36px] rounded-xl bg-slate-100 px-3 text-xs font-semibold text-slate-600 dark:bg-[#1B222D] dark:text-slate-300"
                                  >
                                    Abbrechen
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSaveAttr(aKey, editingAttrVal)}
                                    className="flex min-h-[36px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-xs font-semibold text-white"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    Speichern
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  value={editingAttrVal}
                                  onChange={(e) => setEditingAttrVal(e.target.value)}
                                  className="min-h-[40px] flex-1 rounded-xl border border-[var(--accent-ring)] bg-white px-3 font-mono text-xs text-slate-900 focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleSaveAttr(aKey, editingAttrVal)}
                                  aria-label="Speichern"
                                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-600 text-white"
                                >
                                  <Check className="h-4 w-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingAttrKey(null)}
                                  aria-label="Abbrechen"
                                  className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-600 dark:bg-[#1B222D] dark:text-slate-300"
                                >
                                  <X className="h-4 w-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-start justify-between gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAttrKey(aKey);
                                setEditingAttrVal(aVal);
                              }}
                              className="min-w-0 flex-1 text-left"
                              title="Zum Bearbeiten klicken"
                            >
                              <div className="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">
                                {aKey}
                              </div>
                              <div className="mt-0.5 whitespace-pre-wrap break-all font-mono text-xs text-slate-900 dark:text-slate-100">
                                {aVal}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteAttr(aKey)}
                              title={`deleteattr ${device.name} ${aKey}`}
                              aria-label={`Attribut ${aKey} löschen`}
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/12 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
              </div>
            </>
          )}

          {activeTab === 'admin' && (
            <DeviceFhemAdminPanel
              device={device}
              unsavedChanges={unsavedChanges}
              onExecuteCommand={onExecuteCommand}
              onSelectDeviceName={onSelectDeviceName}
              onSaveConfig={onSaveConfig}
            />
          )}
        </div>

        {/* Footer Admin Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 px-5 py-3 dark:border-[#242D3B]">
          <button
            type="button"
            onClick={() => onRequestDeleteDevice(device)}
            className="flex min-h-[42px] items-center gap-2 rounded-xl px-3 text-xs font-semibold text-red-600 hover:bg-red-500/10 dark:text-red-400"
          >
            <Trash2 className="h-4 w-4" />
            Löschen (delete)
          </button>

          <div className="flex items-center gap-2">
            {onSaveConfig && unsavedChanges && (
              <button
                type="button"
                onClick={onSaveConfig}
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 text-xs font-semibold text-white hover:bg-amber-600"
              >
                <Save className="h-3.5 w-3.5" />
                save (fhem.cfg)
              </button>
            )}
            {activeTab !== 'admin' && (
              <button
                type="button"
                onClick={() => setActiveTab('admin')}
                className="flex min-h-[42px] items-center gap-1.5 rounded-xl theme-tonal px-3.5 text-xs font-semibold hover:opacity-90"
              >
                <Wrench className="h-3.5 w-3.5" />
                DEF / Admin
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl bg-slate-100 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-200 dark:bg-[#1B222D] dark:text-slate-200"
            >
              Fertig
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
