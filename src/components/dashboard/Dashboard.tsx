import React from 'react';
import { Appearance, MenuButton } from '../ui/Appearance';
import { Plus, FolderOpen, Clock, X, Trash2, ChevronRight, Search, Pencil, Check } from 'lucide-react';
import { useProjectStore, listProjects, openProjectFromDialog, deleteProject, openPathInFileManager, renameProjectInList } from '../../store/projectStore';
import { useUiStore } from '../../store/uiStore';
import { useEscapeClose } from '../../hooks/useEscapeClose';
import { resolveAssetSrc } from '../../lib/media';
import appLogo from '../../assets/app-logo.svg';
import { getDesktopApi } from '../../lib/desktop';
import { BUILD_NUMBER } from '../../lib/buildInfo';

const LAST_PROJECT_PARENT_DIR_KEY = 'panoradesk_parent_project_dir';

function sanitizeFolderName(name: string) {
  const cleaned = String(name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\.+$/g, '')
    .trim();
  return cleaned || 'New Project';
}

function joinPath(parent: string, child: string) {
  const p = String(parent || '').trim();
  if (!p) return child;
  const sep = p.includes('\\') ? '\\' : '/';
  const trimmed = p.replace(/[\\/]+$/g, '');
  return `${trimmed}${sep}${child}`;
}

function makeUniqueProjectName(baseName: string, existingNames: string[]) {
  const base = String(baseName || '').trim() || 'New Project';
  const existing = new Set(
    (existingNames || [])
      .map((name) => String(name || '').trim().toLowerCase())
      .filter(Boolean),
  );
  const existingFolders = new Set(
    (existingNames || []).map((name) => sanitizeFolderName(String(name || '')).toLowerCase()),
  );
  if (!existing.has(base.toLowerCase()) && !existingFolders.has(sanitizeFolderName(base).toLowerCase())) return base;
  let idx = 2;
  while (
    existing.has(`${base} (${idx})`.toLowerCase())
    || existingFolders.has(sanitizeFolderName(`${base} (${idx})`).toLowerCase())
  ) idx += 1;
  return `${base} (${idx})`;
}

