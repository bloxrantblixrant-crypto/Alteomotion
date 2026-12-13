import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Clipboard,
  Copy,
  Layers,
  Maximize2,
  Plus,
  Spline,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AnimatedProperty,
  BezierHandles,
  InterpolationType,
  Keyframe,
  Layer,
} from '../types/editor';
import {
  INTERPOLATION_PRESETS,
  applyEasing,
  doesLayerHaveMisalignedKeyframes,
  evaluateAnimatedProperty,
  evaluatePropertySpeed,
  moveSelectedKeyframesFromSnapshots,
  selectIdsInMarqueeBox,
  sortKeyframes,
} from '../engine/keyframes';
import { getEffectDefinition } from '../engine/colorAndEffects';

export interface GraphFocusTarget {
  propKey: string;
  keyframeId?: string | null;
  nonce: number;
}

interface GraphEditorProps {
  layer: Layer | null;
  duration: number;
  playhead: number;
  accentColorHex: string;
  copiedKeyframes: Keyframe[];
  preferredPropKey?: string | null;
  graphTarget?: GraphFocusTarget | null;
  onUpdatePropertyKeyframes: (
    layerId: string,
    propKey: string,
    keyframes: Keyframe[],
    recordHistory?: boolean
  ) => void;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onAddKeyframeAtPlayhead?: (layerId: string, propKey: string) => void;
  onCopyKeyframes: (keyframes: Keyframe[]) => void;
  onPasteKeyframes: (layerId: string, propKey: string) => void;
  onSeek: (time: number) => void;
  onFitKeyframesToClip?: (layerId: string, scope?: 'all' | 'timeRemap' | 'effects') => void;
}

const PROPERTY_OPTIONS: { key: string; label: string }[] = [
  { key: 'timeRemap', label: 'Time Remap (s)' },
  { key: 'speed', label: 'Time Speed (x)' },
  { key: 'posX', label: 'Position X' },
  { key: 'posY', label: 'Position Y' },
  { key: 'posZ', label: 'Position Z (3D)' },
  { key: 'scaleX', label: 'Scale X' },
  { key: 'scaleY', label: 'Scale Y' },
  { key: 'rotation', label: 'Rotation Z' },
  { key: 'rotateX', label: 'Rotation X (3D)' },
  { key: 'rotateY', label: 'Rotation Y (3D)' },
  { key: 'opacity', label: 'Opacity' },
  { key: 'anchorX', label: 'Anchor X' },
  { key: 'anchorY', label: 'Anchor Y' },
  { key: 'anchorZ', label: 'Anchor Z (3D)' },
  { key: 'blur', label: 'Blur' },
  { key: 'glow', label: 'Glow' },
  { key: 'tracking', label: 'Text Tracking' },
  { key: 'textReveal', label: 'Text Typewriter %' },
];

