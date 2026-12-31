import { createRoot } from 'react-dom/client';
import { DraftClient } from '../client.ts';
import { App } from './app.tsx';

declare const __SERVER__: string;
declare const __REAL__: boolean;
declare global {
  interface Window { client: DraftClient }
}

const query = new URLSearchParams(location.search);
const name = query.get('name') ?? prompt('Your name:', 'Ana') ?? 'Ana';
const colors = ['#b3472f', '#2f6fb3', '#3a8a4d', '#8a4fa8'];
const color = colors[[...name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % colors.length]!;
const draft = query.get('draft') ?? 'main';

const client = new DraftClient({ url: __SERVER__, draft, author: name, saveDelay: 300 });
client.provider.awareness!.setLocalStateField('user', { name, color, colorLight: `${color}33` });
window.client = client;
document.title = `${name} · Agent landing`;
createRoot(document.getElementById('root')!).render(<App client={client} name={name} draft={draft} real={__REAL__} />);
