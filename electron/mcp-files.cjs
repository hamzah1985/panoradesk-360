const path = require('node:path');
const fs = require('node:fs/promises');

const imageExtension = /\.(?:jpe?g|png|webp)$/i;

function localPath(value) {
  if (typeof value !== 'string' || !path.isAbsolute(value) || /[\0\r\n]/.test(value)
    || /^[\\/]{2}/.test(value) || (process.platform === 'win32' &&
      (!/^[a-z]:[\\/]/i.test(value) || /[:<>"|?*]/.test(value.slice(2))))) {
    throw new Error('Provide an absolute local file path, for example E:/Renders/21.1.jpg.');
  }
  return path.normalize(value);
}

async function imageFile(value) {
  const file = localPath(value);
  if (!imageExtension.test(file)) throw new Error('Expected a JPG, PNG or WebP image.');
  const stat = await fs.stat(file).catch(() => null);
  if (!stat?.isFile() || !stat.size) throw new Error('Image missing, empty or unreadable: ' + file);
  const actual = localPath(await fs.realpath(file));
  if (!imageExtension.test(actual)) throw new Error('The image must resolve to a local JPG, PNG or WebP file.');
  return actual;
}

async function replacementFile(project, { sceneId, filePath }) {
  const scene = project.scenes.find(s => s.id === sceneId);
  if (!scene) throw new Error('Unknown scene ID.');
  if (filePath !== undefined) return imageFile(filePath);
  if (scene.sourcePath) return imageFile(scene.sourcePath);

  // Older projects may not record the source for every scene. Look only
  // beside already imported originals, and never guess between matches.
  const dirs = new Set();
  for (const item of project.scenes) {
    if (!item.sourcePath) continue;
    try { dirs.add(path.dirname(localPath(item.sourcePath))); } catch { /* Skip non-local sources. */ }
  }
  const matches = new Set();
  const wanted = scene.name.trim().toLowerCase();
  for (const dir of dirs) {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isFile() || !imageExtension.test(entry.name) || path.parse(entry.name).name.toLowerCase() !== wanted) continue;
      matches.add(await imageFile(path.join(dir, entry.name)));
    }
  }
  if (matches.size !== 1) throw new Error('No unique source image for this scene. Retry with an explicit filePath.');
  return [...matches][0];
}

async function zipDestination(projectDir, baseName, outputPath) {
  if (outputPath !== undefined) {
    const target = localPath(outputPath);
    if (!/\.zip$/i.test(target)) throw new Error('Expected a ZIP destination.');
    const dir = localPath(await fs.realpath(path.dirname(target)));
    return path.join(dir, path.basename(target));
  }
  const dir = path.join(projectDir, 'exports');
  await fs.mkdir(dir, { recursive: true });
  return path.join(dir, baseName + '-' + Date.now() + '.zip');
}

module.exports = { imageFile, replacementFile, zipDestination };
