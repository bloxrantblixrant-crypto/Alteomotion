import test from 'node:test';
import assert from 'node:assert/strict';
import type { Composition } from '../types/editor';
import {
  applyRedoStep,
  applyUndoStep,
  canRedoHistory,
  canUndoHistory,
  commitGestureSnapshot,
  createHistoryState,
  pushHistorySnapshot,
} from './history';

function makeComp(name: string, duration = 6): Composition {
  return {
    id: `comp_${name}`,
    name,
    width: 1080,
    height: 1920,
    resolutionPreset: 'vertical_9_16',
    fps: 30,
    duration,
    backgroundColor: '#000000',
    camera: {
      x: { value: 0, keyframes: [] },
      y: { value: 0, keyframes: [] },
      zoom: { value: 100, keyframes: [] },
    },
    layers: [],
  };
}

test('pushHistorySnapshot records previous state and clears redo stack', () => {
  const c0 = makeComp('v0', 5);
  const c1 = makeComp('v1', 6);
  const c2 = makeComp('v2', 7);

  let history = createHistoryState();
  assert.equal(canUndoHistory(history), false);
  assert.equal(canRedoHistory(history), false);

  history = pushHistorySnapshot(history, c0, c1);
  assert.equal(canUndoHistory(history), true);
  assert.equal(history.past.length, 1);

  const undone = applyUndoStep(history, c1);
  assert.ok(undone);
  assert.equal(undone.composition, c0);
  assert.equal(canRedoHistory(undone.history), true);

  // Making a new edit after undo must clear redo future
  history = pushHistorySnapshot(undone.history, c0, c2);
  assert.equal(canRedoHistory(history), false);
  assert.equal(history.future.length, 0);
  assert.equal(history.past.length, 1);
});

test('pushHistorySnapshot ignores no-op mutations where reference did not change', () => {
  const c0 = makeComp('same');
  let history = createHistoryState();
  history = pushHistorySnapshot(history, c0, c0);
  assert.equal(history.past.length, 0);
});

test('consecutive undo and redo steps restore exact timeline states in order', () => {
  const c0 = makeComp('step0', 4);
  const c1 = makeComp('step1', 5);
  const c2 = makeComp('step2', 6);
  const c3 = makeComp('step3', 7);

  let history = createHistoryState();
  history = pushHistorySnapshot(history, c0, c1);
  history = pushHistorySnapshot(history, c1, c2);
  history = pushHistorySnapshot(history, c2, c3);

  let current = c3;
  const u1 = applyUndoStep(history, current);
  assert.ok(u1);
  assert.equal(u1.composition, c2);
  history = u1.history;
  current = u1.composition;

  const u2 = applyUndoStep(history, current);
  assert.ok(u2);
  assert.equal(u2.composition, c1);
  history = u2.history;
  current = u2.composition;

  const u3 = applyUndoStep(history, current);
  assert.ok(u3);
  assert.equal(u3.composition, c0);
  history = u3.history;
  current = u3.composition;

  assert.equal(applyUndoStep(history, current), null);

  const r1 = applyRedoStep(history, current);
  assert.ok(r1);
  assert.equal(r1.composition, c1);
  history = r1.history;
  current = r1.composition;

  const r2 = applyRedoStep(history, current);
  assert.ok(r2);
  assert.equal(r2.composition, c2);
  history = r2.history;
  current = r2.composition;

  const r3 = applyRedoStep(history, current);
  assert.ok(r3);
  assert.equal(r3.composition, c3);
  assert.equal(applyRedoStep(r3.history, r3.composition), null);
});

test('commitGestureSnapshot batches continuous slider or drag edits into one undo entry', () => {
  const beforeDrag = makeComp('before', 5);
  const afterDrag = makeComp('after', 9);

  let history = createHistoryState();
  // No-op when baseline equals current
  history = commitGestureSnapshot(history, beforeDrag, beforeDrag);
  assert.equal(history.past.length, 0);

  // Commits pre-drag baseline once at gesture end
  history = commitGestureSnapshot(history, beforeDrag, afterDrag);
  assert.equal(history.past.length, 1);
  assert.equal(history.past[0], beforeDrag);

  const undone = applyUndoStep(history, afterDrag);
  assert.ok(undone);
  assert.equal(undone.composition, beforeDrag);

  const redone = applyRedoStep(undone.history, undone.composition);
  assert.ok(redone);
  assert.equal(redone.composition, afterDrag);
});

test('history enforces maxHistory cap cleanly', () => {
  let history = createHistoryState();
  let prev = makeComp('c0');
  for (let i = 1; i <= 10; i++) {
    const next = makeComp(`c${i}`);
    history = pushHistorySnapshot(history, prev, next, 3);
    prev = next;
  }
  assert.equal(history.past.length, 3);
  assert.equal(history.past[0].name, 'c7');
  assert.equal(history.past[2].name, 'c9');
});
