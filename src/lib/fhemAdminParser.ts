import type {FhemDevice} from '../types/fhem';

export type FhemWidgetKind = 'noArg' | 'select' | 'slider' | 'textarea' | 'text';

export interface FhemSpecOption {
  name: string;
  kind: FhemWidgetKind;
  options?: string[];
  slider?: {min: number; step: number; max: number};
  rawSpec: string;
}

/**
 * Standard global FHEM attributes available across virtually all FHEM devices
 * (merged with device-specific `PossibleAttrs` returned by `jsonlist2`).
 */
export const STANDARD_FHEM_ATTR_SPECS: string[] = [
  'alias',
  'room',
  'group',
  'comment:textField-long',
  'disable:0,1',
  'disabledForIntervals',
  'verbose:0,1,2,3,4,5',
  'webCmd',
  'webCmdLabel',
  'cmdIcon',
  'devStateIcon:textField-long',
  'devStateStyle',
  'icon',
  'sortby',
  'stateFormat:textField-long',
  'eventMap:textField-long',
  'userReadings:textField-long',
  'event-on-change-reading',
  'event-on-update-reading',
  'event-min-interval',
  'event-aggregator',
  'oldreadings',
  'timestamp-on-change-reading',
  'DbLogInclude',
  'DbLogExclude',
  'DbLogValueFn:textField-long',
  'widgetOverride:textField-long',
  'userattr',
  'appOptions:textField-long',
  'suppressReading',
  'readingFnAttributes',
];

const MULTILINE_ATTR_NAMES = new Set([
  'comment',
  'devstateicon',
  'eventmap',
  'stateformat',
  'userreadings',
  'readinglist',
  'setlist',
  'getlist',
  'widgetoverride',
  'appoptions',
  'dblogvaluefn',
  'jsonmap',
  'cmdstate',
  'do',
  'perlcode',
]);

/**
 * Parses a single FHEM spec token such as:
 * - `on:noArg`
 * - `verbose:0,1,2,3,4,5`
 * - `pct:slider,0,1,100`
 * - `comment:textField-long`
 * - `alias`
 */
export function parseFhemSpecToken(token: string): FhemSpecOption | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  const colonIdx = trimmed.indexOf(':');
  const name = (colonIdx >= 0 ? trimmed.slice(0, colonIdx) : trimmed).trim();
  const widgetPart = colonIdx >= 0 ? trimmed.slice(colonIdx + 1).trim() : '';

  if (!name || name === '?' || name.startsWith(':')) return null;

  if (!widgetPart) {
    return {
      name,
      kind: MULTILINE_ATTR_NAMES.has(name.toLowerCase()) ? 'textarea' : 'text',
      rawSpec: trimmed,
    };
  }

  const lowerWidget = widgetPart.toLowerCase();

  if (lowerWidget === 'noarg') {
    return {name, kind: 'noArg', rawSpec: trimmed};
  }

  if (lowerWidget === 'textfield-long' || lowerWidget === 'textarealong' || lowerWidget.startsWith('textfield-long')) {
    return {name, kind: 'textarea', rawSpec: trimmed};
  }

  if (lowerWidget === 'textfield' || lowerWidget.startsWith('textfield,')) {
    return {
      name,
      kind: MULTILINE_ATTR_NAMES.has(name.toLowerCase()) ? 'textarea' : 'text',
      rawSpec: trimmed,
    };
  }

  if (lowerWidget.startsWith('slider,')) {
    const parts = widgetPart.split(',');
    const min = Number(parts[1]);
    const step = Number(parts[2]);
    const max = Number(parts[3]);
    if (Number.isFinite(min) && Number.isFinite(step) && Number.isFinite(max) && max > min) {
      return {
        name,
        kind: 'slider',
        slider: {min, step: step > 0 ? step : 1, max},
        rawSpec: trimmed,
      };
    }
    return {name, kind: 'text', rawSpec: trimmed};
  }

  if (
    lowerWidget.startsWith('colorpicker') ||
    lowerWidget.startsWith('time') ||
    lowerWidget.startsWith('datetime') ||
    lowerWidget.startsWith('knob') ||
    lowerWidget.startsWith('multiple,') ||
    lowerWidget.startsWith('multiple-strict,') ||
    lowerWidget.startsWith('selectnumbers,')
  ) {
    // Handle multiple / multiple-strict option lists nicely if present
    if (lowerWidget.startsWith('multiple,') || lowerWidget.startsWith('multiple-strict,')) {
      const opts = widgetPart
        .split(',')
        .slice(1)
        .map((o) => o.trim())
        .filter(Boolean);
      if (opts.length > 0) {
        return {name, kind: 'select', options: opts, rawSpec: trimmed};
      }
    }
    return {name, kind: 'text', rawSpec: trimmed};
  }

  // Comma-separated enum choices (e.g. `0,1`, `auto,manual,boost`, `0,1,2,3,4,5`)
  if (widgetPart.includes(',')) {
    const options = widgetPart
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (options.length > 0 && options.length <= 40) {
      return {name, kind: 'select', options, rawSpec: trimmed};
    }
  }

  return {
    name,
    kind: MULTILINE_ATTR_NAMES.has(name.toLowerCase()) ? 'textarea' : 'text',
    rawSpec: trimmed,
  };
}

