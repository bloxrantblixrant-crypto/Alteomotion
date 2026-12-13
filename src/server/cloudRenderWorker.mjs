import { parentPort, workerData } from 'node:worker_threads';
import module from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { createCanvas, Image, loadImage } from '@napi-rs/canvas';

// Register extensionless relative .ts resolver so src/engine/*.ts modules import cleanly under Node 22 native TS
const hookSrc = `
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export function resolve(specifier, context, nextResolve) {
  if (
    specifier.startsWith('.') &&
    !specifier.endsWith('.ts') &&
    !specifier.endsWith('.js') &&
    !specifier.endsWith('.mjs') &&
    context.parentURL &&
    context.parentURL.startsWith('file:')
  ) {
    const dir = path.dirname(fileURLToPath(context.parentURL));
    const cand = path.resolve(dir, specifier + '.ts');
    if (fs.existsSync(cand)) {
      return nextResolve(specifier + '.ts', context);
    }
  }
  return nextResolve(specifier, context);
}
`;

module.register(
  'data:text/javascript;base64,' + Buffer.from(hookSrc).toString('base64')
);

// Minimal browser Canvas2D global shims for engine/renderer.ts inside Google Cloud CPU worker threads
globalThis.document = {
  createElement(tag) {
    if (tag === 'canvas') return createCanvas(1, 1);
    return {};
  },
};
globalThis.Image = Image;
if (typeof globalThis.devicePixelRatio === 'undefined') {
  globalThis.devicePixelRatio = 1;
}

const {
  composition,
  mediaEntries,
  videoFrameDirs,
  imageFilePaths,
  width,
  height,
  fps,
  startFrame,
  endFrame,
  framesDir,
} = workerData;

const rendererMod = await import('../engine/renderer.ts');
const { createMediaCache, renderCompositionFrame } = rendererMod;

const mediaMap = new Map();
for (const entry of mediaEntries) {
  mediaMap.set(entry.id, entry);
}

const mediaCache = createMediaCache();

// Preload image media items directly from uploaded files on Cloud CPU
for (const [mediaId, filePath] of Object.entries(imageFilePaths || {})) {
  const media = mediaMap.get(mediaId);
  if (!media || !fs.existsSync(filePath)) continue;
  try {
    const img = await loadImage(fs.readFileSync(filePath));
    mediaCache.images.set(`${media.id}:${media.url}`, img);
  } catch {
    // skip unreadable image
  }
}

// Pre-indexed video frame cache per mediaId (populated by fast ffmpeg pre-extraction)
const videoDirMeta = new Map();
for (const [mediaId, info] of Object.entries(videoFrameDirs || {})) {
  if (info && info.dir && fs.existsSync(info.dir)) {
    const files = fs
      .readdirSync(info.dir)
      .filter((f) => f.endsWith('.jpg'))
      .sort();
    videoDirMeta.set(mediaId, {
      dir: info.dir,
      fps: info.fps || fps,
      files,
      lastIdx: -1,
      lastImg: null,
    });
  }
}

mediaCache.serverVideoFrames = async (media, srcTime) => {
  const info = videoDirMeta.get(media.id);
  if (!info || info.files.length === 0) return null;
  const idx = Math.max(
    0,
    Math.min(info.files.length - 1, Math.round(srcTime * info.fps))
  );
  if (idx === info.lastIdx && info.lastImg) {
    return info.lastImg;
  }
  const filePath = path.join(info.dir, info.files[idx]);
  const img = await loadImage(fs.readFileSync(filePath));
  info.lastIdx = idx;
  info.lastImg = img;
  return img;
};

const outCanvas = createCanvas(width, height);
const outCtx = outCanvas.getContext('2d');

let batchCount = 0;
for (let frameIdx = startFrame; frameIdx < endFrame; frameIdx++) {
  const t = frameIdx / fps;
  await renderCompositionFrame(outCtx, composition, t, {
    targetWidth: width,
    targetHeight: height,
    selectedLayerId: null,
    showOverlays: false,
    showSafeMargins: false,
    showMotionPaths: false,
    mediaMap,
    mediaCache,
    syncVideoForExport: true,
    directTarget: true,
  });

  const framePath = path.join(
    framesDir,
    `f_${String(frameIdx).padStart(5, '0')}.jpg`
  );
  const jpgBuf = outCanvas.toBuffer('image/jpeg', 94);
  fs.writeFileSync(framePath, jpgBuf);
  batchCount++;

  if (parentPort && (batchCount >= 4 || frameIdx === endFrame - 1)) {
    parentPort.postMessage({ type: 'progress', delta: batchCount });
    batchCount = 0;
  }
}

if (parentPort) {
  parentPort.postMessage({ type: 'done' });
}
