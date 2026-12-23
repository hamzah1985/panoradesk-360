const { z } = require('zod');

// The renderer imports these schemas as types only. Validate in the main process
// before dispatching any commands, including nested patches to editor objects.
const id = z.string().min(1).max(256);
const name = z.string().trim().min(1).max(160);
const text = z.string().max(4096);
const percentage = z.number().min(0).max(100);
const yaw = z.number().min(-Math.PI).max(Math.PI).describe('Horizontal angle in radians');
const pitch = z.number().min(-1.47).max(1.47).describe('Vertical angle in radians');
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const link = z.union([z.literal(''), z.httpUrl().max(2048)]);
const project = { projectId: id.describe('ID returned by get_project') };
const scene = { ...project, sceneId: id };
const imagePath = z.string().min(1).max(32767).regex(/\.(?:jpe?g|png|webp)$/i)
  .describe('Absolute local JPG, PNG or WebP file path on the PanoraDesk computer. Use the supplied path directly.');
const fields = {
  label: name, targetSceneId: id, yaw, pitch, targetYaw: yaw, targetPitch: pitch,
  entryYaw: yaw, entryPitch: pitch, customTargetView: z.boolean(),
  navigationMode: z.enum(['original', 'marzipano', 'pannellum']),
  transitionDuration: z.int().min(150).max(5000), color, size: z.int().min(18).max(200),
  opacity: z.number().min(0).max(1), borderWidth: z.int().min(1).max(16),
  floorCurve: percentage, animation: z.enum(['ping', 'pulse', 'glow', 'ring-ping', 'breathe', 'float']),
};
const marker = { title: name, description: text, yaw, pitch, link };
const sceneChanges = z.strictObject({
  name, introTitle: z.string().max(80), introDescription: text, initialYaw: yaw, initialPitch: pitch,
  initialZoom: percentage, floorPlan: z.strictObject({ x: percentage, y: percentage }).nullable(),
}).partial();
const settings = z.strictObject({
  title: name, description: text, showSceneNames: z.boolean(), showFloorPlan: z.boolean(),
  showGallery: z.boolean(), showSceneMenu: z.boolean(), includeBranding: z.boolean(),
  allowFullscreen: z.boolean(), showLoadingScreen: z.boolean(),
  exportTemplate: z.enum(['minimal', 'luxury', 'construction']),
  imageOptimization: z.enum(['none', 'balanced', 'aggressive']),
}).partial();

const reads = {
  get_project: ['Start here. Get the open tour ID, current scene, settings and scene count.', z.strictObject({})],
  list_scenes: ['List scene IDs, names and counts in tour order. Offset starts at zero.',
    z.strictObject({ ...project, offset: z.int().nonnegative().optional(), limit: z.int().min(1).max(200).optional() })],
  get_scene: ['Inspect a scene, view angles in radians, markers, hotspots and incoming links.', z.strictObject(scene)],
  get_scene_image: ['View a scaled JPEG panorama of this scene.', z.strictObject(scene)],
  check_project: ['Check the open tour for broken links and missing assets.', z.strictObject(project)],
};

const edits = {
  update_project: ['Change project details and exported tour settings.', z.strictObject({
    ...project, changes: z.strictObject({ name, company: name, website: link, primaryColor: color, exportSettings: settings }).partial(),
  })],
  select_scene: ['Show a scene in the editor.', z.strictObject(scene)],
  update_scene: ['Change name, intro, starting view or floor-plan pin. Pin coordinates are percentages, null clears a pin.',
    z.strictObject({ ...scene, changes: sceneChanges })],
  move_scene: ['Reorder a scene. Index zero is the default start unless a starting scene is selected.', z.strictObject({ ...scene, index: z.int().nonnegative() })],
  duplicate_scene: ['Duplicate a scene with a new ID.', z.strictObject(scene)],
  remove_scene: ['Remove the scene and incoming links from this tour. Keeps image files on disk.', z.strictObject(scene)],
  add_hotspot: ['Create a navigation hotspot. By default a paired return hotspot is created.',
    z.strictObject({ ...scene, hotspot: z.strictObject(fields).partial().required({ targetSceneId: true, yaw: true, pitch: true }), createReverse: z.boolean().optional() })],
  update_hotspot: ['Edit the destination, label, position, arrival view or style of a hotspot.',
    z.strictObject({ ...scene, hotspotId: id, changes: z.strictObject(fields).partial() })],
  add_marker: ['Create an information marker.', z.strictObject({ ...scene, marker: z.strictObject(marker).partial().required({ title: true, yaw: true, pitch: true }) })],
  update_marker: ['Edit a marker.', z.strictObject({ ...scene, markerId: id, changes: z.strictObject(marker).partial() })],
  remove_object: ['Remove a marker or hotspot. Only remove the paired hotspot if requested.',
    z.strictObject({ ...scene, objectId: id, removeLinked: z.boolean().optional() })],
  import_scenes: ['Import and save panoramas in order without a file picker.',
    z.strictObject({ ...project, filePaths: z.array(imagePath).min(1).max(500) })],
  replace_scene_image: ['Replace and save a panorama without a file picker. Pass filePath if known. Otherwise reload the original or match the scene name in known source folders. Keeps settings and links.',
    z.strictObject({ ...scene, filePath: imagePath.optional() })],
  set_project_image: ['Set a logo or floor plan directly from a local image without a dialog.',
    z.strictObject({ ...project, kind: z.enum(['logo', 'floorPlan']), filePath: imagePath })],
  undo: ['Undo the last editor action, including manual edits.', z.strictObject(project)],
  redo: ['Redo the last undone editor action.', z.strictObject(project)],
  save_project: ['Flush pending changes to the project file.', z.strictObject(project)],
  preview_tour: ['Open a local preview window for the current tour.', z.strictObject(project)],
  export_tour: ['Export a website ZIP automatically. Defaults to a new file in the project exports folder. Never overwrites an existing file.',
    z.strictObject({ ...project, outputPath: z.string().max(32767).regex(/\.zip$/i).describe('Absolute local path for a new ZIP file').optional() })],
};
module.exports = { reads, edits };
