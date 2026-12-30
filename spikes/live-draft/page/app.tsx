import { useEffect, useReducer, useRef, useState } from 'react';
import type { DraftClient } from '../client.ts';
import type { Change, Refusal } from '../structure.ts';
import { indexTree } from '../tree.ts';
import type { Node } from '../tree.ts';
import { Editor, InlineText, selectedWords, useText } from './editor.tsx';

const textId = (node: Node, field: string) => (node[field] as { $text: string }).$text;
const list = (node: Node | undefined, field: string) => (node?.[field] ?? []) as Node[];

function useClient(client: DraftClient): void {
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => client.subscribe(update), [client]);
}

interface Person { readonly name: string; readonly color: string; readonly scene?: string }

function usePeople(client: DraftClient): Person[] {
  const awareness = client.provider.awareness!;
  const read = () => [...awareness.getStates()].filter(([id]) => id !== awareness.clientID)
    .flatMap(([, state]) => (state.user ? [{ ...state.user, scene: state.scene } as Person] : []));
  const [people, setPeople] = useState(read);
  useEffect(() => {
    const update = () => setPeople(read());
    awareness.on('change', update);
    return () => awareness.off('change', update);
  }, [awareness]);
  return people;
}

/** How long an edit may wait before the page says so. */
const patience = 3000;

function Saved({ client, exact }: { client: DraftClient; exact: boolean }) {
  useClient(client);
  const [, tick] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const timer = setInterval(tick, 500);
    return () => clearInterval(timer);
  }, []);
  const waited = client.unsavedSince === undefined ? 0 : Date.now() - client.unsavedSince;
  if (!client.online) return <span className="saved late" role="status">Not connected. {client.saved ? '' : 'Your latest writing is only on this computer.'}</span>;
  if (waited > patience) return <span className="saved late" role="status">Not saved for {Math.round(waited / 1000)} seconds</span>;
  if (exact) return <span className="saved" role="status">{client.saved ? 'Saved' : 'Saving…'}</span>;
  return <span className="saved" role="status" title="Everything you typed more than 3 seconds ago is saved.">Saved</span>;
}

interface Message {
  readonly text: string;
  readonly actions: readonly { readonly label: string; readonly run: () => void }[];
}

export function App({ client, name, pretend }: { client: DraftClient; name: string; pretend: (mode: string) => void }) {
  useClient(client);
  const people = usePeople(client);
  const [open, setOpen] = useState<string>();
  const [fresh, setFresh] = useState<string>();
  const [exact, setExact] = useState(false);
  const [message, setMessage] = useState<Message>();

  useEffect(() => { client.provider.awareness!.setLocalStateField('scene', open); }, [client, open]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (!client.saved) event.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, [client]);

  if (!client.tree) return <p style={{ padding: 20 }}>Opening the draft…</p>;
  const entries = indexTree(client.tree);
  const acts = list([...entries.values()].find((entry) => entry.type === 'script')!.node, 'acts');

  const say = (text: string, actions: Message['actions'] = []) => setMessage({ text, actions });
  const explain = (change: Change, { reason, message: text, restore }: Refusal) => {
    if (change.op === 'remove' && (reason === 'typing' || reason === 'changed-inside')) {
      say(text, [{ label: 'Delete', run: () => void make({ ...change, confirmed: true }) }]);
    } else {
      say(text, restore ? [{ label: 'Restore it', run: () => void make({ op: 'restore', node: restore }) }] : []);
    }
  };
  const make = async (change: Change): Promise<string | undefined> => {
    setMessage(undefined);
    try {
      const outcome = await client.change(change);
      if (outcome.done) return outcome.node;
      explain(change, outcome.refusal);
    } catch (error) {
      say(client.online ? (error as Error).message : 'You are not connected, so scenes cannot be changed right now. You can go on writing.');
    }
    return undefined;
  };
  const addScene = async (act: Node) => {
    const node = await make({ op: 'insert', to: { parent: act.$id, field: 'scenes', after: list(act, 'scenes').at(-1)?.$id ?? null } });
    if (node) { setFresh(node); setOpen(node); }
  };

  return (
    <div className="app">
      <header>
        <h1>Live draft</h1>
        <Saved client={client} exact={exact} />
        <label><input type="checkbox" checked={exact} onChange={(event) => setExact(event.target.checked)} /> show every save</label>
        <span className="spacer" />
        <label>Pretend the database is{' '}
          <select onChange={(event) => pretend(event.target.value)} aria-label="Database">
            <option value="fine">fine</option><option value="slow">slow</option><option value="down">down</option>
          </select>
        </label>
        <span>You are {name}.</span>
        {people.map((person, index) => <span key={index} className="person" style={{ background: person.color }}>{person.name}</span>)}
      </header>
      <nav className="outline">
        {acts.map((act) => (
          <section key={act.$id}>
            <h2><Label client={client} id={textId(act, 'title')} /><button onClick={() => void addScene(act)}>Add scene</button></h2>
            {list(act, 'scenes').map((scene) => (
              <button key={scene.$id} className={`scene-link ${scene.$id === open ? 'open' : ''}`} onClick={() => setOpen(scene.$id)}>
                <span className="name"><Label client={client} id={textId(scene, 'title')} /></span>
                {people.filter((person) => person.scene === scene.$id).map((person, index) => <span key={index} className="dot" title={person.name} style={{ background: person.color }} />)}
              </button>
            ))}
          </section>
        ))}
        {client.deleted.length > 0 && <h2>Recently deleted</h2>}
        {client.deleted.map((item) => (
          <div key={item.node} className="scene-link">
            <span className="name">{item.label ? <Label client={client} id={item.label} /> : 'Something'}</span>
            <button onClick={() => void make({ op: 'restore', node: item.node })}>Restore</button>
          </div>
        ))}
      </nav>
      {open
        ? <Scene key={open} client={client} id={open} acts={acts} make={make} fresh={open === fresh} close={() => setOpen(undefined)} />
        : <main>Choose a scene.</main>}
      {message && (
        <div className="message" role="alertdialog" aria-label={message.text}>
          {message.text}
          {message.actions.map(({ label, run }) => <button key={label} onClick={() => { setMessage(undefined); run(); }}>{label}</button>)}
          <button onClick={() => setMessage(undefined)}>{message.actions.length ? 'Cancel' : 'OK'}</button>
        </div>
      )}
    </div>
  );
}

