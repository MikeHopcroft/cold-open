import { GraphSnapshot } from './read.ts';
import type { EntryRow, Image } from './read.ts';

export function fixtureImage(): Image {
  const image: Image = {
    nodes: [
      { id: 'project', kind: '$project' }, { id: 'act', kind: 'act' },
      { id: 'arrival', kind: 'scene' }, { id: 'discovery', kind: 'scene' },
      { id: 'shared', kind: 'beat' }, { id: 'doomed', kind: 'beat' }, { id: 'empty', kind: 'scene' },
    ],
    entries: [],
  };
  const add = (
    entry_id: string, node_id: string, field_key: string, type: EntryRow['type'],
    text_value: string | null = null, ref_id: string | null = null, pos = '',
  ) => { image.entries.push({ entry_id, node_id, field_key, pos, type, text_value, ref_id }); };
  for (const [id, title] of [
    ['project', 'The Salt House'], ['act', 'Act One'], ['arrival', 'Arrival'],
    ['discovery', 'Discovery'], ['shared', 'The bell'], ['doomed', 'An old note'], ['empty', 'Empty room'],
  ]) {
    if (id && title) add(`${id}-title`, id, 'title', 'string', title);
  }
  for (const id of ['project', 'act', 'arrival', 'discovery', 'empty']) add(`${id}-children`, id, 'children', 'list');
  add('project-act', 'project', 'children', 'ref', null, 'act', '10');
  add('act-arrival', 'act', 'children', 'ref', null, 'arrival', '10');
  add('act-discovery', 'act', 'children', 'ref', null, 'discovery', '20');
  add('act-empty', 'act', 'children', 'ref', null, 'empty', '30');
  add('arrival-shared', 'arrival', 'children', 'ref', null, 'shared', '10');
  add('arrival-doomed', 'arrival', 'children', 'ref', null, 'doomed', '20');
  add('discovery-shared', 'discovery', 'children', 'ref', null, 'shared', '10');
  add('shared-related', 'shared', 'related', 'ref', null, 'arrival');
  add('arrival-body', 'arrival', 'body', 'text', 'Fog at the gate.\nFog at the door.\nThe bell is silent.');
  add('shared-body', 'shared', 'body', 'text', 'A bell rings through the fog.\n'.repeat(60));
  add('doomed-body', 'doomed', 'body', 'text', 'A note that will be deleted.');
  add('arrival-tags', 'arrival', 'tags', 'list');
  add('arrival-tag1', 'arrival', 'tags', 'string', 'fog', null, '10');
  add('arrival-tag2', 'arrival', 'tags', 'string', 'fog', null, '20');
  for (let index = 0; index < 24; index++) {
    const id = `extra${index.toString().padStart(2, '0')}`;
    image.nodes.push({ id, kind: 'beat' });
    add(`${id}-title`, id, 'title', 'string', `Extra ${index}`);
    add(`${id}-ref`, 'discovery', 'children', 'ref', null, id, `${index + 30}`);
  }
  return image;
}
export function snapshots(): { before: GraphSnapshot; after: GraphSnapshot } {
  const image = fixtureImage();
  const before = new GraphSnapshot('before-turn', 'project', image);
  const entry = (id: string) => {
    const row = image.entries.find(({ entry_id }) => entry_id === id);
    if (!row) throw new Error(`Missing fixture entry ${id}.`);
    return row;
  };
  entry('arrival-body').text_value = 'Fog at the gate.\nThe door opens.\nThe bell is silent.';
  entry('arrival-body').field_key = 'prose';
  entry('arrival-title').text_value = 'Coming ashore';
  entry('arrival-shared').node_id = 'discovery';
  entry('arrival-shared').pos = '15';
  image.entries.push({ ...entry('discovery-shared'), entry_id: 'new-reference', pos: '12' });
  entry('extra00-ref').pos = '09';
  image.entries = image.entries.filter((row) => row.node_id !== 'doomed' && row.entry_id !== 'arrival-doomed');
  image.nodes = image.nodes.filter(({ id }) => id !== 'doomed');
  return { before, after: new GraphSnapshot('after-turn', 'project', image) };
}