/**
 * Parses a space-separated FHEM PossibleSets / PossibleGets / PossibleAttrs string.
 */
export function parseFhemSpecList(rawSpecString?: string): FhemSpecOption[] {
  if (!rawSpecString || !rawSpecString.trim()) return [];
  const tokens = rawSpecString.trim().split(/\s+/);
  const seen = new Map<string, FhemSpecOption>();

  for (const token of tokens) {
    const parsed = parseFhemSpecToken(token);
    if (!parsed) continue;
    const existing = seen.get(parsed.name);
    // Prefer richer spec (with options/slider/textarea) over bare name
    if (!existing || (existing.kind === 'text' && parsed.kind !== 'text')) {
      seen.set(parsed.name, parsed);
    }
  }

  return Array.from(seen.values());
}

/**
 * Merges device-reported `PossibleAttrs` with all standard FHEM global attributes
 * and any currently set attributes on the device, sorted alphabetically.
 */
export function buildAllAvailableAttrs(device: FhemDevice): FhemSpecOption[] {
  const merged = new Map<string, FhemSpecOption>();

  // 1. Standard global FHEM attributes first
  for (const spec of STANDARD_FHEM_ATTR_SPECS) {
    const parsed = parseFhemSpecToken(spec);
    if (parsed) merged.set(parsed.name, parsed);
  }

  // 2. Device-specific PossibleAttrs from FHEM jsonlist2 (overrides generic defaults with module-exact specs)
  for (const parsed of parseFhemSpecList(device.possibleAttrs)) {
    const existing = merged.get(parsed.name);
    if (!existing || parsed.kind !== 'text') {
      merged.set(parsed.name, parsed);
    }
  }

  // 3. Any custom / userattr attributes already present on the device
  for (const attrKey of Object.keys(device.attributes)) {
    if (!merged.has(attrKey)) {
      merged.set(attrKey, {
        name: attrKey,
        kind: MULTILINE_ATTR_NAMES.has(attrKey.toLowerCase()) ? 'textarea' : 'text',
        rawSpec: attrKey,
      });
    }
  }

  return Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/**
 * Builds an authentic FHEMWEB "Raw definition" block (`defmod`, `attr`, `setstate`)
 * from a normalized FhemDevice object (matches `list -r <device>` format).
 */
export function buildDeviceRawDefinition(device: FhemDevice): string {
  const lines: string[] = [];
  const defPart = device.def ? ` ${device.def}` : '';
  lines.push(`defmod ${device.name} ${device.type}${defPart}`);

  const attrEntries = Object.entries(device.attributes).sort(([a], [b]) => a.localeCompare(b, 'en'));
  for (const [k, v] of attrEntries) {
    lines.push(`attr ${device.name} ${k} ${v}`);
  }

  if (device.state && device.state !== 'unknown') {
    lines.push('');
    lines.push(`setstate ${device.name} ${device.state}`);
  }

  return lines.join('\n');
}

/**
 * Splits a multi-line FHEM "Raw definition" text into individual FHEM commands,
 * honoring backslash line continuations (`\`) and skipping empty/comment lines (`#`).
 */
export function splitFhemRawDefinitionCommands(rawText: string): string[] {
  const rawLines = rawText.replace(/\r\n/g, '\n').split('\n');
  const commands: string[] = [];
  let buffer = '';

  const flush = () => {
    const cmd = buffer.trim();
    if (cmd && !cmd.startsWith('#')) {
      commands.push(cmd);
    }
    buffer = '';
  };

  for (const line of rawLines) {
    const trimmed = line.trim();
    if (!buffer && (!trimmed || trimmed.startsWith('#'))) {
      continue;
    }

    if (line.endsWith('\\')) {
      buffer += line.slice(0, -1) + '\n';
    } else if (
      buffer &&
      !/^(defmod|define|modify|attr|deleteattr|setstate|setreading|deletereading|set|get|rename|copy|delete|trigger|save)\b/i.test(
        trimmed
      )
    ) {
      // Continuation line of a multiline DEF or attribute (e.g. DOIF / userReadings)
      buffer += '\n' + line;
    } else {
      if (buffer) flush();
      buffer = line;
    }
  }

  if (buffer) flush();
  return commands;
}
