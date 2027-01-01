import { Fragment, useEffect, useReducer, useRef, useState } from 'react';
import { defaultKeymap } from '@codemirror/commands';
import { EditorState, StateEffect } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, ViewPlugin } from '@codemirror/view';
import type { DecorationSet, ViewUpdate } from '@codemirror/view';
import { yCollab, ySyncAnnotation } from 'y-codemirror.next';
import * as Y from 'yjs';
import { splitsPair } from '../../../core/characters.ts';
import type { DraftClient } from '../client.ts';

const refresh = StateEffect.define<null>();

/** Highlights a text's annotations. Must come after yCollab, which brings the Yjs text up to date first. */
function annotationMarks(client: DraftClient, id: string): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    readonly #stop: () => void;
    #revision = client.annotationRevision;

    constructor(view: EditorView) {
      this.decorations = this.#marks(view);
      this.#stop = client.subscribe(() => {
        if (client.annotationRevision === this.#revision) return;
        this.#revision = client.annotationRevision;
        // This can be called while the editor is updating, when it cannot be changed.
        queueMicrotask(() => view.dispatch({ effects: refresh.of(null) }));
      });
    }

    #marks(view: EditorView): DecorationSet {
      const ranges = client.annotations
        .filter(({ text, range, resolved }) => text === id && range && !resolved && range.to <= view.state.doc.length)
        .map(({ range }) => Decoration.mark({ class: 'note-mark' }).range(range!.from, range!.to));
      return Decoration.set(ranges, true);
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(refresh)))) {
        this.decorations = this.#marks(update.view);
      }
    }

    destroy() { this.#stop(); }
  }, { decorations: (plugin) => plugin.decorations });
}

/** Typed or pasted line breaks become spaces. Someone else's are left for the service to correct. */
const singleLine = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || !transaction.isUserEvent('input') || transaction.newDoc.lines === 1) return transaction;
  const changes: { from: number; to: number; insert: string }[] = [];
  transaction.changes.iterChanges((from, to, _fromB, _toB, insert) => {
    changes.push({ from, to, insert: insert.toString().replace(/\s*\n\s*/g, ' ') });
  });
  const inserted = changes.at(-1)!;
  return { changes, selection: { anchor: inserted.from + inserted.insert.length }, userEvent: 'input' };
});

/**
 * The browser may swap one emoji for another, as autocorrect or an emoji keyboard does.
 * CodeMirror then compares half characters, and reports a change to the second half of
 * the emoji. Yjs cannot hold half of one, so this widens the change to all of it.
 */
const wholeCharacters = EditorState.transactionFilter.of((transaction) => {
  if (!transaction.docChanged || transaction.annotation(ySyncAnnotation)) return transaction;
  const { doc } = transaction.startState;
  const splits = (at: number) => splitsPair(doc.sliceString(Math.max(0, at - 1), at + 1), 1);
  const changes: { from: number; to: number; insert: string }[] = [];
  let widened = false;
  transaction.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    const [from, to] = [splits(fromA) ? fromA - 1 : fromA, splits(toA) ? toA + 1 : toA];
    widened ||= from !== fromA || to !== toA;
    changes.push({ from, to, insert: doc.sliceString(from, fromA) + inserted.toString() + doc.sliceString(toA, to) });
  });
  return widened ? {
    changes, selection: transaction.newSelection, effects: transaction.effects, scrollIntoView: transaction.scrollIntoView, userEvent: 'input',
  } : transaction;
});

/** The editor that has the focus, or had it last, and its text's ID. */
let active: { readonly id: string; readonly view: EditorView } | undefined;

/** The words selected in whichever editor was used last. */
export function selectedWords(): { readonly text: string; readonly range: { readonly from: number; readonly to: number } } | undefined {
  if (!active) return undefined;
  const { from, to } = active.view.state.selection.main;
  return from === to ? undefined : { text: active.id, range: { from, to } };
}

interface EditorProps {
  readonly client: DraftClient;
  readonly id: string;
  readonly label: string;
  readonly oneLine?: boolean;
  /** Where to put the cursor. The editor takes the focus only if this is given. */
  readonly cursor?: number | undefined;
  readonly onLeave?: () => void;
}

