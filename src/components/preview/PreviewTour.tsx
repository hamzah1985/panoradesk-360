import React from 'react';
import { useProjectStore } from '../../store/projectStore';
import { AppMode } from '../../types';
import { ChevronLeft, Expand, Minimize2, Tag } from 'lucide-react';
import PreviewPlayer from './PreviewPlayer';
import PreviewBurgerMenu from './PreviewBurgerMenu';

const PreviewTour = () => {
  const { setMode, setSelectedId, project, setCurrentScene, currentSceneId } = useProjectStore();
  const rootRef = React.useRef<HTMLDivElement>(null);
  const [mid, setMid] = React.useState(false);
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [showLabels, setShowLabels] = React.useState(project?.exportSettings?.showSceneNames ?? false);
  const initialSceneIdRef = React.useRef<string | undefined>(project?.startingSceneId || currentSceneId || project?.scenes[0]?.id);
  const handleSceneChange = React.useCallback((sceneId: string) => {
    setCurrentScene(sceneId);
  }, [setCurrentScene]);

  React.useEffect(() => {
    const state = useProjectStore.getState();
    initialSceneIdRef.current = state.project?.startingSceneId || state.currentSceneId || state.project?.scenes[0]?.id;
  }, [project?.id]);

  React.useEffect(() => {
    setSelectedId(null);
  }, [setSelectedId]);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const closeOverlayEvent = new Event('preview-close-top-overlay', { cancelable: true });
      window.dispatchEvent(closeOverlayEvent);
      if (closeOverlayEvent.defaultPrevented) {
        e.preventDefault();
        return;
      }
      if (document.fullscreenElement) {
        e.preventDefault();
        void document.exitFullscreen().catch(() => {});
        return;
      }
      e.preventDefault();
      if (mid) setMid(false);
      else setMode(AppMode.EDITOR);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setMode, mid]);

  React.useEffect(() => {
    window.dispatchEvent(new CustomEvent('preview-request-current-scene'));
  }, []);

  React.useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  const toggleFullscreen = React.useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      const target = rootRef.current;
      if (target?.requestFullscreen) {
        await target.requestFullscreen();
      }
    } catch {
      // Swallow fullscreen errors to avoid breaking preview interaction.
    }
  }, []);

  return (
    <div ref={rootRef} className={`h-full w-full grid place-items-center overflow-hidden font-sans ${mid || isFullscreen ? 'bg-black' : 'bg-slate-900'}`}>
      <div className="relative aspect-video overflow-hidden" style={{
        width: isFullscreen ? 'min(100vw,177.77778dvh)' : mid ? 'min(94vw,167.11111dvh)' : 'min(82vw,145.77778dvh,1280px)',
        contain: 'layout paint',
      }}>
      <div className="absolute inset-0">
        {project ? <PreviewPlayer project={project} initialSceneId={initialSceneIdRef.current} onSceneChange={handleSceneChange} showLabels={showLabels} /> : null}
      </div>

      <button 
        onClick={() => setMode(AppMode.EDITOR)}
        className="absolute top-6 left-6 z-50 p-3 bg-black/40 backdrop-blur-md text-white rounded-2xl hover:bg-black/60 transition-all border border-white/10 flex items-center gap-2 group shadow-2xl"
      >
        <div className="p-1 bg-white/10 rounded-lg group-hover:bg-primary transition-colors">
          <ChevronLeft className="w-4 h-4" />
        </div>
        <span className="text-xs font-bold uppercase tracking-widest">Back to Editor</span>
      </button>

      <div className="absolute right-3 bottom-3 z-50 flex items-center gap-2">
        <button
          onClick={() => setShowLabels((v) => !v)}
          className={`p-2.5 backdrop-blur-md text-white rounded-xl transition-all border shadow-2xl ${showLabels ? 'bg-white/20 border-white/30' : 'bg-black/45 border-white/10 hover:bg-black/65'}`}
          title={showLabels ? 'Hide hotspot labels' : 'Always show hotspot labels'}
          aria-label={showLabels ? 'Hide hotspot labels' : 'Always show hotspot labels'}
          aria-pressed={showLabels}
        >
          <Tag className="w-4 h-4" />
        </button>
        {!isFullscreen && <button
          onClick={() => setMid(value => !value)}
          aria-pressed={mid}
          title={mid ? 'Regular view' : 'Mid view'}
          className="px-3 py-2.5 bg-black/45 text-xs font-semibold text-white rounded-xl border border-white/10 hover:bg-black/65">
          {mid ? 'Regular' : 'Mid'}
        </button>}
        <button
          onClick={() => { void toggleFullscreen(); }}
          className="p-2.5 bg-black/45 backdrop-blur-md text-white rounded-xl hover:bg-black/65 transition-all border border-white/10 shadow-2xl"
          title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Expand className="w-4 h-4" />}
        </button>
      </div>

      {project && (
        <PreviewBurgerMenu
          project={project}
          currentSceneId={currentSceneId || null}
          isFullscreen={isFullscreen}
          onToggleFullscreen={() => {
            void toggleFullscreen();
          }}
        />
      )}

      </div>
    </div>
  );
};

export default PreviewTour;
