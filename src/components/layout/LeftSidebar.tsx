import React from 'react';
import { Image as ImageIcon, Layers, GripVertical, Upload, Ellipsis, ImagePlus } from 'lucide-react';
import { runProjectOperation, useProjectStore } from '../../store/projectStore';
import { cn } from '../../lib/utils';
import { getDesktopApi, SceneImportProgress } from '../../lib/desktop';
import { resolveAssetSrc } from '../../lib/media';
import { useUiStore } from '../../store/uiStore';
import { hasEscapeCloseLayer } from '../../hooks/useEscapeClose';
import { BUILD_NUMBER } from '../../lib/buildInfo';

const SCENE_IMPORT_MAX_EDGE = 4096;
const SCENE_IMPORT_JPEG_QUALITY = 0.88;
const SUPPORTED_IMAGE_EXTENSION = /\.(?:jpe?g|png|webp)$/i;

function isSupportedImageFile(file: File) {
  return file.type.startsWith('image/') || SUPPORTED_IMAGE_EXTENSION.test(file.name);
}

function canonicalProjectAssetKey(projectPath: string, assetPath: string): string | null {
  const projectRoot = String(projectPath || '').trim().replace(/\\/g, '/').replace(/\/+$/g, '');
  const asset = String(assetPath || '').trim().replace(/\\/g, '/');
  if (!projectRoot || !asset || /^(?:data|blob|https?):/i.test(asset)) return null;

  const isWindowsAbsolute = /^[A-Za-z]:\//.test(asset);
  const isUncAbsolute = asset.startsWith('//');
  const isPosixAbsolute = asset.startsWith('/') && !isUncAbsolute;
  const combined = isWindowsAbsolute || isUncAbsolute || isPosixAbsolute
    ? asset
    : `${projectRoot}/${asset}`;
  const windowsStyle = /^[A-Za-z]:\//.test(combined) || combined.startsWith('//');

  let prefix = '';
  let remainder = combined;
  let protectedSegments = 0;
  if (/^[A-Za-z]:\//.test(combined)) {
    prefix = combined.slice(0, 2);
    remainder = combined.slice(2).replace(/^\/+/, '');
  } else if (combined.startsWith('//')) {
    prefix = '//';
    remainder = combined.slice(2);
    // A UNC server/share pair is the filesystem root and must not be removed
    // while resolving `..` aliases.
    protectedSegments = 2;
  } else if (combined.startsWith('/')) {
    prefix = '/';
    remainder = combined.slice(1);
  }

  const segments: string[] = [];
  for (const segment of remainder.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (segments.length > protectedSegments) segments.pop();
      else if (!prefix) segments.push(segment);
      continue;
    }
    segments.push(segment);
  }

  const separator = prefix && prefix !== '/' && prefix !== '//' ? '/' : '';
  const canonical = `${prefix}${separator}${segments.join('/')}`;
  return windowsStyle ? canonical.toLowerCase() : canonical;
}

async function resizeSceneImage(dataUrl: string, maxEdge = SCENE_IMPORT_MAX_EDGE): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
        if (scale >= 1) {
          resolve(dataUrl);
          return;
        }
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(dataUrl); return; }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', SCENE_IMPORT_JPEG_QUALITY));
      } catch {
        // Canvas allocation/encoding can throw for extremely large images.
        // Keep the original rather than leaving the import promise pending.
        resolve(dataUrl);
      }
    };
    img.onerror = () => reject(new Error('Could not decode the panorama.'));
    img.src = dataUrl;
  });
}

async function generateThumbnail(dataUrl: string, maxWidth = 320): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, maxWidth / Math.max(1, img.width));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) { resolve(dataUrl); return; }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