export function Editor({ client, id, label, oneLine = false, cursor, onLeave }: EditorProps) {
  const parent = useRef<HTMLDivElement>(null);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  // Only another text needs another editor. Anything else would lose the cursor.
  useEffect(() => {
    const text = client.text(id);
    const undoManager = client.undoManager(id);
    const done = (view: EditorView) => { view.contentDOM.blur(); return true; };
    const view = new EditorView({
      parent: parent.current!,
      dispatchTransactions(transactions, target) {
        target.update(transactions);
        // CodeMirror can keep the visible lines in place when lines are added above them, but
        // only when it next measures. It forgets if another update comes first, as one does
        // when the other author's cursor moves with their text. It also skips this if it has
        // nothing to measure. So ask for a measurement, and make it happen now.
        if (transactions.some((transaction) => transaction.docChanged && transaction.annotation(ySyncAnnotation))) {
          target.requestMeasure({ read: () => undefined });
          target.coordsAtPos(target.viewport.from);
        }
      },
      state: EditorState.create({
        doc: text.toString(),
        ...(cursor === undefined ? {} : { selection: { anchor: Math.min(cursor, text.length) } }),
        extensions: [
          keymap.of([
            { key: 'Mod-z', run: () => { undoManager.undo(); return true; }, preventDefault: true },
            { key: 'Mod-y', mac: 'Mod-Shift-z', run: () => { undoManager.redo(); return true; }, preventDefault: true },
            ...(oneLine ? [{ key: 'Enter', run: done }, { key: 'Escape', run: done }] : []),
            ...defaultKeymap,
          ]),
          wholeCharacters,
          EditorView.lineWrapping,
          EditorView.contentAttributes.of({ 'aria-label': label }),
          EditorView.domEventHandlers({
            focus: (_event, target) => { active = { id, view: target }; },
            // Going to another window also takes the focus, but this stays the active element.
            blur: (_event, target) => {
              setTimeout(() => { if (document.activeElement !== target.contentDOM) leave.current?.(); });
            },
          }),
          ...(oneLine ? [singleLine] : []),
          yCollab(text, client.provider.awareness, { undoManager }),
          annotationMarks(client, id),
        ],
      }),
    });
    if (cursor !== undefined) view.focus();
    return () => {
      if (active?.view === view) active = undefined;
      view.destroy();
    };
  }, [client, id]);
  return <div ref={parent} />;
}

export function useText(client: DraftClient, id: string): string {
  const [value, setValue] = useState('');
  useEffect(() => {
    const text = client.text(id);
    const update = () => setValue(text.toString());
    update();
    text.observe(update);
    return () => text.unobserve(update);
  }, [client, id]);
  // The state is one render behind when the ID changes.
  return client.text(id).toString() === value ? value : client.text(id).toString();
}

/** Which character of the element was clicked. Highlighted notes split its text into several nodes. */
function offsetAt({ clientX, clientY, currentTarget }: { clientX: number; clientY: number; currentTarget: Element }): number {
  const before = document.createRange();
  before.selectNodeContents(currentTarget);
  if ('caretPositionFromPoint' in document) {
    const caret = document.caretPositionFromPoint(clientX, clientY);
    if (!caret) return 0;
    before.setEnd(caret.offsetNode, caret.offset);
  } else {
    const caret = (document as Document).caretRangeFromPoint(clientX, clientY); // Older Safari.
    if (!caret) return 0;
    before.setEnd(caret.startContainer, caret.startOffset);
  }
  return before.toString().length;
}

interface Cursor { readonly at: number; readonly name: string; readonly color: string }

/** Other people's cursors in a text, which an editor would show by itself. */
function useCursors(client: DraftClient, id: string): Cursor[] {
  const awareness = client.provider.awareness!;
  const [, update] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    awareness.on('change', update);
    return () => awareness.off('change', update);
  }, [awareness]);
  return [...awareness.getStates()].flatMap(([author, { user, cursor }]) => {
    if (author === awareness.clientID || !user || !cursor) return [];
    const found = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(cursor.head), client.document);
    return found?.type === client.document.getText(id) ? [{ at: found.index, name: user.name, color: user.color }] : [];
  });
}

/** Plain text with the same highlights and cursors as in an editor. */
function decorate(client: DraftClient, id: string, value: string, cursors: readonly Cursor[]) {
  const ranges = client.annotations.filter((note) => note.text === id && note.range && !note.resolved).map((note) => note.range!);
  const edges = [...new Set([0, value.length, ...ranges.flatMap(({ from, to }) => [from, to]), ...cursors.map(({ at }) => at)])].sort((a, b) => a - b);
  return edges.map((from, index) => {
    const to = edges[index + 1] ?? from;
    const marked = ranges.some((range) => range.from <= from && to <= range.to);
    return (
      <Fragment key={from}>
        {cursors.filter(({ at }) => at === from).map(({ name, color }) => <span key={name} className="cursor" title={name} style={{ borderColor: color }} />)}
        {to > from && <span className={marked ? 'note-mark' : undefined}>{value.slice(from, to)}</span>}
      </Fragment>
    );
  });
}

interface InlineProps {
  readonly client: DraftClient;
  readonly id: string;
  readonly label: string;
  readonly className?: string;
  /** Turns true when this should become an editor without being clicked. */
  readonly start?: boolean;
  readonly onEditing?: (editing: boolean) => void;
}

/** Plain text that becomes an editor when clicked, and plain text again afterwards. */
export function InlineText({ client, id, label, className = '', start = false, onEditing }: InlineProps) {
  const value = useText(client, id);
  const cursors = useCursors(client, id);
  const [cursor, setCursor] = useState<number>();
  const edit = (at: number | undefined) => { setCursor(at); onEditing?.(at !== undefined); };
  // A new item is often on the page before the reply that says it is ours to edit.
  useEffect(() => { if (start) edit(value.length); }, [start]);
  if (cursor !== undefined) {
    return <div className={className}><Editor client={client} id={id} label={label} oneLine cursor={cursor} onLeave={() => edit(undefined)} /></div>;
  }
  return (
    <div
      className={`${className} inline ${value ? '' : 'empty'}`} role="textbox" aria-label={label} tabIndex={0}
      onMouseDown={(event) => { event.preventDefault(); edit(value ? offsetAt(event) : 0); }}
      onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); edit(value.length); } }}
    >{value || cursors.length ? decorate(client, id, value, cursors) : label}</div>
  );
}
