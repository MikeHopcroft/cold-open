import type { SerializedDockview } from 'dockview-react';

export const titles = {
  outline: 'Outline',
  draft: 'Draft',
  annotations: 'Annotations',
  conversation: 'Agent conversation',
  history: 'History',
};

export type PanelId = keyof typeof titles;
export const panelIds = Object.keys(titles) as PanelId[];
export const storageKey = 'cold-open:dockview-spike';

export function encodeLayout(layout: SerializedDockview): string {
  return JSON.stringify({ version: 2, layout }, null, 2);
}

type Node = SerializedDockview['grid']['root'];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Expected a layout object.');
  }
  return value as Record<string, unknown>;
}

function id(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,64}$/.test(value)) {
    throw new Error('Invalid panel or group ID.');
  }
  return value;
}

function size(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100_000) {
    throw new Error('Invalid layout dimensions.');
  }
  return value;
}

export function decodeLayout(text: string) {
  if (text.length > 64_000) throw new Error('Layout is too large.');
  const { version, layout } = record(JSON.parse(text));
  if (version !== 1 && version !== 2) throw new Error('Unsupported layout version.');
  const { grid: rawGrid, panels: rawPanels, activeGroup } = record(layout);
  const grid = record(rawGrid);
  const raw = record(rawPanels);
  const panels: SerializedDockview['panels'] = {};
  const removed: string[] = [];
  const migrated = (key: string) => version === 1 && key === 'story' ? 'draft' : key;

  for (const [key, value] of Object.entries(raw)) {
    if (id(key) !== record(value).id) throw new Error('Panel ID does not match its key.');
    const next = migrated(key);
    if (Object.hasOwn(titles, next)) {
      if (Object.hasOwn(panels, next)) throw new Error('Duplicate panel after migration.');
      panels[next] = { id: next, title: titles[next as PanelId], contentComponent: 'workspace' };
    } else {
      removed.push(key);
    }
  }

  const groups = new Set<string>();
  const survivingGroups = new Set<string>();
  const usedPanels = new Set<string>();
  let nodes = 0;

  function visit(value: unknown, depth = 0): Node | undefined {
    if (++nodes > 64 || depth > 12) throw new Error('Layout grid is too complex.');
    const node = record(value);
    const sizing = node.size === undefined ? {} : { size: size(node.size) };
    if (node.type === 'branch' && Array.isArray(node.data)) {
      if (depth && !node.data.length) throw new Error('Empty nested grid branch.');
      const data = node.data.flatMap(child => visit(child, depth + 1) ?? []);
      return depth && !data.length ? undefined : { type: 'branch', data, ...sizing };
    }
    if (node.type !== 'leaf' || !depth) throw new Error('Invalid grid node.');
    const group = record(node.data);
    const groupId = id(group.id);
    if (groups.has(groupId) || !Array.isArray(group.views) || !group.views.length) {
      throw new Error('Invalid or duplicate tab group.');
    }
    groups.add(groupId);
    const views = group.views.map(id);
    for (const view of views) {
      if (usedPanels.has(view) || !Object.hasOwn(raw, view)) {
        throw new Error('Duplicate or missing panel reference.');
      }
      usedPanels.add(view);
    }
    if (group.activeView !== undefined && !views.includes(id(group.activeView))) {
      throw new Error('Active tab is not in its group.');
    }
    const kept = views.map(migrated).filter(view => Object.hasOwn(panels, view));
    if (!kept.length) return undefined;
    survivingGroups.add(groupId);
    const activeView = group.activeView === undefined ? undefined : migrated(id(group.activeView));
    return {
      type: 'leaf', ...sizing,
      data: {
        id: groupId,
        views: kept,
        activeView: activeView !== undefined && kept.includes(activeView) ? activeView : kept[0]!,
      },
    };
  }

  const root = visit(grid.root)!;
  if (usedPanels.size !== Object.keys(raw).length) throw new Error('Unplaced panel in snapshot.');
  if (removed.length && !survivingGroups.size) throw new Error('No known panels remain.');
  if (activeGroup !== undefined && !groups.has(id(activeGroup))) throw new Error('Unknown active group.');
  if (grid.orientation !== 'HORIZONTAL' && grid.orientation !== 'VERTICAL') {
    throw new Error('Invalid grid orientation.');
  }
  const active = typeof activeGroup === 'string' && survivingGroups.has(activeGroup)
    ? activeGroup : survivingGroups.values().next().value;
  const snapshot: SerializedDockview = {
    grid: {
      root,
      orientation: grid.orientation as SerializedDockview['grid']['orientation'],
      width: size(grid.width),
      height: size(grid.height),
    },
    panels,
    ...(active === undefined ? {} : { activeGroup: active }),
  };
  return { snapshot, removed, migrated: version === 1 };
}

export const legacyExample = JSON.stringify({
  version: 1,
  layout: {
    grid: {
      width: 1000, height: 500, orientation: 'HORIZONTAL',
      root: {
        type: 'branch', size: 500, data: [
          { type: 'leaf', size: 250, data: { id: '1', views: ['outline'] } },
          { type: 'leaf', size: 500, data: { id: '2', views: ['story', 'notes'], activeView: 'notes' } },
          { type: 'leaf', size: 250, data: { id: '3', views: ['retired'], activeView: 'retired' } },
        ],
      },
    },
    activeGroup: '3',
    panels: {
      outline: { id: 'outline' },
      story: { id: 'story', title: 'Story', contentComponent: 'old-editor' },
      notes: { id: 'notes' },
      retired: { id: 'retired' },
    },
  },
}, null, 2);
