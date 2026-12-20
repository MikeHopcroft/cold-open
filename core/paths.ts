/**
 * Filesystem paths for code that runs in browsers and in Node, on Windows,
 * macOS, Linux, and in-memory filesystems. Paths are joined with `/`, which
 * Node also accepts on Windows; `\` is read as a separator too.
 */

/** True for `/…`, `\…` (including UNC `\\server\share`), and drive paths such as `C:/…` or `C:\…`. */
export function isAbsolute(path: string): boolean {
  return /^(?:[\\/]|[A-Za-z]:[\\/])/.test(path);
}

/**
 * Joins one-level names onto a base folder. Each name must be nonempty, must
 * not be `.` or `..`, and must not contain a separator, so a missing or
 * malformed segment fails here rather than silently naming another folder.
 */
export function join(base: string, ...names: readonly string[]): string {
  if (!base) throw new Error('A path must start from a nonempty folder.');
  for (const name of names) {
    if (!name || name === '.' || name === '..' || /[\\/]/.test(name)) {
      throw new Error(`Invalid path segment ${JSON.stringify(name)} under ${base}`);
    }
  }
  if (!names.length) return base;
  // Keep a root's separator: '/' + 'a' is '/a', and 'C:\' + 'a' is 'C:/a'.
  return `${base.replace(/[\\/]+$/, '')}/${names.join('/')}`;
}