function Label({ client, id }: { client: DraftClient; id: string }) {
  return <span>{useText(client, id) || 'Untitled'}</span>;
}

interface SceneProps {
  readonly client: DraftClient;
  readonly id: string;
  readonly acts: readonly Node[];
  readonly make: (change: Change) => Promise<string | undefined>;
  readonly fresh: boolean;
  readonly close: () => void;
}

function Scene({ client, id, acts, make, fresh, close }: SceneProps) {
  const entry = indexTree(client.tree!).get(id);
  // A deleted scene stays on screen as it was, and its texts can still be edited.
  const latest = useRef(entry?.node);
  if (entry) latest.current = entry.node;
  const [newBeat, setNewBeat] = useState<string>();
  const scene = latest.current;
  if (!scene) return <main>This scene no longer exists.</main>;
  const text = textId(scene, 'text');

  const act = acts.find((item) => item.$id === entry?.position?.parent);
  const siblings = list(act, 'scenes');
  const index = siblings.findIndex((item) => item.$id === id);
  const moveTo = (parent: Node, after: string | null) => void make({ op: 'move', node: id, to: { parent: parent.$id, field: 'scenes', after } });
  const deleted = client.deleted.find((item) => item.node === id);

  return (
    <>
      <main>
        {entry ? (
          <div className="tools">
            <button disabled={index <= 0} onClick={() => moveTo(act!, siblings[index - 2]?.$id ?? null)}>Move up</button>
            <button disabled={index === siblings.length - 1} onClick={() => moveTo(act!, siblings[index + 1]!.$id)}>Move down</button>
            <select aria-label="Act" value={act?.$id} onChange={(event) => {
              const target = acts.find((item) => item.$id === event.target.value)!;
              moveTo(target, list(target, 'scenes').at(-1)?.$id ?? null);
            }}>
              {acts.map((item) => <option key={item.$id} value={item.$id}>{client.text(textId(item, 'title')).toString() || 'Untitled'}</option>)}
            </select>
            <button onClick={() => void make({ op: 'remove', node: id }).then((done) => { if (done) close(); })}>Delete scene</button>
          </div>
        ) : (
          <div className="banner" role="alert">
            <strong>{deleted ? `${deleted.author} deleted this scene.` : 'This scene was deleted.'}</strong>{' '}
            Your writing is still being saved, but it is no longer in the script.{' '}
            {deleted && <button onClick={() => void make({ op: 'restore', node: id })}>Restore</button>}{' '}
            <button onClick={close}>Close</button>
          </div>
        )}
        <InlineText client={client} id={textId(scene, 'title')} label="Scene title" className="title" start={fresh} />
        <Beats client={client} scene={scene} make={make} newBeat={newBeat} setNewBeat={setNewBeat} />
        <div className="scene-text"><Editor client={client} id={text} label="Scene text" /></div>
      </main>
      <Notes client={client} texts={[textId(scene, 'title'), ...list(scene, 'beats').map((beat) => textId(beat, 'text')), text]} />
    </>
  );
}

