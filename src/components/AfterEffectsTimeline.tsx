import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  ChevronDown,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Ghost,
  Layers,
  Link2,
  Lock,
  Magnet,
  Mountain,
  Plus,
  Search,
  Sparkles,
  Sun,
  Unlock,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  BlendMode,
  Composition,
  Keyframe,
  Layer,
  LayerType,
  MediaItem,
} from '../types/editor';
import { computeScrubTimeFromDelta, formatTimecode, secondsToFrame } from '../engine/timecode';
import { evaluateAnimatedProperty } from '../engine/keyframes';
import {
  collectRowKeyframes,
  computeWorkAreaBounds,
  getAeTimelineTicks,
  getExpandedLayerPropertyRows,
} from '../engine/aeTransform';
import { ScrubbableNumber } from './ScrubbableNumber';

export interface AfterEffectsTimelineProps {
  composition: Composition;
  playhead: number;
  selectedLayerId: string | null;
  mediaMap: Map<string, MediaItem>;
  snapToPlayhead: boolean;
  accentColorHex: string;
  expandedLayers?: Record<string, boolean>;
  onToggleLayerExpanded?: (layerId: string) => void;
  workArea?: { start: number; end: number };
  onChangeWorkArea?: (next: { start: number; end: number }) => void;
  isFocused?: boolean;
  onFocusPanel?: () => void;
  onSelectLayer: (layerId: string) => void;
  onSeek: (time: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onToggleSnap: () => void;
  onAddLayer: (type: LayerType) => void;
  onOpenMediaBin: () => void;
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
  onToggleStopwatch: (layerId: string, propKey: string) => void;
  onSetPropertyValue?: (layerId: string, propKey: string, val: number) => void;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onMoveSelectedKeyframes?: (
    refs: Array<{ layerId: string; propKey: string; keyframeId: string }>,
    baseTimes: Record<string, number>,
    deltaSec: number,
    recordHistory: boolean
  ) => void;
  onFitKeyframesToClip?: (layerId: string, scope?: 'all' | 'timeRemap' | 'effects') => void;
}

const AE_BLEND_MODES: BlendMode[] = ['normal', 'screen', 'multiply', 'overlay', 'lighter'];

const AE_LABEL_COLORS = [
  '#c89c80', // AE Peach / Sandstone
  '#9eb392', // AE Sage / Seafoam
  '#8ca5bd', // AE Cerulean
  '#a999be', // AE Lavender
  '#b8929b', // AE Rose
  '#b8a87e', // AE Olive Gold
];

const PickWhipIcon: React.FC<{ className?: string }> = ({ className = 'w-3 h-3' }) => (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" className={className}>
    <path d="M8 8.5c1.1 0 1.8-.8 1.8-1.8 0-1.4-1.2-2.4-2.6-2.4-1.8 0-3.2 1.4-3.2 3.2 0 2.3 1.9 4.2 4.3 4.2 2.2 0 4-1.4 4.5-3.4" strokeLinecap="round" />
    <circle cx="7.9" cy="8.2" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const AfterEffectsTimeline: React.FC<AfterEffectsTimelineProps> = ({
  composition,
  playhead,
  selectedLayerId,
  mediaMap,
  snapToPlayhead,
  expandedLayers: externalExpanded,
  onToggleLayerExpanded,
  workArea: externalWorkArea,
  onChangeWorkArea,
  isFocused = false,
  onFocusPanel,
  onSelectLayer,
  onSeek,
  onToggleSnap,
  onAddLayer,
  onUpdateLayer,
  onMoveClip,
  onTrimClip,
  onCommitClipEdit,
  onToggleStopwatch,
  onSetPropertyValue,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onMoveSelectedKeyframes,
}) => {
  const [columnView, setColumnView] = useState<'switches' | 'modes' | 'times'>('switches');
  const [nameMode, setNameMode] = useState<'layerName' | 'sourceName'>('layerName');
  const [internalExpanded, setInternalExpanded] = useState<Record<string, boolean>>({});
  const [showGraphStrip, setShowGraphStrip] = useState(false);
  const [hideShyLayers, setHideShyLayers] = useState(false);
  const [shyMap, setShyMap] = useState<Record<string, boolean>>({});
  const [globalMotionBlur, setGlobalMotionBlur] = useState(true);
  const [pixelsPerSec, setPixelsPerSec] = useState<number>(65);
  const [layerSearch, setLayerSearch] = useState('');
  const [isScrubbingPlayhead, setIsScrubbingPlayhead] = useState(false);
  const [internalWorkArea, setInternalWorkArea] = useState<{ start: number; end: number }>({
    start: 0,
    end: composition.duration,
  });

  const expandedLayers = externalExpanded ?? internalExpanded;
  const workArea = externalWorkArea ?? internalWorkArea;

  const setWorkArea = (next: { start: number; end: number }) => {
    if (onChangeWorkArea) onChangeWorkArea(next);
    else setInternalWorkArea(next);
  };

  const toggleLayerExpanded = (layerId: string) => {
    if (onToggleLayerExpanded) {
      onToggleLayerExpanded(layerId);
    } else {
      setInternalExpanded((prev) => ({
        ...prev,
        [layerId]: !prev[layerId],
      }));
    }
  };

  React.useEffect(() => {
    const onF4 = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key === 'F4') {
        e.preventDefault();
        setColumnView((v) => (v === 'switches' ? 'modes' : v === 'modes' ? 'times' : 'switches'));
      }
    };
    window.addEventListener('keydown', onF4);
    return () => window.removeEventListener('keydown', onF4);
  }, []);

  const rulerScrollRef = useRef<HTMLDivElement | null>(null);
  const trackContainerRef = useRef<HTMLDivElement | null>(null);
  const leftBodyRef = useRef<HTMLDivElement | null>(null);
  const isSyncingVerticalScrollRef = useRef(false);

