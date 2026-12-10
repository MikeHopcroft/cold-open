type ID = string;

type Beat = string;

type Scene = {
    title: string;
    beats: Beat[];
    text: string;
}

type Character = {
    name: string;
    description?: string;
}

type Act = {
    title: string
    scenes: Scene[];
}

type Script = {
    title: string;
    subtitle: string;
    author: string;
    characters: Character[];
    acts: Act[];
}

type Role = "author" | "agent"

type Timestamp = string;

type Turn = {
    id: ID;
    role: Role;
    previous: Turn | null;
    started: Timestamp;
    finished: Timestamp;
    response: string;
}

type TreeNode = {
  [key: string]: TreeNode | string;
};

type Fragment = {
    turn: ID;
    title: string;
    tree: TreeNode;
}

type Annotation = {
    turn: ID;
    path: string;
    start: number;
    end: number;
    text: string;
}

type Project = {
    treatment?: string;
    script: Script;
    transcript: Turn[];
    fragments: Fragment[];
    annotations: Annotation[];
}