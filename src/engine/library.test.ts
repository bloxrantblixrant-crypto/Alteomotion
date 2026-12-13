import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arrayBufferToBase64,
  base64ToBlob,
  CURATED_STARTER_LIBRARY_ITEMS,
  extractLayerEffectsForLibrary,
  generateSynthesizedSfxWavBlob,
  getChunksListFilter,
  reassembleChunksToBlob,
  sanitizeLibraryMetadata,
  sanitizeTags,
  splitBase64IntoChunks,
} from './library';
import { createDefaultLayer } from './timeline';
import { logFirestoreError, OperationType } from '../firebase';

test('library metadata and tag sanitization enforce blueprint boundaries', () => {
  assert.throws(() =>
    sanitizeLibraryMetadata({
      title: '   ',
      description: 'desc',
      tags: '',
      authorName: 'Luke',
    })
  );

  const meta = sanitizeLibraryMetadata({
    title: 'A'.repeat(120),
    description: 'B'.repeat(600),
    tags: 'ffx, velocity, impact, shake, glow, extra1, extra2',
    authorName: 'C'.repeat(90),
  });

  assert.equal(meta.title.length, 80);
  assert.equal(meta.description.length, 400);
  assert.equal(meta.authorName.length, 64);
  assert.equal(meta.tags.length, 6);
  assert.deepEqual(sanitizeTags('one, one, two!, @three'), ['one', 'two', 'three']);
});

test('library base64 chunk split and reassemble preserve exact bytes', async () => {
  const original = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80, 90, 255]);
  const b64 = arrayBufferToBase64(original.buffer);
  const chunks = splitBase64IntoChunks(b64, 4);
  assert.ok(chunks.length >= 3);
  const blob = reassembleChunksToBlob(chunks, 'application/octet-stream');
  const out = new Uint8Array(await blob.arrayBuffer());
  assert.deepEqual(Array.from(out), Array.from(original));
});

test('extractLayerEffectsForLibrary extracts active effect stacks cleanly', () => {
  const layer = createDefaultLayer('video', 1080, 1920, 8, { name: 'Test Clip' });
  layer.effects = [
    {
      id: 'fx_1',
      type: 'motionCurves',
      name: 'Motion Curves',
      enabled: true,
      params: { intensity: 40, frequency: 2 },
    },
  ];
  const extracted = extractLayerEffectsForLibrary(layer);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].type, 'motionCurves');
  assert.equal(extracted[0].params.intensity, 40);
});

test('synthesized starter SFX WAV and seed library cover all community categories', async () => {
  const wav = generateSynthesizedSfxWavBlob('bassHit');
  const buf = new Uint8Array(await wav.arrayBuffer());
  assert.equal(String.fromCharCode(...buf.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...buf.slice(8, 12)), 'WAVE');

  const kinds = new Set(CURATED_STARTER_LIBRARY_ITEMS.map((i) => i.kind));
  assert.ok(kinds.has('ffx'));
  assert.ok(kinds.has('effects'));
  assert.ok(kinds.has('sound'));
  assert.ok(kinds.has('greenscreen'));
  assert.ok(kinds.has('image'));

  const decoded = base64ToBlob(arrayBufferToBase64(buf.buffer), 'audio/wav');
  assert.equal(decoded.size, wav.size);
});

test('getChunksListFilter constrains Firestore chunk list queries for public reads and owner deletes', () => {
  assert.deepEqual(
    getChunksListFilter({ visibility: 'public', ownerId: 'author_1' }, 'read', 'reader_2'),
    { field: 'visibility', value: 'public' }
  );
  assert.deepEqual(
    getChunksListFilter({ visibility: 'private', ownerId: 'author_1' }, 'read', 'author_1'),
    { field: 'ownerId', value: 'author_1' }
  );
  assert.deepEqual(
    getChunksListFilter({ visibility: 'public', ownerId: 'author_1' }, 'delete', 'author_1'),
    { field: 'ownerId', value: 'author_1' }
  );
});

test('logFirestoreError returns a formatted Error without throwing inside async callbacks', () => {
  const err = logFirestoreError(new Error('Missing or insufficient permissions.'), OperationType.LIST, 'libraryItems');
  assert.ok(err instanceof Error);
  const parsed = JSON.parse(err.message) as { error: string; operationType: string; path: string };
  assert.equal(parsed.error, 'Missing or insufficient permissions.');
  assert.equal(parsed.operationType, 'list');
  assert.equal(parsed.path, 'libraryItems');
});
