import { useEffect, useState, useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun, Menu } from 'lucide-react';
import { getDesktopApi } from '../../lib/desktop';

const modes = [
  { name: 'Auto', icon: Monitor },
  { name: 'Light', icon: Sun },
  { name: 'Dark', icon: Moon },
] as const;
type Mode = typeof modes[number]['name'];
const key = 'panoradesk.appearance';
const system = window.matchMedia('(prefers-color-scheme: dark)');
let mode: Mode = 'Auto';
try {
  const saved = localStorage.getItem(key);
  if (saved === 'Light' || saved === 'Dark') mode = saved;
} catch { /* In-memory preferences still work. */ }

function applyTheme() {
  const dark = mode === 'Auto' ? system.matches : mode === 'Dark';
  document.documentElement.dataset.appearance = dark ? 'dark' : 'light';
}
applyTheme();
system.addEventListener('change', applyTheme);
const subscribe = (notify: () => void) => {
  window.addEventListener('appearance-changed', notify);
  return () => window.removeEventListener('appearance-changed', notify);
};

export function Appearance() {
  const current = useSyncExternalStore(subscribe, () => mode);
  return (
    <div className="pd-modes" role="group" aria-label="Appearance">
      {modes.map(({ name, icon: Icon }) => (
        <button type="button" key={name} aria-pressed={name === current}
          title={name === 'Auto' ? 'Follow the Windows theme' : name + ' mode'}
          onClick={() => {
            mode = name;
            try { localStorage.setItem(key, name); } catch { /* Session only. */ }
            applyTheme();
            window.dispatchEvent(new Event('appearance-changed'));
          }}>
          <Icon size={14} />{name}
        </button>
      ))}
    </div>
  );
}

export function MenuButton() {
  const api = getDesktopApi();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    api?.getMenuBarVisible?.().then(setVisible).catch(() => {});
  }, [api]);
  if (!api?.toggleMenuBarVisible) return null;
  return (
    <button type="button" className="p-2 text-slate-400 hover:bg-slate-800 rounded-lg"
      aria-pressed={visible} title={visible ? 'Hide menu bar' : 'Show menu bar'}
      onClick={() => api.toggleMenuBarVisible().then(setVisible).catch(() => {})}>
      <Menu size={17} />
    </button>
  );
}