function Beats({ client, scene, make, newBeat, setNewBeat }: {
  client: DraftClient; scene: Node; make: SceneProps['make']; newBeat: string | undefined; setNewBeat: (beat: string) => void;
}) {
  const [editing, setEditing] = useState<{ beat: Node; index: number }>();
  const beats = [...list(scene, 'beats')];
  // A beat that someone deletes while you are typing in it stays until you leave it.
  const gone = editing && !beats.some((beat) => beat.$id === editing.beat.$id) ? editing : undefined;
  if (gone) beats.splice(gone.index, 0, gone.beat);
  const place = (after: string | null) => ({ parent: scene.$id, field: 'beats', after });
  return (
    <div className="beats">
      {beats.map((beat, index) => (
        <div key={beat.$id} className={`beat ${beat === gone?.beat ? 'gone' : ''}`}>
          <InlineText client={client} id={textId(beat, 'text')} label="Beat" start={beat.$id === newBeat}
            onEditing={(on) => setEditing(on ? { beat, index } : undefined)} />
          {/* Pressing these must not take the focus, or the beat would go before it can be restored. */}
          <span className={beat === gone?.beat ? '' : 'small'} onMouseDown={(event) => event.preventDefault()}>
            {beat === gone?.beat
              ? <button onClick={() => void make({ op: 'restore', node: beat.$id })}>Deleted. Restore</button>
              : <>
                <button aria-label="Move beat up" disabled={index === 0} onClick={() => void make({ op: 'move', node: beat.$id, to: place(beats[index - 2]?.$id ?? null) })}>↑</button>
                <button aria-label="Delete beat" onClick={() => void make({ op: 'remove', node: beat.$id })}>×</button>
              </>}
          </span>
        </div>
      ))}
      <button onClick={() => void make({ op: 'insert', to: place(beats.at(-1)?.$id ?? null) }).then((beat) => { if (beat) setNewBeat(beat); })}>Add beat</button>
    </div>
  );
}

/** The notes on a scene's title, beats, and text, in that order. */
function Notes({ client, texts }: { client: DraftClient; texts: readonly string[] }) {
  // Notes are placed again whenever any text changes.
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    client.document.on('update', update);
    return () => client.document.off('update', update);
  }, [client]);
  const notes = client.annotations.filter((note) => texts.includes(note.text)).sort((a, b) =>
    texts.indexOf(a.text) - texts.indexOf(b.text) || (a.range?.from ?? 0) - (b.range?.from ?? 0));
  const add = async () => {
    const selected = selectedWords();
    if (!selected) return void alert('First select the words that the note is about, in the title, a beat, or the scene.');
    const note = prompt('Note:');
    if (note) await client.annotate(selected.text, selected.range, note);
  };
  return (
    <aside className="side">
      <h2>Notes <button onMouseDown={(event) => event.preventDefault()} onClick={() => void add()}>Add note</button></h2>
      {notes.map((note) => (
        <div key={note.id} className={`note ${note.resolved ? 'resolved' : ''}`}>
          <Label client={client} id={note.body} /> <small>{note.author}</small><br />
          <q>{note.range ? note.words : note.quote}</q>{' '}
          <small>{!note.range ? 'These words are gone.' : note.touched ? 'Changed since.' : ''}</small><br />
          <button onClick={() => void client.changeAnnotation({ op: 'resolve', id: note.id, resolved: !note.resolved })}>{note.resolved ? 'Reopen' : 'Resolve'}</button>{' '}
          <button onClick={() => void client.changeAnnotation({ op: 'unannotate', id: note.id })}>Remove</button>
        </div>
      ))}
    </aside>
  );
}
