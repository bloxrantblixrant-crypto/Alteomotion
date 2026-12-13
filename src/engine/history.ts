import type { Composition } from '../types/editor';

export const DEFAULT_MAX_HISTORY = 40;

export interface HistoryState {
  past: Composition[];
  future: Composition[];
}

export function createHistoryState(): HistoryState {
  return {
    past: [],
    future: [],
  };
}

export function canUndoHistory(history: HistoryState): boolean {
  return history.past.length > 0;
}

export function canRedoHistory(history: HistoryState): boolean {
  return history.future.length > 0;
}

export function pushHistorySnapshot(
  history: HistoryState,
  previousComposition: Composition,
  nextComposition?: Composition,
  maxHistory: number = DEFAULT_MAX_HISTORY
): HistoryState {
  if (nextComposition !== undefined && nextComposition === previousComposition) {
    return history;
  }
  const limit = Math.max(1, maxHistory);
  const nextPast =
    history.past.length >= limit
      ? [...history.past.slice(-(limit - 1)), previousComposition]
      : [...history.past, previousComposition];
  return {
    past: nextPast,
    future: [],
  };
}

export function commitGestureSnapshot(
  history: HistoryState,
  baselineComposition: Composition | null | undefined,
  currentComposition: Composition,
  maxHistory: number = DEFAULT_MAX_HISTORY
): HistoryState {
  if (!baselineComposition || baselineComposition === currentComposition) {
    return history;
  }
  return pushHistorySnapshot(history, baselineComposition, currentComposition, maxHistory);
}

export function applyUndoStep(
  history: HistoryState,
  currentComposition: Composition,
  maxHistory: number = DEFAULT_MAX_HISTORY
): { history: HistoryState; composition: Composition } | null {
  if (history.past.length === 0) return null;
  const previousComposition = history.past[history.past.length - 1];
  const limit = Math.max(1, maxHistory);
  const nextFuture =
    history.future.length >= limit
      ? [...history.future.slice(-(limit - 1)), currentComposition]
      : [...history.future, currentComposition];

  return {
    composition: previousComposition,
    history: {
      past: history.past.slice(0, -1),
      future: nextFuture,
    },
  };
}

export function applyRedoStep(
  history: HistoryState,
  currentComposition: Composition,
  maxHistory: number = DEFAULT_MAX_HISTORY
): { history: HistoryState; composition: Composition } | null {
  if (history.future.length === 0) return null;
  const nextComposition = history.future[history.future.length - 1];
  const limit = Math.max(1, maxHistory);
  const nextPast =
    history.past.length >= limit
      ? [...history.past.slice(-(limit - 1)), currentComposition]
      : [...history.past, currentComposition];

  return {
    composition: nextComposition,
    history: {
      past: nextPast,
      future: history.future.slice(0, -1),
    },
  };
}
