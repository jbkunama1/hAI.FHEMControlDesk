import React, {useState} from 'react';
import {
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Cpu,
  DoorOpen,
  Layers,
  LayoutDashboard,
  LineChart,
  Settings,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type {ActiveTab} from '../types/fhem';
import type {SidebarGroupItem} from '../lib/deviceGroups';

export interface SidebarRoomItem {
  name: string;
  count: number;
  lightsOn: number;
  errors: number;
}

interface NavProps {
  activeTab: ActiveTab;
  selectedRoom: string | null;
  selectedGroup: string | null;
  rooms: SidebarRoomItem[];
  groups: SidebarGroupItem[];
  onSelectTab: (tab: ActiveTab) => void;
  onSelectRoom: (room: string) => void;
  onSelectGroup: (group: string) => void;
  onOpenAllGroups: () => void;
  deviceCount: number;
  errorCount: number;
  scheduleCount: number;
  chartableCount: number;
}

const DESKTOP_NAV_ITEMS: Array<{
  id: ActiveTab;
  label: string;
  icon: React.ComponentType<{className?: string}>;
}> = [
  {id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard},
  {id: 'rooms', label: 'Räume', icon: DoorOpen},
  {id: 'devices', label: 'Geräte', icon: Cpu},
  {id: 'diagnostics', label: 'Fehlerbehandlung', icon: ShieldAlert},
  {id: 'calendar', label: 'Kalender', icon: CalendarClock},
  {id: 'charts', label: 'Diagramme', icon: LineChart},
  {id: 'assistant', label: 'KI-Assistent', icon: Sparkles},
  {id: 'settings', label: 'Einstellungen', icon: Settings},
];

export const BottomNav: React.FC<NavProps> = ({
  activeTab,
  selectedRoom,
  selectedGroup,
  rooms,
  groups,
  onSelectTab,
  onSelectRoom,
  onSelectGroup,
  onOpenAllGroups,
  deviceCount,
  errorCount,
  scheduleCount,
  chartableCount,
}) => {
  const [roomsExpanded, setRoomsExpanded] = useState(true);
  const [groupsExpanded, setGroupsExpanded] = useState(true);

  return (
    <aside className="fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r theme-surface">
      <div className="flex h-14 shrink-0 items-center gap-3 px-5 border-b theme-border">
        <img
          src="/logo.png"
          alt="FHEM Control Desk"
          className="h-8 w-8 rounded-xl object-cover shrink-0 shadow-xs"
          referrerPolicy="no-referrer"
        />
        <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
          FHEM Control Desk
        </span>
      </div>

      <nav className="flex-1 overflow-y-auto space-y-1 px-3 py-4" aria-label="Hauptnavigation">
        {DESKTOP_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            activeTab === item.id && !(item.id === 'devices' && selectedGroup !== null);
          const countText =
            item.id === 'devices'
              ? String(deviceCount)
              : item.id === 'rooms'
                ? String(rooms.length)
                : item.id === 'calendar'
                  ? String(scheduleCount)
                  : item.id === 'charts'
                    ? String(chartableCount)
                    : undefined;

          return (
            <React.Fragment key={item.id}>
              <div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectTab(item.id)}
                    className={`flex min-h-[44px] flex-1 items-center justify-between rounded-2xl px-4 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'theme-tonal font-semibold'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-5 w-5 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    <span className="flex items-center gap-2 font-mono text-xs tabular-nums">
                      {item.id === 'diagnostics' && errorCount > 0 && (
                        <span className="rounded-lg bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-600 dark:text-red-400">
                          {errorCount}
                        </span>
                      )}
                      {countText && <span className="opacity-65">{countText}</span>}
                    </span>
                  </button>

                  {item.id === 'rooms' && rooms.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRoomsExpanded((v) => !v)}
                      aria-label={roomsExpanded ? 'Raumliste einklappen' : 'Raumliste ausklappen'}
                      className="flex h-10 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
                    >
                      {roomsExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                  )}
                </div>

                {/* Direct Room Sub-Navigation in Left Sidebar */}
                {item.id === 'rooms' && roomsExpanded && rooms.length > 0 && (
                  <div className="mt-1 mb-2 ml-4 space-y-0.5 border-l theme-border pl-2.5">
                    {rooms.map((room) => {
                      const roomActive = activeTab === 'rooms' && selectedRoom === room.name;
                      return (
                        <button
                          key={room.name}
                          type="button"
                          onClick={() => onSelectRoom(room.name)}
                          className={`flex min-h-[34px] w-full items-center justify-between rounded-xl px-2.5 text-xs transition-colors ${
                            roomActive
                              ? 'theme-tonal font-semibold'
                              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-200'
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2 truncate">
                            <span
                              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                room.errors > 0
                                  ? 'bg-red-500'
                                  : room.lightsOn > 0
                                    ? 'bg-emerald-500'
                                    : 'bg-slate-300 dark:bg-slate-600'
                              }`}
                            />
                            <span className="truncate">{room.name}</span>
                          </span>
                          <span className="ml-2 font-mono text-[11px] tabular-nums opacity-65">
                            {room.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Direct FHEM Groups Section right below Rooms */}
              {item.id === 'rooms' && (
                <div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={onOpenAllGroups}
                      className={`flex min-h-[44px] flex-1 items-center justify-between rounded-2xl px-4 text-sm font-medium transition-colors whitespace-nowrap ${
                        activeTab === 'devices' && selectedGroup !== null
                          ? 'theme-tonal font-semibold'
                          : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Layers className="h-5 w-5 shrink-0" />
                        <span>Gruppen</span>
                      </span>
                      <span className="font-mono text-xs tabular-nums opacity-65">
                        {groups.length}
                      </span>
                    </button>

                    {groups.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setGroupsExpanded((v) => !v)}
                        aria-label={groupsExpanded ? 'Gruppenliste einklappen' : 'Gruppenliste ausklappen'}
                        className="flex h-10 w-8 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-white/[0.06] dark:hover:text-slate-200"
                      >
                        {groupsExpanded ? (
                          <ChevronDown className="h-4 w-4" />
                        ) : (
                          <ChevronRight className="h-4 w-4" />
                        )}
                      </button>
                    )}
                  </div>

                  {groupsExpanded && groups.length > 0 && (
                    <div className="mt-1 mb-2 ml-4 space-y-0.5 border-l theme-border pl-2.5">
                      {groups.map((grp) => {
                        const groupActive = activeTab === 'devices' && selectedGroup === grp.name;
                        return (
                          <button
                            key={grp.name}
                            type="button"
                            onClick={() => onSelectGroup(grp.name)}
                            className={`flex min-h-[34px] w-full items-center justify-between rounded-xl px-2.5 text-xs transition-colors ${
                              groupActive
                                ? 'theme-tonal font-semibold'
                                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-white/[0.05] dark:hover:text-slate-200'
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-2 truncate">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  grp.errors > 0
                                    ? 'bg-red-500'
                                    : grp.activeCount > 0
                                      ? 'bg-emerald-500'
                                      : 'bg-slate-300 dark:bg-slate-600'
                                }`}
                              />
                              <span className="truncate">{grp.name}</span>
                            </span>
                            <span className="ml-2 font-mono text-[11px] tabular-nums opacity-65">
                              {grp.count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </React.Fragment>
          );
        })}
      </nav>
    </aside>
  );
};
