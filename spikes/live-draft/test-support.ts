import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { loadProject } from '../../core/project.ts';
import type { DraftClient } from './client.ts';
import type { DraftStore } from './store.ts';
import { toTree } from './tree.ts';

// Unlike the one in Node, this can drop a connection without a goodbye.
globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;

/** The ID of the one text most tests edit, and a tree that holds it. */
export const scene = 'scene';
export const sceneTree = { title: 'A draft', text: { $text: scene } };

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(condition: () => boolean | Promise<boolean>, what: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await condition())) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${what}.`);
    await pause(10);
  }
}

export const read = (client: DraftClient): string => client.text(scene).toString();
export const type = (client: DraftClient, words: string): void => client.text(scene).insert(client.text(scene).length, words);
export const wordsOf = (text: string): string[] => text.split(' ').filter(Boolean);

/** What a server would load after a restart. */
export async function storedText(store: DraftStore, draft: string, id = scene): Promise<string> {
  const document = new Y.Doc();
  for (const update of (await store.load(draft)).updates) Y.applyUpdate(document, update);
  return document.getText(id).toString();
}

/** The Earnest fixture as a new draft's tree and texts. */
export async function earnest() {
  return toTree(await loadProject(fs, fileURLToPath(new URL('../../fixtures/earnest', import.meta.url))));
}
