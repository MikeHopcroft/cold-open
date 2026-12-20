/** The file information the core reads; Node's fs.Stats and memfs provide it. */
export interface FileInfo {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

/** The promise-based filesystem operations the core and the test workspaces use. */
export interface WorkspaceFilesystem {
  readonly promises: {
    lstat(path: string): Promise<FileInfo>;
    stat(path: string): Promise<FileInfo>;
    readdir(path: string): Promise<unknown[]>;
    readFile(path: string): Promise<Uint8Array>;
    readFile(path: string, encoding: 'utf8'): Promise<string>;
    writeFile(path: string, data: string | Uint8Array, options?: { flag: 'wx' }): Promise<void>;
    mkdir(path: string, options?: { recursive: boolean }): Promise<unknown>;
    mkdtemp(prefix: string): Promise<string | Uint8Array>;
    realpath(path: string, options: { encoding: 'utf8' }): Promise<string | Uint8Array>;
    unlink(path: string): Promise<void>;
    rmdir(path: string): Promise<void>;
  };
}
