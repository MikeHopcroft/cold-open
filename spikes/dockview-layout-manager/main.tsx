import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DockviewReact } from 'dockview-react';
import type { AddPanelOptions, DockviewApi, DockviewReadyEvent, IDockviewPanelProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { decodeLayout, encodeLayout, legacyExample, panelIds, storageKey, titles } from './layout.ts';
import type { PanelId } from './layout.ts';
import './style.css';

const descriptions: Record<PanelId, string> = {
  outline: 'Act I / Scene 1 / Opening beat',
  draft: 'A blank page, a ticking clock, and someone at the door.',
  annotations: 'Opening beat: check whether the reveal lands too early.',
  conversation: 'Agent: I can suggest two ways to delay the reveal.',
  history: 'Revision 2: tightened the opening beat.',
};

function WorkspacePanel({ api }: IDockviewPanelProps) {
  const id = api.id as PanelId;
  return (
    <section className="panel">
      <h2>{titles[id]}</h2>
      {id === 'draft'
        ? <label>Scratch draft<textarea defaultValue={descriptions.draft} rows={3} /></label>
        : <p>{descriptions[id]}</p>}
    </section>
  );
}

const components = { workspace: WorkspacePanel };
const resizeSteps = [
  ['Narrower', 'width', -40],
  ['Wider', 'width', 40],
  ['Shorter', 'height', -40],
  ['Taller', 'height', 40],
] as const;

function open(api: DockviewApi, id: PanelId, options: Partial<AddPanelOptions> = {}) {
  return api.addPanel({
    ...options, id, title: titles[id], component: 'workspace',
  });
}

function defaults(api: DockviewApi) {
  api.clear();
  const draft = open(api, 'draft');
  open(api, 'annotations', { position: { referencePanel: draft, direction: 'within' }, inactive: true });
  open(api, 'outline', { position: { referencePanel: draft, direction: 'left' }, initialWidth: 210 });
  open(api, 'conversation', { position: { referencePanel: draft, direction: 'right' }, initialWidth: 270 });
  draft.api.setActive();
}

function App() {
  const [api, setApi] = useState<DockviewApi>();
  const [selected, setSelected] = useState<PanelId>('draft');
  const [status, setStatus] = useState('Starting Dockview…');
  const [text, setText] = useState('');

  function restore(dock: DockviewApi, value: string) {
    const { snapshot, removed, migrated } = decodeLayout(value);
    const before = dock.toJSON();
    try {
      dock.fromJSON(snapshot);
    } catch {
      try {
        dock.fromJSON(before);
      } catch {
        defaults(dock);
        throw new Error('Dockview rejected the layout and rollback; reset to defaults.');
      }
      throw new Error('Dockview rejected the layout; previous layout restored.');
    }
    return [migrated ? 'Migrated v1 layout.' : 'Restored layout.',
      removed.length ? `Removed unavailable panels: ${removed.join(', ')}.` : ''].join(' ').trim();
  }

  function run(action: (dock: DockviewApi) => string) {
    if (!api) return;
    try {
      setStatus(action(api));
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Layout operation failed.');
    }
  }

  function ready({ api: dock }: DockviewReadyEvent) {
    defaults(dock);
    setApi(dock);
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === null) {
        setStatus('Default layout opened.');
      } else {
        setText(saved);
        setStatus(restore(dock, saved));
      }
    } catch (error) {
      setStatus(`Startup restore failed: ${error instanceof Error ? error.message : 'Unknown error.'}`);
    }
  }

  function place(dock: DockviewApi, direction: 'within' | 'right' | 'below') {
    const anchor = dock.activePanel;
    const panel = dock.getPanel(selected);
    if (!panel) {
      open(dock, selected, anchor ? { position: { referencePanel: anchor, direction } } : {});
      return `Opened ${titles[selected]}.`;
    }
    if (!anchor || anchor === panel) return 'Activate a different panel as the placement target first.';
    if (direction === 'within' && panel.group === anchor.group) return 'Those panels already share a tab group.';
    panel.api.moveTo({
      group: anchor.group,
      position: direction === 'within' ? 'center' : direction === 'below' ? 'bottom' : 'right',
    });
    return `Placed ${titles[selected]} relative to ${anchor.title}.`;
  }

  return (
    <main>
      <h1>ColdOpen Dockview spike</h1>
      <p>Select a panel to activate, close, resize, or place. Placement uses the active panel as its target.</p>
      <fieldset disabled={!api}>
        <legend>Panel controls</legend>
        <label>Panel <select value={selected} onChange={event => setSelected(event.target.value as PanelId)}>
          {panelIds.map(id => <option key={id} value={id}>{titles[id]}</option>)}
        </select></label>
        <button onClick={() => run(dock => {
          const panel = dock.getPanel(selected);
          if (!panel) return `${titles[selected]} is closed. Use a placement button to open it.`;
          panel.api.setActive();
          return `Activated ${titles[selected]}.`;
        })}>Activate</button>
        <button onClick={() => run(dock => place(dock, 'within'))}>Place as tab</button>
        <button onClick={() => run(dock => place(dock, 'right'))}>Split right</button>
        <button onClick={() => run(dock => place(dock, 'below'))}>Split below</button>
        <button onClick={() => run(dock => {
          const panel = dock.getPanel(selected);
          if (!panel) return `${titles[selected]} is already closed.`;
          dock.removePanel(panel);
          return `Closed ${titles[selected]}.`;
        })}>Close</button>
        {resizeSteps.map(([label, axis, step]) => (
          <button key={label} onClick={() => run(dock => {
            const group = dock.getPanel(selected)?.group.api;
            if (!group) return `Open ${titles[selected]} before resizing it.`;
            const before = group[axis];
            group.setSize({ [axis]: Math.max(0, before + step) });
            const after = group[axis];
            return before === after
              ? `${titles[selected]} ${axis} unchanged (no room or no split on that axis).`
              : `${titles[selected]} ${axis}: ${Math.round(after)}px.`;
          })}>{label}</button>
        ))}
      </fieldset>
      <section className="dock" aria-label="Docked workspace">
        <DockviewReact className="dockview-theme-light" components={components} onReady={ready} disableFloatingGroups />
      </section>
      <fieldset disabled={!api}>
        <legend>Layout snapshot</legend>
        <button onClick={() => run(dock => {
          const value = encodeLayout(dock.toJSON());
          setText(value);
          localStorage.setItem(storageKey, value);
          return 'Saved layout to this browser.';
        })}>Save layout</button>
        <button onClick={() => run(dock => restore(dock, text))}>Restore JSON</button>
        <button onClick={() => run(() => {
          setText(legacyExample);
          return 'Loaded the v1 example into the text field. Choose Restore JSON to apply it.';
        })}>Load legacy example</button>
        <button onClick={() => run(dock => {
          defaults(dock);
          return 'Reset to defaults; saved layout unchanged.';
        })}>Reset workspace</button>
        <label>Layout JSON<textarea value={text} onChange={event => setText(event.target.value)} rows={6} /></label>
      </fieldset>
      <p role="status">{status}</p>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