  const handleTrackScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (rulerScrollRef.current) {
      rulerScrollRef.current.scrollLeft = el.scrollLeft;
    }
    if (!isSyncingVerticalScrollRef.current && leftBodyRef.current) {
      isSyncingVerticalScrollRef.current = true;
      leftBodyRef.current.scrollTop = el.scrollTop;
      requestAnimationFrame(() => {
        isSyncingVerticalScrollRef.current = false;
      });
    }
  };

  const handleLeftBodyScroll = (e: React.UIEvent<HTMLDivElement>) => {
    if (!isSyncingVerticalScrollRef.current && trackContainerRef.current) {
      isSyncingVerticalScrollRef.current = true;
      trackContainerRef.current.scrollTop = e.currentTarget.scrollTop;
      requestAnimationFrame(() => {
        isSyncingVerticalScrollRef.current = false;
      });
    }
  };

  const currentFrame = secondsToFrame(playhead, composition.fps);
  const timecodeStr = formatTimecode(playhead, composition.fps);

  const visibleLayers = useMemo(() => {
    const term = layerSearch.trim().toLowerCase();
    return composition.layers.filter((l) => {
      if (hideShyLayers && shyMap[l.id]) return false;
      if (!term) return true;
      return l.name.toLowerCase().includes(term);
    });
  }, [composition.layers, layerSearch, hideShyLayers, shyMap]);

  const totalDuration = Math.max(composition.duration, 8);
  const trackWidthPx = Math.max(820, Math.ceil(totalDuration * pixelsPerSec) + 220);

  const rulerTicks = useMemo(
    () => getAeTimelineTicks(totalDuration, composition.fps, pixelsPerSec),
    [totalDuration, composition.fps, pixelsPerSec]
  );

  const timeFromClientX = (clientX: number): number => {
    const el = trackContainerRef.current;
    if (!el) return playhead;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return Math.max(0, Math.min(composition.duration, x / pixelsPerSec));
  };

  // Direct ruler / CTI stick scrub using container coordinates (handles scroll + backward drag accurately)
  const handleRulerScrubDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    onFocusPanel?.();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    setIsScrubbingPlayhead(true);
    onSeek(timeFromClientX(e.clientX));

    const onMove = (moveEv: PointerEvent) => {
      onSeek(timeFromClientX(moveEv.clientX));
    };

    const onUp = () => {
      setIsScrubbingPlayhead(false);
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Relative horizontal delta scrub for numeric timecode readout
  const handlePlayheadScrubDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    onFocusPanel?.();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    const startClientX = e.clientX;
    const startScrollLeft = trackContainerRef.current?.scrollLeft ?? 0;
    const startPlayhead = playhead;
    let moved = false;
    setIsScrubbingPlayhead(true);

    const onMove = (moveEv: PointerEvent) => {
      const deltaClientX = moveEv.clientX - startClientX;
      const currentScrollLeft = trackContainerRef.current?.scrollLeft ?? 0;
      const deltaScrollLeft = currentScrollLeft - startScrollLeft;
      if (!moved && Math.abs(deltaClientX) < 1 && Math.abs(deltaScrollLeft) < 1) {
        return;
      }
      moved = true;
      const nextTime = computeScrubTimeFromDelta(
        startPlayhead,
        deltaClientX,
        deltaScrollLeft,
        pixelsPerSec,
        composition.duration
      );
      onSeek(nextTime);
    };

    const onUp = () => {
      setIsScrubbingPlayhead(false);
      try {
        target.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Draggable Work Area bracket handle
  const handleWorkAreaHandleDown = (
    edge: 'start' | 'end',
    e: React.PointerEvent<HTMLElement>
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    const startX = e.clientX;
    const origStart = workArea.start;
    const origEnd = Math.min(composition.duration, Math.max(workArea.end, 0.2));

    const onMove = (ev: PointerEvent) => {
      const dt = (ev.clientX - startX) / pixelsPerSec;
      const rawNext = edge === 'start' ? origStart + dt : origEnd + dt;
      setWorkArea(computeWorkAreaBounds(origStart, origEnd, edge, rawNext, composition.duration));
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  // Horizontal keyframe diamond drag
  const handleKeyframePointerDown = (
    layerId: string,
    propKey: string,
    kf: Keyframe,
    e: React.PointerEvent<HTMLElement>
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    onSelectLayer(layerId);

    const startX = e.clientX;
    const baseTimes = { [kf.id]: kf.time };
    const refs = [{ layerId, propKey, keyframeId: kf.id }];
    let moved = false;

    const onMove = (me: PointerEvent) => {
      const dx = me.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) {
        moved = true;
        onBeginHistoryGesture?.();
      }
      if (onMoveSelectedKeyframes) {
        const dt = dx / pixelsPerSec;
        onMoveSelectedKeyframes(refs, baseTimes, dt, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved) {
        onCommitHistoryGesture?.();
      } else {
        onSeek(kf.time);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const updateNumericProperty = (layer: Layer, propKey: string, nextVal: number, linkUniform?: boolean) => {
    if (onSetPropertyValue) {
      onSetPropertyValue(layer.id, propKey, nextVal);
      if (linkUniform && layer.uniformScale && propKey === 'scaleY') {
        onSetPropertyValue(layer.id, 'scaleX', nextVal);
      }
      return;
    }
    const existing = layer.properties[propKey] || { value: nextVal, keyframes: [] };
    const nextProps: Record<string, typeof existing> = {
      ...layer.properties,
      [propKey]: { ...existing, value: nextVal },
    };
    if (linkUniform && layer.uniformScale && (propKey === 'scaleX' || propKey === 'scaleY')) {
      const siblingKey = propKey === 'scaleX' ? 'scaleY' : 'scaleX';
      const sibling = layer.properties[siblingKey] || { value: nextVal, keyframes: [] };
      nextProps[siblingKey] = { ...sibling, value: nextVal };
    }
    onUpdateLayer(layer.id, { properties: nextProps });
  };

  return (
    <div
      onPointerDown={() => onFocusPanel?.()}
      className={`w-full h-full bg-[#232323] text-[#cccccc] flex flex-col font-sans select-none overflow-hidden text-xs border ${
        isFocused ? 'border-[#2680eb]/85' : 'border-[#141414]'
      }`}
    >
      {/* 1. AE 2026 Timeline Header: Comp Tab + Blue Timecode + Search + Monochrome Master Switches */}
      <div className="h-[24px] bg-[#1d1d1d] border-b border-[#141414] flex items-center justify-between px-1.5 shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0 h-full">
          {/* Active Comp Tab (matches AE panel tab look) */}
          <div className="h-full px-2.5 bg-[#232323] border-r border-[#141414] text-[#e0e0e0] font-medium flex items-center gap-1.5 text-[10.5px] truncate">
            <span className="truncate">{composition.name || 'Comp 1'}</span>
          </div>

          {/* Scrubbable Blue AE Timecode (no chunky bordered pill box) */}
          <div
            onPointerDown={handlePlayheadScrubDown}
            title="Drag horizontally to scrub Current Time Indicator (CTI)"
            className="flex items-center gap-1.5 px-1 py-0.5 hover:bg-white/[0.04] rounded-[2px] cursor-ew-resize shrink-0 touch-none"
          >
            <span
              data-testid="ae-timeline-timecode"
              className="font-mono-tabular font-medium text-[#4ea1ff] text-[11px] tracking-tight"
            >
              {timecodeStr}
            </span>
            <span className="text-[9.5px] text-[#8a8a8a] font-mono-tabular hidden sm:inline">
              {String(currentFrame).padStart(4, '0')}f
            </span>
          </div>

          {/* Search box matching AE 2026 Timeline search */}
          <div className="flex items-center gap-1 bg-[#161616] px-1.5 py-[1px] rounded-[2px] border border-[#2d2d2d] focus-within:border-[#2680eb] w-24 sm:w-36 md:w-44">
            <Search className="w-2.5 h-2.5 text-[#7a7a7a] shrink-0" />
            <input
              type="text"
              aria-label="Search timeline layers"
              value={layerSearch}
              onChange={(e) => setLayerSearch(e.target.value)}
              placeholder="Search layers"
              className="w-full bg-transparent text-[10px] text-[#e0e0e0] placeholder-[#686868] focus:outline-none"
            />
            {layerSearch && (
              <button
                type="button"
                aria-label="Clear timeline search"
                onClick={() => setLayerSearch('')}
                className="text-[#7a7a7a] hover:text-white"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        </div>

        {/* Right Timeline Master Switches: Flat monochrome AE icons */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setHideShyLayers((v) => !v)}
            title="Hide Shy Layers (Master Switch)"
            aria-label="Toggle hide shy layers"
            className={`w-5 h-5 rounded-[2px] flex items-center justify-center transition-colors ${
              hideShyLayers
                ? 'text-[#4ea1ff] bg-[#2680eb]/15'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            <Ghost className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setGlobalMotionBlur((v) => !v)}
            title="Enable Motion Blur for all layers with Motion Blur switch"
            aria-label="Toggle master motion blur"
            className={`w-5 h-5 rounded-[2px] hidden sm:flex items-center justify-center transition-colors ${
              globalMotionBlur
                ? 'text-[#4ea1ff]'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            <Layers className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setShowGraphStrip((v) => !v)}
            title="Graph Editor"
            aria-label="Toggle Graph Editor"
            className={`w-5 h-5 sm:w-auto sm:px-1.5 rounded-[2px] text-[10px] inline-flex items-center justify-center gap-1 transition-colors ${
              showGraphStrip
                ? 'text-[#4ea1ff] bg-[#2680eb]/15'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            <Activity className="w-3 h-3" />
            <span className="hidden md:inline">Graph</span>
          </button>
          <button
            type="button"
            onClick={onToggleSnap}
            title="Toggle Playhead Snapping"
            aria-label="Toggle playhead snapping"
            className={`w-5 h-5 sm:w-auto sm:px-1.5 rounded-[2px] text-[10px] inline-flex items-center justify-center gap-1 transition-colors ${
              snapToPlayhead
                ? 'text-[#4ea1ff]'
                : 'text-[#8e8e8e] hover:text-white'
            }`}
          >
            <Magnet className="w-2.5 h-2.5" />
            <span className="hidden md:inline">Snap</span>
          </button>
        </div>
      </div>

      {/* Optional AE 2026 Inline Speed / Value Graph Editor Strip */}
      {showGraphStrip && (
        <div className="h-9 bg-[#191919] border-b border-[#141414] px-2 flex items-center justify-between gap-3 shrink-0 text-[10px]">
          <span className="text-[#4ea1ff] font-medium shrink-0">Speed / Value Graph</span>
          <svg viewBox="0 0 240 24" className="h-6 flex-1 max-w-md stroke-[#2680eb] fill-none" preserveAspectRatio="none">
            <line x1="0" y1="20" x2="240" y2="20" stroke="#333333" strokeWidth="0.8" />
            <path d="M 2 20 C 45 20, 65 4, 120 4 C 175 4, 195 20, 238 20" strokeWidth="1.5" />
            <circle cx="120" cy="4" r="2.4" className="fill-[#f5d742] stroke-none" />
          </svg>
          <button
            type="button"
            onClick={() => setShowGraphStrip(false)}
            className="text-slate-400 hover:text-white text-[10px] shrink-0"
          >
            Close
          </button>
        </div>
      )}

      {/* 2. Middle Split: Left AE Layer Table + Right Timeline Tracks */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT COLUMN: AE Layer Hierarchy & Switches / Modes / In-Out */}
        <div className="w-[178px] sm:w-[255px] md:w-[335px] lg:w-[445px] border-r border-[#141414] bg-[#232323] flex flex-col shrink-0 overflow-hidden">
          {/* Column Header Row (Fixed 22px height aligned with Timeline Ruler!) */}
          <div className="h-[22px] bg-[#232323] border-b border-[#171717] flex items-center px-1 text-[9.5px] font-medium text-[#8c8c8c] shrink-0">
            {/* A/V Feature Switches Header */}
            <div className="flex items-center gap-0.5 shrink-0 pr-1 border-r border-[#181818] mr-1">
              <span title="Video Visibility" className="w-3.5 flex justify-center">
                <Eye className="w-2.5 h-2.5" />
              </span>
              <span title="Audio" className="hidden sm:flex w-3.5 justify-center">
                <Volume2 className="w-2.5 h-2.5" />
              </span>
              <span title="Solo" className="w-3 text-center text-[9px] leading-none">
                ●
              </span>
              <span title="Lock" className="w-3.5 flex justify-center">
                <Lock className="w-2.5 h-2.5" />
              </span>
            </div>

            <span className="w-4 text-center shrink-0">#</span>
            <button
              type="button"
              onClick={() =>
                setNameMode((m) => (m === 'layerName' ? 'sourceName' : 'layerName'))
              }
              title="Click to toggle Layer Name / Source Name"
              className="flex-1 text-left px-1 text-[#b8b8b8] hover:text-white truncate flex items-center gap-0.5 min-w-0"
            >
              <span className="truncate">{nameMode === 'layerName' ? 'Layer Name' : 'Source Name'}</span>
              <span className="text-[8.5px] text-[#666666] font-mono shrink-0">⇄</span>
            </button>

            {columnView === 'switches' && (
              <div className="flex items-center gap-0.5 text-[9px] px-0.5 text-[#8c8c8c] shrink-0">
                <span title="Shy Layer" className="hidden md:flex w-3.5 justify-center">
                  <Ghost className="w-2.5 h-2.5" />
                </span>
                <span title="Collapse Transformations / Continuously Rasterize" className="hidden md:flex w-3.5 justify-center">
                  <Sun className="w-2.5 h-2.5" />
                </span>
                <span title="Effects" className="w-3.5 text-center font-mono italic">
                  fx
                </span>
                <span title="Motion Blur" className="w-3.5 text-center font-semibold">
                  M
                </span>
                <span title="3D Layer" className="w-3.5 flex justify-center">
                  <Box className="w-2.5 h-2.5" />
                </span>
                <span title="Parent & Link" className="hidden lg:inline w-[86px] text-left pl-1 border-l border-[#181818]">
                  Parent &amp; Link
                </span>
              </div>
            )}

            {columnView === 'modes' && (
              <div className="flex items-center gap-1 text-[9px] px-1 text-[#8c8c8c] shrink-0">
                <span className="w-16 text-center">Mode</span>
                <span className="hidden sm:inline w-12 text-center">TrkMat</span>
                <span className="hidden lg:inline w-20 text-left pl-1 border-l border-[#181818]">Parent</span>
              </div>
            )}

            {columnView === 'times' && (
              <div className="flex items-center gap-1 text-[9px] px-1 text-[#8c8c8c] shrink-0">
                <span className="w-10 text-right">In</span>
                <span className="w-10 text-right">Out</span>
                <span className="hidden sm:inline w-10 text-right">Dur</span>
              </div>
            )}
          </div>

          {/* Synchronized Vertical Layer Rows */}
          <div
            ref={leftBodyRef}
            onScroll={handleLeftBodyScroll}
            className="flex-1 overflow-y-auto no-scrollbar"
          >
            {visibleLayers.length === 0 ? (
              <div className="p-6 text-center text-slate-500 text-[11px]">
                No matching layers. Add a layer below.
              </div>
            ) : (
              visibleLayers.map((layer, idx) => {
                const isSelected = selectedLayerId === layer.id;
                const isExpanded = Boolean(expandedLayers[layer.id]);
                const media = layer.mediaId ? mediaMap.get(layer.mediaId) : undefined;
                const displayName =
                  nameMode === 'sourceName' && media ? media.name : layer.name;
                const subrows = isExpanded ? getExpandedLayerPropertyRows(layer) : [];

                return (
                  <div
                    key={layer.id}
                    className={`border-b border-[#191919] text-[10.5px] ${
                      isSelected ? 'bg-[#383838]' : 'bg-[#232323] hover:bg-[#2a2a2a]'
                    }`}
                  >
                    {/* Main Layer Row (Exact 20px height matching AE 2026) */}
                    <div
                      onClick={() => onSelectLayer(layer.id)}
                      className="h-[20px] flex items-center px-1 cursor-pointer"
                    >
                      {/* A/V Switches on far left (matching real AE) */}
                      <div
                        className="flex items-center gap-0.5 shrink-0 pr-1 border-r border-[#141414] mr-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label={`Toggle visibility for ${layer.name}`}
                          onClick={() => onUpdateLayer(layer.id, { visible: !layer.visible })}
                          className={`w-3.5 h-4 flex items-center justify-center rounded-[2px] ${
                            layer.visible ? 'text-slate-200' : 'text-slate-600'
                          }`}
                        >
                          {layer.visible ? <Eye className="w-2.5 h-2.5" /> : <EyeOff className="w-2.5 h-2.5" />}
                        </button>

                        <button
                          type="button"
                          aria-label={`Toggle audio for ${layer.name}`}
                          onClick={() =>
                            onUpdateLayer(layer.id, {
                              audio: { ...layer.audio, muted: !layer.audio.muted },
                            })
                          }
                          className={`hidden sm:flex w-3.5 h-4 items-center justify-center rounded-[2px] ${
                            layer.type === 'audio' || layer.type === 'video'
                              ? !layer.audio.muted
                                ? 'text-slate-200'
                                : 'text-slate-600'
                              : 'text-transparent pointer-events-none'
                          }`}
                        >
                          {!layer.audio.muted ? <Volume2 className="w-2.5 h-2.5" /> : <VolumeX className="w-2.5 h-2.5" />}
                        </button>

                        <button
                          type="button"
                          aria-label={`Toggle solo for ${layer.name}`}
                          onClick={() => onUpdateLayer(layer.id, { solo: !layer.solo })}
                          className={`w-3 h-4 flex items-center justify-center text-[9px] ${
                            layer.solo ? 'text-[#f5d742]' : 'text-slate-600 hover:text-slate-400'
                          }`}
                        >
                          ●
                        </button>

                        <button
                          type="button"
                          aria-label={`Toggle lock for ${layer.name}`}
                          onClick={() => onUpdateLayer(layer.id, { locked: !layer.locked })}
                          className={`w-3.5 h-4 flex items-center justify-center ${
                            layer.locked ? 'text-amber-400' : 'text-slate-600 hover:text-slate-400'
                          }`}
                        >
                          {layer.locked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5 opacity-40" />}
                        </button>
                      </div>

                      {/* Expand Chevron + Color Label Square + Track # + Name */}
                      <button
                        type="button"
                        aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${layer.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleLayerExpanded(layer.id);
                        }}
                        className="w-3.5 flex items-center justify-center shrink-0 text-slate-400 hover:text-white"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3 h-3 text-[#4ea1ff]" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          const curIdx = AE_LABEL_COLORS.indexOf(layer.colorTag);
                          const nextColor = AE_LABEL_COLORS[(curIdx + 1) % AE_LABEL_COLORS.length];
                          onUpdateLayer(layer.id, { colorTag: nextColor });
                        }}
                        style={{ backgroundColor: layer.colorTag }}
                        className="w-2.5 h-2.5 rounded-[1px] shrink-0 mr-1 border border-black/40 hover:scale-110 transition-transform"
                        title={`${layer.type} (Click to cycle AE label color)`}
                      />

                      <span className="text-[9.5px] text-slate-400 font-mono-tabular w-4 shrink-0">
                        {idx + 1}
                      </span>

                      <span
                        className={`flex-1 truncate font-medium ${
                          isSelected ? 'text-white' : 'text-slate-200'
                        }`}
                      >
                        {displayName}
                      </span>

                      {/* Right Columns inside Left Table */}
                      {columnView === 'switches' && (
                        <div
                          className="flex items-center gap-0.5 shrink-0 px-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            title="Shy Switch"
                            onClick={() =>
                              setShyMap((prev) => ({ ...prev, [layer.id]: !prev[layer.id] }))
                            }
                            className={`hidden md:flex w-3.5 h-4 items-center justify-center ${
                              shyMap[layer.id] ? 'text-[#4ea1ff]' : 'text-slate-600 hover:text-slate-300'
                            }`}
                          >
                            <Ghost className="w-2.5 h-2.5" />
                          </button>

                          <button
                            type="button"
                            title="Continuously Rasterize"
                            onClick={() => onUpdateLayer(layer.id, { uniformScale: !layer.uniformScale })}
                            className={`hidden md:flex w-3.5 h-4 items-center justify-center ${
                              layer.uniformScale ? 'text-slate-300' : 'text-slate-600'
                            }`}
                          >
                            <Sun className="w-2.5 h-2.5" />
                          </button>

                          <button
                            type="button"
                            title="Toggle Layer Effects"
                            onClick={() => {
                              const hasDisabled = layer.effects.some((e) => !e.enabled);
                              const nextEffects = layer.effects.map((e) => ({
                                ...e,
                                enabled: hasDisabled,
                              }));
                              onUpdateLayer(layer.id, { effects: nextEffects });
                            }}
                            className={`w-3.5 h-4 flex items-center justify-center font-mono italic font-bold text-[9.5px] ${
                              layer.effects.length > 0 && layer.effects.some((e) => e.enabled)
                                ? 'text-[#4ea1ff]'
                                : 'text-slate-600'
                            }`}
                          >
                            fx
                          </button>

                          <button
                            type="button"
                            title="Motion Blur Switch"
                            onClick={() =>
                              onUpdateLayer(layer.id, { motionBlur: !layer.motionBlur })
                            }
                            className={`w-3.5 h-4 flex items-center justify-center text-[9.5px] font-bold ${
                              layer.motionBlur ? 'text-[#4ea1ff]' : 'text-slate-600 hover:text-slate-400'
                            }`}
                          >
                            M
                          </button>

                          <button
                            type="button"
                            title="3D Layer Switch"
                            onClick={() => onUpdateLayer(layer.id, { is3D: !layer.is3D })}
                            className={`w-3.5 h-4 flex items-center justify-center ${
                              layer.is3D ? 'text-[#4ea1ff]' : 'text-slate-600 hover:text-slate-400'
                            }`}
                          >
                            <Box className="w-2.5 h-2.5" />
                          </button>

                          <div className="hidden lg:flex items-center gap-0.5 pl-1 border-l border-[#141414]">
                            <span title="Parent Pick Whip" className="text-slate-400">
                              <PickWhipIcon className="w-3 h-3" />
                            </span>
                            <select
                              aria-label={`Parent layer for ${layer.name}`}
                              value={layer.parentId || ''}
                              onChange={(e) =>
                                onUpdateLayer(layer.id, {
                                  parentId: e.target.value || null,
                                })
                              }
                              className="w-[70px] bg-[#181818] border border-[#111111] rounded-[2px] px-1 py-0 text-[9.5px] text-slate-300 truncate focus:outline-none focus:border-[#2680eb]"
                            >
                              <option value="">None</option>
                              {composition.layers
                                .filter((l) => l.id !== layer.id)
                                .map((cand, candIdx) => (
                                  <option key={cand.id} value={cand.id}>
                                    {candIdx + 1}. {cand.name}
                                  </option>
                                ))}
                            </select>
                          </div>
                        </div>
                      )}

                      {columnView === 'modes' && (
                        <div
                          className="flex items-center gap-1 shrink-0 px-0.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <select
                            aria-label={`Blend mode for ${layer.name}`}
                            value={layer.blendMode}
                            onChange={(e) =>
                              onUpdateLayer(layer.id, {
                                blendMode: e.target.value as BlendMode,
                              })
                            }
                            className="w-16 bg-[#181818] border border-[#111111] rounded-[2px] px-1 py-0 text-[9.5px] text-slate-200 capitalize"
                          >
                            {AE_BLEND_MODES.map((bm) => (
                              <option key={bm} value={bm}>
                                {bm}
                              </option>
                            ))}
                          </select>
                          <span className="hidden sm:inline w-12 text-center text-[9.5px] text-slate-400 truncate">
                            {layer.masks.length > 0 ? 'Alpha' : 'None'}
                          </span>
                          <div className="hidden lg:flex items-center gap-0.5 pl-1 border-l border-[#141414]">
                            <PickWhipIcon className="w-3 h-3 text-slate-400" />
                            <select
                              aria-label={`Parent layer for ${layer.name}`}
                              value={layer.parentId || ''}
                              onChange={(e) =>
                                onUpdateLayer(layer.id, {
                                  parentId: e.target.value || null,
                                })
                              }
                              className="w-[68px] bg-[#181818] border border-[#111111] rounded-[2px] px-1 py-0 text-[9.5px] text-slate-300 truncate"
                            >
                              <option value="">None</option>
                              {composition.layers
                                .filter((l) => l.id !== layer.id)
                                .map((cand, candIdx) => (
                                  <option key={cand.id} value={cand.id}>
                                    {candIdx + 1}. {cand.name}
                                  </option>
                                ))}
                            </select>
                          </div>
                        </div>
                      )}

                      {columnView === 'times' && (
                        <div
                          className="flex items-center gap-1 shrink-0 px-0.5 font-mono-tabular text-[9.5px]"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="w-10 text-right">
                            <ScrubbableNumber
                              compact
                              value={layer.inPoint}
                              step={0.1}
                              min={0}
                              max={Math.max(0, layer.outPoint - 0.1)}
                              unit="s"
                              ariaLabel={`${layer.name} In Point`}
                              onBeginGesture={onBeginHistoryGesture}
                              onCommitGesture={onCommitHistoryGesture}
                              onChange={(v) => onTrimClip(layer.id, 'in', v)}
                            />
                          </div>
                          <div className="w-10 text-right">
                            <ScrubbableNumber
                              compact
                              value={layer.outPoint}
                              step={0.1}
                              min={layer.inPoint + 0.1}
                              max={composition.duration}
                              unit="s"
                              ariaLabel={`${layer.name} Out Point`}
                              onBeginGesture={onBeginHistoryGesture}
                              onCommitGesture={onCommitHistoryGesture}
                              onChange={(v) => onTrimClip(layer.id, 'out', v)}
                            />
                          </div>
                          <span className="hidden sm:inline w-10 text-right text-slate-400">
                            {(layer.outPoint - layer.inPoint).toFixed(1)}s
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Synchronized Expanded Property Subrows (Left Pane) */}
                    {isExpanded && (
                      <div className="bg-[#1b1b1b] border-t border-[#141414]">
                        {subrows.map((row) => {
                          if (row.kind === 'group') {
                            return (
                              <div
                                key={row.id}
                                className="h-[18px] pl-6 pr-2 flex items-center text-[9.5px] font-semibold uppercase tracking-wider text-slate-400 bg-[#171717] border-b border-white/[0.03]"
                              >
                                {row.label}
                              </div>
                            );
                          }

                          const hasKfs = row.propKeys.some(
                            (k) => (layer.properties[k]?.keyframes?.length ?? 0) > 0
                          );
                          const stopwatchProp = row.primaryPropKey || row.propKeys[0];

                          return (
                            <div
                              key={row.id}
                              className="h-[20px] pl-7 pr-1.5 flex items-center justify-between gap-1 text-[10px] border-b border-white/[0.03] hover:bg-white/[0.02]"
                            >
                              <div className="flex items-center gap-1 min-w-0">
                                {stopwatchProp ? (
                                  <button
                                    type="button"
                                    aria-label={`Toggle ${row.label} stopwatch`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onToggleStopwatch(layer.id, stopwatchProp);
                                    }}
                                    title={`Toggle ${row.label} Keyframes`}
                                    className={`shrink-0 transition-colors ${
                                      hasKfs
                                        ? 'text-[#3ea6ff]'
                                        : 'text-slate-500 hover:text-slate-200'
                                    }`}
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                  </button>
                                ) : (
                                  <Sparkles className="w-2.5 h-2.5 text-slate-500 shrink-0" />
                                )}
                                <span className="text-slate-300 truncate">{row.label}</span>
                              </div>

                              <div
                                className="flex items-center gap-0.5 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {row.linkUniform && (
                                  <button
                                    type="button"
                                    aria-label={`Toggle uniform scale for ${layer.name}`}
                                    title={layer.uniformScale ? 'Unlink Scale' : 'Constrain Proportions'}
                                    onClick={() =>
                                      onUpdateLayer(layer.id, { uniformScale: !layer.uniformScale })
                                    }
                                    className={`p-0.5 rounded-[2px] ${
                                      layer.uniformScale ? 'text-[#4ea1ff]' : 'text-slate-600'
                                    }`}
                                  >
                                    <Link2 className="w-2.5 h-2.5" />
                                  </button>
                                )}

                                {row.propKeys.slice(0, 2).map((pk) => {
                                  const propObj = layer.properties[pk];
                                  if (!propObj) return null;
                                  const val = evaluateAnimatedProperty(propObj, playhead);
                                  return (
                                    <ScrubbableNumber
                                      key={pk}
                                      compact
                                      value={val}
                                      step={row.step ?? 1}
                                      min={row.min}
                                      max={row.max}
                                      unit={row.unit || ''}
                                      ariaLabel={`${layer.name} ${row.label} ${pk}`}
                                      onBeginGesture={onBeginHistoryGesture}
                                      onCommitGesture={onCommitHistoryGesture}
                                      onChange={(nextVal) =>
                                        updateNumericProperty(layer, pk, nextVal, row.linkUniform)
                                      }
                                    />
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* AE Bottom-Left Column Switcher Footer */}
          <div className="h-[22px] bg-[#1e1e1e] border-t border-[#141414] flex items-center justify-between px-1.5 shrink-0 text-[9.5px] overflow-hidden">
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={() =>
                  setColumnView((v) =>
                    v === 'switches' ? 'modes' : v === 'modes' ? 'times' : 'switches'
                  )
                }
                className="px-1.5 py-[1px] rounded-[2px] bg-[#2a2a2a] hover:bg-[#353535] text-[#b8b8b8] hover:text-white border border-[#141414] font-normal flex items-center gap-1 whitespace-nowrap"
              >
                <span>
                  <span className="hidden sm:inline">Toggle </span>Switches
                  <span className="hidden sm:inline"> / Modes</span>
                </span>
                <span className="text-[8.5px] text-[#707070] font-mono hidden sm:inline">(F4)</span>
              </button>
              <button
                type="button"
                title="Add Solid / Text / Shape Layer"
                onClick={() => onAddLayer('text')}
                className="px-1.5 py-[1px] rounded-[2px] bg-[#2a2a2a] hover:bg-[#353535] text-[#b8b8b8] hover:text-white border border-[#141414] inline-flex items-center gap-0.5"
              >
                <Plus className="w-2.5 h-2.5" />
                <span className="hidden md:inline">Text</span>
              </button>
            </div>
            <span className="text-[9px] text-[#6d6d6d] uppercase tracking-wide">{columnView}</span>
          </div>
        </div>

        {/* RIGHT COLUMN: AE Timeline Ruler, Clips, Per-Property Keyframes & CTI Stick */}
        <div
          ref={trackContainerRef}
          onScroll={handleTrackScroll}
          className="flex-1 min-w-0 flex flex-col bg-[#1e1e1e] overflow-x-auto overflow-y-auto relative"
        >
          {/* Sticky Ruler (Fixed 22px height matching left column header, click or drag anywhere to scrub CTI) */}
          <div
            ref={rulerScrollRef}
            data-testid="ae-timeline-ruler"
            onPointerDown={handleRulerScrubDown}
            style={{ width: `${trackWidthPx}px` }}
            className="h-[22px] bg-[#232323] border-b border-[#171717] sticky top-0 z-20 overflow-visible relative shrink-0 cursor-ew-resize touch-none"
          >
            {/* Interactive Work Area Bar with B / N Handles */}
            <div
              style={{
                left: `${workArea.start * pixelsPerSec}px`,
                width: `${Math.max(18, (workArea.end - workArea.start) * pixelsPerSec)}px`,
              }}
              className="absolute top-[1px] h-[5px] bg-[#3b3e46] rounded-[1px] flex items-center justify-between z-10"
            >
              <button
                type="button"
                aria-label="Work Area Start"
                title="Drag Work Area Start (B)"
                onPointerDown={(e) => handleWorkAreaHandleDown('start', e)}
                className="w-2 h-full bg-[#3ea6ff] hover:bg-[#7dc4ff] rounded-l-[1px] cursor-ew-resize touch-none"
              />
              <button
                type="button"
                aria-label="Work Area End"
                title="Drag Work Area End (N)"
                onPointerDown={(e) => handleWorkAreaHandleDown('end', e)}
                className="w-2 h-full bg-[#3ea6ff] hover:bg-[#7dc4ff] rounded-r-[1px] cursor-ew-resize touch-none"
              />
            </div>

            {rulerTicks.map((tick) => (
              <div
                key={tick.frame}
                style={{ left: `${tick.time * pixelsPerSec}px` }}
                className="absolute top-0 bottom-0 pointer-events-none"
              >
                <div
                  className={`w-px absolute bottom-0 ${
                    tick.major ? 'top-[7px] bg-white/35' : 'top-[14px] bg-white/15'
                  }`}
                />
                {tick.major && (
                  <span className="absolute top-[7px] left-1 text-[9px] leading-none font-mono-tabular text-[#8f8f8f]">
                    {tick.label}
                  </span>
                )}
              </div>
            ))}

            {/* Draggable CTI Head */}
            <div
              role="slider"
              aria-label="Timeline playhead"
              aria-valuemin={0}
              aria-valuemax={composition.duration}
              aria-valuenow={Number(playhead.toFixed(2))}
              onPointerDown={handleRulerScrubDown}
              style={{ left: `${playhead * pixelsPerSec}px` }}
              className="absolute top-0 bottom-0 -ml-3.5 w-7 flex justify-center cursor-ew-resize touch-none z-30"
              title="Drag playhead (CTI)"
            >
              <div
                className={`w-3.5 h-3.5 border border-black/60 shadow-sm [clip-path:polygon(0_0,100%_0,100%_58%,50%_100%,0_58%)] transition-colors ${
                  isScrubbingPlayhead ? 'bg-[#7dc4ff] scale-105' : 'bg-[#2680eb]'
                }`}
              />
            </div>
          </div>

          {/* Track Canvas (tap empty area to move CTI while preserving touch scrolling) */}
          <div
            style={{ width: `${trackWidthPx}px` }}
            onPointerDown={(e) => {
              if (e.button !== 0 && e.pointerType === 'mouse') return;
              const startX = e.clientX;
              const startY = e.clientY;
              const onUp = (upEv: PointerEvent) => {
                window.removeEventListener('pointerup', onUp);
                window.removeEventListener('pointercancel', onUp);
                if (Math.hypot(upEv.clientX - startX, upEv.clientY - startY) < 5) {
                  onSeek(timeFromClientX(upEv.clientX));
                }
              };
              window.addEventListener('pointerup', onUp);
              window.addEventListener('pointercancel', onUp);
            }}
            className="flex-1 relative bg-[#1c1c1c]"
          >
            {/* Composition End-of-Duration Dimming */}
            <div
              style={{ left: `${composition.duration * pixelsPerSec}px` }}
              className="absolute top-0 bottom-0 right-0 bg-black/25 border-l border-white/10 pointer-events-none"
            />

            {/* Subtle vertical major-tick gridlines */}
            {rulerTicks
              .filter((t) => t.major)
              .map((tick) => (
                <div
                  key={`grid-${tick.frame}`}
                  style={{ left: `${tick.time * pixelsPerSec}px` }}
                  className="absolute top-0 bottom-0 w-px bg-white/[0.03] pointer-events-none"
                />
              ))}

            {visibleLayers.map((layer) => {
              const inPx = layer.inPoint * pixelsPerSec;
              const durSec = Math.max(0.1, layer.outPoint - layer.inPoint);
              const widthPx = Math.max(16, durSec * pixelsPerSec);
              const isSelected = selectedLayerId === layer.id;
              const isExpanded = Boolean(expandedLayers[layer.id]);
              const media = layer.mediaId ? mediaMap.get(layer.mediaId) : undefined;
              const subrows = isExpanded ? getExpandedLayerPropertyRows(layer) : [];

              return (
                <div key={layer.id} className="relative border-b border-[#171717]">
                  {/* Main Clip Bar Row (Exact 20px height matching Left Layer Row) */}
                  <div className={`h-[20px] flex items-center relative ${isSelected ? 'bg-[#2a2a2a]/60' : ''}`}>
                    <div
                      aria-label={`${layer.name} timeline bar`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        if (e.button !== 0 && e.pointerType === 'mouse') return;
                        onSelectLayer(layer.id);
                        const startX = e.clientX;
                        let prevX = e.clientX;
                        let moved = false;
                        const onMove = (me: PointerEvent) => {
                          if (!moved && Math.abs(me.clientX - startX) < 4) return;
                          moved = true;
                          const dx = me.clientX - prevX;
                          prevX = me.clientX;
                          const dt = dx / pixelsPerSec;
                          if (Math.abs(dt) > 0.0001) {
                            onMoveClip(layer.id, dt);
                          }
                        };
                        const onUp = () => {
                          if (moved) onCommitClipEdit?.();
                          window.removeEventListener('pointermove', onMove);
                          window.removeEventListener('pointerup', onUp);
                          window.removeEventListener('pointercancel', onUp);
                        };
                        window.addEventListener('pointermove', onMove);
                        window.addEventListener('pointerup', onUp);
                        window.addEventListener('pointercancel', onUp);
                      }}
                      style={{
                        left: `${inPx}px`,
                        width: `${widthPx}px`,
                        backgroundColor: `${layer.colorTag}9e`,
                        borderColor: isSelected ? '#ffffff90' : '#00000045',
                      }}
                      className={`absolute top-[1px] bottom-[1px] rounded-[1px] border flex items-center cursor-grab active:cursor-grabbing overflow-hidden transition-[border-color,brightness] touch-none ${
                        isSelected ? 'brightness-110' : 'opacity-90 hover:opacity-100'
                      }`}
                    >
                      {/* In Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const startX = e.clientX;
                          const origIn = layer.inPoint;
                          const onMove = (me: PointerEvent) => {
                            const dt = (me.clientX - startX) / pixelsPerSec;
                            const nextIn = Math.max(0, Math.min(layer.outPoint - 0.1, origIn + dt));
                            onTrimClip(layer.id, 'in', nextIn);
                          };
                          const onUp = () => {
                            onCommitClipEdit?.();
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                            window.removeEventListener('pointercancel', onUp);
                          };
                          window.addEventListener('pointermove', onMove);
                          window.addEventListener('pointerup', onUp);
                          window.addEventListener('pointercancel', onUp);
                        }}
                        className="w-1.5 h-full absolute left-0 top-0 cursor-ew-resize bg-black/20 hover:bg-white/40 touch-none"
                      />

                      {media?.waveform && media.waveform.length > 0 && (
                        <div className="absolute inset-0 flex items-center gap-px px-2 opacity-40 pointer-events-none">
                          {media.waveform.slice(0, 48).map((wf, wIdx) => (
                            <div
                              key={wIdx}
                              style={{
                                height: `${Math.round(wf * 100)}%`,
                                backgroundColor: '#ffffff',
                              }}
                              className="flex-1 rounded-full"
                            />
                          ))}
                        </div>
                      )}

                      {/* Out Trim Handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const startX = e.clientX;
                          const origOut = layer.outPoint;
                          const onMove = (me: PointerEvent) => {
                            const dt = (me.clientX - startX) / pixelsPerSec;
                            const nextOut = Math.max(layer.inPoint + 0.1, origOut + dt);
                            onTrimClip(layer.id, 'out', nextOut);
                          };
                          const onUp = () => {
                            onCommitClipEdit?.();
                            window.removeEventListener('pointermove', onMove);
                            window.removeEventListener('pointerup', onUp);
                            window.removeEventListener('pointercancel', onUp);
                          };
                          window.addEventListener('pointermove', onMove);
                          window.addEventListener('pointerup', onUp);
                          window.addEventListener('pointercancel', onUp);
                        }}
                        className="w-1.5 h-full absolute right-0 top-0 cursor-ew-resize bg-black/20 hover:bg-white/40 touch-none"
                      />
                    </div>

                    {/* Layer Summary Keyframe Dots when Collapsed */}
                    {!isExpanded &&
                      Object.values(layer.properties).flatMap((prop) =>
                        prop?.keyframes?.map((kf) => (
                          <div
                            key={`sum-${kf.id}`}
                            onPointerDown={(e) => {
                              e.stopPropagation();
                              onSeek(kf.time);
                            }}
                            style={{ left: `${kf.time * pixelsPerSec}px` }}
                            className="absolute top-1/2 -translate-y-1/2 -ml-[3.5px] w-[7px] h-[7px] rotate-45 bg-[#f5d742] border border-black/75 cursor-pointer hover:scale-125 z-20"
                            title={`Keyframe at ${formatTimecode(kf.time, composition.fps)}`}
                          />
                        ))
                      )}
                  </div>

                  {/* Synchronized Per-Property Keyframe Track Subrows */}
                  {isExpanded && (
                    <div className="bg-[#191919] border-t border-[#141414]">
                      {subrows.map((row) => {
                        if (row.kind === 'group') {
                          return (
                            <div
                              key={row.id}
                              className="h-[18px] bg-[#161616] border-b border-white/[0.03]"
                            />
                          );
                        }
                        const rowKfs = collectRowKeyframes(layer, row.propKeys);
                        return (
                          <div
                            key={row.id}
                            className="h-[20px] relative border-b border-white/[0.03]"
                          >
                            {rowKfs.map(({ propKey, kf }) => (
                              <button
                                key={kf.id}
                                type="button"
                                aria-label={`${row.label} keyframe at ${kf.time.toFixed(2)}s`}
                                onPointerDown={(e) => handleKeyframePointerDown(layer.id, propKey, kf, e)}
                                style={{ left: `${kf.time * pixelsPerSec}px` }}
                                className="absolute top-1/2 -translate-y-1/2 -ml-1.5 w-2.5 h-2.5 rotate-45 bg-[#f5d742] hover:bg-[#7dc4ff] border border-black/60 cursor-ew-resize hover:scale-125 z-10 touch-none"
                                title={`${row.label}: ${Math.round(kf.value)} @ ${formatTimecode(kf.time, composition.fps)} (Drag to retime)`}
                              />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Draggable Full-Height CTI Playhead Stick with AE frame column band */}
            <div
              onPointerDown={handleRulerScrubDown}
              style={{ left: `${playhead * pixelsPerSec}px` }}
              className="absolute top-0 bottom-0 -ml-3.5 w-7 z-30 flex justify-center cursor-ew-resize touch-none group/cti"
              title="Drag to scrub timeline"
            >
              <div className="relative h-full flex justify-center">
                <div className="absolute inset-y-0 left-0 w-[4px] bg-white/[0.07] pointer-events-none" />
                <div
                  className={`h-full relative transition-all ${
                    isScrubbingPlayhead
                      ? 'w-[2px] bg-[#7dc4ff]'
                      : 'w-[1.5px] group-hover/cti:w-[2px] bg-[#3ea6ff]'
                  }`}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. AE Bottom Timeline Footer: Status + Classic Mountain Zoom Slider */}
      <div className="h-[22px] bg-[#1e1e1e] border-t border-[#141414] flex items-center justify-between px-2 shrink-0 text-[9.5px] text-[#8a8a8a]">
        <div className="flex items-center gap-2 font-mono-tabular">
          <span>{composition.fps} fps</span>
          <span className="text-[#454545]">|</span>
          <span>Work: {formatTimecode(workArea.start, composition.fps)} - {formatTimecode(workArea.end, composition.fps)}</span>
          <span className="hidden sm:inline text-[#454545]">|</span>
          <span className="hidden sm:inline">Dur: {formatTimecode(composition.duration, composition.fps)}</span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Zoom out timeline"
            onClick={() => setPixelsPerSec((p) => Math.max(20, p - 15))}
            className="text-[#8a8a8a] hover:text-white"
            title="Zoom Out (Small Mountain)"
          >
            <Mountain className="w-2.5 h-2.5" />
          </button>
          <input
            type="range"
            aria-label="Timeline zoom"
            min="20"
            max="180"
            value={pixelsPerSec}
            onChange={(e) => setPixelsPerSec(Number(e.target.value))}
            className="w-20 accent-[#8e8e8e] h-1"
          />
          <button
            type="button"
            aria-label="Zoom in timeline"
            onClick={() => setPixelsPerSec((p) => Math.min(180, p + 15))}
            className="text-[#8a8a8a] hover:text-white"
            title="Zoom In (Large Mountain)"
          >
            <Mountain className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
