import { render } from 'preact';
import { App } from './app';
import { load } from './lib/store';
import './styles/app.css';

const root = document.getElementById('app')!;

load()
  .catch((e) => console.error('Storage is not available', e))
  .finally(() => render(<App />, root));

if (import.meta.env.PROD && 'serviceWorker' in navigator)
  addEventListener('load', () => void navigator.serviceWorker.register('./sw.js').catch(() => {}));
