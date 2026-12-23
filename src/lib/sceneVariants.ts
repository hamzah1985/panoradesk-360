import { setPanoramaBounded } from './panoramaLoad';

export const variantButton = '<button type="button" aria-label="Next scene variant" style="width:36px;height:36px;border-radius:50%;border:2px solid white;background:#0f766e;color:white;font:22px/1 sans-serif;box-shadow:0 2px 8px #0006;cursor:pointer">↻</button>';

// PSV preserves the current camera when position and zoom are omitted.
const loads = new WeakMap<object, { abort: AbortController; previous: string }>();

export function switchingVariant(viewer: object) {
  return loads.has(viewer);
}

export function cancelVariant(viewer: any) {
  const load = loads.get(viewer);
  if (!load) return;
  loads.delete(viewer);
  load.abort.abort();
  viewer.config.panorama = load.previous;
}

export async function cycleVariant(viewer: any, images: string[]) {
  if (loads.has(viewer) || images.length < 2) return;
  const previous = viewer.config.panorama;
  const next = images[(images.indexOf(previous) + 1) % images.length];
  const abort = new AbortController();
  loads.set(viewer, { abort, previous });
  const done = await setPanoramaBounded(viewer, next, {
    transition: false,
    showLoader: true,
    sphereCorrection: viewer.config.sphereCorrection,
  }, abort.signal);
  if (abort.signal.aborted) return;
  loads.delete(viewer);
  if (!done) {
    viewer.config.panorama = previous;
    viewer.hideError();
    viewer.notification.show({ content: 'Could not load this variant. Click to retry.', timeout: 3000 });
  }
}
