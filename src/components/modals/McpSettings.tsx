import React from 'react';
import { Copy, Unplug, RefreshCw, Plug } from 'lucide-react';
import { getDesktopApi, type McpStatus } from '../../lib/desktop';
import { useUiStore } from '../../store/uiStore';
import { cn } from '../../lib/utils';

function Switch({ label, checked, disabled, onChange }: {
  label: string; checked: boolean; disabled: boolean; onChange: () => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled}
      onClick={onChange}
      className={cn('w-10 h-6 rounded-full p-1 shrink-0 transition-colors disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-primary',
        checked ? 'bg-emerald-600' : 'bg-slate-300')}>
      <span className={cn('block h-4 w-4 rounded-full bg-[#fff] shadow transition-transform', checked && 'translate-x-4')} />
    </button>
  );
}

export default function McpSettings() {
  const api = getDesktopApi();
  const [status, setStatus] = React.useState<McpStatus | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [reset, setReset] = React.useState(false);
  const pushToast = useUiStore(s => s.pushToast);

  React.useEffect(() => {
    let active = true;
    api?.mcpSettings?.('status').then(value => { if (active) setStatus(value); })
      .catch(() => { if (active) setError('Could not load MCP settings.'); });
    return () => { active = false; };
  }, [api]);

  if (!api?.mcpSettings) return null;
  const enabled = !!status?.enabled;
  const edits = !!status?.allowEdits;
  const Icon = enabled ? Plug : Unplug;
  async function apply(action: Parameters<typeof api.mcpSettings>[0], enabled = false, allowEdits = false) {
    setBusy(true);
    setError('');
    setReset(false);
    try {
      const next = await api!.mcpSettings(action, { enabled, allowEdits });
      setStatus(next);
      window.dispatchEvent(new CustomEvent('mcp-status', { detail: next }));
      if (action === 'copy-config') pushToast('success', 'Copied Codex configuration including the private token.');
      if (action === 'copy-token') pushToast('success', 'Copied private MCP token.');
      if (action === 'rotate' && !next.error) pushToast('success', 'Token reset. Update your client configuration.');
    } catch {
      setError('Unable to complete the MCP action. Reopen Settings and try again.');
    } finally {
      setBusy(false);
    }
  }
  const button = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 disabled:opacity-50';

  return (
    <section className="mx-8 mt-6 rounded-2xl border border-slate-200 bg-slate-50 p-4">
      <div className="flex items-center gap-3">
        <Icon className={cn('w-5 h-5', enabled ? 'text-emerald-700' : 'text-slate-500')} />
        <div className="flex-1">
          <h3 className="font-semibold text-sm text-slate-800">MCP Server
            <span className={cn('ml-2 text-xs font-medium', enabled ? 'text-emerald-700' : 'text-slate-500')}>
              {enabled ? 'On' : 'Off'}
            </span>
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">Connect a local assistant to the open tour. This setting applies across projects.</p>
        </div>
        <Switch label="MCP Server" checked={enabled} disabled={busy || !status}
          onChange={() => apply('configure', !enabled, false)} />
      </div>
      {enabled && (
        <div className="mt-4 border-t border-slate-200 pt-3 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-sm font-medium text-slate-800">Allow edits</div>
              <p className="text-xs text-slate-600 mt-0.5">{edits
                ? 'Assistants can edit tours, import local images and export ZIPs without dialogs. Changes save automatically.'
                : 'Read-only access includes panorama images, markers and hotspot links.'}</p>
            </div>
            <Switch label="Allow MCP edits" checked={edits} disabled={busy}
              onChange={() => apply('configure', true, !edits)} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="text-xs select-all text-slate-800">{status.url}</code>
            <button type="button" className={button} disabled={busy} onClick={() => apply('copy-config')}><Copy size={13} />Copy Codex config</button>
            <button type="button" className={button} disabled={busy} onClick={() => apply('copy-token')}>Copy token</button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            {reset ? <>
              <span>Resetting disconnects existing clients.</span>
              <button type="button" className={button} onClick={() => apply('rotate')}>Reset token</button>
              <button type="button" className={button} onClick={() => setReset(false)}>Cancel</button>
            </> : <>
              <span>Use Streamable HTTP with a bearer token. Keep the token private.</span>
              <button type="button" disabled={busy} onClick={() => setReset(true)} className="ml-auto inline-flex items-center gap-1 hover:text-slate-800"><RefreshCw size={12} />Reset token…</button>
            </>}
          </div>
        </div>
      )}
      {(error || status?.error) && <p role="alert" className="mt-2 text-xs text-red-700">{error || status?.error}</p>}
    </section>
  );
}
