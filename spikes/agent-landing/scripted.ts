import type { Item, ModelClient } from '../../agent/loop.ts';

/**
 * Stands in for the model, so that the page can be tried without cost. It really
 * uses the tools, but understands only two requests: "rename X to Y", and "cut the
 * stage directions" of the scene that is open.
 */

type Json = any;
const say = (text: string): Item[] => [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }];
let calls = 0;
const call = (name: string, args: unknown): Item[] => [{ type: 'function_call', call_id: `scripted-${++calls}`, name, arguments: JSON.stringify(args) }];

export function scriptedModel(delay: () => number): ModelClient {
  return {
    async create({ input }) {
      await new Promise((resolve) => setTimeout(resolve, delay()));
      const prompt = String(input[0]!.content);
      const checking = prompt.startsWith('You have been working');
      const last = input.at(-1)!;
      const result = last.type === 'function_call_output' ? JSON.parse(String(last.output)) as Json : undefined;
      if (result?.error) return { output: say(`Something went wrong: ${result.error.message}`) };
      if (result?.changes) return { output: say(checking ? 'Done. I also changed something that was written while I worked.' : 'Done.') };

      const [, from, to] = /rename ["“]?([^"”\n]+?)["”]? to ["“]?([^"”\n.]+)/i.exec(prompt) ?? [];
      if (from && to) {
        if (!result) return { output: call('search', { query: from, summary: true, limit: 200 }) };
        const operations = result.groups.map(({ address, count }: Json) => ({ op: 'replaceText', field: address, find: from, replace: to, expectedCount: count }));
        return { output: operations.length ? call('edit', { operations }) : say(checking ? 'Done. Nothing else needed changing.' : `There is no "${from}" in the play.`) };
      }

      const scene = /open, at (\S+?)\)/.exec(prompt)?.[1];
      if (/stage directions/i.test(prompt) && scene) {
        if (!result) return { output: call('read', { address: `${scene}/text`, lines: { from: 1, to: 2000 } }) };
        const text = (result.lines as [number, string][]).map(([, line]) => line).join('\n');
        const operations = [...new Set(text.match(/\[[^\]]*\] ?/g) ?? [])]
          .map((find) => ({ op: 'replaceText', field: `${scene}/text`, find, replace: '', expectedCount: text.split(find).length - 1 }));
        return { output: operations.length ? call('edit', { operations }) : say(checking ? 'Done. Nothing else needed cutting.' : 'This scene has no stage directions.') };
      }
      return { output: say('I am only a script. Ask me to "rename Bunbury to Bosworth", or open a scene and ask me to "cut the stage directions".') };
    },
  };
}
