function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value);
  const metadata = ['$format', '$type', '$id', '$slug'];
  return Object.fromEntries([
    ...metadata.flatMap((key) => entries.filter(([name]) => name === key)),
    ...entries.filter(([key]) => !metadata.includes(key)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  ].map(([key, child]) => [key, canonical(child)]));
}

export function serializeProject(value: unknown): string {
  const json = JSON.stringify(canonical(value), null, 2);
  if (json === undefined) throw new TypeError('Project must be JSON-serializable.');
  return json.replace(
    /\{\n *"\$file": ("[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.(?:txt|md)")\n *\}/g,
    '{ "$file": $1 }',
  ) + '\n';
}
