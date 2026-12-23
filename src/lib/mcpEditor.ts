import { v4 as uuid } from 'uuid';
import { AppMode, type Scene } from '../types';
import { captureProjectSession, hasPendingProjectOperations, ownsProjectSession, runProjectOperation, useProjectStore } from '../store/projectStore';
import { useUiStore } from '../store/uiStore';
import { buildExportOptionsFromProject, getDesktopApi, type McpCommand } from './desktop';
import { isRelativeAssetPath, resolveAssetSrc } from './media';

function describeScene(scene: Scene, index: number) {
  return { id: scene.id, index, name: scene.name, hotspots: scene.hotspots.length, markers: scene.markers.length };
}

async function panoramaJpeg(src: string) {
  if (!src.startsWith('app-media://')) throw new Error('Only local project panoramas can be viewed.');
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1536 / Math.max(image.naturalWidth, image.naturalHeight));
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
}

let editing = false;

// Use the same store actions and save queue as the editor. Never read the
// manifest from disk to apply edits: it may be behind the live tour.
export async function handleMcpCommand(command: McpCommand) {
  const desktop = getDesktopApi();
  const state = useProjectStore.getState();
  const { project, currentSceneId } = state;
  if (!desktop || !project || state.currentMode !== AppMode.EDITOR) throw new Error('Open a project in the PanoraDesk editor.');
  const { name, args, revision } = command;
  const owner = captureProjectSession(project.id);
  const requireAccess = async (edit: boolean) => {
    const access = await desktop.mcpSettings('status');
    if (!access.enabled || access.revision !== revision || (edit && !access.allowEdits)
      || !ownsProjectSession(owner) || useProjectStore.getState().currentMode !== AppMode.EDITOR) {
      throw new Error('Project or access changed. Call get_project again.');
    }
  };
  if (name === 'get_project') {
    return {
      projectId: project.id, name: project.name, company: project.company, website: project.website,
      currentSceneId, sceneCount: project.scenes.length, startingSceneId: project.startingSceneId ?? project.scenes[0]?.id,
      primaryColor: project.primaryColor, hotspotStyle: project.hotspotStyle,
      exportSettings: project.exportSettings, hasFloorPlan: !!project.floorPlanImage,
      hasLogo: !!project.logo, saveState: state.saveState,
    };
  }
  if (args.projectId !== project.id) throw new Error('Wrong project ID. Call get_project again.');
  const find = (id: string) => {
    const scene = project.scenes.find(s => s.id === id);
    if (!scene) throw new Error('Unknown scene ID. Call list_scenes.');
    return scene;
  };
  if (name === 'list_scenes') {
    const offset = args.offset ?? 0;
    return { total: project.scenes.length, scenes: project.scenes.slice(offset, offset + (args.limit ?? 100))
      .map((scene, index) => describeScene(scene, offset + index)) };
  }
  if (name === 'get_scene') {
    const scene = find(args.sceneId);
    const incoming = project.scenes.flatMap(source => source.hotspots
      .filter(h => h.targetSceneId === scene.id).map(h => ({ sceneId: source.id, hotspotId: h.id, label: h.label })));
    return {
      id: scene.id, name: scene.name, initialYaw: scene.initialYaw, initialPitch: scene.initialPitch,
      initialZoom: scene.initialZoom, introTitle: scene.introTitle, introDescription: scene.introDescription,
      floorPlan: scene.floorPlan, hotspots: scene.hotspots, incoming,
      markers: scene.markers.map(({ image, ...info }) => ({ ...info, hasImage: !!image })),
    };
  }
  if (name === 'get_scene_image') {
    const image = find(args.sceneId).image;
    if (!isRelativeAssetPath(image)) throw new Error('No local project panorama available.');
    const data = await panoramaJpeg(resolveAssetSrc(project, image));
    await requireAccess(false);
    return data;
  }
  if (name === 'check_project') return desktop.checkProjectHealth(project, buildExportOptionsFromProject(project));
  if (editing || hasPendingProjectOperations(project.id) || useUiStore.getState().confirm.open) {
    throw new Error('Finish the pending operation in PanoraDesk, then retry.');
  }
  editing = true;
  try {
    await requireAccess(true);
    if (useProjectStore.getState().project !== project) throw new Error('The project changed. Refresh it and retry.');
    if ('sceneId' in args) find(args.sceneId);
    if ('changes' in args && !Object.keys(args.changes).length) throw new Error('Provide at least one change.');
    const checkTarget = (source: string, target?: string) => {
      if (!target) return;
      if (source === target) throw new Error('A hotspot must lead to a different scene.');
      find(target);
    };
    switch (name) {
      case 'update_project': {
        const { exportSettings, ...changes } = args.changes;
        state.updateProject(exportSettings ? { ...changes, exportSettings: { ...project.exportSettings, ...exportSettings } } : changes);
        break;
      }
      case 'select_scene': state.setCurrentScene(args.sceneId); break;
      case 'update_scene': {
        const changes = { ...args.changes };
        if (changes.floorPlan === null) changes.floorPlan = undefined;
        state.updateScene(args.sceneId, changes);
        break;
      }
      case 'move_scene':
        if (args.index >= project.scenes.length) throw new Error('Scene index is out of range.');
        state.moveSceneToIndex(args.sceneId, args.index);
        break;
      case 'duplicate_scene':
        state.duplicateScene(args.sceneId);
        return { sceneId: useProjectStore.getState().currentSceneId };
      case 'remove_scene': state.deleteScene(args.sceneId); break;
      case 'add_hotspot': {
        const { targetSceneId } = args.hotspot;
        checkTarget(args.sceneId, targetSceneId);
        const id = uuid();
        state.addHotspot(args.sceneId, { id, label: 'Go to ' + find(targetSceneId).name, navigationMode: 'marzipano', ...args.hotspot },
          { createReverse: args.createReverse ?? true });
        return { hotspotId: id };
      }
      case 'update_hotspot':
        if (!find(args.sceneId).hotspots.some(h => h.id === args.hotspotId)) throw new Error('Unknown hotspot ID.');
        checkTarget(args.sceneId, args.changes.targetSceneId);
        state.updateHotspot(args.sceneId, args.hotspotId, args.changes);
        break;
      case 'add_marker': {
        const id = uuid();
        state.addMarker(args.sceneId, { id, ...args.marker });
        return { markerId: id };
      }
      case 'update_marker':
        if (!find(args.sceneId).markers.some(m => m.id === args.markerId)) throw new Error('Unknown marker ID.');
        state.updateMarker(args.sceneId, args.markerId, args.changes);
        break;
      case 'remove_object': {
        const scene = find(args.sceneId);
        const hotspot = scene.hotspots.find(h => h.id === args.objectId);
        if (!hotspot && !scene.markers.some(m => m.id === args.objectId)) throw new Error('Unknown object ID.');
        if (args.removeLinked && hotspot) state.deleteObjectAndLinked(scene.id, args.objectId);
        else state.deleteObject(scene.id, args.objectId);
        break;
      }
      case 'undo':
        if (!state.canUndo()) throw new Error('Nothing to undo.');
        state.undo();
        break;
      case 'redo':
        if (!state.canRedo()) throw new Error('Nothing to redo.');
        state.redo();
        break;
      case 'save_project': await state.flushProject(); break;
      case 'export_tour':
      case 'preview_tour': {
        await state.flushProject();
        await requireAccess(true);
        const latest = useProjectStore.getState().project!;
        if (!latest.scenes.length) throw new Error('Add a scene first.');
        const options = buildExportOptionsFromProject(latest);
        if (name === 'preview_tour') await desktop.previewWebExport(latest, options);
        else {
          const result = await desktop.mcpFiles(command.id, latest, options);
          if (!result || !('zipPath' in result) || !result.zipPath) {
            throw new Error(result && 'notes' in result ? result.notes : 'Export failed.');
          }
          return { zipPath: result.zipPath };
        }
        break;
      }
      case 'set_project_image':
      case 'import_scenes':
      case 'replace_scene_image':
        return await runProjectOperation(project.id, async () => {
          const result = await desktop.mcpFiles(command.id, project);
          if (!result || !('projectPath' in result)) throw new Error('The project is unavailable.');
          await requireAccess(true);
          const live = useProjectStore.getState().project!;
          if (live.path && live.path !== result.projectPath) throw new Error('Project folder changed during import.');
          let summary;
          if (name === 'import_scenes' && 'scenes' in result) {
            if (result.scenes.length !== args.filePaths.length) throw new Error('Scene import was interrupted.');
            if (!live.path) state.updateProject({ path: result.projectPath });
            for (const scene of result.scenes) state.addScene({ ...scene, initialYaw: 0, initialPitch: 0, initialZoom: 20 });
            const added = useProjectStore.getState().project!.scenes.slice(live.scenes.length);
            summary = { imported: added.length, scenes: added.map(s => ({ id: s.id, name: s.name })) };
          } else if (name === 'replace_scene_image' && 'image' in result) {
            const current = live.scenes.find(s => s.id === args.sceneId);
            if (!current || current.image !== find(args.sceneId).image) throw new Error('The scene changed during replacement.');
            const { image, thumbnail, sourcePath } = result;
            if (!live.path) state.updateProject({ path: result.projectPath });
            state.updateScene(args.sceneId, { image, thumbnail, sourcePath });
            summary = { replaced: true, sceneId: current.id, name: current.name, image, thumbnail };
          } else if (name === 'set_project_image' && 'path' in result) {
            state.updateProject({ [args.kind === 'logo' ? 'logo' : 'floorPlanImage']: result.path, path: result.projectPath });
            summary = { kind: args.kind, image: result.path };
          } else throw new Error('Unexpected file operation result.');
          // flushProject would wait for this operation itself. Save the updated
          // snapshot through the editor queue before acknowledging the call.
          await state.saveProject();
          await requireAccess(true);
          return { ...summary, saved: true };
        });
      default: throw new Error('Unsupported editor command.');
    }
    return { ok: true };
  } finally {
    editing = false;
  }
}
