import type {DeviceCategory, FhemDevice} from '../types/fhem';

export const CATEGORY_GROUP_LABELS: Record<DeviceCategory, string> = {
  light: 'Beleuchtung',
  shutter: 'Rollläden & Beschattung',
  climate: 'Heizung & Klima',
  switch: 'Steckdosen & Schalter',
  sensor: 'Sensoren & Kontakte',
  scene: 'Szenen & Strukturen',
  automation: 'Automatisierungen',
  system: 'System & Bridges',
};

export interface SidebarGroupItem {
  name: string;
  count: number;
  activeCount: number;
  errors: number;
  isFhemAttribute: boolean;
}

/**
 * Extracts explicit FHEM `attr <dev> group` entries (comma-separated).
 */
export function getExplicitFhemGroups(device: FhemDevice): string[] {
  const raw = device.attributes?.group;
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((g) => g.trim())
    .filter(Boolean);
}

/**
 * Returns whether any device in the current FHEM dataset defines an explicit `group` attribute.
 */
export function hasAnyExplicitFhemGroups(devices: FhemDevice[]): boolean {
  return devices.some((d) => getExplicitFhemGroups(d).length > 0);
}

/**
 * Resolves the group names for a device:
 * - If the FHEM server defines `attr ... group`, uses those explicit groups (or 'Ohne Gruppe').
 * - Otherwise falls back cleanly to functional device groups so the sidebar is always populated.
 */
export function resolveDeviceGroups(device: FhemDevice, useExplicitGroups: boolean): string[] {
  if (useExplicitGroups) {
    const explicit = getExplicitFhemGroups(device);
    return explicit.length > 0 ? explicit : ['Ohne Gruppe'];
  }
  return [CATEGORY_GROUP_LABELS[device.category] || 'Sonstige'];
}

export function buildSidebarGroups(devices: FhemDevice[]): SidebarGroupItem[] {
  const useExplicit = hasAnyExplicitFhemGroups(devices);
  const map = new Map<string, SidebarGroupItem>();

  for (const d of devices) {
    const groupNames = resolveDeviceGroups(d, useExplicit);
    for (const key of groupNames) {
      const existing = map.get(key) || {
        name: key,
        count: 0,
        activeCount: 0,
        errors: 0,
        isFhemAttribute: useExplicit && key !== 'Ohne Gruppe',
      };
      existing.count += 1;
      if (d.statusTone === 'active') existing.activeCount += 1;
      if (d.statusTone === 'error') existing.errors += 1;
      map.set(key, existing);
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.name === 'Ohne Gruppe') return 1;
    if (b.name === 'Ohne Gruppe') return -1;
    return a.name.localeCompare(b.name, 'de');
  });
}