function buildMiniPresetPoints(presetKey: InterpolationType): string {
  const bez = INTERPOLATION_PRESETS[presetKey].bezier;
  const pts: string[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const eased = applyEasing(t, presetKey, bez);
    const x = 2 + t * 18;
    const y = 12 - Math.max(-0.25, Math.min(1.25, eased)) * 9;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(' ');
}

export const GraphEditor: React.FC<GraphEditorProps> = ({
  layer,
  duration,
  playhead,
  accentColorHex,
  copiedKeyframes,
  preferredPropKey,
  graphTarget,
  onUpdatePropertyKeyframes,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onAddKeyframeAtPlayhead,
  onCopyKeyframes,
  onPasteKeyframes,
  onSeek,
  onFitKeyframesToClip,
}) => {
  const [graphMode, setGraphMode] = useState<'value' | 'speed'>('value');
  const [propKey, setPropKey] = useState<string>(graphTarget?.propKey || preferredPropKey || 'posY');
  const [selectedKfIds, setSelectedKfIds] = useState<string[]>(
    graphTarget?.keyframeId ? [graphTarget.keyframeId] : []
  );
  const [viewRange, setViewRange] = useState<{ start: number; end: number } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<{ time: number; value: number } | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const beginSliderGesture = () => {
    if (!onBeginHistoryGesture) return;
    onBeginHistoryGesture();
    const finish = () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      onCommitHistoryGesture?.();
    };
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('pointercancel', finish, { once: true });
  };

  const misalignedInfo = useMemo(() => doesLayerHaveMisalignedKeyframes(layer), [layer]);

  useEffect(() => {
    if (graphTarget?.propKey) {
      setPropKey(graphTarget.propKey);
      setSelectedKfIds(graphTarget.keyframeId ? [graphTarget.keyframeId] : []);
    }
  }, [graphTarget]);

  useEffect(() => {
    if (preferredPropKey && !graphTarget) {
      setPropKey(preferredPropKey);
      setSelectedKfIds([]);
    }
  }, [preferredPropKey, graphTarget]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<
    | {
        kind: 'keyframe';
        kfId: string;
        anchorTime: number;
        anchorValue: number;
        baseSnapshots: Record<string, { time: number; value: number }>;
        recordedUndo: boolean;
      }
    | {
        kind: 'handle1' | 'handle2';
        kfId: string;
        recordedUndo: boolean;
      }
    | {
        kind: 'marquee';
        startX: number;
        startY: number;
        curX: number;
        curY: number;
        additive: boolean;
        prevSelectedIds: string[];
        moved: boolean;
      }
    | null
  >(null);

  // Resolve animated property, falling back to Motion Curves effect parameter default if not yet keyframed
  const prop: AnimatedProperty | undefined = useMemo(() => {
    if (!layer) return undefined;
    if (layer.properties[propKey]) return layer.properties[propKey];
    if (propKey.startsWith('effect:')) {
      const [, fxId, paramKey] = propKey.split(':');
      const fx = layer.effects.find((f) => f.id === fxId);
      if (fx) {
        const def = getEffectDefinition(fx.type);
        const spec = def?.params.find((p) => p.key === paramKey);
        return {
          value: fx.params[paramKey] ?? spec?.defaultValue ?? 0,
          keyframes: [],
        };
      }
    }
    return undefined;
  }, [layer, propKey]);

  const keyframes = useMemo(() => sortKeyframes(prop?.keyframes || []), [prop]);

  const selectedKfSet = useMemo(() => new Set(selectedKfIds), [selectedKfIds]);
  const selectedKfs = useMemo(
    () => keyframes.filter((k) => selectedKfSet.has(k.id)),
    [keyframes, selectedKfSet]
  );

  const activeKfIndex = useMemo(() => {
    if (keyframes.length === 0) return -1;
    const primaryId = selectedKfs[0]?.id;
    const found = primaryId ? keyframes.findIndex((k) => k.id === primaryId) : -1;
    return found >= 0 ? found : 0;
  }, [keyframes, selectedKfs]);

  const activeKf = activeKfIndex >= 0 ? keyframes[activeKfIndex] : null;
  const effectiveSelectedKfs = useMemo(
    () => (selectedKfs.length > 0 ? selectedKfs : activeKf ? [activeKf] : []),
    [selectedKfs, activeKf]
  );
  const nextKf =
    activeKfIndex >= 0 && activeKfIndex < keyframes.length - 1
      ? keyframes[activeKfIndex + 1]
      : null;

  // Extra effect property options (animated effect params + all active Motion Curves params)
  const extraEffectOptions = useMemo(() => {
    if (!layer) return [];
    const seen = new Set(PROPERTY_OPTIONS.map((o) => o.key));
    const list: { key: string; label: string }[] = [];

    for (const fx of layer.effects) {
      if (fx.type === 'motionCurves') {
        const def = getEffectDefinition('motionCurves');
        for (const p of def?.params || []) {
          if (p.key === 'mode' || p.key === 'mirrorEdges') continue;
          const k = `effect:${fx.id}:${p.key}`;
          if (!seen.has(k)) {
            seen.add(k);
            list.push({ key: k, label: `Motion Curves: ${p.label}` });
          }
        }
      }
    }

    for (const k of Object.keys(layer.properties)) {
      if (seen.has(k)) continue;
      if ((layer.properties[k]?.keyframes.length || 0) > 0 || k === propKey) {
        seen.add(k);
        let friendly = k;
        if (k.startsWith('effect:')) {
          const [, fxId, paramKey] = k.split(':');
          const fxName = layer.effects.find((f) => f.id === fxId)?.name || 'Effect';
          friendly = `${fxName}: ${paramKey}`;
        }
        list.push({ key: k, label: friendly });
      }
    }
    return list;
  }, [layer, propKey]);

  const safeDur = Math.max(0.1, duration);
  const viewStart = viewRange ? Math.max(0, Math.min(safeDur - 0.1, viewRange.start)) : 0;
  const viewEnd = viewRange
    ? Math.max(viewStart + 0.1, Math.min(safeDur, viewRange.end))
    : safeDur;
  const viewSpan = Math.max(0.1, viewEnd - viewStart);
  const isZoomed = viewSpan < safeDur - 0.02;

  const svgW = 460;
  const svgH = 186;
  const padL = 38;
  const padR = 14;
  const padT = 16;
  const padB = 22;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const { minVal, maxVal, samples } = useMemo(() => {
    const sampleTimes = new Set<number>();
    const steps = 100;
    for (let i = 0; i <= steps; i++) {
      sampleTimes.add(viewStart + (i / steps) * viewSpan);
    }
    for (const kf of keyframes) {
      if (kf.time >= viewStart && kf.time <= viewEnd) {
        sampleTimes.add(kf.time);
        if (kf.time - 0.002 >= viewStart) sampleTimes.add(kf.time - 0.002);
        if (kf.time + 0.002 <= viewEnd) sampleTimes.add(kf.time + 0.002);
      }
    }
    const sortedTimes = Array.from(sampleTimes).sort((a, b) => a - b);
    const pts: { t: number; v: number }[] = [];
    let minV = Infinity;
    let maxV = -Infinity;
    for (const t of sortedTimes) {
      const v =
        graphMode === 'value'
          ? evaluateAnimatedProperty(prop, t)
          : evaluatePropertySpeed(prop, t);
      pts.push({ t, v });
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    if (!Number.isFinite(minV) || !Number.isFinite(maxV)) {
      minV = 0;
      maxV = 100;
    }
    if (graphMode === 'speed') {
      minV = Math.min(0, minV);
    }
    if (Math.abs(maxV - minV) < 1) {
      minV -= 10;
      maxV += 10;
    } else {
      const pad = (maxV - minV) * 0.22;
      minV = graphMode === 'speed' ? Math.max(0, minV - pad * 0.35) : minV - pad;
      maxV += pad;
    }
    return { minVal: minV, maxVal: maxV, samples: pts };
  }, [prop, keyframes, viewStart, viewEnd, viewSpan, graphMode]);

  const toX = (t: number) => padL + ((t - viewStart) / viewSpan) * plotW;
  const toY = (v: number) => padT + (1 - (v - minVal) / (maxVal - minVal)) * plotH;
  const fromX = (px: number) =>
    Math.max(0, Math.min(safeDur, viewStart + ((px - padL) / plotW) * viewSpan));
  const fromY = (py: number) => minVal + (1 - (py - padT) / plotH) * (maxVal - minVal);

  const polylinePoints = samples
    .map((s) => `${toX(s.t).toFixed(1)},${toY(s.v).toFixed(1)}`)
    .join(' ');

  const speedBaseY = Math.max(padT + 8, Math.min(svgH - padB - 4, toY(0)));
  const speedHandleScaleY = plotH * 0.28;

  const getSvgCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: padL, y: padT };
    return {
      x: ((clientX - rect.left) / rect.width) * svgW,
      y: ((clientY - rect.top) / rect.height) * svgH,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (!svgRef.current) return;
    const { x, y } = getSvgCoords(e.clientX, e.clientY);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      kind: 'marquee',
      startX: x,
      startY: y,
      curX: x,
      curY: y,
      additive: e.shiftKey,
      prevSelectedIds: selectedKfIds,
      moved: false,
    };
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const { x, y } = getSvgCoords(e.clientX, e.clientY);

    const hoverT = fromX(x);
    const hoverV =
      graphMode === 'value'
        ? evaluateAnimatedProperty(prop, hoverT)
        : evaluatePropertySpeed(prop, hoverT);
    setHoverInfo({ time: hoverT, value: hoverV });

    if (!dragRef.current) return;
    const drag = dragRef.current;

    if (drag.kind === 'marquee') {
      drag.curX = x;
      drag.curY = y;
      const dist = Math.hypot(x - drag.startX, y - drag.startY);
      if (dist >= 3) {
        drag.moved = true;
        const box = { x1: drag.startX, y1: drag.startY, x2: x, y2: y };
        setMarqueeBox(box);
        const visiblePoints = keyframes
          .filter((kf) => kf.time >= viewStart - 0.02 && kf.time <= viewEnd + 0.02)
          .map((kf) => ({
            id: kf.id,
            x: toX(kf.time),
            y:
              graphMode === 'value'
                ? toY(kf.value)
                : toY(evaluatePropertySpeed(prop, kf.time)),
          }));
        const hitIds = selectIdsInMarqueeBox(visiblePoints, box, 7);
        if (drag.additive) {
          const merged = new Set([...drag.prevSelectedIds, ...hitIds]);
          setSelectedKfIds(Array.from(merged));
        } else {
          setSelectedKfIds(hitIds);
        }
      }
      return;
    }

    if (!layer) return;

    if (drag.kind === 'keyframe') {
      const deltaTime = fromX(x) - drag.anchorTime;
      const deltaValue = graphMode === 'value' ? fromY(y) - drag.anchorValue : 0;
      const updated = moveSelectedKeyframesFromSnapshots(
        keyframes,
        drag.baseSnapshots,
        deltaTime,
        deltaValue,
        {
          minTime: 0,
          maxTime: safeDur,
          valuePrecision: propKey === 'timeRemap' || propKey === 'speed' ? 2 : 1,
          updateValue: graphMode === 'value',
        }
      );
      onUpdatePropertyKeyframes(layer.id, propKey, updated, !drag.recordedUndo);
      drag.recordedUndo = true;
    } else if ((drag.kind === 'handle1' || drag.kind === 'handle2') && activeKf && nextKf) {
      const spanT = Math.max(0.02, nextKf.time - activeKf.time);
      const tNorm = Math.max(0.02, Math.min(0.98, (fromX(x) - activeKf.time) / spanT));
      let yNorm = 0.5;

      if (graphMode === 'value') {
        const spanV = nextKf.value - activeKf.value;
        if (Math.abs(spanV) > 0.01) {
          yNorm = (fromY(y) - activeKf.value) / spanV;
        } else {
          yNorm = (toY(activeKf.value) - y) / 40;
        }
      } else {
        if (drag.kind === 'handle1') {
          yNorm = (speedBaseY - y) / speedHandleScaleY;
        } else {
          yNorm = 1 - (y - speedBaseY) / speedHandleScaleY;
        }
      }

      yNorm = Math.max(-0.8, Math.min(1.8, yNorm));
      const nextBezier: BezierHandles = [...activeKf.bezier] as BezierHandles;
      if (drag.kind === 'handle1') {
        nextBezier[0] = Number(tNorm.toFixed(3));
        nextBezier[1] = Number(yNorm.toFixed(3));
      } else {
        nextBezier[2] = Number(tNorm.toFixed(3));
        nextBezier[3] = Number(yNorm.toFixed(3));
      }
      const updated = keyframes.map((k) =>
        k.id === activeKf.id
          ? { ...k, interpolation: 'bezier' as InterpolationType, bezier: nextBezier }
          : k
      );
      onUpdatePropertyKeyframes(layer.id, propKey, updated, !drag.recordedUndo);
      drag.recordedUndo = true;
    }
  };

  const handleSvgPointerUp = (e?: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    if (drag?.kind === 'marquee') {
      if (!drag.moved && !drag.additive) {
        setSelectedKfIds([]);
      }
      setMarqueeBox(null);
    }
    dragRef.current = null;
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const handleSvgDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!layer || !svgRef.current) return;
    const { x, y } = getSvgCoords(e.clientX, e.clientY);
    const clickTime = Number(fromX(x).toFixed(3));
    const clickVal =
      graphMode === 'value'
        ? Number(fromY(y).toFixed(propKey === 'timeRemap' || propKey === 'speed' ? 2 : 1))
        : Number(evaluateAnimatedProperty(prop, clickTime).toFixed(2));
    const newKf: Keyframe = {
      id: `kf_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      time: clickTime,
      value: clickVal,
      interpolation: 'easyEase',
      bezier: [...INTERPOLATION_PRESETS.easyEase.bezier] as BezierHandles,
    };
    onUpdatePropertyKeyframes(layer.id, propKey, sortKeyframes([...keyframes, newKf]));
    setSelectedKfIds([newKf.id]);
    onSeek(clickTime);
  };

  const applyPresetToActive = (preset: InterpolationType) => {
    if (!layer || effectiveSelectedKfs.length === 0) return;
    const targetIds = new Set(effectiveSelectedKfs.map((k) => k.id));
    const bez = [...INTERPOLATION_PRESETS[preset].bezier] as BezierHandles;
    const updated = keyframes.map((k) =>
      targetIds.has(k.id) ? { ...k, interpolation: preset, bezier: [...bez] as BezierHandles } : k
    );
    onUpdatePropertyKeyframes(layer.id, propKey, updated);
  };

  const handleDuplicateKf = () => {
    if (!layer || effectiveSelectedKfs.length === 0) return;
    const copies: Keyframe[] = effectiveSelectedKfs.map((k, idx) => ({
      ...k,
      id: `kf_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
      time: Math.min(safeDur, Number((k.time + 0.4).toFixed(3))),
      bezier: [...k.bezier] as BezierHandles,
    }));
    onUpdatePropertyKeyframes(layer.id, propKey, sortKeyframes([...keyframes, ...copies]));
    setSelectedKfIds(copies.map((c) => c.id));
  };

  const handleDeleteKf = () => {
    if (!layer || effectiveSelectedKfs.length === 0) return;
    const delIds = new Set(effectiveSelectedKfs.map((k) => k.id));
    onUpdatePropertyKeyframes(
      layer.id,
      propKey,
      keyframes.filter((k) => !delIds.has(k.id))
    );
    setSelectedKfIds([]);
  };

  const handleZoomIn = () => {
    const center = activeKf ? activeKf.time : Math.max(viewStart, Math.min(viewEnd, playhead));
    const nextSpan = Math.max(0.25, viewSpan * 0.6);
    const nextStart = Math.max(0, Math.min(safeDur - nextSpan, center - nextSpan / 2));
    setViewRange({ start: nextStart, end: nextStart + nextSpan });
  };

  const handleZoomOut = () => {
    if (!isZoomed) return;
    const nextSpan = Math.min(safeDur, viewSpan * 1.65);
    if (nextSpan >= safeDur - 0.05) {
      setViewRange(null);
      return;
    }
    const center = (viewStart + viewEnd) / 2;
    const nextStart = Math.max(0, Math.min(safeDur - nextSpan, center - nextSpan / 2));
    setViewRange({ start: nextStart, end: nextStart + nextSpan });
  };

  const handleFitSegment = () => {
    if (activeKf && nextKf) {
      const span = Math.max(0.2, nextKf.time - activeKf.time);
      const pad = span * 0.28;
      const start = Math.max(0, activeKf.time - pad);
      const end = Math.min(safeDur, nextKf.time + pad);
      setViewRange({ start, end: Math.max(start + 0.25, end) });
    } else if (keyframes.length >= 2) {
      const first = keyframes[0].time;
      const last = keyframes[keyframes.length - 1].time;
      const pad = Math.max(0.15, (last - first) * 0.15);
      const start = Math.max(0, first - pad);
      const end = Math.min(safeDur, last + pad);
      setViewRange({ start, end: Math.max(start + 0.25, end) });
    } else {
      setViewRange(null);
    }
  };

  const handlePan = (dir: -1 | 1) => {
    if (!isZoomed) return;
    const step = viewSpan * 0.35 * dir;
    const nextStart = Math.max(0, Math.min(safeDur - viewSpan, viewStart + step));
    setViewRange({ start: nextStart, end: nextStart + viewSpan });
  };

  if (!layer) {
    return (
      <div className="p-4 text-center text-xs text-slate-400">
        Select a layer to edit animation curves in the Graph Editor.
      </div>
    );
  }

  // Handle coordinates for both Value and Speed modes
  let anchor1Pos: { x: number; y: number } | null = null;
  let anchor2Pos: { x: number; y: number } | null = null;
  let h1Pos: { x: number; y: number } | null = null;
  let h2Pos: { x: number; y: number } | null = null;

  if (activeKf && nextKf) {
    const spanT = nextKf.time - activeKf.time;
    if (graphMode === 'value') {
      const spanV = nextKf.value - activeKf.value;
      anchor1Pos = { x: toX(activeKf.time), y: toY(activeKf.value) };
      anchor2Pos = { x: toX(nextKf.time), y: toY(nextKf.value) };
      h1Pos = {
        x: toX(activeKf.time + activeKf.bezier[0] * spanT),
        y: toY(activeKf.value + activeKf.bezier[1] * spanV),
      };
      h2Pos = {
        x: toX(activeKf.time + activeKf.bezier[2] * spanT),
        y: toY(activeKf.value + activeKf.bezier[3] * spanV),
      };
    } else {
      anchor1Pos = { x: toX(activeKf.time), y: speedBaseY };
      anchor2Pos = { x: toX(nextKf.time), y: speedBaseY };
      h1Pos = {
        x: toX(activeKf.time + activeKf.bezier[0] * spanT),
        y: speedBaseY - activeKf.bezier[1] * speedHandleScaleY,
      };
      h2Pos = {
        x: toX(activeKf.time + activeKf.bezier[2] * spanT),
        y: speedBaseY + (1 - activeKf.bezier[3]) * speedHandleScaleY,
      };
    }
  }

  return (
    <div className="flex flex-col gap-2.5 p-2.5 text-xs">
      {/* Top Graph Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Graph property"
            value={propKey}
            onChange={(e) => {
              setPropKey(e.target.value);
              setSelectedKfIds([]);
            }}
            className="h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white max-w-[165px] focus:outline-none"
          >
            {PROPERTY_OPTIONS.map((o) => {
              const count = layer.properties[o.key]?.keyframes.length || 0;
              return (
                <option key={o.key} value={o.key}>
                  {o.label} {count > 0 ? `(${count})` : ''}
                </option>
              );
            })}
            {extraEffectOptions.map((o) => {
              const count = layer.properties[o.key]?.keyframes.length || 0;
              return (
                <option key={o.key} value={o.key}>
                  {o.label} {count > 0 ? `(${count})` : ''}
                </option>
              );
            })}
          </select>

          <div className="flex rounded-md bg-white/[0.04] p-0.5">
            <button
              type="button"
              onClick={() => setGraphMode('value')}
              className={`px-2 py-1 rounded-sm text-[11px] font-medium transition-colors duration-150 ${
                graphMode === 'value' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Value
            </button>
            <button
              type="button"
              onClick={() => setGraphMode('speed')}
              className={`px-2 py-1 rounded-sm text-[11px] font-medium transition-colors duration-150 ${
                graphMode === 'speed' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Speed
            </button>
          </div>
        </div>

        <div className="flex items-center gap-0.5">
          {onAddKeyframeAtPlayhead && (
            <button
              type="button"
              onClick={() => onAddKeyframeAtPlayhead(layer.id, propKey)}
              title="Add keyframe at playhead"
              aria-label="Add keyframe at playhead"
              className="h-7 px-2 flex items-center justify-center gap-1 rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white transition-colors active:scale-95"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="text-[11px] font-medium">Key</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => effectiveSelectedKfs.length > 0 && onCopyKeyframes(effectiveSelectedKfs)}
            disabled={effectiveSelectedKfs.length === 0}
            title="Copy selected keyframe(s)"
            aria-label="Copy keyframe"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white disabled:opacity-35 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onPasteKeyframes(layer.id, propKey)}
            disabled={copiedKeyframes.length === 0}
            title="Paste keyframe at playhead"
            aria-label="Paste keyframe"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white disabled:opacity-35 transition-colors"
          >
            <Clipboard className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDuplicateKf}
            disabled={effectiveSelectedKfs.length === 0}
            title="Duplicate selected keyframe(s)"
            aria-label="Duplicate keyframe"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white disabled:opacity-35 transition-colors"
          >
            <Layers className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleDeleteKf}
            disabled={effectiveSelectedKfs.length === 0}
            title="Delete selected keyframe(s)"
            aria-label="Delete keyframe"
            className="h-7 w-7 flex items-center justify-center rounded-md text-red-400 hover:bg-red-500/15 disabled:opacity-35 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Zoom, Pan & Keyframe Stepping Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handleZoomIn}
            title="Zoom in time axis"
            aria-label="Zoom in graph"
            className="h-6 w-6 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-400 hover:text-white transition-colors"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={!isZoomed}
            title="Zoom out time axis"
            aria-label="Zoom out graph"
            className="h-6 w-6 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-400 hover:text-white disabled:opacity-35 transition-colors"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleFitSegment}
            disabled={keyframes.length < 2}
            title="Fit active segment in view"
            className="h-6 px-2 rounded-md hover:bg-white/[0.07] text-[10.5px] font-medium text-slate-300 hover:text-white disabled:opacity-35 transition-colors"
          >
            Fit Seg
          </button>
          {misalignedInfo.misaligned && onFitKeyframesToClip && layer && (
            <button
              type="button"
              onClick={() => onFitKeyframesToClip(layer.id, 'all')}
              title={`Fit keyframes to clip duration (${misalignedInfo.clipDur.toFixed(2)}s)`}
              className="h-6 px-2 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-[10.5px] inline-flex items-center gap-1 whitespace-nowrap active:scale-95 transition-transform"
            >
              Fit to Clip
            </button>
          )}
          {isZoomed && (
            <>
              <button
                type="button"
                onClick={() => setViewRange(null)}
                title="Fit full composition"
                className="h-6 px-1.5 rounded-md hover:bg-white/[0.07] text-[10.5px] text-cyan-300 hover:text-white inline-flex items-center gap-1 transition-colors"
              >
                <Maximize2 className="w-2.5 h-2.5" />
                All
              </button>
              <button
                type="button"
                onClick={() => handlePan(-1)}
                aria-label="Pan graph left"
                className="h-6 w-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-400 hover:text-white"
              >
                <ChevronLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handlePan(1)}
                aria-label="Pan graph right"
                className="h-6 w-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-400 hover:text-white"
              >
                <ChevronRight className="w-3 h-3" />
              </button>
            </>
          )}
        </div>

        {/* Prev / Next Keyframe Navigation */}
        {keyframes.length > 0 && (
          <div className="flex items-center gap-0.5 font-mono-tabular">
            <button
              type="button"
              disabled={activeKfIndex <= 0}
              onClick={() => {
                const prev = keyframes[activeKfIndex - 1];
                if (prev) {
                  setSelectedKfIds([prev.id]);
                  onSeek(prev.time);
                }
              }}
              aria-label="Previous keyframe"
              className="h-6 px-1.5 rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white disabled:opacity-35 inline-flex items-center text-[10.5px]"
            >
              <ChevronLeft className="w-3 h-3" />
              Prev
            </button>
            <span className="px-1.5 text-[10.5px] text-slate-400">
              {selectedKfs.length > 1
                ? `${selectedKfs.length} selected`
                : `K${activeKfIndex + 1}/${keyframes.length}`}
            </span>
            <button
              type="button"
              disabled={activeKfIndex < 0 || activeKfIndex >= keyframes.length - 1}
              onClick={() => {
                const nxt = keyframes[activeKfIndex + 1];
                if (nxt) {
                  setSelectedKfIds([nxt.id]);
                  onSeek(nxt.time);
                }
              }}
              aria-label="Next keyframe"
              className="h-6 px-1.5 rounded-md hover:bg-white/[0.07] text-slate-300 hover:text-white disabled:opacity-35 inline-flex items-center text-[10.5px]"
            >
              Next
              <ChevronRight className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>

      {/* Keyframe Pair Segment Graph Selectors */}
      {keyframes.length >= 2 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
          <span className="text-[10.5px] text-slate-500 shrink-0 mr-0.5">Segments</span>
          {keyframes.slice(0, -1).map((k0, i) => {
            const k1 = keyframes[i + 1];
            const isSegActive = activeKf?.id === k0.id;
            return (
              <button
                key={`${k0.id}-${k1.id}`}
                type="button"
                data-testid={`graph-segment-pill-${i}`}
                onClick={() => {
                  setSelectedKfIds([k0.id]);
                  onSeek(Number(((k0.time + k1.time) / 2).toFixed(3)));
                }}
                style={isSegActive ? { color: '#ffffff' } : undefined}
                className={`h-6 px-2 rounded-md text-[10.5px] font-mono-tabular inline-flex items-center gap-1 shrink-0 transition-colors duration-150 ${
                  isSegActive
                    ? 'bg-white/[0.1]'
                    : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Spline className="w-3 h-3" style={{ color: accentColorHex }} />
                <span>
                  K{i + 1}↔K{i + 2}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {misalignedInfo.misaligned && onFitKeyframesToClip && layer && (
        <div className="px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-400/25 flex items-center justify-between gap-2 text-[11px] text-amber-200 animate-card-in">
          <span className="truncate">
            Keyframes span {misalignedInfo.kfDur.toFixed(2)}s, clip is {misalignedInfo.clipDur.toFixed(2)}s.
          </span>
          <button
            type="button"
            onClick={() => onFitKeyframesToClip(layer.id, 'all')}
            className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-[10.5px] whitespace-nowrap active:scale-95 transition-transform shrink-0"
          >
            Fit to Clip
          </button>
        </div>
      )}

      {/* Interactive Bezier Graph Canvas */}
      <div className="rounded-lg border border-white/[0.06] bg-[#080a0f] overflow-hidden relative">
        {/* Live Readout HUD */}
        <div className="absolute top-2 right-2.5 z-10 pointer-events-none text-[10px] font-mono-tabular text-slate-400">
          {hoverInfo ? (
            <>
              t: {hoverInfo.time.toFixed(2)}s ·{' '}
              {graphMode === 'speed'
                ? `spd: ${hoverInfo.value.toFixed(1)}/s`
                : `val: ${hoverInfo.value.toFixed(2)}`}
            </>
          ) : selectedKfs.length > 1 ? (
            <span className="text-amber-300">{selectedKfs.length} keys selected · Drag to move</span>
          ) : (
            <span>Drag box to select · Double-click to add key</span>
          )}
        </div>

        <svg
          ref={svgRef}
          viewBox={`0 0 ${svgW} ${svgH}`}
          data-testid="graph-editor-svg"
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
          onPointerLeave={() => {
            if (!dragRef.current) {
              setHoverInfo(null);
            }
          }}
          onDoubleClick={handleSvgDoubleClick}
          className="w-full h-48 block touch-none select-none cursor-crosshair"
        >
          {/* Horizontal Value / Speed Grid Lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const y = padT + f * plotH;
            const val = maxVal - f * (maxVal - minVal);
            return (
              <g key={f}>
                <line x1={padL} y1={y} x2={svgW - padR} y2={y} stroke="#1c202a" strokeWidth="1" />
                <text
                  x={padL - 4}
                  y={y + 3}
                  textAnchor="end"
                  fill="#64748b"
                  fontSize="9"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {maxVal - minVal < 12 ? val.toFixed(1) : Math.round(val)}
                </text>
              </g>
            );
          })}

          {/* Vertical Time Grid Lines + Bottom Time Labels */}
          {[0, 0.25, 0.5, 0.75, 1].map((f) => {
            const x = padL + f * plotW;
            const t = viewStart + f * viewSpan;
            return (
              <g key={`t-${f}`}>
                <line
                  x1={x}
                  y1={padT}
                  x2={x}
                  y2={svgH - padB}
                  stroke="#161a24"
                  strokeWidth="1"
                />
                <text
                  x={x}
                  y={svgH - 6}
                  textAnchor="middle"
                  fill="#64748b"
                  fontSize="8.5"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {t.toFixed(2)}s
                </text>
              </g>
            );
          })}

          {/* Hover crosshair */}
          {hoverInfo && hoverInfo.time >= viewStart && hoverInfo.time <= viewEnd && (
            <line
              x1={toX(hoverInfo.time)}
              y1={padT}
              x2={toX(hoverInfo.time)}
              y2={svgH - padB}
              stroke="#475569"
              strokeWidth="0.8"
              strokeDasharray="2 2"
            />
          )}

          {/* Playhead line */}
          {playhead >= viewStart && playhead <= viewEnd && (
            <line
              x1={toX(playhead)}
              y1={padT}
              x2={toX(playhead)}
              y2={svgH - padB}
              stroke="#ef4444"
              strokeWidth="1.2"
              strokeDasharray="3 3"
            />
          )}

          {/* Curve polyline */}
          <polyline
            fill="none"
            stroke={graphMode === 'value' ? accentColorHex : '#a3e635'}
            strokeWidth="2"
            points={polylinePoints}
          />

          {/* Bezier tangent handles for active segment (both Value & Speed modes!) */}
          {anchor1Pos && anchor2Pos && h1Pos && h2Pos && activeKf && nextKf && (
            <g>
              <line
                x1={anchor1Pos.x}
                y1={anchor1Pos.y}
                x2={h1Pos.x}
                y2={h1Pos.y}
                stroke="#f59e0b"
                strokeWidth="1.2"
              />
              <circle
                cx={h1Pos.x}
                cy={h1Pos.y}
                r="5.5"
                fill="#f59e0b"
                stroke="#0a0c10"
                strokeWidth="1.5"
                className="cursor-grab"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    svgRef.current?.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  dragRef.current = { kind: 'handle1', kfId: activeKf.id, recordedUndo: false };
                }}
              />
              <line
                x1={anchor2Pos.x}
                y1={anchor2Pos.y}
                x2={h2Pos.x}
                y2={h2Pos.y}
                stroke="#f59e0b"
                strokeWidth="1.2"
              />
              <circle
                cx={h2Pos.x}
                cy={h2Pos.y}
                r="5.5"
                fill="#f59e0b"
                stroke="#0a0c10"
                strokeWidth="1.5"
                className="cursor-grab"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  try {
                    svgRef.current?.setPointerCapture(e.pointerId);
                  } catch {
                    // ignore
                  }
                  dragRef.current = { kind: 'handle2', kfId: activeKf.id, recordedUndo: false };
                }}
              />
            </g>
          )}

          {/* Marquee Selection Rectangle */}
          {marqueeBox && (
            <rect
              data-testid="graph-marquee-box"
              x={Math.min(marqueeBox.x1, marqueeBox.x2)}
              y={Math.min(marqueeBox.y1, marqueeBox.y2)}
              width={Math.abs(marqueeBox.x2 - marqueeBox.x1)}
              height={Math.abs(marqueeBox.y2 - marqueeBox.y1)}
              fill={`${accentColorHex}24`}
              stroke={accentColorHex}
              strokeWidth="1.2"
              strokeDasharray="3 2"
              pointerEvents="none"
            />
          )}

          {/* Keyframe Diamonds */}
          {keyframes
            .filter((kf) => kf.time >= viewStart - 0.02 && kf.time <= viewEnd + 0.02)
            .map((kf) => {
              const kx = toX(kf.time);
              const ky =
                graphMode === 'value'
                  ? toY(kf.value)
                  : toY(evaluatePropertySpeed(prop, kf.time));
              const isSel = selectedKfSet.has(kf.id) || (selectedKfs.length === 0 && activeKf?.id === kf.id);
              return (
                <g
                  key={kf.id}
                  data-testid={`graph-kf-${kf.id}`}
                  transform={`translate(${kx}, ${ky})`}
                  className="cursor-pointer"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    const { x, y } = getSvgCoords(e.clientX, e.clientY);
                    if (e.shiftKey) {
                      const nextSel = selectedKfSet.has(kf.id)
                        ? selectedKfIds.filter((id) => id !== kf.id)
                        : [...selectedKfIds, kf.id];
                      setSelectedKfIds(nextSel);
                      if (!selectedKfSet.has(kf.id)) {
                        onSeek(kf.time);
                      }
                      return;
                    }
                    const nextActiveIds = selectedKfSet.has(kf.id) ? selectedKfIds : [kf.id];
                    if (!selectedKfSet.has(kf.id)) {
                      setSelectedKfIds(nextActiveIds);
                    }
                    onSeek(kf.time);
                    try {
                      svgRef.current?.setPointerCapture(e.pointerId);
                    } catch {
                      // ignore
                    }
                    const activeSet = new Set(nextActiveIds);
                    const baseSnapshots: Record<string, { time: number; value: number }> = {};
                    for (const item of keyframes) {
                      if (activeSet.has(item.id)) {
                        baseSnapshots[item.id] = { time: item.time, value: item.value };
                      }
                    }
                    dragRef.current = {
                      kind: 'keyframe',
                      kfId: kf.id,
                      anchorTime: fromX(x),
                      anchorValue: fromY(y),
                      baseSnapshots,
                      recordedUndo: false,
                    };
                  }}
                >
                  {selectedKfSet.has(kf.id) && (
                    <rect
                      x="-8"
                      y="-8"
                      width="16"
                      height="16"
                      transform="rotate(45)"
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth="1.1"
                      strokeOpacity="0.85"
                    />
                  )}
                  <rect
                    x="-5.5"
                    y="-5.5"
                    width="11"
                    height="11"
                    transform="rotate(45)"
                    fill={isSel ? '#f59e0b' : accentColorHex}
                    stroke="#0a0c10"
                    strokeWidth="1.5"
                  />
                </g>
              );
            })}
        </svg>
      </div>

      {/* Multi-selection summary or Direct Numeric Time & Value Inputs */}
      {selectedKfs.length > 1 ? (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-500/10 text-[11px]">
          <span className="text-amber-300 font-medium">
            {selectedKfs.length} keyframes selected
          </span>
          <div className="flex items-center gap-2">
            <span className="text-slate-400 font-mono-tabular">
              {selectedKfs[0].time.toFixed(2)}s – {selectedKfs[selectedKfs.length - 1].time.toFixed(2)}s
            </span>
            <button
              type="button"
              onClick={() => setSelectedKfIds([])}
              className="px-2 py-0.5 rounded-md hover:bg-white/[0.08] text-slate-300 text-[10.5px]"
            >
              Clear
            </button>
          </div>
        </div>
      ) : activeKf && (
        <div className="space-y-2 rounded-lg bg-white/[0.025] p-2.5">
          <div className="grid grid-cols-2 gap-3">
            <div className="flex items-center justify-between gap-1.5">
              <label htmlFor="kf-time-input" className="text-[10.5px] text-slate-400 shrink-0">
                Time (s)
              </label>
              <input
                id="kf-time-input"
                type="number"
                min={0}
                max={safeDur}
                step={0.01}
                value={Number(activeKf.time.toFixed(3))}
                onChange={(e) => {
                  const nextT = Math.max(0, Math.min(safeDur, Number(e.target.value) || 0));
                  const updated = keyframes.map((k) =>
                    k.id === activeKf.id ? { ...k, time: Number(nextT.toFixed(3)) } : k
                  );
                  onUpdatePropertyKeyframes(layer.id, propKey, sortKeyframes(updated));
                  onSeek(nextT);
                }}
                className="w-20 h-7 px-2 rounded-md bg-white/[0.04] border border-white/[0.07] text-[11px] font-mono-tabular text-white text-right focus:outline-none focus:border-cyan-400/60"
              />
            </div>
            <div className="flex items-center justify-between gap-1.5">
              <label htmlFor="kf-val-input" className="text-[10.5px] text-slate-400 shrink-0">
                Value
              </label>
              <input
                id="kf-val-input"
                type="number"
                step={propKey === 'timeRemap' || propKey === 'speed' ? 0.05 : 1}
                value={Number(activeKf.value.toFixed(2))}
                onChange={(e) => {
                  const nextV = Number(e.target.value) || 0;
                  const updated = keyframes.map((k) =>
                    k.id === activeKf.id ? { ...k, value: nextV } : k
                  );
                  onUpdatePropertyKeyframes(layer.id, propKey, updated);
                }}
                className="w-20 h-7 px-2 rounded-md bg-white/[0.04] border border-white/[0.07] text-[11px] font-mono-tabular text-white text-right focus:outline-none focus:border-cyan-400/60"
              />
            </div>
          </div>

          {nextKf && (
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-white/[0.05]">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                  <span>Out Influence</span>
                  <span className="font-mono-tabular text-cyan-300">{Math.round(activeKf.bezier[0] * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={Math.round(activeKf.bezier[0] * 100)}
                  style={{
                    '--slider-pct': `${(((Math.round(activeKf.bezier[0] * 100) - 5) / 90) * 100).toFixed(1)}%`,
                    '--slider-color': accentColorHex,
                  } as React.CSSProperties}
                  onPointerDown={beginSliderGesture}
                  onBlur={() => onCommitHistoryGesture?.()}
                  onChange={(e) => {
                    const inf = Number(e.target.value) / 100;
                    const nextBez = [...activeKf.bezier] as BezierHandles;
                    nextBez[0] = Number(inf.toFixed(3));
                    const updated = keyframes.map((k) =>
                      k.id === activeKf.id ? { ...k, interpolation: 'bezier' as InterpolationType, bezier: nextBez } : k
                    );
                    onUpdatePropertyKeyframes(layer.id, propKey, updated);
                  }}
                  className="ae-slider w-full"
                />
              </div>
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                  <span>In Influence</span>
                  <span className="font-mono-tabular text-cyan-300">{Math.round((1 - activeKf.bezier[2]) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={95}
                  value={Math.round((1 - activeKf.bezier[2]) * 100)}
                  style={{
                    '--slider-pct': `${(((Math.round((1 - activeKf.bezier[2]) * 100) - 5) / 90) * 100).toFixed(1)}%`,
                    '--slider-color': accentColorHex,
                  } as React.CSSProperties}
                  onPointerDown={beginSliderGesture}
                  onBlur={() => onCommitHistoryGesture?.()}
                  onChange={(e) => {
                    const inf = Number(e.target.value) / 100;
                    const nextBez = [...activeKf.bezier] as BezierHandles;
                    nextBez[2] = Number((1 - inf).toFixed(3));
                    const updated = keyframes.map((k) =>
                      k.id === activeKf.id ? { ...k, interpolation: 'bezier' as InterpolationType, bezier: nextBez } : k
                    );
                    onUpdatePropertyKeyframes(layer.id, propKey, updated);
                  }}
                  className="ae-slider w-full"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Curve Presets with Mini SVG Thumbnails */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-[10.5px] text-slate-400">
          <span className="shrink-0">Curves</span>
          {activeKf && (
            <span className="font-mono-tabular text-slate-400 text-right">
              Out {Math.round(activeKf.bezier[0] * 100)}% · In{' '}
              {Math.round((1 - activeKf.bezier[2]) * 100)}% [{activeKf.bezier.map((n) => n.toFixed(2)).join(', ')}]
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1">
          {(Object.keys(INTERPOLATION_PRESETS) as InterpolationType[]).map((presetKey) => {
            const active = activeKf?.interpolation === presetKey;
            const miniPts = buildMiniPresetPoints(presetKey);
            return (
              <button
                key={presetKey}
                type="button"
                disabled={!activeKf}
                onClick={() => applyPresetToActive(presetKey)}
                className={`h-7 px-2 rounded-md text-[10.5px] font-medium inline-flex items-center gap-1.5 transition-colors duration-150 active:scale-95 disabled:opacity-40 ${
                  active
                    ? 'bg-white/[0.11] text-white'
                    : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.07] hover:text-white'
                }`}
              >
                <svg width="18" height="12" viewBox="0 0 22 14" className="shrink-0 opacity-90">
                  <polyline
                    fill="none"
                    stroke={active ? accentColorHex : '#94a3b8'}
                    strokeWidth="1.5"
                    points={miniPts}
                  />
                </svg>
                <span>{INTERPOLATION_PRESETS[presetKey].label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
