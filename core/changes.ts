import { diff } from '@codemirror/merge';
import { cutAfter, cutBefore } from './characters.ts';
import { annotationType } from './guides.ts';
import type { NodeType, TypeFields } from './guides.ts';
import { fieldsOf, textsWithin, textValue, typeIn, typeOf } from './project.ts';
import type { ProjectModel } from './project.ts';

/**
 * Logical comparison of two project snapshots. Nodes are matched by $id, so
 * moves and slug changes are reported as such rather than as removals and
 * additions. Text fields get unified line hunks and word-level changes.
 */

export type Change = Record<string, unknown> & { readonly kind: string };

export interface WordChange {
  /** 1-based line in the newer text where the change starts. */
  readonly line: number;
  readonly before: string;
  readonly removed: string;
  readonly added: string;
  readonly after: string;
}

const contextLines = 2;
const wordContext = 30;
const shortText = 200;
const previewChars = 80;

function child(address: string, segment: string): string {
  return address ? `${address}/${segment}` : segment;
}

function isShort(text: unknown): text is string {
  return typeof text === 'string' && !text.includes('\n') && text.length <= shortText;
}

function splitLines(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/** Encodes each distinct line as one character so a character diff becomes a line diff. */
function encodeLines(a: string[], b: string[]): [string, string] {
  const codes = new Map<string, string>();
  const encode = (lines: string[]) => lines.map((line) => {
    let code = codes.get(line);
    if (code === undefined) {
      let point = 0x100 + codes.size;
      if (point >= 0xD800) point += 0x800; // skip surrogates
      if (point > 0xFFFF) throw new Error('Too many distinct lines to diff.');
      code = String.fromCharCode(point);
      codes.set(line, code);
    }
    return code;
  }).join('');
  return [encode(a), encode(b)];
}

const wordCharacter = /[\p{L}\p{N}\p{M}_’']/u;

/** Character changes widened to whole words, merged where they touch. `firstLine` is the 1-based line of `added`. */
function wordChanges(removed: string, added: string, firstLine: number): WordChange[] {
  const isWord = (char: string | undefined) => char !== undefined && wordCharacter.test(char);
  const spans: { fromA: number; toA: number; fromB: number; toB: number }[] = [];
  const isCut = (text: string, at: number) => cutBefore(text, at) === at;
  const changes = diff(removed, added);
  for (const [index, change] of changes.entries()) {
    let { fromA, toA, fromB, toB } = change;
    // Widen only at edges that fall inside a word, so pure insertions between words stay as they are.
    const startsInWord = isWord(removed[fromA - 1]) && (toA > fromA ? isWord(removed[fromA]) : isWord(added[fromB]));
    const endsInWord = isWord(removed[toA]) && (toA > fromA ? isWord(removed[toA - 1]) : isWord(added[toB - 1]));
    while (startsInWord && fromA > 0 && fromB > 0 && isWord(removed[fromA - 1]) && removed[fromA - 1] === added[fromB - 1]) {
      fromA--; fromB--;
    }
    while (endsInWord && toA < removed.length && toB < added.length && isWord(removed[toA]) && removed[toA] === added[toB]) {
      toA++; toB++;
    }
    // Then to whole characters. Between two changes the texts are the same, and changes that touch are merged below.
    while (fromA > (changes[index - 1]?.toA ?? 0) && !(isCut(removed, fromA) && isCut(added, fromB))) { fromA--; fromB--; }
    while (toA < (changes[index + 1]?.fromA ?? removed.length) && !(isCut(removed, toA) && isCut(added, toB))) { toA++; toB++; }
    const last = spans.at(-1);
    if (last && fromA <= last.toA) {
      last.toA = Math.max(last.toA, toA);
      last.toB = Math.max(last.toB, toB);
    } else {
      spans.push({ fromA, toA, fromB, toB });
    }
  }
  // Context is cut to whole words, dropping a word that the length limit would split.
  const contextBefore = (end: number) => {
    let start = cutAfter(removed, end - wordContext);
    if (start > 0 && isWord(removed[start - 1])) start = cutAfter(removed, start + /^[\p{L}\p{N}\p{M}_’']*/u.exec(removed.slice(start, end))![0].length);
    return removed.slice(Math.min(start, end), end);
  };
  const contextAfter = (start: number) => {
    let end = cutBefore(removed, start + wordContext);
    if (end < removed.length && isWord(removed[end])) end = cutBefore(removed, end - /[\p{L}\p{N}\p{M}_’']*$/u.exec(removed.slice(start, end))![0].length);
    return removed.slice(start, Math.max(start, end));
  };
  return spans.map((span) => ({
    line: firstLine + (added.slice(0, span.fromB).match(/\n/g)?.length ?? 0),
    before: contextBefore(span.fromA),
    removed: removed.slice(span.fromA, span.toA),
    added: added.slice(span.fromB, span.toB),
    after: contextAfter(span.toA),
  }));
}

/** Unified line hunks with context, and word-level changes, from `before` to `after`. */
export function textDiff(before: string, after: string): { diff: string; words: WordChange[] } {
  const a = splitLines(before);
  const b = splitLines(after);
  const [encodedA, encodedB] = encodeLines(a, b);
  const changes = diff(encodedA, encodedB);
  const hunks: string[] = [];
  const words: WordChange[] = [];
  let index = 0;
  while (index < changes.length) {
    let last = index;
    while (last + 1 < changes.length && changes[last + 1]!.fromA - changes[last]!.toA <= 2 * contextLines) last++;
    const first = changes[index]!;
    const final = changes[last]!;
    const startA = Math.max(0, first.fromA - contextLines);
    const endA = Math.min(a.length, final.toA + contextLines);
    const startB = first.fromB - (first.fromA - startA);
    const endB = final.toB + (endA - final.toA);
    const body: string[] = [];
    let line = startA;
    for (const change of changes.slice(index, last + 1)) {
      for (; line < change.fromA; line++) body.push(` ${a[line]}`);
      for (let k = change.fromA; k < change.toA; k++) body.push(`-${a[k]}`);
      for (let k = change.fromB; k < change.toB; k++) body.push(`+${b[k]}`);
      line = change.toA;
      words.push(...wordChanges(a.slice(change.fromA, change.toA).join('\n'), b.slice(change.fromB, change.toB).join('\n'),
        change.fromB + 1));
    }
    for (; line < endA; line++) body.push(` ${a[line]}`);
    hunks.push(`@@ -${startA + 1},${endA - startA} +${startB + 1},${endB - startB} @@`, ...body);
    index = last + 1;
  }
  return { diff: hunks.join('\n'), words };
}

interface NodeInfo {
  readonly id: string;
  readonly type: NodeType | undefined;
  readonly address: string;
  readonly value: Record<string, unknown>;
  readonly collection?: { readonly key: string; readonly address: string; readonly index: number };
}

function indexNodes(model: ProjectModel): Map<string, NodeInfo> {
  const nodes = new Map<string, NodeInfo>();
  const visit = (value: Record<string, unknown>, type: NodeType | undefined, address: string, collection?: NodeInfo['collection']) => {
    const id = String(value.$id);
    nodes.set(id, { id, type, address, value, ...(collection ? { collection } : {}) });
    for (const [field, spec] of Object.entries(fieldsOf(value, type))) {
      const fieldValue = value[field];
      const fieldAddress = child(address, field);
      if (spec.kind === 'node') visit(fieldValue as Record<string, unknown>, spec.type, fieldAddress);
      if (spec.kind === 'collection') {
        (fieldValue as Record<string, unknown>[]).forEach((member, index) => visit(member, typeIn(spec, member),
          child(fieldAddress, String(member.$slug)), { key: `${id}:${field}`, address: fieldAddress, index }));
      }
    }
  };
  visit(model.document, typeOf(model.document), '');
  return nodes;
}

type FieldValue = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'value'; readonly value: unknown };

function fieldValues(model: ProjectModel, node: NodeInfo): Map<string, FieldValue> {
  const values = new Map<string, FieldValue>();
  const visit = (container: Record<string, unknown>, specs: TypeFields, path: string[]) => {
    for (const [field, spec] of Object.entries(specs)) {
      const value = container[field];
      if (value === undefined) continue;
      const fieldPath = [...path, field];
      if (spec.kind === 'text') {
        values.set(fieldPath.join('/'), { kind: 'text', text: textValue(model, value, node.address).text });
      } else if (spec.kind === 'value') {
        values.set(fieldPath.join('/'), { kind: 'value', value });
      } else if (spec.kind === 'record') {
        visit(value as Record<string, unknown>, spec.fields, fieldPath);
      }
    }
  };
  visit(node.value, fieldsOf(node.value, node.type), []);
  return values;
}

function label(model: ProjectModel, node: NodeInfo): Record<string, string> {
  const values = fieldValues(model, node);
  for (const name of ['title', 'name']) {
    const value = values.get(name);
    if (value?.kind === 'text') return { title: value.text };
  }
  for (const value of values.values()) {
    if (value.kind === 'text') {
      const text = value.text.replace(/\s+/g, ' ').trim();
      return { preview: text.length > previewChars ? `${text.slice(0, cutBefore(text, previewChars)).trimEnd()}…` : text };
    }
  }
  return {};
}

/**
 * Fields that only changed their names, from old to new. What was in the field is
 * in the new one: the same text or node, or the nodes of a list that did not leave.
 */
function renamedFields(before: NodeInfo, after: NodeInfo, left: ReadonlyMap<string, NodeInfo>): Map<string, string> {
  const renamed = new Map<string, string>();
  const [old, now] = [fieldsOf(before.value, before.type), fieldsOf(after.value, after.type)];
  const holds = (value: unknown): string[] => (Array.isArray(value) ? value : [value]).flatMap((item) =>
    (typeof item?.$id === 'string' ? [item.$id] : [...textsWithin(item)]));
  for (const from of Object.keys(old).filter((name) => !Object.hasOwn(now, name))) {
    const held = holds(before.value[from]).filter((id) =>
      old[from]!.kind !== 'collection' || left.get(id)?.collection?.key.startsWith(`${after.id}:`));
    const to = Object.keys(now).find((name) => !Object.hasOwn(old, name) && now[name]!.kind === old[from]!.kind
      && held.length > 0 && held.every((id) => holds(after.value[name]).includes(id)));
    if (to) renamed.set(from, to);
  }
  return renamed;
}

/** Indexes of items that are not part of the longest common subsequence, i.e. those that moved within the order. */
function reorderedItems(before: readonly string[], after: readonly string[]): Set<string> {
  const lengths = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      lengths[i]![j] = before[i] === after[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
    }
  }
  const kept = new Set<string>();
  for (let i = 0, j = 0; i < before.length && j < after.length;) {
    if (before[i] === after[j]) { kept.add(before[i]!); i++; j++; } else if (lengths[i + 1]![j]! >= lengths[i]![j + 1]!) i++; else j++;
  }
  return new Set(after.filter((id) => !kept.has(id)));
}

/** The node's address in `model`, or undefined when it has no node with that ID. */
export function nodeAddress(model: ProjectModel, id: string): string | undefined {
  return indexNodes(model).get(id)?.address;
}

/**
 * How an edit affected an annotation: detached (it lost its range), touched (its
 * text was partly changed for the first time), or remapped (its range moved).
 */
function annotationEffect(before: Record<string, unknown>, after: Record<string, unknown>): string | undefined {
  if (before.range !== null && after.range === null) return 'detached';
  if (before.touched === false && after.touched === true) return 'touched';
  return JSON.stringify(before.range) !== JSON.stringify(after.range) ? 'remapped' : undefined;
}

/** An annotation's target address, range, and line span in the current target text. */
function anchorDetails(
  model: ProjectModel, nodes: Map<string, NodeInfo>, annotation: Record<string, unknown>,
): Record<string, unknown> {
  const reference = (annotation.target as { $ref?: { nodeId?: string; field?: string; path?: string } } | undefined)?.$ref;
  const range = annotation.range as { from: number; to: number } | null;
  const details: Record<string, unknown> = { target: reference?.path ?? null, range };
  const owner = reference?.nodeId ? nodes.get(reference.nodeId) : undefined;
  if (!owner || !range || !reference?.field) return details;
  const text = fieldValues(model, owner).get(reference.field);
  if (text?.kind !== 'text') return details;
  const lineAt = (offset: number) => text.text.slice(0, offset).split('\n').length;
  return { ...details, target: child(owner.address, reference.field), lines: { from: lineAt(range.from), to: lineAt(range.to - 1) } };
}

/** Changes from `before` to `after`, in the after snapshot's narrative order, then removals. */
export function compareProjects(before: ProjectModel, after: ProjectModel, scope = ''): Change[] {
  const old = indexNodes(before);
  const current = indexNodes(after);
  const inScope = (address: string) => !scope || address === scope || address.startsWith(`${scope}/`);
  const renamed = new Map<string, string>(); // `node:field` before and after
  for (const [id, node] of current) {
    const previous = old.get(id);
    if (previous && previous.type !== annotationType) renamedFields(previous, node, current).forEach((to, from) => renamed.set(`${id}:${from}`, `${id}:${to}`));
  }
  const keyBefore = (node: NodeInfo | undefined) => node?.collection && (renamed.get(node.collection.key) ?? node.collection.key);
  const reordered = new Set<string>();
  const collections = new Map<string, { before: string[]; after: string[] }>();
  for (const [id, node] of current) {
    const previous = old.get(id);
    if (!node.collection || !previous?.collection || keyBefore(previous) !== node.collection.key) continue;
    const entry = collections.get(node.collection.key) ?? { before: [], after: [] };
    collections.set(node.collection.key, entry);
    entry.after[node.collection.index] = id;
    entry.before[previous.collection.index] = id;
  }
  for (const { before: order, after: next } of collections.values()) {
    for (const id of reorderedItems(order.filter(Boolean), next.filter(Boolean))) reordered.add(id);
  }

  const changes: Change[] = [];
  for (const [id, node] of current) {
    const previous = old.get(id);
    const nodeInScope = inScope(node.address) || (previous !== undefined && inScope(previous.address));
    const fieldScope = !nodeInScope && (scope.startsWith(`${node.address}/`) || (node.address === '' && scope !== ''));
    if (!nodeInScope && !fieldScope) continue;
    const common = { $id: id, address: node.address };
    if (!previous) {
      if (nodeInScope) {
        changes.push({
          kind: 'added', ...common, ...(node.type ? { type: node.type } : {}), ...label(after, node),
          ...(node.type === annotationType ? anchorDetails(after, current, node.value) : {}),
        });
      }
      continue;
    }
    if (nodeInScope && keyBefore(previous) !== node.collection?.key) {
      changes.push({ kind: 'moved', $id: id, from: previous.address, to: node.address });
    } else if (nodeInScope && previous.value.$slug !== node.value.$slug) {
      // Only the renamed node is reported; its descendants' addresses follow from it.
      changes.push({ kind: 'slugChanged', $id: id, from: previous.address, to: node.address });
    }
    if (nodeInScope && reordered.has(id)) {
      changes.push({ kind: 'reordered', ...common, collection: node.collection!.address, position: node.collection!.index + 1 });
    }
    if (nodeInScope && previous.type !== node.type) {
      changes.push({ kind: 'typeChanged', ...common, from: previous.type ?? null, to: node.type ?? null });
    }
    const was = fieldValues(before, previous);
    const now = fieldValues(after, node);
    const [fieldsBefore, fieldsNow] = [fieldsOf(previous.value, previous.type), fieldsOf(node.value, node.type)];
    for (const from of Object.keys(fieldsBefore)) {
      const to = renamed.get(`${id}:${from}`)?.slice(id.length + 1);
      if (!to) continue;
      if (nodeInScope || inScope(child(node.address, to))) {
        changes.push({ kind: 'fieldRenamed', $id: id, from: child(previous.address, from), to: child(node.address, to) });
      }
      if (was.has(from)) was.set(to, was.get(from)!);
      was.delete(from);
    }
    // The nodes in a list are reported by themselves, but not the list.
    for (const name of new Set([...Object.keys(fieldsBefore), ...Object.keys(fieldsNow)])) {
      const [had, has] = [fieldsBefore, fieldsNow].map((fields) => Object.hasOwn(fields, name) && fields[name]!.kind === 'collection');
      const isRenamed = renamed.has(`${id}:${name}`) || [...renamed.values()].includes(`${id}:${name}`);
      if (had === has || isRenamed || !(nodeInScope || inScope(child(node.address, name)))) continue;
      changes.push({ kind: has ? 'listAdded' : 'listRemoved', $id: id, address: child(node.address, name) });
    }
    const isAnnotation = node.type === annotationType;
    for (const name of new Set([...was.keys(), ...now.keys()])) {
      // An annotation's range and touched are reported together as one annotation change below;
      // its target's path follows renames automatically and is not a change of its own.
      if (isAnnotation && (name === 'range' || name === 'touched' || name === 'target')) continue;
      const from = was.get(name);
      const to = now.get(name);
      const address = child(node.address, name);
      if (!nodeInScope && !inScope(address)) continue;
      const fromValue = from?.kind === 'text' ? from.text : from?.value;
      const toValue = to?.kind === 'text' ? to.text : to?.value;
      if (JSON.stringify(fromValue) === JSON.stringify(toValue)) continue;
      if ((from?.kind ?? to?.kind) === 'text' && !(isShort(fromValue ?? '') && isShort(toValue ?? ''))) {
        changes.push({ kind: 'textEdited', $id: id, address, ...textDiff(String(fromValue ?? ''), String(toValue ?? '')) });
      } else {
        changes.push({ kind: 'fieldChanged', $id: id, address, from: fromValue ?? null, to: toValue ?? null });
      }
    }
    if (isAnnotation && nodeInScope) {
      const effect = annotationEffect(previous.value, node.value);
      if (effect) changes.push({ kind: 'annotation', ...common, effect, ...anchorDetails(after, current, node.value) });
    }
  }
  for (const [id, node] of old) {
    if (!current.has(id) && inScope(node.address)) {
      changes.push({ kind: 'removed', $id: id, address: node.address, ...(node.type ? { type: node.type } : {}), ...label(before, node) });
    }
  }
  return changes;
}
