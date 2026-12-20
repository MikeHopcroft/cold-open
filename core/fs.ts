/** The file information the core reads; Node's fs.Stats, memfs, and LightningFS provide it. */
export interface FileInfo {
  isDirectory(): boolean;
  isFile(): boolean;
  isSymbolicLink(): boolean;
}

/**
 * The promise-based filesystem operations the core uses, directly or through
 * isomorphic-git. Native fs, memfs, and LightningFS provide them. mkdir takes no
 * options, because LightningFS has no recursive mode; the core creates each
 * folder itself.
 */
export interface ProjectFilesystem {
  readonly promises: {
    lstat(path: string): Promise<FileInfo>;
    stat(path: string): Promise<FileInfo>;
    readdir(path: string): Promise<unknown[]>;
    readFile(path: string): Promise<Uint8Array>;
    readFile(path: string, encoding: 'utf8'): Promise<string>;
    writeFile(path: string, data: string | Uint8Array): Promise<void>;
    mkdir(path: string): Promise<unknown>;
    unlink(path: string): Promise<void>;
    rmdir(path: string): Promise<void>;
  };
}