function relativeTime(date: string | undefined) {
  if (!date) return 'Unknown';
  const ms = Date.now() - new Date(date).getTime();
  const mins = Math.floor(ms / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(date).toLocaleDateString();
}

function projectOpenFailureMessage(error: unknown) {
  const message = error instanceof Error ? error.message : String(error || '');
  const safeFailure = 'This project cannot be opened safely';
  const safeFailureIndex = message.indexOf(safeFailure);
  return safeFailureIndex >= 0
    ? message.slice(safeFailureIndex)
    : 'Failed to open project file';
}

const Dashboard = () => {
  const { createNewProject, setProject } = useProjectStore();
  const { openConfirm, pushToast } = useUiStore();
  const [recentProjects, setRecentProjects] = React.useState<any[]>([]);
  const [isNewModalOpen, setIsNewModalOpen] = React.useState(false);
  const [projectName, setProjectName] = React.useState('New 360 Tour');
  const [projectFolder, setProjectFolder] = React.useState('');
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renamingPath, setRenamingPath] = React.useState<string | undefined>(undefined);
  const [renamingValue, setRenamingValue] = React.useState('');
  const renameInputRef = React.useRef<HTMLInputElement>(null);
  const [recentQuery, setRecentQuery] = React.useState('');
  const [isRecentLoading, setIsRecentLoading] = React.useState(false);
  const [recentLoadError, setRecentLoadError] = React.useState('');
  const [activeRecentId, setActiveRecentId] = React.useState('');
  const [isDragOver, setIsDragOver] = React.useState(false);
  const mountedRef = React.useRef(true);
  const projectOpenSequenceRef = React.useRef(0);

  React.useEffect(() => {
    // React StrictMode intentionally runs an effect setup/cleanup/setup cycle
    // in development. Re-arm the guard during setup so the real mount can
    // still accept the async project-list result.
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const loadRecentProjects = React.useCallback(async () => {
    setIsRecentLoading(true);
    setRecentLoadError('');
    try {
      const data = await listProjects();
      if (!mountedRef.current) return;
      setRecentProjects(data);
    } catch {
      if (!mountedRef.current) return;
      setRecentLoadError('Unable to load recent projects.');
    } finally {
      if (!mountedRef.current) return;
      setIsRecentLoading(false);
    }
  }, []);

  React.useEffect(() => { void loadRecentProjects(); }, [loadRecentProjects]);
  useEscapeClose(isNewModalOpen, () => setIsNewModalOpen(false));

  const handleNewProject = React.useCallback(() => {
    projectOpenSequenceRef.current += 1;
    setProjectName('New 360 Tour');
    setProjectFolder(localStorage.getItem(LAST_PROJECT_PARENT_DIR_KEY) || '');
    setIsNewModalOpen(true);
  }, []);

  const browseProjectFolder = React.useCallback(async () => {
    const desktop = getDesktopApi();
    if (!desktop?.pickProjectDirectory) return;
    try {
      const selected = await desktop.pickProjectDirectory();
      if (selected) {
        setProjectFolder(selected);
        localStorage.setItem(LAST_PROJECT_PARENT_DIR_KEY, selected);
      }
    } catch {
      pushToast('error', 'Unable to choose project folder');
    }
  }, [pushToast]);

  const confirmCreateProject = () => {
    const cleanName = projectName.trim();
    if (!cleanName) return;
    const uniqueName = makeUniqueProjectName(cleanName, recentProjects.map((p) => p?.name));
    const parentDir = projectFolder.trim();
    if (parentDir) localStorage.setItem(LAST_PROJECT_PARENT_DIR_KEY, parentDir);
    const projectDir = parentDir ? joinPath(parentDir, sanitizeFolderName(uniqueName)) : undefined;
    projectOpenSequenceRef.current += 1;
    createNewProject(uniqueName, projectDir);
    if (uniqueName !== cleanName) {
      pushToast('info', `Project name already exists. Created as "${uniqueName}"`);
    }
    setIsNewModalOpen(false);
  };

  const filteredRecent = React.useMemo(() => {
    const q = recentQuery.trim().toLowerCase();
    const base = [...recentProjects].sort((a, b) =>
      new Date(b?.modifiedDate || 0).getTime() - new Date(a?.modifiedDate || 0).getTime()
    );
    if (!q) return base;
    return base.filter((proj) => String(proj?.name || '').toLowerCase().includes(q));
  }, [recentProjects, recentQuery]);

  const handleOpenProject = React.useCallback(async () => {
    const sequence = ++projectOpenSequenceRef.current;
    try {
      const project = await openProjectFromDialog();
      if (project && mountedRef.current && projectOpenSequenceRef.current === sequence) setProject(project);
    } catch (error) {
      if (mountedRef.current && projectOpenSequenceRef.current === sequence) {
        pushToast('error', projectOpenFailureMessage(error));
      }
    }
  }, [setProject, pushToast]);

  const openRecentProject = React.useCallback((nextProject: any) => {
    projectOpenSequenceRef.current += 1;
    try {
      setProject(nextProject);
    } catch (error) {
      pushToast('error', projectOpenFailureMessage(error));
    }
  }, [setProject, pushToast]);

  React.useEffect(() => {
    if (!filteredRecent.length) { setActiveRecentId(''); return; }
    if (!activeRecentId || !filteredRecent.some((p) => p.id === activeRecentId)) {
      setActiveRecentId(filteredRecent[0].id);
    }
  }, [filteredRecent, activeRecentId]);

  const handleDeleteProject = React.useCallback(async (projectId: string, projectNameToDelete: string, projectPath?: string) => {
    openConfirm({
      title: 'Delete Project',
      message: `Delete "${projectNameToDelete}"${projectPath ? `\n${projectPath}` : ''} from disk? This cannot be undone.`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      onConfirm: async () => {
        if (mountedRef.current) setDeletingId(projectId);
        try {
          const deleted = await deleteProject(projectId, projectPath);
          if (!deleted) { pushToast('error', 'Failed to delete project from disk'); return; }
          if (useProjectStore.getState().project?.id === projectId) setProject(null);
          await loadRecentProjects();
          pushToast('success', 'Project deleted');
        } catch {
          pushToast('error', 'Failed to delete project from disk');
        } finally {
          if (mountedRef.current) setDeletingId(null);
        }
      },
    });
  }, [openConfirm, loadRecentProjects, pushToast, setProject]);

  const startRename = React.useCallback((proj: any) => {
    setRenamingId(proj.id);
    setRenamingPath(proj.path);
    setRenamingValue(proj.name);
    setTimeout(() => renameInputRef.current?.select(), 0);
  }, []);

  const commitRename = React.useCallback(async () => {
    if (!renamingId || !renamingValue.trim()) { setRenamingId(null); setRenamingPath(undefined); return; }
    const ok = await renameProjectInList(renamingId, renamingValue.trim(), renamingPath);
    if (!ok) pushToast('error', 'Failed to rename project');
    else {
      setRecentProjects((prev) => prev.map((p) => p.id === renamingId ? { ...p, name: renamingValue.trim() } : p));
    }
    setRenamingId(null);
    setRenamingPath(undefined);
  }, [renamingId, renamingPath, renamingValue, pushToast]);

  const handleDrop = React.useCallback(async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer.files) as File[];
    const jsonFile = files.find((file) => file.name.toLowerCase() === 'project.json')
      || files.find((file) => file.name.toLowerCase().endsWith('.json'));
    if (!jsonFile) return;
    const sequence = ++projectOpenSequenceRef.current;
    const desktop = getDesktopApi();
    try {
      if (!desktop?.openProjectFile) throw new Error('Desktop project opening is unavailable.');
      const filePath = desktop.getPathForFile?.(jsonFile)
        || ((jsonFile as any).path as string | undefined);
      if (!filePath) throw new Error('Unable to resolve the dropped project file.');
      const project = await desktop.openProjectFile(filePath);
      if (project && mountedRef.current && projectOpenSequenceRef.current === sequence) setProject(project);
    } catch (error) {
      if (mountedRef.current && projectOpenSequenceRef.current === sequence) {
        const message = projectOpenFailureMessage(error);
        pushToast(
          'error',
          message === 'Failed to open project file'
            ? 'Failed to open project file — drop the project.json from a PanoraDesk project folder'
            : message,
        );
      }
    }
  }, [setProject, pushToast]);

  React.useEffect(() => {
    if (isNewModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (useUiStore.getState().confirm.open) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = (active?.tagName || '').toUpperCase();
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!active?.isContentEditable;
      if (active?.closest('button, a[href], [role="button"]')) return;
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === 'n') { e.preventDefault(); handleNewProject(); return; }
      if (meta && e.key.toLowerCase() === 'o') { e.preventDefault(); void handleOpenProject(); return; }
      if (typing || filteredRecent.length === 0) return;
      const idx = Math.max(0, filteredRecent.findIndex((p) => p.id === activeRecentId));
      if (e.key === 'ArrowDown') { e.preventDefault(); setActiveRecentId(filteredRecent[Math.min(filteredRecent.length - 1, idx + 1)].id); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setActiveRecentId(filteredRecent[Math.max(0, idx - 1)].id); return; }
      if (e.key === 'Enter') { const p = filteredRecent.find((p) => p.id === activeRecentId) || filteredRecent[0]; if (p) { e.preventDefault(); openRecentProject(p); } return; }
      if (e.key === 'Delete' || e.key === 'Backspace') { const p = filteredRecent.find((p) => p.id === activeRecentId) || filteredRecent[0]; if (p) { e.preventDefault(); void handleDeleteProject(p.id, p.name, p.path); } }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isNewModalOpen, filteredRecent, activeRecentId, handleDeleteProject, handleNewProject, handleOpenProject, openRecentProject]);

  return (
    <div
      className="pd-chrome h-full w-full flex flex-col relative overflow-hidden bg-[var(--pd-canvas)]"
      onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setIsDragOver(false); }}
      onDrop={handleDrop}
    >
      {/* Drag-over overlay */}
      {isDragOver && (
        <div className="absolute inset-0 z-50 pointer-events-none flex items-center justify-center" style={{ background: 'rgba(200,169,106,0.08)', border: '2px dashed rgba(200,169,106,0.5)' }}>
          <div className="text-center">
            <div className="text-2xl font-bold mb-2 text-primary">Drop project file</div>
            <div className="text-sm text-slate-400">Release to open .json project</div>
          </div>
        </div>
      )}

      {/* Top accent line */}
      <div className="relative z-10 h-px flex-shrink-0" style={{ background: 'linear-gradient(90deg, transparent, rgba(200,169,106,0.4) 40%, rgba(200,169,106,0.4) 60%, transparent)' }} />

      {/* Main content */}
      <div className="flex-1 flex flex-col relative z-10 overflow-hidden">

        {/* Header */}
        <div className="flex-shrink-0 px-9 py-5 bg-slate-900 border-b border-border-dark">
          <div className="flex items-center justify-between">
            {/* Branding */}
            <div className="flex items-center gap-3.5">
              <MenuButton />
              <img src={appLogo} alt="" className="w-10 h-10 rounded-xl object-cover" />
              <div>
                <h1 className="text-xl font-bold tracking-tight leading-none">
                  PanoraDesk <span className="text-primary">360</span>
                </h1>
                <p className="text-slate-500 text-[11px] mt-0.5 tracking-wide">Virtual tour editor</p>
              </div>
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-3">
              <Appearance />
              <span className="h-6 border-l border-border-dark mx-1" />
              <button onClick={handleOpenProject} title="Open Project (Ctrl+O)"
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold border border-border-dark hover:bg-slate-800">
                <FolderOpen size={16} />Open Project
              </button>
              <button onClick={handleNewProject} title="New Project (Ctrl+N)"
                className="pd-action flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold hover:brightness-105">
                <Plus size={16} />New Project
              </button>
            </div>
          </div>
        </div>

        {/* Recent projects section */}
        <div className="flex-1 min-h-0 flex flex-col px-9 pt-7 pb-4">
          {/* Section header */}
          <div className="flex items-center justify-between mb-4 flex-shrink-0">
            <div className="flex items-center gap-2 text-slate-400">
              <Clock className="w-4 h-4" />
              <span className="text-lg font-semibold tracking-tight text-slate-100">Recent projects</span>
              {recentProjects.length > 0 && (
                <span className="text-xs text-slate-500">{recentQuery ? `${filteredRecent.length} of ${recentProjects.length}` : recentProjects.length}</span>
              )}
            </div>
            <div className="flex items-center gap-3">
              {/* Search */}
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-600" />
                <input
                  value={recentQuery}
                  onChange={(e) => setRecentQuery(e.target.value)}
                  placeholder="Search projects..."
                  className="w-60 pl-8 pr-3 py-2 rounded-lg text-[13px] text-slate-300 placeholder:text-slate-500 bg-slate-900 border border-border-dark"
                />
              </div>
              {filteredRecent.length > 0 && (
                <button
                  type="button"
                  onClick={() => { const p = filteredRecent[0]; if (p) openRecentProject(p); }}
                  className="flex items-center gap-1 text-xs font-semibold text-primary transition-colors"
                >
                  Open Latest <ChevronRight className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Project grid */}
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar-dark">
            {isRecentLoading && (
              <div className="grid grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5">
                {[...Array(8)].map((_, i) => (
                  <div key={i} className="rounded-xl overflow-hidden" style={{ background: 'rgba(255,255,255,0.04)' }}>
                    <div className="aspect-video bg-slate-800 animate-pulse" />
                    <div className="p-3 space-y-2">
                      <div className="h-3 rounded bg-slate-800 animate-pulse w-3/4" />
                      <div className="h-2 rounded bg-slate-800 animate-pulse w-1/2" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {!isRecentLoading && !!recentLoadError && (
              <div className="py-16 text-center text-xs text-red-400">
                {recentLoadError}
                <button type="button" onClick={() => void loadRecentProjects()} className="block mx-auto mt-2 text-[10px] underline">Retry</button>
              </div>
            )}
            {!isRecentLoading && !recentLoadError && recentProjects.length === 0 && (
              <div className="flex-1 flex flex-col items-center justify-center py-24">
                <div className="w-16 h-16 rounded-2xl mb-5 flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                  <FolderOpen className="w-7 h-7 text-slate-700" />
                </div>
                <div className="text-slate-500 text-sm font-medium mb-1">No projects yet</div>
                <div className="text-slate-500 text-xs">Create a new project to get started</div>
                <button
                  onClick={handleNewProject}
                  className="mt-5 flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold"
                  style={{ background: 'var(--pd-action)', color: '#221b11' }}
                >
                  <Plus className="w-4 h-4" /> Create First Project
                </button>
              </div>
            )}
            {!isRecentLoading && !recentLoadError && recentProjects.length > 0 && filteredRecent.length === 0 && (
              <div className="py-16 text-center text-xs text-slate-600">No projects match your search</div>
            )}
            {!isRecentLoading && !recentLoadError && filteredRecent.length > 0 && (
              <div className="grid grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-5 pb-2">
                {filteredRecent.map((proj) => {
                  const isActive = activeRecentId === proj.id;
                  const sceneCount = proj.scenes?.length ?? null;
                  const thumbSrc = proj.scenes?.[0]?.thumbnail || proj.scenes?.[0]?.image;
                  return (
                    <div
                      key={proj.id}
                      onMouseEnter={() => setActiveRecentId(proj.id)}
                      data-active={isActive}
                      className="pd-project group relative rounded-2xl overflow-hidden flex flex-col transition-all duration-200"
                    >
                      {/* Thumbnail */}
                      <div className="aspect-video bg-slate-900 overflow-hidden flex-shrink-0 relative">
                        {thumbSrc ? (
                          <img
                            src={resolveAssetSrc(proj, thumbSrc)}
                            alt=""
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                            loading="lazy"
                          />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center" style={{ background: 'rgba(255,255,255,0.03)' }}>
                            <svg className="w-8 h-8 text-slate-800" fill="none" viewBox="0 0 24 24" stroke="currentColor"><circle cx="12" cy="12" r="10" strokeWidth="1" /><path d="M12 2a10 10 0 0 1 0 20" strokeWidth="1" /><path d="M2 12h20" strokeWidth="1" /></svg>
                          </div>
                        )}
                        <button type="button" aria-label={`Open ${proj.name}`}
                          onClick={() => openRecentProject(proj)}
                          className="absolute inset-0 bg-transparent hover:bg-black/10 transition-colors focus-visible:outline-offset-[-3px]" />
                        {/* Scene count badge */}
                        {sceneCount !== null && (
                          <div className="absolute pointer-events-none bottom-2.5 right-2.5 px-2 py-1 rounded-md bg-black/65 text-[#fff] text-[11px] font-medium">
                            {sceneCount} scene{sceneCount !== 1 ? 's' : ''}
                          </div>
                        )}
                      </div>

                      {/* Info */}
                      <div className="px-4 py-3 flex items-center justify-between gap-1 flex-1">
                        <div className="min-w-0 flex-1">
                          {renamingId === proj.id ? (
                            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <input
                                ref={renameInputRef}
                                className="flex-1 bg-transparent border-b border-amber-400 text-[12px] font-semibold text-amber-200 outline-none px-0 py-0 min-w-0"
                                value={renamingValue}
                                onChange={(e) => setRenamingValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void commitRename();
                                  if (e.key === 'Escape') { setRenamingId(null); setRenamingPath(undefined); }
                                }}
                                onBlur={() => { void commitRename(); }}
                                autoFocus
                              />
                              <button type="button" onClick={() => { void commitRename(); }} className="p-0.5 text-emerald-400 hover:text-emerald-300 flex-shrink-0"><Check className="w-3 h-3" /></button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openRecentProject(proj)}
                              onDoubleClick={(e) => { e.preventDefault(); startRename(proj); }}
                              className="text-left w-full"
                            >
                              <div className="font-semibold text-sm truncate leading-tight">
                                {proj.name}
                              </div>
                              <div className="text-xs text-slate-500 mt-1">{relativeTime(proj.modifiedDate)}</div>
                            </button>
                          )}
                        </div>
                        {/* Action icons */}
                        <div className="flex items-center gap-0.5 opacity-70 group-hover:opacity-100 transition-opacity flex-shrink-0">
                          <button
                            type="button"
                            title="Rename"
                            onClick={(e) => { e.stopPropagation(); startRename(proj); }}
                            className="p-1 rounded transition-colors text-slate-600 hover:text-slate-300"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          {!!proj?.path && (
                            <button
                              type="button"
                              title="Open folder"
                              onClick={(e) => { e.stopPropagation(); void openPathInFileManager(proj.path).then((ok) => { if (!ok) pushToast('error', 'Unable to open folder'); }); }}
                              className="p-1 rounded transition-colors text-slate-600 hover:text-slate-300"
                            >
                              <FolderOpen className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            title="Delete project"
                            disabled={deletingId === proj.id}
                            onClick={(e) => { e.stopPropagation(); void handleDeleteProject(proj.id, proj.name, proj.path); }}
                            className="p-1 rounded transition-colors text-slate-600 hover:text-red-400 disabled:opacity-40"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="px-9 py-3 text-xs text-slate-500 border-t border-border-dark flex justify-between">
        <span>Drop a project.json file here to open a tour</span>
        <span>PanoraDesk 360 · Build {BUILD_NUMBER}</span>
      </div>

      {/* New Project Modal */}
      {isNewModalOpen && (
        <div
          onMouseDown={() => setIsNewModalOpen(false)}
          className="fixed inset-0 flex items-center justify-center z-[120]"
          style={{ background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)' }}
        >
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl overflow-hidden shadow-2xl"
            style={{ background: 'var(--pd-panel)', border: '1px solid var(--pd-line)' }}
          >
            {/* Modal header */}
            <div className="flex items-center justify-between px-6 py-5" style={{ borderBottom: '1px solid var(--pd-line)' }}>
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl" style={{ background: 'rgba(200,169,106,0.12)', border: '1px solid rgba(200,169,106,0.2)' }}>
                  <Plus className="w-4 h-4 text-primary" />
                </div>
                <h3 className="font-bold text-white text-base">Create New Project</h3>
              </div>
              <button
                onClick={() => setIsNewModalOpen(false)}
                className="w-8 h-8 flex items-center justify-center rounded-full text-slate-500 hover:text-white transition-colors"
                style={{ background: 'var(--pd-raised)' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal body */}
            <div className="p-6 space-y-5">
              <div>
                <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-2">Project Name</label>
                <input
                  autoFocus
                  value={projectName}
                  onChange={(e) => setProjectName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') confirmCreateProject(); }}
                  className="w-full px-4 py-2.5 rounded-xl text-sm text-white outline-none transition-all"
                  style={{
                    background: 'var(--pd-raised)',
                    border: '1px solid var(--pd-line)',
                  }}
                  onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = 'rgba(200,169,106,0.5)'; }}
                  onBlur={(e) => { (e.target as HTMLInputElement).style.borderColor = 'var(--pd-line)'; }}
                />
              </div>
              <div>
                <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500 block mb-2">Save Location</label>
                <div className="flex gap-2">
                  <input
                    value={projectFolder}
                    onChange={(e) => setProjectFolder(e.target.value)}
                    placeholder="Choose where to save this project"
                    className="flex-1 px-4 py-2.5 rounded-xl text-sm text-slate-300 placeholder:text-slate-600 outline-none"
                    style={{ background: 'var(--pd-raised)', border: '1px solid var(--pd-line)' }}
                    onFocus={(e) => { (e.target as HTMLInputElement).style.borderColor = 'rgba(200,169,106,0.5)'; }}
                    onBlur={(e) => { (e.target as HTMLInputElement).style.borderColor = 'var(--pd-line)'; }}
                  />
                  <button
                    type="button"
                    onClick={() => { void browseProjectFolder(); }}
                    className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:text-white transition-colors"
                    style={{ background: 'var(--pd-line)', border: '1px solid rgba(255,255,255,0.1)' }}
                  >
                    Browse
                  </button>
                </div>
              </div>
            </div>

            {/* Modal footer */}
            <div className="flex justify-end gap-2 px-6 py-4" style={{ borderTop: '1px solid var(--pd-line)' }}>
              <button
                onClick={() => setIsNewModalOpen(false)}
                className="px-4 py-2 rounded-xl text-sm text-slate-400 hover:text-white transition-colors"
                style={{ background: 'rgba(255,255,255,0.05)' }}
              >
                Cancel
              </button>
              <button
                disabled={!projectName.trim()}
                onClick={confirmCreateProject}
                className="px-5 py-2 rounded-xl text-sm font-bold text-white transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                style={{ background: 'var(--pd-action)', color: '#221b11' }}
              >
                Create Project
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Dashboard;