const LeftSidebar = () => {
  const { project, currentSceneId, setCurrentScene, deleteScene, deleteScenes, duplicateScene, moveScene, moveSceneToIndex, moveScenesToIndex, updateScene, updateProject } = useProjectStore();
  const startingSceneId = project?.startingSceneId ?? project?.scenes[0]?.id;
  const { openConfirm, pushToast } = useUiStore();
  const [draggingId, setDraggingId] = React.useState<string | null>(null);
  const [dragOverIndex, setDragOverIndex] = React.useState<number | null>(null);
  const [selectedSceneIds, setSelectedSceneIds] = React.useState<string[]>([]);
  const [renamingSceneId, setRenamingSceneId] = React.useState<string | null>(null);
  const [renameValue, setRenameValue] = React.useState('');
  const [contextMenu, setContextMenu] = React.useState<{ x: number; y: number; sceneId: string } | null>(null);
  const contextMenuRef = React.useRef<HTMLDivElement>(null);
  const [hoveredScene, setHoveredScene] = React.useState<{ id: string; y: number } | null>(null);
  const [isDragOverFiles, setIsDragOverFiles] = React.useState(false);
  const [importProgress, setImportProgress] = React.useState<SceneImportProgress | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement>(null);
  const replaceInputRef = React.useRef<HTMLInputElement>(null);
  const replaceTargetRef = React.useRef<string | null>(null);
  const sceneCardRefs = React.useRef<Record<string, HTMLDivElement | null>>({});
  const sceneListScrollRef = React.useRef<HTMLDivElement>(null);
  const lastClickedRef = React.useRef<string | null>(null);
  const flipSnapshot = React.useRef<Record<string, DOMRect>>({});
  const pendingFlip = React.useRef(false);
  const dragFromIndex = React.useRef<number | null>(null);
  const draggingCardHeight = React.useRef<number>(0);
  const draggedIndicesRef = React.useRef<Set<number>>(new Set());
  const totalScenesRef = React.useRef<number>(0);
  const mountedRef = React.useRef(true);
  const importEpochRef = React.useRef(0);
  const desktopImportSequenceRef = React.useRef(0);
  const activeDesktopImportRef = React.useRef<number | null>(null);
  const desktopProgressCleanupRef = React.useRef<(() => void) | null>(null);
  const activeReadersRef = React.useRef<Set<FileReader>>(new Set());

  React.useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Changing projects invalidates every async stage started by the previous
  // project. File readers can be aborted; desktop work may continue in the
  // main process, but its result and progress are ignored here.
  React.useEffect(() => {
    importEpochRef.current += 1;
    activeDesktopImportRef.current = null;
    desktopProgressCleanupRef.current?.();
    desktopProgressCleanupRef.current = null;
    activeReadersRef.current.forEach((reader) => {
      try { if (reader.readyState === FileReader.LOADING) reader.abort(); } catch {}
    });
    activeReadersRef.current.clear();
    setImportProgress(null);
    return () => {
      importEpochRef.current += 1;
      activeDesktopImportRef.current = null;
      desktopProgressCleanupRef.current?.();
      desktopProgressCleanupRef.current = null;
      activeReadersRef.current.forEach((reader) => {
        try { if (reader.readyState === FileReader.LOADING) reader.abort(); } catch {}
      });
      activeReadersRef.current.clear();
    };
  }, [project?.id]);

  const ownsImport = React.useCallback((projectId: string, epoch: number) => (
    mountedRef.current
    && importEpochRef.current === epoch
    && useProjectStore.getState().project?.id === projectId
  ), []);

  const capturePositions = React.useCallback(() => {
    const snapshot: Record<string, DOMRect> = {};
    // Explicit tuple type: Object.entries over a useRef record infers the
    // value as unknown under the React 19 typings.
    Object.entries(sceneCardRefs.current).forEach(([id, el]: [string, HTMLDivElement | null]) => {
      if (el) snapshot[id] = el.getBoundingClientRect();
    });
    flipSnapshot.current = snapshot;
    pendingFlip.current = true;
  }, []);

  // Resolve where a reordered scene (or selection) should land based on the
  // pointer's Y position. Uses layout offsets (offsetTop/offsetHeight) rather
  // than getBoundingClientRect so the live drag transforms don't skew the math.
  // Returns an insertion index into the list with the dragged scenes removed,
  // which is exactly what moveSceneToIndex / moveScenesToIndex expect.
  const getReorderTarget = React.useCallback((clientY: number): number => {
    const scenes = project?.scenes || [];
    const container = sceneListScrollRef.current;
    if (!container || scenes.length === 0) return 0;
    const contentY = clientY - container.getBoundingClientRect().top + container.scrollTop;
    let insertAt = scenes.length;
    for (let i = 0; i < scenes.length; i++) {
      const el = sceneCardRefs.current[scenes[i].id];
      if (!el) continue;
      if (contentY < el.offsetTop + el.offsetHeight / 2) { insertAt = i; break; }
    }
    let draggedBefore = 0;
    draggedIndicesRef.current.forEach((idx) => { if (idx < insertAt) draggedBefore++; });
    return insertAt - draggedBefore;
  }, [project?.scenes]);

  const getDragTransform = React.useCallback((cardIndex: number, isDraggedCard: boolean): string => {
    if (isDraggedCard || !draggingId || dragOverIndex === null) return '';
    const draggedIdxSet = draggedIndicesRef.current;
    const numDragged = draggedIdxSet.size;
    if (numDragged === 0) return '';
    const slotHeight = draggingCardHeight.current + 8;
    const remainingCount = totalScenesRef.current - numDragged;
    const clampedTarget = Math.min(dragOverIndex, remainingCount);
    let dragsBeforeI = 0;
    draggedIdxSet.forEach(idx => { if (idx < cardIndex) dragsBeforeI++; });
    const r_i = cardIndex - dragsBeforeI;
    const finalPos = r_i < clampedTarget ? r_i : r_i + numDragged;
    const deltaSlots = finalPos - cardIndex;
    if (deltaSlots === 0) return '';
    return `translateY(${deltaSlots * slotHeight}px)`;
  }, [dragOverIndex, draggingId]);

  React.useLayoutEffect(() => {
    if (!pendingFlip.current) return;
    pendingFlip.current = false;
    const old = flipSnapshot.current;
    Object.entries(sceneCardRefs.current).forEach(([id, el]: [string, HTMLDivElement | null]) => {
      if (!el || !old[id]) return;
      const deltaY = old[id].top - el.getBoundingClientRect().top;
      if (Math.abs(deltaY) < 2) return;
      el.style.transition = 'none';
      el.style.transform = `translateY(${deltaY}px)`;
      el.getBoundingClientRect(); // force reflow so the browser sees the start state
      el.style.transition = 'transform 280ms cubic-bezier(0.25, 0.46, 0.45, 0.94)';
      el.style.transform = 'translateY(0)';
      const cleanup = () => { el.style.transform = ''; el.style.transition = ''; el.removeEventListener('transitionend', cleanup); };
      el.addEventListener('transitionend', cleanup);
    });
  }, [project?.scenes]);

  function appendVariants(parentId: string, images: { name: string; image: string }[]) {
    const state = useProjectStore.getState();
    const parent = state.project?.scenes.find(scene => scene.id === parentId);
    if (!parent || !images.length) return;
    state.updateScene(parentId, {
      variants: [...(parent.variants || []), ...images.map(({ name, image }) => ({ name, image }))],
    });
  }

  const handleDesktopImport = async (files?: File[], parentId?: string) => {
    const desktop = getDesktopApi();
    if (!desktop || !project) return;
    if (activeDesktopImportRef.current !== null) {
      pushToast('info', 'Wait for the current scene import to finish.');
      return;
    }

    const ownerProject = project;
    const ownerProjectId = ownerProject.id;
    const ownerEpoch = importEpochRef.current;
    const operationId = ++desktopImportSequenceRef.current;
    activeDesktopImportRef.current = operationId;
    const ownsOperation = () => (
      activeDesktopImportRef.current === operationId
      && ownsImport(ownerProjectId, ownerEpoch)
    );

    await runProjectOperation(ownerProjectId, async () => {
      setImportProgress({ stage: 'start', total: files?.length ?? 0, current: 0, currentFile: null });
      let unsubscribeProgress = () => {};
      if (desktop.onSceneImportProgress) {
        unsubscribeProgress = desktop.onSceneImportProgress((progress) => {
          if (ownsOperation()) setImportProgress(progress);
        });
        desktopProgressCleanupRef.current = unsubscribeProgress;
      }
      try {
        const imported = await desktop.importSceneImages(ownerProject, files);
        if (!ownsOperation()) return;
        const importedPath = imported?.projectPath;
        const importedScenes = Array.isArray(imported?.scenes) ? imported.scenes : [];
        const state = useProjectStore.getState();
        if (state.project?.id !== ownerProjectId) return;
        if (importedPath && importedPath !== state.project.path) state.updateProject({ path: importedPath });
        if (parentId) appendVariants(parentId, importedScenes);
        else importedScenes.forEach((scene) => {
          if (!ownsOperation()) return;
          useProjectStore.getState().addScene({
            name: scene.name,
            image: scene.image,
            thumbnail: scene.thumbnail,
            sourcePath: scene.sourcePath,
            initialYaw: 0,
            initialPitch: 0,
            initialZoom: 20,
          });
        });
        if (!importedScenes.length) {
          pushToast('info', 'No scenes were imported.');
        }
      } catch {
        if (ownsOperation()) pushToast('error', files
          ? 'Could not import the dropped images. Check that the files are available locally.'
          : 'Failed to import scenes');
      } finally {
        unsubscribeProgress();
        if (desktopProgressCleanupRef.current === unsubscribeProgress) {
          desktopProgressCleanupRef.current = null;
        }
        if (activeDesktopImportRef.current === operationId) {
          activeDesktopImportRef.current = null;
        }
        if (ownsImport(ownerProjectId, ownerEpoch)) setImportProgress(null);
      }
    });
  };

  const processImportedFiles = React.useCallback(async (files: File[], parentId?: string) => {
    if (files.length === 0) return;
    const ownerProjectId = useProjectStore.getState().project?.id;
    if (!ownerProjectId) return;
    const ownerEpoch = importEpochRef.current;
    const ownsOperation = () => ownsImport(ownerProjectId, ownerEpoch);

    await runProjectOperation(ownerProjectId, async () => {
      for (const file of files) {
        if (!ownsOperation()) return;
        if (file.size > 8 * 1024 * 1024) {
          pushToast('info', `"${file.name}" is ${(file.size / (1024 * 1024)).toFixed(1)}MB — large images may slow performance`);
        }
        // eslint-disable-next-line no-await-in-loop
        await new Promise<void>((resolve) => {
          if (!ownsOperation()) { resolve(); return; }
          const reader = new FileReader();
          activeReadersRef.current.add(reader);
          const finishReader = () => activeReadersRef.current.delete(reader);
          reader.onload = async () => {
            finishReader();
            try {
              if (!ownsOperation()) return;
              const dataUrl = String(reader.result || '');
              const img = new Image();
              const loadOk = await new Promise<boolean>((res) => {
                img.onload = () => res(true);
                img.onerror = () => res(false);
                img.src = dataUrl;
              });
              if (!ownsOperation()) return;
              if (!loadOk) {
                pushToast('error', `"${file.name}" is corrupt or not a valid image — skipped`);
                return;
              }
              const w = img.naturalWidth;
              const h = img.naturalHeight;
              const aspect = h > 0 ? w / h : 0;
              if (aspect > 0 && (aspect < 1.5 || aspect > 3.5)) {
                pushToast('info', `"${file.name}" is ${w}×${h} (${aspect.toFixed(1)}:1). Expected ~2:1 for 360° panoramas.`);
              }
              const sceneImage = await resizeSceneImage(dataUrl);
              if (!ownsOperation()) return;
              const thumbnail = await generateThumbnail(sceneImage, 320);
              if (!ownsOperation()) return;
              const name = file.name.replace(/\.[^.]+$/, '') || file.name;
              if (parentId) appendVariants(parentId, [{ name, image: sceneImage }]);
              else useProjectStore.getState().addScene({ name, image: sceneImage, thumbnail, initialYaw: 0, initialPitch: 0, initialZoom: 20 });
              pushToast('success', `Imported "${file.name}" — ${w}×${h}`);
            } catch {
              if (ownsOperation()) pushToast('error', `Failed to process "${file.name}" — skipped`);
            } finally {
              resolve();
            }
          };
          reader.onerror = () => {
            finishReader();
            if (ownsOperation()) pushToast('error', `Failed to read "${file.name}" — check the file is not locked or corrupt`);
            resolve();
          };
          reader.onabort = () => { finishReader(); resolve(); };
          try {
            reader.readAsDataURL(file);
          } catch {
            finishReader();
            if (ownsOperation()) pushToast('error', `Failed to read "${file.name}" — skipped`);
            resolve();
          }
        });
      }
    });
  }, [ownsImport, pushToast]);

  React.useEffect(() => {
    const importVariants = (event: Event) => {
      const { parentId, files } = (event as CustomEvent<{ parentId: string; files: File[] }>).detail;
      if (getDesktopApi()) void handleDesktopImport(files, parentId);
      else void processImportedFiles(files, parentId);
    };
    window.addEventListener('import-variants', importVariants);
    return () => window.removeEventListener('import-variants', importVariants);
  });

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const desktop = getDesktopApi();
    if (desktop) {
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    const files = Array.from(e.target.files || []) as File[];
    e.target.value = '';
    await processImportedFiles(files);
  };

  const isExternalFileDrag = (e: React.DragEvent) =>
    e.dataTransfer.types.includes('Files') && !e.dataTransfer.types.includes('application/x-panoradesk-scene-id');

  const handleListDragOver = (e: React.DragEvent) => {
    // Reordering an existing scene: make the whole list a valid drop target
    // (not only the individual cards) so drops near the top/bottom edges or in
    // the gaps opened by the drag preview still register instead of snapping
    // back. We must preventDefault here for the drop event to fire at all.
    if (draggingId) {
      const container = sceneListScrollRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const ZONE = 80;
        const distFromTop = e.clientY - rect.top;
        const distFromBottom = rect.bottom - e.clientY;
        if (distFromTop < ZONE) container.scrollTop -= Math.round((1 - distFromTop / ZONE) * 14);
        else if (distFromBottom < ZONE) container.scrollTop += Math.round((1 - distFromBottom / ZONE) * 14);
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setDragOverIndex(getReorderTarget(e.clientY));
    }
  };

  const handleFileDragOver = (e: React.DragEvent) => {
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    setIsDragOverFiles(true);
  };

  const handleFileDragLeave = (e: React.DragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDragOverFiles(false);
    }
  };

  const handleListDrop = (e: React.DragEvent) => {
    // Commit a scene reorder dropped anywhere in the list (including the gaps a
    // card-level onDrop would miss). The per-card onDrop handlers were removed
    // so this is the single place a reorder is applied.
    if (draggingId) {
      e.preventDefault();
      const ids = draggingIds;
      const target = getReorderTarget(e.clientY);
      capturePositions();
      if (ids.length > 1) moveScenesToIndex(ids, target);
      else if (ids.length === 1) moveSceneToIndex(ids[0], target);
      setDraggingId(null);
      setDragOverIndex(null);
      dragFromIndex.current = null;
      draggedIndicesRef.current = new Set();
    }
  };

  const handleFileDrop = async (e: React.DragEvent) => {
    setIsDragOverFiles(false);
    if (!isExternalFileDrag(e)) return;
    e.preventDefault();
    // Some desktop drag sources omit MIME type, so also recognize supported
    // image extensions instead of silently discarding valid panoramas.
    const desktop = getDesktopApi();
    const droppedFiles = Array.from<File>(e.dataTransfer.files);
    const files = droppedFiles.filter((file) =>
      desktop ? SUPPORTED_IMAGE_EXTENSION.test(file.name) : isSupportedImageFile(file)
    );
    if (!files.length) {
      pushToast('error', 'Drop JPG, PNG, or WebP images to import scenes.');
      return;
    }
    if (files.length < droppedFiles.length) pushToast('info', 'Some files were skipped because their image format is not supported.');
    if (desktop) {
      await handleDesktopImport(files);
    } else {
      await processImportedFiles(files);
    }
  };

  const confirmDeleteSceneFromDisk = (sceneId: string) => {
    const scene = project?.scenes.find((s) => s.id === sceneId);
    if (!scene || !project) return;
    const ownerProjectId = project.id;
    const ownerProjectPath = project.path;
    openConfirm({
      title: 'Delete Scene and File',
      message: `This will remove "${scene.name}" from the project AND permanently delete the image file from your folder. This cannot be undone.`,
      confirmLabel: 'Delete from Disk',
      cancelLabel: 'Cancel',
      tone: 'danger',
      onConfirm: async () => {
        await runProjectOperation(ownerProjectId, async () => {
          const initialState = useProjectStore.getState();
          const latestProject = initialState.project;
          const latestScene = latestProject?.scenes.find((item) => item.id === sceneId);
          if (!latestProject || latestProject.id !== ownerProjectId || !latestScene) return;

          const desktop = getDesktopApi();
          let removedAnyFile = false;
          if (desktop && ownerProjectPath) {
            const referencedByOtherConsumers = new Set(
              [
                ...latestProject.scenes
                  .filter((item) => item.id !== sceneId)
                  .flatMap((item) => [
                    item.image,
                    item.thumbnail,
                    ...(item.markers ?? []).map((marker) => marker.image),
                  ]),
                ...(latestProject.galleryImages ?? []),
                latestProject.logo,
                latestProject.floorPlanImage,
                latestProject.brandingSettings?.logoPath,
              ]
                .map((value) => canonicalProjectAssetKey(ownerProjectPath, value || ''))
                .filter((value): value is string => !!value),
            );
            const targetsByKey = new Map<string, string>();
            for (const value of [latestScene.image, latestScene.thumbnail]) {
              if (!value || value.startsWith('data:')) continue;
              const key = canonicalProjectAssetKey(ownerProjectPath, value);
              if (!key || referencedByOtherConsumers.has(key) || targetsByKey.has(key)) continue;
              targetsByKey.set(key, value);
            }
            const targets = Array.from(targetsByKey.values());
            let imageRemoved = true;
            for (const rel of targets) {
              const ok = await desktop.deleteFile(ownerProjectPath, rel);
              if (ok) removedAnyFile = true;
              if (!ok && rel === latestScene.image) imageRemoved = false;
            }
            if (!imageRemoved) {
              pushToast('error', `Could not delete the image file for "${latestScene.name}" from disk — removing from project only`);
            } else if (targets.length === 0 && [latestScene.image, latestScene.thumbnail].some((value) => !!value && !value.startsWith('data:'))) {
              pushToast('info', 'The image file was kept because another scene still uses it.');
            }
          }
          const finalState = useProjectStore.getState();
          if (finalState.project?.id !== ownerProjectId || !finalState.project.scenes.some((item) => item.id === sceneId)) return;
          finalState.deleteScene(sceneId);
          // Undo cannot safely restore a scene after one of its backing files was
          // permanently removed. Drop snapshots that would resurrect broken refs.
          if (removedAnyFile) finalState.clearHistory();
        });
      },
    });
  };

  const filteredScenes = React.useMemo(() => [...(project?.scenes || [])], [project?.scenes]);
  const draggingIds = draggingId && selectedSceneIds.includes(draggingId) ? selectedSceneIds : draggingId ? [draggingId] : [];

  React.useEffect(() => {
    setSelectedSceneIds((prev) => prev.filter((id) => project?.scenes.some((s) => s.id === id)));
  }, [project?.scenes]);

  React.useEffect(() => {
    const onWindowClick = () => setContextMenu(null);
    window.addEventListener('click', onWindowClick);
    return () => window.removeEventListener('click', onWindowClick);
  }, []);
  React.useEffect(() => {
    const el = sceneListScrollRef.current;
    if (!el) return;
    const onScroll = () => setContextMenu(null);
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, []);
  React.useEffect(() => {
    if (!currentSceneId) return;
    const card = sceneCardRefs.current[currentSceneId];
    card?.scrollIntoView({ block: 'nearest' });
  }, [currentSceneId]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useUiStore.getState().confirm.open) return;
      if (hasEscapeCloseLayer()) return;
      const active = document.activeElement as HTMLElement | null;
      const tag = (active?.tagName || '').toUpperCase();
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!active?.isContentEditable;
      if (active?.closest('button, a[href], [role="button"]')) return;
      if (isTyping) return;
      if (e.key === 'Escape') {
        setContextMenu(null);
        setRenamingSceneId(null);
        setSelectedSceneIds([]);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && filteredScenes.length > 0) {
        e.preventDefault();
        setSelectedSceneIds(filteredScenes.map((scene) => scene.id));
        return;
      }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && filteredScenes.length > 0) {
        e.preventDefault();
        const currentIndex = Math.max(0, filteredScenes.findIndex((scene) => scene.id === currentSceneId));
        const nextIndex = e.key === 'ArrowDown'
          ? Math.min(filteredScenes.length - 1, currentIndex + 1)
          : Math.max(0, currentIndex - 1);
        const nextSceneId = filteredScenes[nextIndex]?.id;
        if (nextSceneId) {
          setCurrentScene(nextSceneId);
          setSelectedSceneIds([nextSceneId]);
        }
        return;
      }
      if (e.key === 'Enter' && selectedSceneIds.length === 1) {
        e.preventDefault();
        setCurrentScene(selectedSceneIds[0]);
        return;
      }
      if (e.key !== 'Delete' || selectedSceneIds.length === 0 || renamingSceneId) return;
      const selectedObjectId = useProjectStore.getState().selectedId;
      if (selectedObjectId) return;
      e.preventDefault();
      deleteSelectedScenes();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredScenes, selectedSceneIds, renamingSceneId, currentSceneId, setCurrentScene]);

  React.useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    if (!contextMenu || !menu) return;
    const positionMenu = () => {
      const { width, height } = menu.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(contextMenu.x, window.innerWidth - width - 8)) + 'px';
      menu.style.top = Math.max(8, Math.min(contextMenu.y, window.innerHeight - height - 8)) + 'px';
    };
    positionMenu();
    window.addEventListener('resize', positionMenu);
    return () => window.removeEventListener('resize', positionMenu);
  }, [contextMenu]);

  const toggleSceneSelection = (sceneId: string, keepExisting: boolean, isShift = false) => {
    if (isShift && lastClickedRef.current && lastClickedRef.current !== sceneId) {
      const ids = filteredScenes.map((s) => s.id);
      const a = ids.indexOf(lastClickedRef.current);
      const b = ids.indexOf(sceneId);
      if (a >= 0 && b >= 0) {
        const rangeIds = ids.slice(Math.min(a, b), Math.max(a, b) + 1);
        setSelectedSceneIds((prev) => Array.from(new Set([...prev, ...rangeIds])));
        return;
      }
    }
    lastClickedRef.current = sceneId;
    setSelectedSceneIds((prev) => {
      if (!keepExisting) return [sceneId];
      return prev.includes(sceneId) ? prev.filter((id) => id !== sceneId) : [...prev, sceneId];
    });
  };

  const deleteSelectedScenes = () => {
    if (selectedSceneIds.length === 0) return;
    openConfirm({
      title: 'Delete Selected Scenes',
      message: `Delete ${selectedSceneIds.length} selected scene${selectedSceneIds.length > 1 ? 's' : ''}?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      onConfirm: () => {
        deleteScenes(selectedSceneIds);
        setSelectedSceneIds([]);
        pushToast('success', 'Selected scenes deleted');
      },
    });
  };

  const startRenameScene = (sceneId: string, currentName: string) => {
    setRenamingSceneId(sceneId);
    setRenameValue(currentName);
    setContextMenu(null);
  };

  const commitRenameScene = () => {
    if (!renamingSceneId) return;
    const name = renameValue.trim();
    if (!name) {
      setRenamingSceneId(null);
      return;
    }
    updateSceneName(renamingSceneId, name);
    setRenamingSceneId(null);
  };

  const updateSceneName = (sceneId: string, name: string) => {
    const scene = project?.scenes.find((s) => s.id === sceneId);
    if (!scene || scene.name === name) return;
    updateScene(sceneId, { name });
    pushToast('success', 'Scene renamed');
  };

  const confirmDeleteScene = (sceneId: string) => {
    const scene = project?.scenes.find((s) => s.id === sceneId);
    if (!scene) return;
    openConfirm({
      title: 'Delete Scene',
      message: `Delete scene "${scene.name}"?`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      tone: 'danger',
      onConfirm: () => {
        deleteScene(sceneId);
        setSelectedSceneIds((prev) => prev.filter((id) => id !== sceneId));
      },
    });
  };

  // Swaps a scene's panorama while keeping its hotspots, markers, name, and
  // starting view. The old files stay on disk so undo keeps working.
  const applyReplacementImage = (
    ownerProjectId: string,
    sceneId: string,
    update: { image: string; thumbnail: string; sourcePath?: string },
    projectPath?: string,
  ) => {
    const state = useProjectStore.getState();
    if (state.project?.id !== ownerProjectId || !state.project.scenes.some((s) => s.id === sceneId)) return;
    if (projectPath && projectPath !== state.project.path) state.updateProject({ path: projectPath });
    useProjectStore.getState().updateScene(sceneId, update);
    pushToast('success', 'Image replaced. Scene settings and hotspot links preserved.');
  };

  const knownSourceDirs = (): string[] => {
    const dirs = (project?.scenes ?? [])
      .map((s) => s.sourcePath)
      .filter((p): p is string => !!p)
      .map((p) => p.replace(/[\\/][^\\/]*$/, ''));
    return Array.from(new Set(dirs)).reverse();
  };

  const replaceSceneImage = async (sceneId: string) => {
    if (!project) return;
    const ownerProject = project;
    const desktop = getDesktopApi();
    if (!desktop) {
      replaceTargetRef.current = sceneId;
      replaceInputRef.current?.click();
      return;
    }
    await runProjectOperation(ownerProject.id, async () => {
      try {
        const replaced = await desktop.replaceSceneImage(ownerProject, knownSourceDirs()[0]);
        if (!replaced || !mountedRef.current) return;
        applyReplacementImage(ownerProject.id, sceneId, { image: replaced.image, thumbnail: replaced.thumbnail, sourcePath: replaced.sourcePath }, replaced.projectPath);
      } catch {
        pushToast('error', 'Failed to replace the scene image');
      }
    });
  };

  // Re-imports the scene from the file it originally came from (e.g. after
  // re-exporting it from Lightroom). Falls back to the file picker the first
  // time, or when the original file moved, and remembers the new location.
  const reloadSceneFromSource = async (sceneId: string) => {
    if (!project) return;
    const desktop = getDesktopApi();
    const scene = project.scenes.find((s) => s.id === sceneId);
    if (!desktop || !scene) return;
    const ownerProject = project;
    const sourcePath = scene.sourcePath;
    await runProjectOperation(ownerProject.id, async () => {
      try {
        const reloaded = await desktop.reloadSceneImage(ownerProject, sourcePath, { name: scene.name, dirs: knownSourceDirs() });
        if (!reloaded || !mountedRef.current) return;
        if (!('image' in reloaded)) {
          pushToast('info', 'Could not find the original file — choose it once and later reloads will be automatic.');
          await replaceSceneImage(sceneId);
          return;
        }
        applyReplacementImage(ownerProject.id, sceneId, { image: reloaded.image, thumbnail: reloaded.thumbnail, sourcePath: reloaded.sourcePath }, reloaded.projectPath);
      } catch {
        pushToast('error', 'Failed to reload the scene image');
      }
    });
  };

  const handleReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = (e.target.files?.[0] ?? null) as File | null;
    e.target.value = '';
    const sceneId = replaceTargetRef.current;
    replaceTargetRef.current = null;
    const ownerProjectId = useProjectStore.getState().project?.id;
    if (!file || !sceneId || !ownerProjectId) return;
    if (!isSupportedImageFile(file)) {
      pushToast('error', `"${file.name}" is not a supported image`);
      return;
    }
    await runProjectOperation(ownerProjectId, async () => {
      try {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(file);
        });
        const image = await resizeSceneImage(dataUrl);
        const thumbnail = await generateThumbnail(image, 320);
        if (!mountedRef.current) return;
        applyReplacementImage(ownerProjectId, sceneId, { image, thumbnail });
      } catch {
        pushToast('error', `Failed to read "${file.name}"`);
      }
    });
  };

  const openContextMenuForScene = (sceneId: string, x: number, y: number) => {
    setContextMenu({ x, y, sceneId });
    setSelectedSceneIds([sceneId]);
  };

  const previewScene = hoveredScene && !draggingId && !contextMenu
    ? project?.scenes.find((s) => s.id === hoveredScene.id)
    : null;
  const progressPercent = importProgress && importProgress.total > 0
    ? Math.max(0, Math.min(100, Math.round((importProgress.current / importProgress.total) * 100)))
    : 0;
  const isImporting = !!importProgress;

  return (
    <aside
      className="pd-chrome relative w-72 shrink-0 bg-sidebar flex flex-col h-full border-r border-border-dark z-30"
      onDragEnter={handleFileDragOver}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={handleFileDrop}
    >
      {isDragOverFiles && (
        <div className="absolute inset-2 z-10 rounded-xl border-2 border-dashed border-primary/60 bg-slate-900/95 flex items-center justify-center pointer-events-none">
          <div className="text-center">
            <Upload className="w-8 h-8 text-primary mx-auto mb-2 opacity-80" />
            <p className="text-sm font-semibold text-primary">Drop panoramas to import</p>
          </div>
        </div>
      )}
      <div className="h-14 px-4 shrink-0 border-b border-border-dark flex items-center gap-2">
        <Layers className="w-4 h-4 text-primary" />
        <h2 className="font-semibold text-[15px]">Scenes</h2>
        <span className="rounded-md bg-slate-800 px-2 text-xs font-semibold text-slate-400">{filteredScenes.length}</span>
        {filteredScenes.length > 0 && (
          <button type="button" className="ml-auto text-xs text-slate-400 hover:text-primary"
            onClick={() => setSelectedSceneIds(filteredScenes.map(s => s.id))}>Select All</button>
        )}
        <input ref={fileInputRef} type="file" className="hidden" accept="image/*" multiple onChange={handleImport} />
        <input ref={replaceInputRef} type="file" className="hidden" accept="image/*" onChange={handleReplaceFile} />
      </div>
      <div className="px-3 pt-3">
        <button
          type="button"
          onClick={() => {
            const desktop = getDesktopApi();
            if (desktop) {
              if (isImporting) return;
              void handleDesktopImport();
            } else {
              fileInputRef.current?.click();
            }
          }}
          disabled={isImporting}
          className="w-full text-[13px] font-semibold rounded-xl border border-dashed border-primary/60 px-3 py-2.5 bg-primary/5 hover:bg-primary/15 text-primary flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed"
        >
          <Upload className="w-3.5 h-3.5" />
          {isImporting ? 'Importing...' : 'Bulk Import Scenes'}
        </button>
        {isImporting && (
          <div className="mt-2 rounded-lg border border-slate-700 bg-slate-900/70 p-2">
            <div className="flex items-center justify-between text-[10px] text-slate-300 mb-1">
              <span>Importing panoramas</span>
              <span>{importProgress?.current || 0}/{importProgress?.total || 0}</span>
            </div>
            <div className="h-1.5 w-full rounded bg-slate-700 overflow-hidden">
              <div className="h-full bg-primary transition-all" style={{ width: `${progressPercent}%` }} />
            </div>
            <div className="mt-1 text-[10px] text-slate-400 truncate">
              {importProgress?.currentFile || 'Preparing files...'}
            </div>
          </div>
        )}
      </div>

      {selectedSceneIds.length > 1 && (
        <div className="px-4 py-2 border-b border-border-dark flex items-center justify-between bg-primary/10">
          <span className="text-[11px] font-semibold text-primary">{selectedSceneIds.length} scenes selected</span>
          <button
            type="button"
            onClick={() => setSelectedSceneIds([])}
            className="text-[10px] text-slate-400 hover:text-white transition-colors underline"
          >
            Deselect all
          </button>
        </div>
      )}
      <div
        ref={sceneListScrollRef}
        // Keep the list as the drop target while the animated cards move
        // under the pointer. Otherwise a quick release can miss the drop.
        className="flex-1 overflow-y-auto custom-scrollbar-dark p-3 space-y-2 relative"
        onDragEnter={handleListDragOver}
        onDragOver={handleListDragOver}
        onDrop={handleListDrop}
      >
        {project?.scenes.length === 0 ? (
          <div className="text-center py-12 px-4"><div className="w-12 h-12 bg-slate-800 flex items-center justify-center rounded-2xl mx-auto mb-4"><ImageIcon className="w-6 h-6 text-slate-600" /></div><p className="text-sm text-slate-500 font-medium">No scenes yet. Import your first 360 panorama.</p></div>
        ) : (
          filteredScenes.map((scene, index) => (
            <div
              key={scene.id}
              draggable={renamingSceneId !== scene.id}
              onDragStart={(e) => {
                setContextMenu(null);
                if (!selectedSceneIds.includes(scene.id)) {
                  setSelectedSceneIds([scene.id]);
                  lastClickedRef.current = scene.id;
                }
                setDraggingId(scene.id);
                dragFromIndex.current = index;
                draggingCardHeight.current = sceneCardRefs.current[scene.id]?.offsetHeight ?? 0;
                const idsBeingDragged = selectedSceneIds.includes(scene.id) ? selectedSceneIds : [scene.id];
                const idSet = new Set(idsBeingDragged);
                draggedIndicesRef.current = new Set(
                  filteredScenes.map((s, i) => (idSet.has(s.id) ? i : -1)).filter((i): i is number => i >= 0)
                );
                totalScenesRef.current = filteredScenes.length;
                e.dataTransfer.setData('application/x-panoradesk-scene-id', scene.id);
                e.dataTransfer.setData('text/plain', scene.id);
                e.dataTransfer.effectAllowed = 'all';
                (window as any).__panoraDragSceneId = scene.id;
              }}
              onDragEnd={() => {
                setDraggingId(null);
                setDragOverIndex(null);
                dragFromIndex.current = null;
                draggedIndicesRef.current = new Set();
                (window as any).__panoraDragSceneId = null;
              }}
              ref={(el) => {
                sceneCardRefs.current[scene.id] = el;
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                openContextMenuForScene(scene.id, e.clientX, e.clientY);
              }}
              onClick={(e) => {
                toggleSceneSelection(scene.id, e.ctrlKey || e.metaKey, e.shiftKey);
                if (!e.shiftKey) setCurrentScene(scene.id);
              }}
              onDoubleClick={(e) => {
                if (!(e.target as Element).closest('button, input')) startRenameScene(scene.id, scene.name);
              }}
              onMouseEnter={(e) => {
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setHoveredScene({ id: scene.id, y: rect.top + rect.height / 2 });
              }}
              onMouseLeave={() => setHoveredScene(null)}
              onKeyDown={(e) => {
                if (e.currentTarget !== e.target) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleSceneSelection(scene.id, e.ctrlKey || e.metaKey, e.shiftKey);
                  if (!e.shiftKey) setCurrentScene(scene.id);
                  return;
                }
                if (e.key === 'F2') {
                  e.preventDefault();
                  startRenameScene(scene.id, scene.name);
                  return;
                }
                if (e.key === 'Delete') {
                  e.preventDefault();
                  confirmDeleteScene(scene.id);
                  return;
                }
                if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                  e.preventDefault();
                  const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
                  openContextMenuForScene(scene.id, rect.left + 16, rect.top + 16);
                }
              }}
              role="button"
              tabIndex={0}
              aria-selected={currentSceneId === scene.id}
              aria-label={`Scene ${index + 1}: ${scene.name}`}
              style={{
                pointerEvents: draggingId && draggingId !== scene.id ? 'none' : undefined,
                transform: getDragTransform(index, draggingIds.includes(scene.id)),
                ...(draggingId ? { transition: 'transform 220ms cubic-bezier(0.25, 0.46, 0.45, 0.94), opacity 150ms ease, box-shadow 150ms ease' } : {}),
              }}
              className={cn('group relative rounded-xl overflow-hidden cursor-grab active:cursor-grabbing select-none transition-colors border-2', currentSceneId === scene.id ? 'border-primary bg-[var(--pd-active)]' : 'border-border-dark bg-slate-800 hover:border-primary/60', selectedSceneIds.includes(scene.id) && 'ring-2 ring-primary/60', draggingIds.includes(scene.id) && 'opacity-40 shadow-2xl shadow-black/60')}
            >
              <div className="aspect-[2/1] bg-black overflow-hidden relative">
                <img
                  src={resolveAssetSrc(project, scene.thumbnail || scene.image)}
                  alt={scene.name}
                  draggable={false}
                  className="pointer-events-none select-none w-full h-full object-cover object-center opacity-95 group-hover:opacity-100 transition-opacity"
                />
                {scene.id === startingSceneId && (
                  <div className="pd-action absolute top-2 left-2 text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full shadow-md">
                    Start
                  </div>
                )}
                {draggingId === scene.id && draggingIds.length > 1 && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/40">
                    <div className="pd-action text-xs font-bold px-2.5 py-1 rounded-full shadow-lg">
                      {draggingIds.length} scenes
                    </div>
                  </div>
                )}
              </div>
              <div className="flex items-center px-2 py-1.5 gap-1.5">
                <GripVertical size={16} className="shrink-0 text-slate-400" aria-hidden />
                <span className="text-sm font-semibold truncate flex-1" title={scene.name}>{scene.name}</span>
                <button type="button" title="Replace image" aria-label={`Replace image for ${scene.name}`}
                  onClick={ev => { ev.stopPropagation(); void replaceSceneImage(scene.id); }}
                  className="p-1.5 rounded-md text-slate-400 hover:text-primary hover:bg-primary/10">
                  <ImagePlus size={16} />
                </button>
                <button type="button" title="Scene options" aria-label={`Options for ${scene.name}`}
                  className="p-1.5 rounded-md text-slate-400 hover:text-primary hover:bg-primary/10"
                  onClick={ev => {
                    ev.stopPropagation();
                    const rect = ev.currentTarget.getBoundingClientRect();
                    openContextMenuForScene(scene.id, rect.left, rect.bottom + 4);
                  }}>
                  <Ellipsis size={17} />
                </button>
              </div>
              {renamingSceneId === scene.id && (
                <div className="px-3 pb-3">
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRenameScene();
                      if (e.key === 'Escape') setRenamingSceneId(null);
                    }}
                    onBlur={commitRenameScene}
                    className="w-full text-xs rounded-md px-2 py-1 bg-slate-900 border border-slate-600 text-slate-100"
                  />
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="fixed z-[180] w-60 max-h-[calc(100vh-16px)] overflow-y-auto rounded-xl border border-border-dark bg-slate-900 p-1.5 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <button onClick={() => { setCurrentScene(contextMenu.sceneId); setContextMenu(null); }} className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded">Open scene</button>
          <button
            onClick={() => {
              const current = project?.scenes.find((s) => s.id === contextMenu.sceneId);
              if (current) startRenameScene(current.id, current.name);
            }}
            className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded"
          >
            Rename
          </button>
          <button
            onClick={() => { void replaceSceneImage(contextMenu.sceneId); setContextMenu(null); }}
            className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded"
          >
            Replace image…
            <span className="block text-[11px] leading-4 text-slate-400">Keeps settings and hotspot links</span>
          </button>
          {getDesktopApi() && (
            <button
              onClick={() => { void reloadSceneFromSource(contextMenu.sceneId); setContextMenu(null); }}
              title="Re-import this scene from the file it was originally imported from"
              className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded"
            >
              Reload from original
            </button>
          )}
          <button onClick={() => { duplicateScene(contextMenu.sceneId); setContextMenu(null); }} className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded">Duplicate</button>
          <button
            onClick={() => {
              updateProject({ startingSceneId: contextMenu.sceneId });
              setContextMenu(null);
              pushToast('success', 'Set as starting scene');
            }}
            disabled={startingSceneId === contextMenu.sceneId}
            className="w-full text-left px-3 py-1.5 text-sm text-primary hover:bg-slate-800 rounded disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Set as starting scene
          </button>
          <button
            onClick={() => {
              capturePositions();
              moveScene(contextMenu.sceneId, 'up');
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded"
          >
            Move up
          </button>
          <button
            onClick={() => {
              capturePositions();
              moveScene(contextMenu.sceneId, 'down');
              setContextMenu(null);
            }}
            className="w-full text-left px-3 py-1.5 text-sm text-slate-200 hover:bg-slate-800 rounded"
          >
            Move down
          </button>
          <button onClick={() => { confirmDeleteScene(contextMenu.sceneId); setContextMenu(null); }} className="w-full text-left px-3 py-1.5 text-sm pd-remove rounded">Remove from tour</button>
          <button onClick={() => { confirmDeleteSceneFromDisk(contextMenu.sceneId); setContextMenu(null); }}
            className="w-full text-left px-3 py-1.5 text-sm pd-remove rounded">Delete from disk…</button>
        </div>
      )}

      {/* Hover thumbnail preview — floats to the right of the sidebar */}
      {previewScene && hoveredScene && project && (
        <div
          className="fixed z-[190] pointer-events-none"
          style={{ left: 288 + 10, top: Math.max(8, hoveredScene.y - 60) }}
        >
          <div className="w-56 rounded-xl overflow-hidden shadow-2xl border border-slate-700 bg-slate-900">
            <img
              src={resolveAssetSrc(project, previewScene.thumbnail || previewScene.image)}
              alt={previewScene.name}
              className="w-full aspect-video object-cover"
            />
            <div className="px-2.5 py-1.5 text-xs font-semibold text-slate-200 truncate">{previewScene.name}</div>
          </div>
        </div>
      )}

      <div className="px-4 py-3 border-t border-border-dark text-xs text-slate-400 flex items-center gap-2" title={`PanoraDesk 360 · Build ${BUILD_NUMBER}`}>
        <GripVertical size={14} />
        <span>Drag to reorder or link scenes</span>
      </div>
    </aside>
  );
};

export default LeftSidebar;
