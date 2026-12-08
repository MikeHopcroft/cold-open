import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { enablePatches, produceWithPatches } from 'immer';
import type { Draft } from 'immer';
import { validateState } from './model.ts';
import type { Snapshot, StoryState } from './model.ts';

enablePatches();

export function edit(base: Snapshot, recipe: (draft: Draft<StoryState>) => void) {
  const [state, patches, inversePatches] = produceWithPatches(base.state, (draft) => { recipe(draft); });
  validateState(state);
  return { state, patches, inversePatches };
}

function list(draft: Draft<StoryState>, nodeId: string, key: string) {
  const field = draft.nodes[nodeId]?.fields[key];
  assert(field?.type === 'list', 'Expected an existing list field.');
  return field;
}

export function setText(draft: Draft<StoryState>, nodeId: string, key: string, value: string): void {
  const field = draft.nodes[nodeId]?.fields[key];
  assert(field?.type === 'string' || field?.type === 'text', 'Expected an existing string/text field.');
  field.value = value;
}

export function moveItem(
  draft: Draft<StoryState>, itemId: string, fromNode: string, fromKey: string,
  toNode: string, toKey: string, index: number,
): void {
  const from = list(draft, fromNode, fromKey);
  const to = list(draft, toNode, toKey);
  const sourceIndex = from.items.findIndex((item) => item.itemId === itemId);
  assert(sourceIndex !== -1, 'Source occurrence must exist.');
  const [item] = from.items.splice(sourceIndex, 1);
  assert(item);
  assert(Number.isInteger(index) && index >= 0 && index <= to.items.length, 'Invalid destination index.');
  to.items.splice(index, 0, item);
}

export function copyItem(
  draft: Draft<StoryState>, itemId: string, fromNode: string, fromKey: string,
  toNode: string, toKey: string, index: number, newId: string = randomUUID(),
): string {
  const from = list(draft, fromNode, fromKey);
  const to = list(draft, toNode, toKey);
  const item = from.items.find((candidate) => candidate.itemId === itemId);
  assert(item, 'Source occurrence must exist.');
  assert(Number.isInteger(index) && index >= 0 && index <= to.items.length, 'Invalid destination index.');
  to.items.splice(index, 0, { itemId: newId, value: { ...item.value } });
  return newId;
}
