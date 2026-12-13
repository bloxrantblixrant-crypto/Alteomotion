import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  BoxSelect,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  EyeOff,
  Film,
  Flag,
  FolderKanban,
  GripVertical,
  Library,
  Lock,
  Magnet,
  Maximize2,
  Music2,
  Plus,
  Redo2,
  Scissors,
  ScissorsLineDashed,
  Spline,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  Composition,
  Layer,
  LayerType,
  MediaItem,
} from '../types/editor';
import {
  applySnapToTargets,
  formatTimecode,
  generateRulerTicks,
} from '../engine/timecode';
import { KeyframeDiamondIcon, StopwatchIcon } from './Icons';
import {
  doesLayerHaveMisalignedKeyframes,
  evaluateAnimatedProperty,
  keyframeRefId,
  parseKeyframeRefId,
  selectIdsInMarqueeBox,
  sortKeyframes,
  type KeyframeRef,
} from '../engine/keyframes';
import { wouldCreateParentCycle } from '../engine/timeline';

interface TimelinePanelProps {
  composition: Composition;
  playhead: number;
  selectedLayerId: string | null;
  mediaMap: Map<string, MediaItem>;
  snapToPlayhead: boolean;
  accentColorHex: string;
  heightPx: number;
  onResizeHeight: (nextHeight: number) => void;
  onSelectLayer: (layerId: string) => void;
  onSeek: (time: number) => void;
  onToggleSnap: () => void;
  onAddLayer: (type: LayerType) => void;
  onOpenMediaBin: () => void;
  onOpenLibrary?: () => void;
  onImportClip: () => void;
  onImportAudio: () => void;
  onSplitLayer: (layerId: string) => void;
  onCutLayerEnd: (layerId: string) => void;
  onDuplicateLayer: (layerId: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onReorderLayer: (layerId: string, dir: 'up' | 'down') => void;
  onMoveLayerToIndex: (layerId: string, targetIndex: number) => void;
  onGroupPrecomp: (layerId: string) => void;
  onUpdateLayer: (layerId: string, patch: Partial<Layer>) => void;
  onMoveClip: (layerId: string, deltaSec: number) => void;
  onTrimClip: (layerId: string, edge: 'in' | 'out', newTime: number) => void;
  onSetClipBounds?: (layerId: string, inPoint: number, outPoint: number, startTime: number) => void;
  onCommitClipEdit?: () => void;
  onMarkBeat: () => void;
  onDeleteBeatMarker: (markerId: string) => void;
  onToggleStopwatch: (layerId: string, propKey: string) => void;
  onOpenGraphSegment?: (layerId: string, propKey: string, keyframeId: string) => void;
  onMoveSelectedKeyframes?: (
    refs: KeyframeRef[],
    baseTimes: Record<string, number>,
    deltaSec: number,
    recordHistory: boolean
  ) => void;
  onDeleteSelectedKeyframes?: (refs: KeyframeRef[]) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onFitKeyframesToClip?: (layerId: string, scope?: 'all' | 'timeRemap' | 'effects') => void;
}

const EXPANDABLE_PROPS = [
  { key: 'posX', label: 'Pos X' },
  { key: 'posY', label: 'Pos Y' },
  { key: 'scaleX', label: 'Scale X' },
  { key: 'rotation', label: 'Rotation' },
  { key: 'opacity', label: 'Opacity' },
  { key: 'timeRemap', label: 'Time Remap' },
  { key: 'speed', label: 'Speed' },
];

const EXPANDABLE_3D_PROPS = [
  { key: 'posZ', label: 'Pos Z' },
  { key: 'rotateX', label: 'Rotate X' },
  { key: 'rotateY', label: 'Rotate Y' },
];

const EXPANDABLE_BASE_KEYS = new Set([
  ...EXPANDABLE_PROPS.map((p) => p.key),
  ...EXPANDABLE_3D_PROPS.map((p) => p.key),
]);

function getExpandedPropRows(layer: Layer): { key: string; label: string }[] {
  const rows = [...EXPANDABLE_PROPS];
  if (layer.is3D) {
    rows.splice(2, 0, EXPANDABLE_3D_PROPS[0]);
    rows.splice(5, 0, EXPANDABLE_3D_PROPS[1], EXPANDABLE_3D_PROPS[2]);
  }
  for (const [key, prop] of Object.entries(layer.properties)) {
    if (EXPANDABLE_BASE_KEYS.has(key)) continue;
    if (!prop || prop.keyframes.length === 0) continue;
    let label = key;
    if (key.startsWith('effect:')) {
      const [, fxId, paramKey] = key.split(':');
      const fx = layer.effects.find((e) => e.id === fxId);
      label = fx ? `${fx.name.split(' ')[0]}:${paramKey}` : paramKey;
    } else if (key.startsWith('mask:')) {
      const [, , field] = key.split(':');
      label = `Mask ${field}`;
    } else {
      label = key.charAt(0).toUpperCase() + key.slice(1);
    }
    rows.push({ key, label });
  }
  return rows;
}

export const TimelinePanel: React.FC<TimelinePanelProps> = React.memo(({
  composition,
  playhead,
  selectedLayerId,
  mediaMap,
  snapToPlayhead,
  accentColorHex,
  heightPx,
  onResizeHeight,
  onSelectLayer,
  onSeek,
  onToggleSnap,
  onAddLayer,
  onOpenMediaBin,
  onOpenLibrary,
  onImportClip,
  onImportAudio,
  onSplitLayer,
  onCutLayerEnd,
  onDuplicateLayer,
  onDeleteLayer,
  onReorderLayer,
  onMoveLayerToIndex,
  onGroupPrecomp,
  onUpdateLayer,
  onMoveClip,
  onTrimClip,
  onSetClipBounds,
  onCommitClipEdit,
  onMarkBeat,
  onDeleteBeatMarker,
  onToggleStopwatch,
  onOpenGraphSegment,
  onMoveSelectedKeyframes,
  onDeleteSelectedKeyframes,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onFitKeyframesToClip,
}) => {
  const [pixelsPerSec, setPixelsPerSec] = useState(72);
  const [showAddMenu, setShowAddMenu] = useState(false);
  const [expandedLayers, setExpandedLayers] = useState<Record<string, boolean>>({});
  const [editingLayerId, setEditingLayerId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [dropTarget, setDropTarget] = useState<{
    draggedLayerId: string;
    targetIndex: number;
    trackIndicatorTopPx: number;
    headerIndicatorTopPx: number;
  } | null>(null);
  const [activeSnapTime, setActiveSnapTime] = useState<number | null>(null);
  const [selectedKfKeys, setSelectedKfKeys] = useState<string[]>([]);
  const [marqueeMode, setMarqueeMode] = useState(false);
  const [timelineMarqueeBox, setTimelineMarqueeBox] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);

  const selectedKfSet = useMemo(() => new Set(selectedKfKeys), [selectedKfKeys]);

  const checkSnapWithGuide = (candidateTime: number): number => {
    if (!snapToPlayhead || snapTargets.length === 0) {
      setActiveSnapTime(null);
      return candidateTime;
    }
    const thresholdSec = 10 / Math.max(10, pixelsPerSec);
    let best = candidateTime;
    let bestDist = thresholdSec;
    let snapped = false;
    for (const t of snapTargets) {
      const d = Math.abs(candidateTime - t);
      if (d <= bestDist) {
        bestDist = d;
        best = t;
        snapped = true;
      }
    }
    setActiveSnapTime(snapped ? best : null);
    return best;
  };

  const checkMoveSnapWithGuide = (rawIn: number, length: number): number => {
    if (!snapToPlayhead || snapTargets.length === 0) {
      setActiveSnapTime(null);
      return Math.max(0, rawIn);
    }
    const thresholdSec = 10 / Math.max(10, pixelsPerSec);
    let bestIn = Math.max(0, rawIn);
    let bestDist = thresholdSec;
    let guideTime: number | null = null;

    // 1. Check left edge snapping
    for (const t of snapTargets) {
      const d = Math.abs(rawIn - t);
      if (d <= bestDist) {
        bestDist = d;
        bestIn = Math.max(0, t);
        guideTime = t;
      }
    }

    // 2. Check right edge snapping
    const rawOut = rawIn + length;
    for (const t of snapTargets) {
      const d = Math.abs(rawOut - t);
      if (d < bestDist) {
        bestDist = d;
        bestIn = Math.max(0, t - length);
        guideTime = t;
      }
    }

    setActiveSnapTime(guideTime);
    return bestIn;
  };

  const trackScrollRef = useRef<HTMLDivElement | null>(null);
  const trackRowsContainerRef = useRef<HTMLDivElement | null>(null);
  const headerRowsContainerRef = useRef<HTMLDivElement | null>(null);
  const trackRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const headerRowRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const keyframeElRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const scrubRef = useRef(false);
  const playheadDragRef = useRef(false);
  const marqueeDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    additive: boolean;
    prevKeys: string[];
    moved: boolean;
    layerIdFallback?: string;
  } | null>(null);
  const keyframeDragRef = useRef<{
    primaryBaseTime: number;
    activeRefs: KeyframeRef[];
    baseTimes: Record<string, number>;
    startX: number;
    moved: boolean;
    recordedUndo: boolean;
  } | null>(null);
  const clipDragRef = useRef<{
    layerId: string;
    mode: 'move' | 'in' | 'out' | 'reorder';
    fromHeader: boolean;
    startX: number;
    startY: number;
    origIn: number;
    origOut: number;
    origStart: number;
    lastIn: number;
    origIndex: number;
    targetIndex: number;
  } | null>(null);

  const maxLayerOut = useMemo(
    () => Math.max(composition.duration, ...composition.layers.map((l) => l.outPoint)),
    [composition.duration, composition.layers]
  );

  const workspaceDuration = useMemo(
    () => Math.max(maxLayerOut + 10, maxLayerOut * 1.3, 16),
    [maxLayerOut]
  );

  const ticks = useMemo(
    () => generateRulerTicks(workspaceDuration, composition.fps, pixelsPerSec),
    [workspaceDuration, composition.fps, pixelsPerSec]
  );

  const trackWidth = Math.max(720, Math.ceil(workspaceDuration * pixelsPerSec) + 160);

  const timeFromClientX = (clientX: number): number => {
    const el = trackScrollRef.current;
    if (!el) return playhead;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, Math.min(workspaceDuration, x / pixelsPerSec));
  };

