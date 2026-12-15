export interface Identity {
  readonly $id: string;
}

export interface NamedNode extends Identity {
  readonly $slug: string;
}

export interface FileReference {
  readonly $file: `${string}.txt` | `${string}.md`;
}

export type TextValue = string | FileReference;

export interface NodeReference {
  readonly $ref: {
    readonly nodeId: string;
    readonly path: string;
  };
}

export interface TextReference {
  readonly $ref: {
    readonly nodeId: string;
    readonly field: string;
    readonly path: string;
  };
}

export interface Range {
  readonly from: number;
  readonly to: number;
}

export interface Annotation extends NamedNode {
  readonly target: TextReference;
  readonly body: TextValue;
  readonly resolved: boolean;
  readonly range: Range | null;
  readonly touched: boolean;
  readonly source: {
    readonly version: string;
    readonly text: TextValue;
    readonly from: number;
    readonly to: number;
  };
}

export interface Character extends NamedNode {
  readonly name: TextValue;
  readonly description?: TextValue;
}

export interface Beat extends NamedNode {
  readonly text: TextValue;
}

export interface Scene extends NamedNode {
  readonly title: TextValue;
  readonly beats: readonly Beat[];
  readonly text: TextValue;
}

export interface Act extends NamedNode {
  readonly title: TextValue;
  readonly scenes: readonly Scene[];
}

export interface Script extends Identity {
  readonly title: TextValue;
  readonly subtitle: TextValue;
  readonly author: TextValue;
  readonly characters: readonly Character[];
  readonly acts: readonly Act[];
}

export interface Project extends Identity {
  readonly $format: 'browser-git-authoring/1';
  readonly treatment?: TextValue;
  readonly script: Script;
  readonly transcript: readonly never[];
  readonly fragments: readonly never[];
  readonly annotations: readonly Annotation[];
}