  const handleFitTimelineZoom = () => {
    const container = trackScrollRef.current;
    if (!container) return;
    const availWidth = Math.max(300, container.clientWidth - 80);
    const targetDur = Math.max(0.5, composition.duration);
    const calculated = Math.max(25, Math.min(220, Math.floor(availWidth / targetDur)));
    setPixelsPerSec(calculated);
    container.scrollTo({ left: 0, behavior: 'smooth' });
  };

  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    scrubRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(timeFromClientX(e.clientX));
  };

  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!scrubRef.current) return;
    onSeek(timeFromClientX(e.clientX));
  };

  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scrubRef.current) {
      scrubRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handlePlayheadPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    playheadDragRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    onSeek(timeFromClientX(e.clientX));
  };

  const handlePlayheadPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!playheadDragRef.current) return;
    e.stopPropagation();
    onSeek(timeFromClientX(e.clientX));
  };

  const handlePlayheadPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (playheadDragRef.current) {
      e.stopPropagation();
      playheadDragRef.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const beatMarkers = composition.beatMarkers || [];
  const snapTargets = useMemo(
    () => [
      0,
      playhead,
      composition.duration,
      ...beatMarkers.map((b) => b.time),
      ...composition.layers.flatMap((l) => [l.inPoint, l.outPoint]),
    ],
    [playhead, composition.duration, beatMarkers, composition.layers]
  );

  const computeVerticalDrop = (
    clientY: number,
    origIndex: number,
    fromHeader: boolean
  ): {
    targetIndex: number;
    trackIndicatorTopPx: number;
    headerIndicatorTopPx: number;
  } => {
    const layers = composition.layers;
    const primaryRefs = fromHeader ? headerRowRefs.current : trackRowRefs.current;
    let insertSlot = layers.length;
    for (let i = 0; i < layers.length; i++) {
      const rect = primaryRefs.get(layers[i].id)?.getBoundingClientRect();
      if (!rect) continue;
      if (clientY < (rect.top + rect.bottom) / 2) {
        insertSlot = i;
        break;
      }
    }
    const rawTarget = insertSlot > origIndex ? insertSlot - 1 : insertSlot;
    const targetIndex = Math.max(0, Math.min(layers.length - 1, rawTarget));

    const trackContRect = trackRowsContainerRef.current?.getBoundingClientRect();
    const headerContRect = headerRowsContainerRef.current?.getBoundingClientRect();

    let trackIndicatorTopPx = 0;
    if (trackContRect) {
      if (insertSlot < layers.length) {
        const r = trackRowRefs.current.get(layers[insertSlot].id)?.getBoundingClientRect();
        trackIndicatorTopPx = r ? r.top - trackContRect.top : 0;
      } else if (layers.length > 0) {
        const r = trackRowRefs.current.get(layers[layers.length - 1].id)?.getBoundingClientRect();
        trackIndicatorTopPx = r ? r.bottom - trackContRect.top : 0;
      }
    }

    let headerIndicatorTopPx = 0;
    if (headerContRect) {
      if (insertSlot < layers.length) {
        const r = headerRowRefs.current.get(layers[insertSlot].id)?.getBoundingClientRect();
        headerIndicatorTopPx = r ? r.top - headerContRect.top : 0;
      } else if (layers.length > 0) {
        const r = headerRowRefs.current.get(layers[layers.length - 1].id)?.getBoundingClientRect();
        headerIndicatorTopPx = r ? r.bottom - headerContRect.top : 0;
      }
    }

    return {
      targetIndex,
      trackIndicatorTopPx: Math.max(0, trackIndicatorTopPx),
      headerIndicatorTopPx: Math.max(0, headerIndicatorTopPx),
    };
  };

  const startClipDrag = (
    e: React.PointerEvent<HTMLElement>,
    layerId: string,
    mode: 'move' | 'in' | 'out' | 'reorder',
    fromHeader: boolean,
    origIn: number,
    origOut: number,
    origStart: number,
    origIndex: number
  ) => {
    e.stopPropagation();
    onSelectLayer(layerId);
    const layer = composition.layers.find((l) => l.id === layerId);
    if (layer?.locked && mode !== 'reorder') return;

    onBeginHistoryGesture?.();

    clipDragRef.current = {
      layerId,
      mode,
      fromHeader,
      startX: e.clientX,
      startY: e.clientY,
      origIn,
      origOut,
      origStart,
      lastIn: origIn,
      origIndex,
      targetIndex: origIndex,
    };

    const onMove = (ev: PointerEvent) => {
      const drag = clipDragRef.current;
      if (!drag) return;
      ev.stopPropagation();

      // Horizontal auto-scroll when dragging near viewport edges
      if (trackScrollRef.current) {
        const sRect = trackScrollRef.current.getBoundingClientRect();
        if (ev.clientX > sRect.right - 60) {
          trackScrollRef.current.scrollLeft += 15;
        } else if (ev.clientX < sRect.left + 60 && trackScrollRef.current.scrollLeft > 0) {
          trackScrollRef.current.scrollLeft -= 15;
        }
      }

      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      const dt = dx / pixelsPerSec;

      if (drag.mode === 'reorder') {
        const nextDrop = computeVerticalDrop(ev.clientY, drag.origIndex, drag.fromHeader);
        drag.targetIndex = nextDrop.targetIndex;
        setDropTarget({ draggedLayerId: drag.layerId, ...nextDrop });
        return;
      }

      if (drag.mode === 'move') {
        // 1. Horizontal movement (left / right) - unconstrained to the right so clips & duplicates can be placed anywhere
        const length = Math.max(0.1, drag.origOut - drag.origIn);
        const rawIn = Math.max(0, drag.origIn + dt);
        const snappedIn = checkMoveSnapWithGuide(rawIn, length);
        const nextOut = Number((snappedIn + length).toFixed(4));
        const totalDelta = snappedIn - drag.origIn;
        if (onSetClipBounds) {
          onSetClipBounds(drag.layerId, snappedIn, nextOut, drag.origStart + totalDelta);
        } else {
          const stepDelta = snappedIn - drag.lastIn;
          drag.lastIn = snappedIn;
          onMoveClip(drag.layerId, stepDelta);
        }

        // 2. Vertical reordering movement (up / down) simultaneously
        const nextDrop = computeVerticalDrop(ev.clientY, drag.origIndex, false);
        drag.targetIndex = nextDrop.targetIndex;
        setDropTarget({ draggedLayerId: drag.layerId, ...nextDrop });
      } else if (drag.mode === 'in') {
        const rawIn = drag.origIn + dt;
        const snapped = checkSnapWithGuide(rawIn);
        const clamped = Math.max(0, Math.min(drag.origOut - 0.1, snapped));
        if (onSetClipBounds) {
          onSetClipBounds(drag.layerId, clamped, drag.origOut, drag.origStart);
        } else {
          onTrimClip(drag.layerId, 'in', clamped);
        }
      } else if (drag.mode === 'out') {
        const rawOut = drag.origOut + dt;
        const snapped = checkSnapWithGuide(rawOut);
        const clamped = Math.max(drag.origIn + 0.1, snapped);
        if (onSetClipBounds) {
          onSetClipBounds(drag.layerId, drag.origIn, clamped, drag.origStart);
        } else {
          onTrimClip(drag.layerId, 'out', clamped);
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);

      const drag = clipDragRef.current;
      setActiveSnapTime(null);
      if (drag) {
        const targetIndex = drag.targetIndex;
        const origIndex = drag.origIndex;
        const layerId = drag.layerId;
        clipDragRef.current = null;
        setDropTarget(null);

        if (targetIndex !== origIndex) {
          onMoveLayerToIndex(layerId, targetIndex);
        }
        if (drag.mode === 'move' || drag.mode === 'out' || drag.mode === 'in') {
          if (onCommitClipEdit) {
            onCommitClipEdit();
          } else {
            onCommitHistoryGesture?.();
          }
        } else {
          onCommitHistoryGesture?.();
        }
      } else {
        onCommitHistoryGesture?.();
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const startY = e.clientY;
    const startH = heightPx;
    const onMove = (ev: PointerEvent) => {
      const delta = startY - ev.clientY;
      onResizeHeight(Math.max(150, Math.min(460, startH + delta)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const lookupBaseTime = (ref: KeyframeRef): number | null => {
    const lyr = composition.layers.find((l) => l.id === ref.layerId);
    const prop = lyr?.properties[ref.propKey];
    const kf = prop?.keyframes.find((k) => k.id === ref.keyframeId);
    return kf ? kf.time : null;
  };

  const beginMarqueeCandidate = (
    e: React.PointerEvent<HTMLElement>,
    layerIdFallback?: string
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const cont = trackRowsContainerRef.current;
    if (!cont) return;
    const rect = cont.getBoundingClientRect();
    const startX = e.clientX - rect.left;
    const startY = e.clientY - rect.top;

    marqueeDragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX,
      startY,
      additive: e.shiftKey,
      prevKeys: selectedKfKeys,
      moved: false,
      layerIdFallback,
    };

    const onMove = (ev: PointerEvent) => {
      const m = marqueeDragRef.current;
      const contEl = trackRowsContainerRef.current;
      if (!m || !contEl) return;

      if (trackScrollRef.current) {
        const sRect = trackScrollRef.current.getBoundingClientRect();
        if (ev.clientX > sRect.right - 48) {
          trackScrollRef.current.scrollLeft += 14;
        } else if (ev.clientX < sRect.left + 48 && trackScrollRef.current.scrollLeft > 0) {
          trackScrollRef.current.scrollLeft -= 14;
        }
      }

      if (!m.moved && Math.hypot(ev.clientX - m.startClientX, ev.clientY - m.startClientY) < 4) {
        return;
      }
      m.moved = true;

      const cRect = contEl.getBoundingClientRect();
      const curX = ev.clientX - cRect.left;
      const curY = ev.clientY - cRect.top;
      const box = { x1: m.startX, y1: m.startY, x2: curX, y2: curY };
      setTimelineMarqueeBox(box);

      const items: Array<{ id: string; x: number; y: number }> = [];
      keyframeElRefs.current.forEach((btn, rk) => {
        if (!btn.isConnected) return;
        const r = btn.getBoundingClientRect();
        items.push({
          id: rk,
          x: r.left + r.width / 2 - cRect.left,
          y: r.top + r.height / 2 - cRect.top,
        });
      });

      const hits = selectIdsInMarqueeBox(items, box, 6);
      if (m.additive) {
        setSelectedKfKeys(Array.from(new Set([...m.prevKeys, ...hits])));
      } else {
        setSelectedKfKeys(hits);
      }
    };

    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const m = marqueeDragRef.current;
      marqueeDragRef.current = null;
      setTimelineMarqueeBox(null);
      if (m && !m.moved) {
        if (!m.additive) {
          setSelectedKfKeys([]);
        }
        if (m.layerIdFallback) {
          onSelectLayer(m.layerIdFallback);
          onSeek(timeFromClientX(ev.clientX));
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const startKeyframeDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    ref: KeyframeRef,
    kfTime: number
  ) => {
    e.stopPropagation();
    const rk = keyframeRefId(ref);

    if (e.shiftKey) {
      setSelectedKfKeys((prev) =>
        prev.includes(rk) ? prev.filter((item) => item !== rk) : [...prev, rk]
      );
      return;
    }

    const nextKeys = selectedKfSet.has(rk) ? selectedKfKeys : [rk];
    if (!selectedKfSet.has(rk)) {
      setSelectedKfKeys(nextKeys);
    }

    const activeRefs: KeyframeRef[] = [];
    const baseTimes: Record<string, number> = {};
    for (const k of nextKeys) {
      const parsed = parseKeyframeRefId(k);
      if (!parsed) continue;
      const t = lookupBaseTime(parsed);
      if (t !== null) {
        activeRefs.push(parsed);
        baseTimes[k] = t;
      }
    }
    if (!baseTimes[rk]) {
      activeRefs.push(ref);
      baseTimes[rk] = kfTime;
    }

    keyframeDragRef.current = {
      primaryBaseTime: baseTimes[rk] ?? kfTime,
      activeRefs,
      baseTimes,
      startX: e.clientX,
      moved: false,
      recordedUndo: false,
    };

    const onMove = (ev: PointerEvent) => {
      const drag = keyframeDragRef.current;
      if (!drag) return;
      ev.stopPropagation();

      if (trackScrollRef.current) {
        const sRect = trackScrollRef.current.getBoundingClientRect();
        if (ev.clientX > sRect.right - 48) {
          trackScrollRef.current.scrollLeft += 14;
        } else if (ev.clientX < sRect.left + 48 && trackScrollRef.current.scrollLeft > 0) {
          trackScrollRef.current.scrollLeft -= 14;
        }
      }

      const dx = ev.clientX - drag.startX;
      if (!drag.moved && Math.abs(dx) < 3) return;
      drag.moved = true;

      const rawDeltaSec = dx / pixelsPerSec;
      const candidatePrimary = Math.max(0, drag.primaryBaseTime + rawDeltaSec);
      const snappedPrimary = checkSnapWithGuide(candidatePrimary);
      const snappedDeltaSec = snappedPrimary - drag.primaryBaseTime;

      onMoveSelectedKeyframes?.(
        drag.activeRefs,
        drag.baseTimes,
        snappedDeltaSec,
        !drag.recordedUndo
      );
      drag.recordedUndo = true;
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      const drag = keyframeDragRef.current;
      keyframeDragRef.current = null;
      setActiveSnapTime(null);
      if (drag && !drag.moved) {
        onSelectLayer(ref.layerId);
        onSeek(kfTime);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const toggleExpand = (id: string) => {
    setExpandedLayers((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const selectedLayer = composition.layers.find((l) => l.id === selectedLayerId) || null;
  const selectedLayerMisaligned = useMemo(
    () => doesLayerHaveMisalignedKeyframes(selectedLayer),
    [selectedLayer]
  );

  return (
    <section
      aria-label="Multilayer Timeline"
      style={{ height: `${heightPx}px` }}
      className="flex flex-col bg-[#0e1118] border-t lg:border-t-0 border-white/[0.06] shrink-0 select-none relative"
    >
      {/* Subtle Drag-to-Resize Handle */}
      <div
        onPointerDown={handleResizePointerDown}
        title="Drag to resize timeline"
        className="h-1.5 w-full cursor-ns-resize bg-transparent hover:bg-white/[0.04] flex items-center justify-center shrink-0 transition-colors"
      >
        <div className="w-10 h-0.5 rounded-full bg-white/15" />
      </div>

      {/* Timeline Action Toolbar */}
      <div className="h-10 px-3 border-b border-white/[0.06] bg-[#0e1118] flex items-center justify-between gap-2 shrink-0 overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-0.5 shrink-0">
          <div className="relative mr-1">
            <button
              type="button"
              onClick={() => setShowAddMenu((v) => !v)}
              style={{ backgroundColor: accentColorHex }}
              className="h-7 px-3 rounded-md text-[11.5px] font-medium text-black inline-flex items-center gap-1 whitespace-nowrap hover:brightness-110 transition-all active:scale-95"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Layer
            </button>
            {showAddMenu && (
              <div className="fixed left-3 bottom-56 sm:bottom-52 z-50 w-52 rounded-xl border border-white/[0.08] bg-[#0e1118]/95 backdrop-blur-md shadow-2xl p-1.5 text-xs">
                {(
                  [
                    ['text', 'Text Layer'],
                    ['shape', 'Shape Layer'],
                    ['solid', 'Solid Layer'],
                    ['adjustment', 'Adjustment Layer'],
                    ['null', 'Null Object'],
                    ['precomp', 'Pre-comp Layer'],
                  ] as [LayerType, string][]
                ).map(([type, label]) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => {
                      onAddLayer(type);
                      setShowAddMenu(false);
                    }}
                    className="w-full px-3 py-2 rounded-md text-left text-slate-200 hover:bg-white/[0.07] transition-colors"
                  >
                    {label}
                  </button>
                ))}
                <div className="border-t border-white/[0.06] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setShowAddMenu(false);
                    onOpenMediaBin();
                  }}
                  className="w-full px-3 py-2 rounded-md text-left font-medium text-cyan-300 hover:bg-white/[0.07] transition-colors"
                >
                  Import Video / Image / Audio
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="timeline-import-clip-btn"
            onClick={onImportClip}
            title="Import video, photo, or audio clip directly to timeline"
            aria-label="Import video or photo clip"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-cyan-300 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            <Film className="w-3.5 h-3.5" />
            <span>Clip</span>
          </button>

          <button
            type="button"
            data-testid="timeline-import-audio-btn"
            onClick={onImportAudio}
            title="Import audio track directly"
            aria-label="Import audio track"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-emerald-300 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            <Music2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Audio</span>
          </button>

          {onOpenLibrary && (
            <button
              type="button"
              data-testid="timeline-library-btn"
              onClick={onOpenLibrary}
              title="Open Community Library (assets, effects, FFX, videos, green screens, sounds)"
              aria-label="Library"
              className="h-7 px-2 rounded-md hover:bg-cyan-500/12 text-[11.5px] font-medium text-cyan-200 inline-flex items-center gap-1 whitespace-nowrap transition-colors active:scale-95"
            >
              <Library className="w-3.5 h-3.5 text-cyan-400" />
              <span>Library</span>
            </button>
          )}

          <span className="w-px h-3.5 bg-white/[0.07] mx-1 shrink-0" />

          {onUndo && (
            <button
              type="button"
              disabled={!canUndo}
              onClick={onUndo}
              title="Undo (Ctrl+Z)"
              aria-label="Undo"
              className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-30 transition-colors"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          )}

          {onRedo && (
            <button
              type="button"
              disabled={!canRedo}
              onClick={onRedo}
              title="Redo (Ctrl+Shift+Z)"
              aria-label="Redo"
              className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-30 transition-colors"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          )}

          <span className="w-px h-3.5 bg-white/[0.07] mx-1 shrink-0" />

          <button
            type="button"
            onClick={onMarkBeat}
            title="Mark beat at playhead (M)"
            aria-label="Mark beat at playhead"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-amber-300 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
          >
            <Flag className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Beat</span>
          </button>

          <button
            type="button"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onSplitLayer(selectedLayer.id)}
            title="Split clip at playhead"
            aria-label="Split clip at playhead"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-slate-200 inline-flex items-center gap-1 disabled:opacity-35 whitespace-nowrap transition-colors"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Split</span>
          </button>

          <button
            type="button"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onCutLayerEnd(selectedLayer.id)}
            title="Cut clip end at playhead & end edit here"
            aria-label="Cut clip end at playhead"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-cyan-200 inline-flex items-center gap-1 disabled:opacity-35 whitespace-nowrap transition-colors"
          >
            <ScissorsLineDashed className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cut End</span>
          </button>

          <button
            type="button"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onDuplicateLayer(selectedLayer.id)}
            title="Duplicate layer"
            aria-label="Duplicate selected layer"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-35 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onGroupPrecomp(selectedLayer.id)}
            title="Pre-compose / Group layer"
            aria-label="Group into precomp"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-35 transition-colors"
          >
            <FolderKanban className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={!selectedLayer}
            onClick={() => selectedLayer && onDeleteLayer(selectedLayer.id)}
            title="Delete layer"
            aria-label="Delete selected layer"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-red-500/15 text-red-400 disabled:opacity-35 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {selectedLayer && selectedLayerMisaligned.misaligned && onFitKeyframesToClip && (
            <button
              type="button"
              onClick={() => onFitKeyframesToClip(selectedLayer.id, 'all')}
              title={`Fit keyframes (Time Remap & effects) to clip duration (${selectedLayerMisaligned.clipDur.toFixed(2)}s)`}
              aria-label="Fit keyframes to clip"
              className="h-7 px-2.5 ml-1 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-[11px] inline-flex items-center gap-1.5 active:scale-95 transition-all"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Fit to Clip</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {selectedKfKeys.length > 0 && (
            <div className="flex items-center gap-1 px-2 h-7 rounded-md bg-amber-500/12 text-[11px] text-amber-200">
              <span className="font-mono-tabular font-medium">
                {selectedKfKeys.length} key{selectedKfKeys.length === 1 ? '' : 's'}
              </span>
              {onDeleteSelectedKeyframes && (
                <button
                  type="button"
                  onClick={() => {
                    const refs = selectedKfKeys
                      .map((k) => parseKeyframeRefId(k))
                      .filter((r): r is KeyframeRef => r !== null);
                    if (refs.length > 0) {
                      onDeleteSelectedKeyframes(refs);
                    }
                    setSelectedKfKeys([]);
                  }}
                  title="Delete selected keyframes"
                  aria-label="Delete selected keyframes"
                  className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-red-500/25 text-red-300"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedKfKeys([])}
                title="Clear keyframe selection"
                aria-label="Clear keyframe selection"
                className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-white/10 text-slate-300"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            data-testid="timeline-box-select-btn"
            onClick={() => setMarqueeMode((v) => !v)}
            aria-label="Box select keyframes"
            aria-pressed={marqueeMode}
            title="Box select keyframes (or drag across tracks)"
            className={`h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors ${
              marqueeMode
                ? 'bg-cyan-500/15 text-cyan-200'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
            }`}
          >
            <BoxSelect className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Box Select</span>
          </button>

          <button
            type="button"
            onClick={onToggleSnap}
            aria-label="Snap to playhead"
            title="Snap to playhead"
            className={`h-7 px-2 rounded-md text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors ${
              snapToPlayhead
                ? 'bg-white/[0.09] text-white'
                : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Snap</span>
          </button>

          <span className="w-px h-3.5 bg-white/[0.07] mx-0.5" />

          <button
            type="button"
            onClick={() => setPixelsPerSec((z) => Math.max(25, z - 15))}
            aria-label="Zoom out timeline"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            aria-label="Timeline zoom"
            min={25}
            max={220}
            value={pixelsPerSec}
            onChange={(e) => setPixelsPerSec(Number(e.target.value))}
            style={
              {
                '--slider-pct': `${Math.max(0, Math.min(100, ((pixelsPerSec - 25) / (220 - 25)) * 100))}%`,
                '--slider-color': accentColorHex,
              } as React.CSSProperties
            }
            className="ae-slider hidden sm:block w-20"
          />
          <button
            type="button"
            onClick={() => setPixelsPerSec((z) => Math.min(220, z + 15))}
            aria-label="Zoom in timeline"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitTimelineZoom}
            title="Fit timeline zoom to composition"
            aria-label="Fit timeline zoom"
            className="h-7 px-2 flex items-center justify-center gap-1 rounded-md hover:bg-white/[0.06] text-[11px] font-medium text-slate-400 hover:text-white transition-colors"
          >
            <Maximize2 className="w-3 h-3" />
            <span className="hidden lg:inline">Fit</span>
          </button>
        </div>
      </div>

      {/* Main Split Body: Left Track Headers + Right Time Grid */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left: Layer Column */}
        <div className="w-[196px] sm:w-72 md:w-80 border-r border-white/[0.06] bg-[#0c0f15] flex flex-col overflow-y-auto overflow-x-hidden shrink-0">
          {/* Ruler Spacer Header */}
          <div className="h-7 px-3 border-b border-white/[0.06] bg-[#0e121a] flex items-center justify-between text-[11px] text-slate-400 font-normal shrink-0 sticky top-0 z-10">
            <span>Layers</span>
            <span className="sm:hidden">Parent</span>
            <span className="hidden sm:inline">Parent / Switches</span>
          </div>

          {/* Layer Rows */}
          <div ref={headerRowsContainerRef} className="divide-y divide-white/[0.05] relative">
            {dropTarget && (
              <div
                style={{ top: `${dropTarget.headerIndicatorTopPx}px`, backgroundColor: accentColorHex }}
                className="absolute inset-x-0 h-0.5 z-40 pointer-events-none"
              />
            )}
              {composition.layers.map((layer, index) => {
              const isSel = layer.id === selectedLayerId;
              const isExpanded = !!expandedLayers[layer.id];
              const isEditing = editingLayerId === layer.id;
              const expandedRows = isExpanded ? getExpandedPropRows(layer) : [];

              return (
                <div
                  key={layer.id}
                  ref={(el) => {
                    if (el) headerRowRefs.current.set(layer.id, el);
                    else headerRowRefs.current.delete(layer.id);
                  }}
                  className={`transition-colors duration-150 ${isSel ? 'bg-white/[0.06]' : 'bg-[#101319] hover:bg-white/[0.025]'} ${
                    dropTarget?.draggedLayerId === layer.id ? 'opacity-65' : ''
                  }`}
                >
                  <div className="h-10 px-1 flex items-center gap-0.5">
                    <button
                      type="button"
                      data-testid={`layer-drag-handle-${layer.id}`}
                      aria-label={`Drag ${layer.name} vertically to reorder`}
                      title="Drag up or down to reorder track"
                      onPointerDown={(e) => startClipDrag(e, layer.id, 'reorder', true, layer.inPoint, layer.outPoint, layer.startTime, index)}
                      className="w-3.5 h-7 flex items-center justify-center text-slate-500 hover:text-cyan-300 cursor-ns-resize touch-none shrink-0"
                    >
                      <GripVertical className="w-3 h-3" />
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleExpand(layer.id)}
                      aria-label={`Expand ${layer.name} keyframes`}
                      className="w-4 h-7 flex items-center justify-center text-slate-400 hover:text-white shrink-0"
                    >
                      {isExpanded ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <span
                      className="w-1 h-4 rounded-xs shrink-0"
                      style={{ backgroundColor: layer.colorTag }}
                    />

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { visible: !layer.visible })}
                      aria-label={`Toggle visibility for ${layer.name}`}
                      className={`w-5 h-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] shrink-0 ${
                        layer.visible ? 'text-slate-200' : 'text-slate-600'
                      }`}
                    >
                      {layer.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { locked: !layer.locked })}
                      aria-label={`Toggle lock for ${layer.name}`}
                      className={`w-5 h-7 hidden md:flex items-center justify-center rounded-md hover:bg-white/[0.06] shrink-0 ${
                        layer.locked ? 'text-amber-400' : 'text-slate-500'
                      }`}
                    >
                      {layer.locked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUpdateLayer(layer.id, { solo: !layer.solo })}
                      aria-label={`Toggle solo for ${layer.name}`}
                      title="Solo layer"
                      className={`w-5 h-5 hidden md:flex items-center justify-center rounded-md text-[10px] font-medium shrink-0 transition-colors ${
                        layer.solo
                          ? 'bg-amber-400/20 text-amber-300'
                          : 'text-slate-500 hover:text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      S
                    </button>

                    <button
                      type="button"
                      data-testid={`layer-3d-toggle-${layer.id}`}
                      onClick={() => onUpdateLayer(layer.id, { is3D: !layer.is3D })}
                      aria-label={`Toggle 3D layer for ${layer.name}`}
                      aria-pressed={!!layer.is3D}
                      title={layer.is3D ? '3D Layer Enabled' : 'Enable 3D Layer (X/Y/Z space)'}
                      className={`w-5 h-5 flex items-center justify-center rounded-md shrink-0 transition-colors ${
                        layer.is3D
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'text-slate-500 hover:text-slate-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      <Box className="w-3 h-3" />
                    </button>

                    {(layer.type === 'video' || layer.type === 'audio') && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLayer(layer.id, {
                            audio: { ...layer.audio, muted: !layer.audio.muted },
                          })
                        }
                        aria-label={`Toggle mute for ${layer.name}`}
                        title={layer.audio.muted ? 'Unmute track audio' : 'Mute track audio'}
                        className={`w-5 h-5 hidden sm:flex items-center justify-center rounded-md shrink-0 transition-colors ${
                          layer.audio.muted
                            ? 'text-red-400 bg-red-500/15'
                            : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
                        }`}
                      >
                        {layer.audio.muted ? (
                          <VolumeX className="w-3 h-3" />
                        ) : (
                          <Volume2 className="w-3 h-3" />
                        )}
                      </button>
                    )}

                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (nameDraft.trim()) {
                            onUpdateLayer(layer.id, { name: nameDraft.trim() });
                          }
                          setEditingLayerId(null);
                        }}
                        className="flex-1 min-w-0"
                      >
                        <input
                          type="text"
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onBlur={() => setEditingLayerId(null)}
                          autoFocus
                          className="w-full h-6 px-2 text-[11.5px] bg-[#0b0e14] border border-cyan-400/60 rounded-md text-white focus:outline-none"
                        />
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectLayer(layer.id)}
                        onDoubleClick={() => {
                          setEditingLayerId(layer.id);
                          setNameDraft(layer.name);
                        }}
                        className="flex-1 min-w-0 text-left text-[11.5px] font-normal truncate text-slate-100 px-1"
                      >
                        {layer.name}
                      </button>
                    )}

                    {/* Parent selector (all screen sizes) & Reorder */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      <select
                        aria-label={`Parent layer for ${layer.name}`}
                        title={
                          layer.parentId
                            ? `Parented to ${composition.layers.find((o) => o.id === layer.parentId)?.name || 'Parent'}`
                            : 'Pick Parent Layer'
                        }
                        value={layer.parentId || ''}
                        onChange={(e) =>
                          onUpdateLayer(layer.id, { parentId: e.target.value || null })
                        }
                        className={`h-6 w-[62px] sm:w-16 text-[10.5px] bg-[#0b0e14] border rounded-md px-1.5 focus:outline-none ${
                          layer.parentId
                            ? 'border-cyan-400/50 text-cyan-300'
                            : 'border-white/[0.06] text-slate-400'
                        }`}
                      >
                        <option value="">None</option>
                        {composition.layers
                          .filter(
                            (other) =>
                              other.id !== layer.id &&
                              !wouldCreateParentCycle(layer.id, other.id, composition.layers)
                          )
                          .map((other) => (
                            <option key={other.id} value={other.id}>
                              {other.name}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={index === 0}
                        onClick={() => onReorderLayer(layer.id, 'up')}
                        aria-label={`Move ${layer.name} up`}
                        className="hidden sm:flex w-5 h-6 items-center justify-center text-slate-400 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={index === composition.layers.length - 1}
                        onClick={() => onReorderLayer(layer.id, 'down')}
                        aria-label={`Move ${layer.name} down`}
                        className="hidden sm:flex w-5 h-6 items-center justify-center text-slate-400 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Expanded Animatable Property Sub-rows */}
                  {isExpanded && (
                    <div className="bg-[#0d0f14] border-t border-[#1d212b]">
                      {expandedRows.map((p) => {
                        const prop = layer.properties[p.key];
                        const hasKfs = (prop?.keyframes.length || 0) > 0;
                        const curVal = evaluateAnimatedProperty(prop, playhead);
                        return (
                          <div
                            key={p.key}
                            className="h-7 pl-6 pr-2 flex items-center justify-between text-[10px] text-slate-400 border-b border-[#161922]"
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <button
                                type="button"
                                onClick={() => onToggleStopwatch(layer.id, p.key)}
                                aria-label={`Toggle ${p.label} keyframe stopwatch on ${layer.name}`}
                                style={{ color: hasKfs ? accentColorHex : undefined }}
                                className="hover:text-white shrink-0"
                              >
                                <StopwatchIcon active={hasKfs} className="w-3 h-3" />
                              </button>
                              <span className="truncate">{p.label}</span>
                            </div>
                            <span className="font-mono-tabular text-slate-300 shrink-0 pl-1">
                              {curVal.toFixed(0)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Scrollable Time Ruler & Clip Bars */}
        <div
          ref={trackScrollRef}
          className="flex-1 overflow-auto bg-[#090b0f] relative"
        >
          <div style={{ width: `${trackWidth}px` }} className="relative min-h-full">
            {/* Time Ruler */}
            <div
              onPointerDown={handleRulerPointerDown}
              onPointerMove={handleRulerPointerMove}
              onPointerUp={handleRulerPointerUp}
              onPointerCancel={handleRulerPointerUp}
              data-testid="timeline-ruler"
              className="h-7 border-b border-white/[0.06] bg-[#131721] sticky top-0 z-20 cursor-ew-resize touch-none"
            >
              {ticks.map((tick) => (
                <div
                  key={tick.time}
                  style={{ left: `${tick.time * pixelsPerSec}px` }}
                  className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                >
                  {tick.major && (
                    <span className="text-[10px] font-mono-tabular text-slate-400 pl-1.5 mb-0.5 whitespace-nowrap">
                      {tick.label}
                    </span>
                  )}
                  <div
                    className={`w-px ${
                      tick.major ? 'h-2.5 bg-slate-500/80' : 'h-1.5 bg-slate-700/70'
                    }`}
                  />
                </div>
              ))}

              {/* Beat Marker Pins on Ruler */}
              {beatMarkers.map((bm) => (
                <button
                  key={bm.id}
                  type="button"
                  data-testid={`beat-marker-${bm.id}`}
                  title={`Beat at ${formatTimecode(bm.time, composition.fps)} (Click to seek, right-click to remove)`}
                  aria-label={`Beat marker at ${bm.time.toFixed(2)}s`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.shiftKey) {
                      onDeleteBeatMarker(bm.id);
                    } else {
                      onSeek(bm.time);
                    }
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onDeleteBeatMarker(bm.id);
                  }}
                  style={{ left: `${bm.time * pixelsPerSec - 6}px` }}
                  className="absolute top-0.5 w-3 h-3 rounded-xs bg-amber-400 border border-black/70 rotate-45 z-30 hover:scale-125 transition-transform"
                />
              ))}
            </div>

            {/* Vertical Dashed Beat Guides across tracks */}
            {beatMarkers.map((bm) => (
              <div
                key={`guide-${bm.id}`}
                style={{ left: `${bm.time * pixelsPerSec}px` }}
                className="absolute top-7 bottom-0 w-px border-l border-dashed border-amber-400/50 pointer-events-none z-10"
              />
            ))}

            {/* Edit End Guide Line & Dimmed Area past composition duration */}
            <div
              data-testid="timeline-edit-end-guide"
              style={{ left: `${composition.duration * pixelsPerSec}px` }}
              className="absolute top-0 bottom-0 w-px border-r border-slate-500/70 pointer-events-none z-20 flex flex-col items-center"
            >
              <div
                title="End of Video (where the edit ends)"
                className="px-1.5 py-0.5 text-[10px] font-mono-tabular font-normal text-slate-400 -translate-x-1/2 pointer-events-none whitespace-nowrap mt-0.5"
              >
                End · {formatTimecode(composition.duration, composition.fps)}
              </div>
            </div>

            {/* Dimmed Workspace Past Edit End */}
            <div
              style={{
                left: `${composition.duration * pixelsPerSec}px`,
                width: `${Math.max(0, trackWidth - composition.duration * pixelsPerSec)}px`,
              }}
              className="absolute top-7 bottom-0 bg-[#080a0f]/45 pointer-events-none z-10 border-l border-slate-700/50"
            />

            {/* Active Snapping Alignment Guide Line */}
            {activeSnapTime !== null && (
              <div
                data-testid="timeline-snap-guide-line"
                style={{ left: `${activeSnapTime * pixelsPerSec}px`, backgroundColor: accentColorHex }}
                className="absolute top-0 bottom-0 w-0.5 z-40 pointer-events-none flex flex-col items-center"
              >
                <div
                  style={{ backgroundColor: accentColorHex }}
                  className="px-2 py-0.5 rounded-md text-[9.5px] font-mono-tabular font-semibold text-black mt-1 shadow-md whitespace-nowrap"
                >
                  Snap · {formatTimecode(activeSnapTime, composition.fps)}
                </div>
              </div>
            )}

            {/* Directly Draggable Playhead Stick & Cap */}
            <div
              data-testid="timeline-playhead"
              role="slider"
              aria-label="Timeline playhead"
              aria-valuemin={0}
              aria-valuemax={composition.duration}
              aria-valuenow={Number(playhead.toFixed(2))}
              onPointerDown={handlePlayheadPointerDown}
              onPointerMove={handlePlayheadPointerMove}
              onPointerUp={handlePlayheadPointerUp}
              onPointerCancel={handlePlayheadPointerUp}
              style={{ left: `${playhead * pixelsPerSec}px` }}
              className="absolute top-0 bottom-0 w-7 -ml-3.5 z-30 pointer-events-auto cursor-ew-resize touch-none flex flex-col items-center group"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 13 13"
                className="shrink-0 mt-0.5 drop-shadow-sm"
                aria-hidden="true"
              >
                <path
                  d="M2 1h9a1 1 0 0 1 1 1v5.2L6.5 12.5 1 7.2V2a1 1 0 0 1 1-1Z"
                  fill={accentColorHex}
                />
              </svg>
              <div
                style={{ backgroundColor: accentColorHex }}
                className="w-[1.5px] flex-1"
              />
            </div>

            {/* Track Bars */}
            <div
              ref={trackRowsContainerRef}
              onPointerDownCapture={(e) => {
                if ((marqueeMode || e.shiftKey) && !(e.target as HTMLElement).closest('[data-kf-btn="true"]')) {
                  e.stopPropagation();
                  beginMarqueeCandidate(e);
                }
              }}
              className={`divide-y divide-white/[0.045] relative ${marqueeMode ? 'cursor-crosshair' : ''}`}
            >
              {timelineMarqueeBox && (
                <div
                  data-testid="timeline-marquee-box"
                  style={{
                    left: `${Math.min(timelineMarqueeBox.x1, timelineMarqueeBox.x2)}px`,
                    top: `${Math.min(timelineMarqueeBox.y1, timelineMarqueeBox.y2)}px`,
                    width: `${Math.abs(timelineMarqueeBox.x2 - timelineMarqueeBox.x1)}px`,
                    height: `${Math.abs(timelineMarqueeBox.y2 - timelineMarqueeBox.y1)}px`,
                    borderColor: accentColorHex,
                    backgroundColor: `${accentColorHex}24`,
                  }}
                  className="absolute border border-dashed rounded-xs z-40 pointer-events-none"
                />
              )}
              {dropTarget && (
                <div
                  data-testid="timeline-vertical-drop-indicator"
                  style={{ top: `${dropTarget.trackIndicatorTopPx}px`, backgroundColor: accentColorHex }}
                  className="absolute inset-x-0 h-0.5 z-40 pointer-events-none"
                />
              )}
              {composition.layers.map((layer, index) => {
                const isSel = layer.id === selectedLayerId;
                const isExpanded = !!expandedLayers[layer.id];
                const leftPx = layer.inPoint * pixelsPerSec;
                const widthPx = Math.max(18, (layer.outPoint - layer.inPoint) * pixelsPerSec);
                const media = layer.mediaId ? mediaMap.get(layer.mediaId) : undefined;
                const allLayerKfs = Object.entries(layer.properties).flatMap(([propKey, p]) =>
                  p.keyframes.map((kf) => ({ propKey, kf }))
                );
                const expandedRows = isExpanded ? getExpandedPropRows(layer) : [];

                return (
                  <div
                    key={layer.id}
                    ref={(el) => {
                      if (el) trackRowRefs.current.set(layer.id, el);
                      else trackRowRefs.current.delete(layer.id);
                    }}
                  >
                    <div
                      onPointerDown={(e) => {
                        beginMarqueeCandidate(e, layer.id);
                      }}
                      className={`h-10 relative touch-none transition-colors ${
                        isSel ? 'bg-white/[0.045]' : 'bg-[#0a0c11]'
                      }`}
                    >
                      {/* Colored Clip Bar */}
                      <div
                        data-testid={`timeline-clip-${layer.id}`}
                        style={{
                          left: `${leftPx}px`,
                          width: `${widthPx}px`,
                          borderColor: isSel ? 'rgba(255,255,255,0.75)' : `${layer.colorTag}66`,
                          backgroundColor: `${layer.colorTag}22`,
                        }}
                        onPointerDown={(e) => startClipDrag(e, layer.id, 'move', false, layer.inPoint, layer.outPoint, layer.startTime, index)}
                        className={`absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden flex items-center cursor-grab active:cursor-grabbing touch-none transition-[border-color,opacity,box-shadow] duration-150 ${
                          dropTarget?.draggedLayerId === layer.id ? 'opacity-75 ring-1 ring-cyan-400' : ''
                        }`}
                      >
                        {/* Left Trim Handle */}
                        <div
                          onPointerDown={(e) => startClipDrag(e, layer.id, 'in', false, layer.inPoint, layer.outPoint, layer.startTime, index)}
                          className="w-3 h-full cursor-ew-resize flex items-center justify-center hover:bg-white/15 shrink-0 touch-none"
                        >
                          <span className="w-0.5 h-3 rounded-full bg-white/50" />
                        </div>

                        {/* Audio Waveform Visualization inside audio/video clips */}
                        {media?.waveform && media.waveform.length > 0 && (
                          <div className="absolute inset-x-3 inset-y-1 flex items-center gap-px pointer-events-none opacity-65">
                            {media.waveform.map((pk, idx) => (
                              <div
                                key={idx}
                                style={{
                                  height: `${Math.round(pk * 100)}%`,
                                  backgroundColor: layer.colorTag,
                                }}
                                className="flex-1 rounded-full"
                              />
                            ))}
                          </div>
                        )}

                        <span className="px-1.5 text-[11px] font-medium text-white truncate relative z-10 pointer-events-none">
                          {layer.name}
                          {layer.type === 'adjustment' && ' (FX Below)'}
                          {layer.parentId &&
                            ` ↳ ${composition.layers.find((o) => o.id === layer.parentId)?.name || 'Parent'}`}
                        </span>

                        {(() => {
                          const mis = doesLayerHaveMisalignedKeyframes(layer);
                          if (!mis.misaligned || !onFitKeyframesToClip) return null;
                          return (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onFitKeyframesToClip(layer.id, 'all');
                              }}
                              title="Keyframes don't fit clip: Click to Fit to Clip"
                              aria-label={`Fit keyframes to clip for ${layer.name}`}
                              className="relative z-20 ml-1 px-1.5 py-0.5 rounded bg-amber-400 hover:bg-amber-300 text-black text-[9.5px] font-medium shrink-0 shadow pointer-events-auto active:scale-95 transition-transform"
                            >
                              Fit to Clip
                            </button>
                          );
                        })()}

                        {/* Right Trim Handle */}
                        <div
                          onPointerDown={(e) => startClipDrag(e, layer.id, 'out', false, layer.inPoint, layer.outPoint, layer.startTime, index)}
                          className="w-3 h-full ml-auto cursor-ew-resize flex items-center justify-center hover:bg-white/15 shrink-0 touch-none"
                        >
                          <span className="w-0.5 h-3 rounded-full bg-white/50" />
                        </div>
                      </div>

                      {/* Aggregate Keyframe Diamonds on Clip Row */}
                      {!isExpanded &&
                        allLayerKfs.map(({ propKey, kf }) => {
                          const ref: KeyframeRef = { layerId: layer.id, propKey, keyframeId: kf.id };
                          const rk = keyframeRefId(ref);
                          const isKfSel = selectedKfSet.has(rk);
                          return (
                            <button
                              key={rk}
                              ref={(el) => {
                                if (el) keyframeElRefs.current.set(rk, el);
                                else keyframeElRefs.current.delete(rk);
                              }}
                              type="button"
                              data-kf-btn="true"
                              aria-selected={isKfSel}
                              onPointerDown={(e) => startKeyframeDrag(e, ref, kf.time)}
                              aria-label={`${propKey} keyframe at ${kf.time.toFixed(2)}s`}
                              style={{
                                left: `${kf.time * pixelsPerSec - 5}px`,
                                color: isKfSel ? '#f59e0b' : accentColorHex,
                              }}
                              className={`absolute bottom-0.5 z-10 pointer-events-auto cursor-ew-resize touch-none transition-transform duration-150 ${
                                isKfSel
                                  ? 'scale-125 ring-1 ring-amber-300 rounded-xs bg-amber-400/20'
                                  : 'hover:scale-125'
                              }`}
                            >
                              <KeyframeDiamondIcon filled className="w-2.5 h-2.5" />
                            </button>
                          );
                        })}
                    </div>

                    {/* Expanded Property Keyframe Rows + Per-Pair Segment Graph Icons */}
                    {isExpanded &&
                      expandedRows.map((p) => {
                        const prop = layer.properties[p.key];
                        const sortedKfs = sortKeyframes(prop?.keyframes || []);
                        return (
                          <div
                            key={p.key}
                            onPointerDown={(e) => beginMarqueeCandidate(e, layer.id)}
                            className="h-7 relative bg-[#0a0c10] border-t border-[#151821] touch-none"
                          >
                            {/* Connector Lines + Clickable Graph Icon Between Every Two Keyframes */}
                            {sortedKfs.length >= 2 &&
                              sortedKfs.slice(0, -1).map((kfA, segIdx) => {
                                const kfB = sortedKfs[segIdx + 1];
                                const leftX = kfA.time * pixelsPerSec;
                                const rightX = kfB.time * pixelsPerSec;
                                const spanPx = Math.max(0, rightX - leftX);
                                const midPx = (leftX + rightX) / 2;
                                return (
                                  <React.Fragment key={`seg-${kfA.id}-${kfB.id}`}>
                                    {spanPx > 6 && (
                                      <div
                                        style={{
                                          left: `${leftX}px`,
                                          width: `${spanPx}px`,
                                          backgroundColor: `${accentColorHex}55`,
                                        }}
                                        className="absolute top-1/2 -translate-y-1/2 h-[1.5px] pointer-events-none"
                                      />
                                    )}
                                    <button
                                      type="button"
                                      data-testid={`timeline-kf-graph-${layer.id}-${p.key}-${segIdx}`}
                                      onPointerDown={(e) => e.stopPropagation()}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectLayer(layer.id);
                                        onOpenGraphSegment?.(layer.id, p.key, kfA.id);
                                      }}
                                      aria-label={`Open graph curve between keyframes ${segIdx + 1} and ${segIdx + 2} for ${p.label}`}
                                      title={`Graph curve: K${segIdx + 1} (${kfA.time.toFixed(2)}s) ↔ K${segIdx + 2} (${kfB.time.toFixed(2)}s)`}
                                      style={{
                                        left: `${midPx - 8}px`,
                                        borderColor: `${accentColorHex}88`,
                                        color: accentColorHex,
                                      }}
                                      className="absolute top-1.5 w-4 h-4 rounded bg-[#141923] border flex items-center justify-center z-20 hover:scale-110 hover:bg-[#1d2534] transition-transform"
                                    >
                                      <Spline className="w-2.5 h-2.5" />
                                    </button>
                                  </React.Fragment>
                                );
                              })}

                            {sortedKfs.map((kf) => {
                              const ref: KeyframeRef = {
                                layerId: layer.id,
                                propKey: p.key,
                                keyframeId: kf.id,
                              };
                              const rk = keyframeRefId(ref);
                              const isKfSel = selectedKfSet.has(rk);
                              return (
                                <button
                                  key={rk}
                                  ref={(el) => {
                                    if (el) keyframeElRefs.current.set(rk, el);
                                    else keyframeElRefs.current.delete(rk);
                                  }}
                                  type="button"
                                  data-kf-btn="true"
                                  aria-selected={isKfSel}
                                  onPointerDown={(e) => startKeyframeDrag(e, ref, kf.time)}
                                  aria-label={`${p.label} keyframe at ${kf.time.toFixed(2)}s`}
                                  style={{
                                    left: `${kf.time * pixelsPerSec - 6}px`,
                                    color: isKfSel ? '#f59e0b' : accentColorHex,
                                  }}
                                  className={`absolute top-1.5 z-10 cursor-ew-resize touch-none transition-transform ${
                                    isKfSel
                                      ? 'scale-125 ring-1 ring-amber-300 rounded-xs bg-amber-400/20'
                                      : 'hover:scale-125'
                                  }`}
                                >
                                  <KeyframeDiamondIcon filled className="w-3 h-3" />
                                </button>
                              );
                            })}
                          </div>
                        );
                      })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
});
