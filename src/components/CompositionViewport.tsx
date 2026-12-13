import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Check,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Maximize2,
  Minimize2,
  MousePointer2,
  Orbit,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  Spline,
  Type,
  Volume2,
  X,
} from 'lucide-react';
import type { Composition, Layer, MediaItem, WorkspacePreferences } from '../types/editor';
import {
  createMediaCache,
  pauseAllCachedVideos,
  registerMediaCache,
  renderCompositionFrame,
  unregisterMediaCache,
} from '../engine/renderer';
import { formatTimecode, secondsToFrame } from '../engine/timecode';
import {
  findHitTextLayerAtCompPoint,
  getTextLayerScreenAnchorPct,
  isDoubleTapGesture,
  type TapPoint,
} from '../engine/textHitTest';
import { evaluateAnimatedProperty } from '../engine/keyframes';
import {
  evaluateCamera3D,
  getLayer3DGizmoHandles,
  hitTest3DGizmoAxis,
  isCamera3DTransformed,
  isLayerUsing3D,
  solveGizmoAxisDragComp,
  type GizmoAxis3D,
} from '../engine/transform3d';
import { evaluateLayerWorldTransform } from '../engine/timeline';

interface CompositionViewportProps {
  composition: Composition;
  playhead: number;
  isPlaying: boolean;
  selectedLayerId: string | null;
  mediaMap: Map<string, MediaItem>;
  prefs: WorkspacePreferences;
  accentColorHex: string;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onSeek: (time: number) => void;
  onChangeResolutionScale: (scale: 0.25 | 0.5 | 0.75 | 1) => void;
  onToggleSafeMargins: () => void;
  onToggleMotionPaths: () => void;
  onDragSelectedLayer: (dxComp: number, dyComp: number, dzComp?: number) => void;
  onOrbitCamera3D?: (dRotYDeg: number, dRotXDeg: number) => void;
  onDollyCamera3D?: (dz: number) => void;
  onResetCamera3D?: () => void;
  onSelectLayer?: (layerId: string) => void;
  onCommitTextEdit?: (layerId: string, newContent: string) => void;
  onScaleSelectedLayer?: (scaleMultiplier: number) => void;
  onCommitScaleEdit?: () => void;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onGetAudioLevels?: () => { left: number; right: number; peak: number };
  isLooping?: boolean;
  onToggleLoop?: () => void;
  playbackSpeed?: number;
  onChangePlaybackSpeed?: (speed: number) => void;
  compact?: boolean;
  aeTool?: 'select' | 'hand' | 'zoom' | 'rotate' | 'camera' | 'panBehind' | 'rect' | 'pen' | 'type';
  onRotateSelectedLayer?: (dDeg: number) => void;
  onPanBehindSelectedLayer?: (dx: number, dy: number) => void;
}

interface InlineEditState {
  layerId: string;
  layerName: string;
  draft: string;
  initial: string;
  xPct: number;
  yPct: number;
}

export const CompositionViewport: React.FC<CompositionViewportProps> = React.memo(({
  composition,
  playhead,
  isPlaying,
  selectedLayerId,
  mediaMap,
  prefs,
  accentColorHex,
  onTogglePlay,
  onStepFrame,
  onSeek,
  onChangeResolutionScale,
  onToggleSafeMargins,
  onToggleMotionPaths,
  onDragSelectedLayer,
  onOrbitCamera3D,
  onDollyCamera3D,
  onResetCamera3D,
  onSelectLayer,
  onCommitTextEdit,
  onScaleSelectedLayer,
  onCommitScaleEdit,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onGetAudioLevels,
  isLooping = true,
  onToggleLoop,
  playbackSpeed = 1,
  onChangePlaybackSpeed,
  compact = false,
  aeTool = 'select',
  onRotateSelectedLayer,
  onPanBehindSelectedLayer,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const mediaCacheRef = useRef(createMediaCache());
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [show3DGuides, setShow3DGuides] = useState(false);
  const [interactionTool, setInteractionTool] = useState<'select' | 'orbit'>('select');
  const [viewerZoom, setViewerZoom] = useState<'fit' | number>('fit');
  const [viewerPan, setViewerPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [showTransparencyGrid, setShowTransparencyGrid] = useState(false);
  const [fastPreviewMode, setFastPreviewMode] = useState<'off' | 'adaptive' | 'draft3d'>('off');
  const [inlineEdit, setInlineEdit] = useState<InlineEditState | null>(null);
  const inlineInputRef = useRef<HTMLTextAreaElement | null>(null);
  const lastTapRef = useRef<TapPoint | null>(null);
  const lastOpenedTsRef = useRef<number>(0);
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const initialPinchDistRef = useRef<number | null>(null);
  const lastPinchDistRef = useRef<number | null>(null);
  const didPinchRef = useRef<boolean>(false);
  const [pinchFeedback, setPinchFeedback] = useState<number | null>(null);
  const pinchFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [audioMeter, setAudioMeter] = useState<{ left: number; right: number; peak: number }>({
    left: 0,
    right: 0,
    peak: 0,
  });

  useEffect(() => {
    if (!onGetAudioLevels) return;
    let animId = 0;
    let active = true;
    const poll = () => {
      if (!active) return;
      const levels = onGetAudioLevels();
      setAudioMeter(levels);
      animId = requestAnimationFrame(poll);
    };
    if (isPlaying) {
      animId = requestAnimationFrame(poll);
    } else {
      setAudioMeter({ left: 0, right: 0, peak: 0 });
    }
    return () => {
      active = false;
      if (animId) cancelAnimationFrame(animId);
    };
  }, [isPlaying, onGetAudioLevels]);

  const dragStateRef = useRef<{
    active: boolean;
    mode: 'layer' | 'gizmo' | 'orbit' | 'hand' | 'rotate' | 'panBehind';
    gizmoAxis: GizmoAxis3D | null;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    movedEnough: boolean;
    canDrag: boolean;
  }>({
    active: false,
    mode: 'layer',
    gizmoAxis: null,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    movedEnough: false,
    canDrag: false,
  });

  // Compute scaled internal canvas resolution (adaptively optimized during live playback for zero lag)
  const activeResolutionScale = isPlaying ? Math.min(prefs.previewResolutionScale, 0.75) : prefs.previewResolutionScale;
  const maxPreviewDim = Math.round(720 * activeResolutionScale);
  const aspect = composition.width / Math.max(1, composition.height);
  const renderW =
    aspect >= 1 ? maxPreviewDim : Math.max(120, Math.round(maxPreviewDim * aspect));
  const renderH =
    aspect >= 1 ? Math.max(120, Math.round(maxPreviewDim / aspect)) : maxPreviewDim;

  const latestParamsRef = useRef({
    composition,
    playhead,
    isPlaying,
    isFullscreen,
    selectedLayerId,
    mediaMap,
    showSafeMargins: prefs.showSafeMargins,
    showMotionPaths: prefs.showMotionPaths,
    show3DGuides,
    renderW,
    renderH,
  });
  latestParamsRef.current = {
    composition,
    playhead,
    isPlaying,
    isFullscreen,
    selectedLayerId,
    mediaMap,
    showSafeMargins: prefs.showSafeMargins,
    showMotionPaths: prefs.showMotionPaths,
    show3DGuides,
    renderW,
    renderH,
  };

  const isRenderingRef = useRef(false);
  const needsRerenderRef = useRef(false);
  const mediaRafRef = useRef<number | null>(null);

  const scheduleRender = useCallback(() => {
    if (isRenderingRef.current) {
      needsRerenderRef.current = true;
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;
    const p = latestParamsRef.current;
    if (canvas.width !== p.renderW || canvas.height !== p.renderH) {
      canvas.width = p.renderW;
      canvas.height = p.renderH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    isRenderingRef.current = true;
    renderCompositionFrame(ctx, p.composition, p.playhead, {
      targetWidth: p.renderW,
      targetHeight: p.renderH,
      selectedLayerId: p.selectedLayerId,
      showOverlays: !p.isPlaying && !p.isFullscreen,
      showSafeMargins: p.showSafeMargins,
      showMotionPaths: p.showMotionPaths,
      show3DGuides: p.show3DGuides,
      mediaMap: p.mediaMap,
      mediaCache: mediaCacheRef.current,
      isPlaying: p.isPlaying,
      onMediaReady: () => {
        if (mediaRafRef.current !== null) return;
        mediaRafRef.current = requestAnimationFrame(() => {
          mediaRafRef.current = null;
          scheduleRender();
        });
      },
    })
      .catch(() => {
        // non-fatal frame skip
      })
      .finally(() => {
        isRenderingRef.current = false;
        if (needsRerenderRef.current) {
          needsRerenderRef.current = false;
          scheduleRender();
        }
      });
  }, []);

  useEffect(() => {
    if (!isPlaying) {
      pauseAllCachedVideos(mediaCacheRef.current);
    } else {
      setInlineEdit(null);
    }
  }, [isPlaying]);

  useEffect(() => {
    const cache = mediaCacheRef.current;
    registerMediaCache(cache);
    return () => {
      unregisterMediaCache(cache);
      pauseAllCachedVideos(cache);
      if (mediaRafRef.current !== null) {
        cancelAnimationFrame(mediaRafRef.current);
      }
      if (pinchFeedbackTimerRef.current !== null) {
        clearTimeout(pinchFeedbackTimerRef.current);
      }
      if (wheelCommitTimerRef.current !== null) {
        clearTimeout(wheelCommitTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    scheduleRender();
  }, [
    scheduleRender,
    composition,
    playhead,
    isPlaying,
    isFullscreen,
    selectedLayerId,
    mediaMap,
    prefs.showSafeMargins,
    prefs.showMotionPaths,
    show3DGuides,
    renderW,
    renderH,
  ]);

  useEffect(() => {
    if (!inlineEdit) return;
    const raf = requestAnimationFrame(() => {
      const el = inlineInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [inlineEdit?.layerId]);

  const clientToCompPoint = useCallback(
    (clientX: number, clientY: number): { compX: number; compY: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      return {
        compX: ((clientX - rect.left) / rect.width) * composition.width,
        compY: ((clientY - rect.top) / rect.height) * composition.height,
      };
    },
    [composition.width, composition.height]
  );

  const openInlineEditorForLayer = useCallback(
    (layer: Layer) => {
      if (!layer.text || !onCommitTextEdit || isPlaying) return;
      onSelectLayer?.(layer.id);
      const { xPct, yPct } = getTextLayerScreenAnchorPct(composition, layer, playhead);
      lastOpenedTsRef.current = Date.now();
      setInlineEdit({
        layerId: layer.id,
        layerName: layer.name,
        draft: layer.text.content,
        initial: layer.text.content,
        xPct,
        yPct,
      });
    },
    [composition, isPlaying, onCommitTextEdit, onSelectLayer, playhead]
  );

  const tryOpenInlineEditorAtClientPoint = useCallback(
    (clientX: number, clientY: number): boolean => {
      if (isPlaying || !onCommitTextEdit) return false;
      const pt = clientToCompPoint(clientX, clientY);
      if (!pt) return false;
      const hitLayer = findHitTextLayerAtCompPoint(composition, playhead, pt.compX, pt.compY);
      if (hitLayer) {
        openInlineEditorForLayer(hitLayer);
        return true;
      }
      return false;
    },
    [clientToCompPoint, composition, isPlaying, onCommitTextEdit, openInlineEditorForLayer, playhead]
  );

  const inlineEditRef = useRef<InlineEditState | null>(null);
  inlineEditRef.current = inlineEdit;

  const commitInlineEdit = useCallback(() => {
    const cur = inlineEditRef.current;
    if (!cur) return;
    inlineEditRef.current = null;
    setInlineEdit(null);
    if (cur.draft !== cur.initial) {
      onCommitTextEdit?.(cur.layerId, cur.draft);
    }
  }, [onCommitTextEdit]);

  const cancelInlineEdit = useCallback(() => {
    inlineEditRef.current = null;
    setInlineEdit(null);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isPlaying || inlineEdit) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      initialPinchDistRef.current = dist;
      lastPinchDistRef.current = dist;
      didPinchRef.current = true;
      if (dragStateRef.current.active && dragStateRef.current.movedEnough) {
        onCommitHistoryGesture?.();
      }
      dragStateRef.current.active = false;
      onBeginHistoryGesture?.();

      // If no layer selected, auto-select clip under pinch midpoint
      if (!selectedLayerId && onSelectLayer) {
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const pt = clientToCompPoint(midX, midY);
        if (pt) {
          const hitText = findHitTextLayerAtCompPoint(composition, playhead, pt.compX, pt.compY);
          if (hitText) {
            onSelectLayer(hitText.id);
          } else {
            const activeLayers = composition.layers.filter(
              (l) => l.visible && !l.locked && playhead >= l.startTime + l.inPoint && playhead <= l.startTime + l.outPoint
            );
            if (activeLayers.length > 0) {
              onSelectLayer(activeLayers[0].id);
            }
          }
        }
      }
    } else if (pointersRef.current.size === 1) {
      if (compact && aeTool === 'zoom') {
        setViewerZoom((prev) => {
          const cur = prev === 'fit' ? 1 : prev;
          const next = e.altKey ? Math.max(0.25, cur * 0.5) : Math.min(2, cur * 2);
          return next;
        });
        return;
      }

      const wantsHand = compact && aeTool === 'hand';
      const wantsRotate = compact && aeTool === 'rotate' && Boolean(selectedLayerId) && Boolean(onRotateSelectedLayer);
      const wantsPanBehind = compact && aeTool === 'panBehind' && Boolean(selectedLayerId) && Boolean(onPanBehindSelectedLayer);
      const wantsOrbit = (interactionTool === 'orbit' || aeTool === 'camera' || e.altKey) && Boolean(onOrbitCamera3D);
      let gizmoAxis: GizmoAxis3D | null = null;

      if (!wantsHand && !wantsRotate && !wantsPanBehind && !wantsOrbit && selectedLayerId) {
        const selLayer = composition.layers.find((l) => l.id === selectedLayerId);
        const pt = clientToCompPoint(e.clientX, e.clientY);
        if (selLayer && isLayerUsing3D(selLayer) && pt) {
          const world = evaluateLayerWorldTransform(selLayer, composition.layers, playhead);
          const cam3d = evaluateCamera3D(composition, playhead);
          const gizmo = getLayer3DGizmoHandles(
            world,
            composition.width,
            composition.height,
            cam3d,
            1
          );
          gizmoAxis = hitTest3DGizmoAxis(pt.compX, pt.compY, gizmo, 26);
        }
      }

      const mode = wantsHand
        ? 'hand'
        : wantsOrbit
        ? 'orbit'
        : wantsRotate
        ? 'rotate'
        : wantsPanBehind
        ? 'panBehind'
        : gizmoAxis
        ? 'gizmo'
        : 'layer';

      dragStateRef.current = {
        active: true,
        mode,
        gizmoAxis,
        startX: e.clientX,
        startY: e.clientY,
        lastX: e.clientX,
        lastY: e.clientY,
        movedEnough: false,
        canDrag: wantsHand || wantsOrbit || Boolean(selectedLayerId),
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2 && onScaleSelectedLayer && lastPinchDistRef.current) {
      const pts = Array.from(pointersRef.current.values());
      const currentDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      if (lastPinchDistRef.current > 8 && currentDist > 8) {
        const deltaRatio = currentDist / lastPinchDistRef.current;
        if (Math.abs(deltaRatio - 1) > 0.001) {
          onScaleSelectedLayer(deltaRatio);
          const targetLyr = composition.layers.find((l) => l.id === selectedLayerId);
          if (targetLyr) {
            const curVal = evaluateAnimatedProperty(targetLyr.properties.scaleX, playhead);
            setPinchFeedback(Math.round(curVal * deltaRatio));
          }
        }
      }
      lastPinchDistRef.current = currentDist;
      return;
    }

    const drag = dragStateRef.current;
    if (!drag.active || !drag.canDrag || !canvasRef.current) return;
    if (!drag.movedEnough) {
      const totalDist = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
      if (totalDist < 5) return;
      drag.movedEnough = true;
      drag.lastX = drag.startX;
      drag.lastY = drag.startY;
      onBeginHistoryGesture?.();
    }

    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPx = e.clientX - drag.lastX;
    const dyPx = e.clientY - drag.lastY;
    drag.lastX = e.clientX;
    drag.lastY = e.clientY;

    const dxComp = (dxPx / rect.width) * composition.width;
    const dyComp = (dyPx / rect.height) * composition.height;

    if (drag.mode === 'hand') {
      setViewerPan((prev) => ({ x: prev.x + dxPx, y: prev.y + dyPx }));
      return;
    }

    if (drag.mode === 'rotate' && onRotateSelectedLayer) {
      onRotateSelectedLayer(dxPx * 0.45);
      return;
    }

    if (drag.mode === 'panBehind' && onPanBehindSelectedLayer) {
      onPanBehindSelectedLayer(dxComp, dyComp);
      return;
    }

    if (drag.mode === 'orbit' && onOrbitCamera3D) {
      onOrbitCamera3D(dxPx * 0.35, -dyPx * 0.35);
      return;
    }

    if (drag.mode === 'gizmo' && drag.gizmoAxis && selectedLayerId) {
      const selLayer = composition.layers.find((l) => l.id === selectedLayerId);
      if (selLayer) {
        const world = evaluateLayerWorldTransform(selLayer, composition.layers, playhead);
        const cam3d = evaluateCamera3D(composition, playhead);
        const gizmo = getLayer3DGizmoHandles(
          world,
          composition.width,
          composition.height,
          cam3d,
          1
        );
        const delta3 = solveGizmoAxisDragComp(dxComp, dyComp, drag.gizmoAxis, gizmo);
        onDragSelectedLayer(delta3.dx, delta3.dy, delta3.dz);
        return;
      }
    }

    onDragSelectedLayer(dxComp, dyComp);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      initialPinchDistRef.current = null;
      lastPinchDistRef.current = null;
      if (didPinchRef.current) {
        didPinchRef.current = false;
        if (onCommitScaleEdit) {
          onCommitScaleEdit();
        } else {
          onCommitHistoryGesture?.();
        }
        if (pinchFeedbackTimerRef.current) clearTimeout(pinchFeedbackTimerRef.current);
        pinchFeedbackTimerRef.current = setTimeout(() => {
          setPinchFeedback(null);
        }, 900);
      }
    }

    const drag = dragStateRef.current;
    if (!drag.active) return;
    drag.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (drag.movedEnough) {
      onCommitHistoryGesture?.();
      lastTapRef.current = null;
      return;
    }

    if (isPlaying) {
      lastTapRef.current = null;
      return;
    }

    const now = Date.now();
    const tap: TapPoint = { x: e.clientX, y: e.clientY, timeMs: now };
    if (isDoubleTapGesture(lastTapRef.current, tap)) {
      lastTapRef.current = null;
      tryOpenInlineEditorAtClientPoint(e.clientX, e.clientY);
      return;
    }

    lastTapRef.current = tap;
    const pt = clientToCompPoint(e.clientX, e.clientY);
    if (pt && onSelectLayer) {
      const hitText = findHitTextLayerAtCompPoint(composition, playhead, pt.compX, pt.compY);
      if (hitText && hitText.id !== selectedLayerId) {
        onSelectLayer(hitText.id);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (e.ctrlKey && onScaleSelectedLayer) {
      e.preventDefault();
      onBeginHistoryGesture?.();
      const delta = -e.deltaY * 0.01;
      const factor = 1 + Math.max(-0.25, Math.min(0.25, delta));
      onScaleSelectedLayer(factor);
      const targetLyr = composition.layers.find((l) => l.id === selectedLayerId);
      if (targetLyr) {
        const curVal = evaluateAnimatedProperty(targetLyr.properties.scaleX, playhead);
        setPinchFeedback(Math.round(curVal * factor));
        if (wheelCommitTimerRef.current) clearTimeout(wheelCommitTimerRef.current);
        wheelCommitTimerRef.current = setTimeout(() => {
          wheelCommitTimerRef.current = null;
          if (onCommitScaleEdit) {
            onCommitScaleEdit();
          } else {
            onCommitHistoryGesture?.();
          }
        }, 350);
        if (pinchFeedbackTimerRef.current) clearTimeout(pinchFeedbackTimerRef.current);
        pinchFeedbackTimerRef.current = setTimeout(() => {
          setPinchFeedback(null);
        }, 900);
      }
    } else if ((interactionTool === 'orbit' || show3DGuides) && onDollyCamera3D) {
      e.preventDefault();
      onBeginHistoryGesture?.();
      onDollyCamera3D(e.deltaY * 0.45);
      if (wheelCommitTimerRef.current) clearTimeout(wheelCommitTimerRef.current);
      wheelCommitTimerRef.current = setTimeout(() => {
        wheelCommitTimerRef.current = null;
        onCommitHistoryGesture?.();
      }, 300);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (Date.now() - lastOpenedTsRef.current < 260) return;
    tryOpenInlineEditorAtClientPoint(e.clientX, e.clientY);
  };

  const selectedTextLayer = useMemo(
    () =>
      composition.layers.find(
        (l) => l.id === selectedLayerId && l.type === 'text' && l.visible && !l.locked
      ) || null,
    [composition.layers, selectedLayerId]
  );

  const hasAny3D = useMemo(() => {
    const cam3d = evaluateCamera3D(composition, playhead);
    return isCamera3DTransformed(cam3d) || composition.layers.some((l) => isLayerUsing3D(l));
  }, [composition, playhead]);

  const containerClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-[#050608] flex flex-col'
    : compact
    ? 'relative flex-1 min-h-0 flex flex-col bg-[#1b1b1b]'
    : 'relative flex-1 min-h-0 flex flex-col bg-[#08090c]';

  return (
    <div className={containerClass}>
      {/* Canvas Stage */}
      <div
        className={`flex-1 min-h-0 flex items-center justify-center overflow-hidden relative ${
          compact ? 'p-1.5 bg-[#1b1b1b]' : 'p-2.5 sm:p-4 bg-[#07090d]'
        }`}
      >
        <div
          className={`relative flex items-center justify-center max-h-full max-w-full overflow-hidden ${
            compact
              ? 'rounded-none border border-[#101010] shadow-[0_14px_45px_rgba(0,0,0,0.8)]'
              : 'rounded-lg border border-white/[0.06] shadow-[0_24px_75px_rgba(0,0,0,0.75)]'
          } bg-black`}
          style={{
            aspectRatio: `${composition.width} / ${composition.height}`,
            height: aspect < 1 ? '100%' : 'auto',
            width: aspect >= 1 ? '100%' : 'auto',
            maxWidth: '100%',
            maxHeight: '100%',
            transform:
              compact && (viewerZoom !== 'fit' || viewerPan.x !== 0 || viewerPan.y !== 0)
                ? `translate(${viewerPan.x}px, ${viewerPan.y}px) scale(${viewerZoom === 'fit' ? 1 : viewerZoom})`
                : undefined,
            backgroundImage:
              compact && showTransparencyGrid
                ? 'linear-gradient(45deg, #2a2a2a 25%, transparent 25%), linear-gradient(-45deg, #2a2a2a 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #2a2a2a 75%), linear-gradient(-45deg, transparent 75%, #2a2a2a 75%)'
                : undefined,
            backgroundSize: compact && showTransparencyGrid ? '16px 16px' : undefined,
            backgroundPosition:
              compact && showTransparencyGrid ? '0 0, 0 8px, 8px -8px, -8px 0px' : undefined,
          }}
        >
          <canvas
            ref={canvasRef}
            data-testid="composition-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={handleDoubleClick}
            onWheel={handleWheel}
            className={`w-full h-full block touch-none ${
              aeTool === 'hand' || interactionTool === 'orbit' || aeTool === 'camera'
                ? 'cursor-grab active:cursor-grabbing'
                : aeTool === 'zoom'
                ? 'cursor-zoom-in'
                : 'cursor-crosshair'
            }`}
          />

          {pinchFeedback !== null && (
            <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none z-30 px-3 py-1.5 rounded-lg bg-[#0e1118]/90 border border-white/[0.12] backdrop-blur-md shadow-xl flex items-center gap-2">
              <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
              <span className="text-xs font-mono-tabular font-medium text-white">
                Scale {pinchFeedback}%
              </span>
            </div>
          )}

          <div
            className={`${
              compact ? 'hidden lg:flex text-[10px]' : 'flex text-[11px]'
            } absolute top-1.5 left-2 pointer-events-none font-mono-tabular text-[#8a8a8a] items-center gap-1.5 max-w-[calc(100%-16px)] truncate`}
          >
            {compact && (
              <span className="text-[#9e9e9e] font-sans font-normal">
                {interactionTool === 'orbit' || aeTool === 'camera' ? 'Custom View 1' : 'Active Camera'}
              </span>
            )}
            <span className="truncate opacity-75">
              {compact ? `(${composition.width}×${composition.height})` : `${composition.width}×${composition.height} · ${composition.fps} fps`}
            </span>
          </div>
        </div>

        {selectedTextLayer && !isPlaying && !inlineEdit && !compact && (
          <div className="hidden sm:flex absolute bottom-2.5 right-3.5 pointer-events-none items-center gap-1.5 text-[11px] text-slate-400 whitespace-nowrap">
            <Type className="w-3 h-3 text-cyan-300/80" />
            <span>
              {interactionTool === 'orbit'
                ? 'Drag canvas to orbit 3D camera · Scroll to dolly'
                : 'Double-tap text to edit · Drag X/Y/Z handles in 3D'}
            </span>
          </div>
        )}

        {/* Inline Double-Tap Text Editor Overlay (stage-level so 9:16 frames never squish the editor) */}
        {inlineEdit && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onClick={commitInlineEdit}
            className="absolute inset-0 z-30 bg-black/55 backdrop-blur-[2px] flex items-center justify-center p-4"
          >
            <div
              data-testid="inline-text-editor"
              onClick={(e) => e.stopPropagation()}
              style={{
                top: `${Math.max(22, Math.min(78, inlineEdit.yPct))}%`,
              }}
              className="relative w-full max-w-[330px] -translate-y-1/2 self-start rounded-xl bg-[#0e1118] border border-white/[0.12] shadow-[0_24px_64px_rgba(0,0,0,0.92)] p-3.5 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-white truncate inline-flex items-center gap-1.5">
                  <Type className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                  <span className="truncate">{inlineEdit.layerName}</span>
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={cancelInlineEdit}
                    aria-label="Cancel text edit"
                    className="h-7 w-7 rounded-md hover:bg-white/[0.08] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="inline-text-commit-btn"
                    onClick={commitInlineEdit}
                    style={{ backgroundColor: accentColorHex }}
                    aria-label="Apply text edit"
                    className="h-7 px-3 rounded-md text-[11.5px] font-medium text-black inline-flex items-center gap-1 hover:brightness-110 transition-all"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Done
                  </button>
                </div>
              </div>
              <textarea
                ref={inlineInputRef}
                data-testid="inline-text-input"
                rows={2}
                value={inlineEdit.draft}
                onChange={(e) =>
                  setInlineEdit((cur) => (cur ? { ...cur, draft: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    cancelInlineEdit();
                  } else if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    commitInlineEdit();
                  }
                }}
                placeholder="Enter text..."
                className="w-full p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.08] focus:border-cyan-400/70 text-sm font-normal text-white resize-none leading-snug focus:outline-none"
              />
              <p className="text-[11px] text-slate-400">
                Enter to apply · Shift+Enter for new line · Esc to cancel
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Transport & Preview Controls Bar */}
      {compact ? (
        <div className="h-[24px] px-1 sm:px-2 gap-1 sm:gap-1.5 border-t border-[#141414] bg-[#232323] flex items-center justify-between shrink-0 select-none overflow-x-auto no-scrollbar text-[10px]">
          {/* Left: Magnification, Safe Margins, Motion Paths, Transparency Grid, Timecode */}
          <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
            <select
              aria-label="Viewer Magnification"
              title="Magnification Ratio Popup"
              value={viewerZoom === 'fit' ? 'fit' : String(viewerZoom)}
              onChange={(e) => {
                const v = e.target.value;
                if (v === 'fit') {
                  setViewerZoom('fit');
                  setViewerPan({ x: 0, y: 0 });
                } else {
                  setViewerZoom(Number(v));
                }
              }}
              className="h-4 px-1 rounded-[2px] bg-transparent hover:bg-[#2f2f2f] border border-transparent hover:border-[#3c3c3c] font-mono-tabular text-[#b8b8b8] hover:text-white cursor-pointer focus:outline-none"
            >
              <option value="fit" className="bg-[#232323]">Fit</option>
              <option value="0.25" className="bg-[#232323]">25%</option>
              <option value="0.5" className="bg-[#232323]">50%</option>
              <option value="1" className="bg-[#232323]">100%</option>
              <option value="2" className="bg-[#232323]">200%</option>
            </select>

            <button
              type="button"
              onClick={onToggleSafeMargins}
              aria-label="Toggle title safe margins"
              title="Choose Grid and Guide Options (Title/Action Safe)"
              className={`h-4 w-4 rounded-[2px] flex items-center justify-center transition-colors ${
                prefs.showSafeMargins
                  ? 'text-[#4ea1ff]'
                  : 'text-[#8e8e8e] hover:text-white'
              }`}
            >
              <Crosshair className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={onToggleMotionPaths}
              aria-label="Toggle motion paths"
              title="Toggle Mask and Shape Path Visibility"
              className={`h-4 w-4 rounded-[2px] hidden sm:flex items-center justify-center transition-colors ${
                prefs.showMotionPaths
                  ? 'text-[#4ea1ff]'
                  : 'text-[#8e8e8e] hover:text-white'
              }`}
            >
              <Spline className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => setShowTransparencyGrid((v) => !v)}
              aria-label="Toggle Transparency Grid"
              title="Toggle Transparency Grid"
              className={`h-4 w-4 rounded-[2px] flex items-center justify-center transition-colors ${
                showTransparencyGrid
                  ? 'text-[#4ea1ff]'
                  : 'text-[#8e8e8e] hover:text-white'
              }`}
            >
              <svg viewBox="0 0 12 12" className="w-2.5 h-2.5 fill-current">
                <rect x="0" y="0" width="4" height="4" opacity="0.85" />
                <rect x="8" y="0" width="4" height="4" opacity="0.85" />
                <rect x="4" y="4" width="4" height="4" opacity="0.85" />
                <rect x="0" y="8" width="4" height="4" opacity="0.85" />
                <rect x="8" y="8" width="4" height="4" opacity="0.85" />
              </svg>
            </button>

            <div className="h-3 w-px bg-[#141414]" />

            <span
              data-testid="transport-timecode"
              className="font-mono-tabular font-normal text-[#4ea1ff] text-[10px] whitespace-nowrap"
            >
              {formatTimecode(playhead, composition.fps)}
            </span>
          </div>

          {/* Mobile-only compact transport (hidden on lg+ because AE Desktop uses the Preview dock on top-right) */}
          <div className="flex lg:hidden items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onSeek(0)}
              aria-label="Jump to start"
              title="Jump to Start (Home)"
              className="h-5 w-5 flex items-center justify-center rounded-[2px] hover:bg-white/[0.08] text-slate-300"
            >
              <SkipBack className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => onStepFrame(-1)}
              aria-label="Previous frame"
              title="Step Previous Frame"
              className="h-5 w-5 flex items-center justify-center rounded-[2px] hover:bg-white/[0.08] text-slate-300"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause composition' : 'Play composition'}
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
              className="h-5 w-6 mx-0.5 bg-[#303030] hover:bg-[#3b3b3b] border border-[#141414] text-[#4ea1ff] flex items-center justify-center rounded-[2px]"
            >
              {isPlaying ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current ml-0.5" />}
            </button>
            <button
              type="button"
              onClick={() => onStepFrame(1)}
              aria-label="Next frame"
              title="Step Next Frame"
              className="h-5 w-5 flex items-center justify-center rounded-[2px] hover:bg-white/[0.08] text-slate-300"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Right: Resolution Factor, Fast Previews, 3D View, Guides, Reset, Maximize */}
          <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0">
            <select
              aria-label="Preview resolution"
              title="Resolution / Down Sample Factor"
              value={prefs.previewResolutionScale}
              onChange={(e) => onChangeResolutionScale(Number(e.target.value) as 0.25 | 0.5 | 0.75 | 1)}
              className="h-4 px-0.5 sm:px-1 rounded-[2px] bg-transparent hover:bg-[#2f2f2f] font-mono-tabular text-[#b8b8b8] hover:text-white cursor-pointer focus:outline-none"
            >
              <option value={1} className="bg-[#232323]">(Full)</option>
              <option value={0.75} className="bg-[#232323]">(Third)</option>
              <option value={0.5} className="bg-[#232323]">(Half)</option>
              <option value={0.25} className="bg-[#232323]">(Quarter)</option>
            </select>

            <select
              aria-label="Fast Previews"
              title="Fast Previews"
              value={fastPreviewMode}
              onChange={(e) => setFastPreviewMode(e.target.value as 'off' | 'adaptive' | 'draft3d')}
              className="hidden sm:block h-4 px-1 rounded-[2px] bg-transparent hover:bg-[#2f2f2f] text-[#b8b8b8] hover:text-white cursor-pointer focus:outline-none"
            >
              <option value="off" className="bg-[#232323]">Off (Final)</option>
              <option value="adaptive" className="bg-[#232323]">Adaptive Res</option>
              <option value="draft3d" className="bg-[#232323]">Draft 3D</option>
            </select>

            <button
              type="button"
              data-testid="viewport-tool-toggle"
              onClick={() => setInteractionTool((t) => (t === 'select' ? 'orbit' : 'select'))}
              aria-label={interactionTool === 'orbit' ? 'Switch to Active Camera Select' : 'Switch to 3D Camera Orbit'}
              title="3D View"
              className={`h-4 px-1 rounded-[2px] hidden md:flex items-center gap-1 ${
                interactionTool === 'orbit'
                  ? 'text-[#4ea1ff]'
                  : 'text-[#b8b8b8] hover:text-white'
              }`}
            >
              <span>{interactionTool === 'orbit' ? 'Custom View' : 'Active Camera'}</span>
            </button>

            <span className="hidden lg:inline text-[#8e8e8e] text-[10px]">1 View</span>

            <button
              type="button"
              data-testid="viewport-3d-grid-toggle"
              onClick={() => setShow3DGuides((v) => !v)}
              aria-label="Toggle 3D stage grid and camera guides"
              title="3D Floor Grid & Axis Guides"
              className={`h-4 w-4 flex items-center justify-center rounded-[2px] ${
                show3DGuides || hasAny3D
                  ? 'text-[#4ea1ff]'
                  : 'text-[#8e8e8e] hover:text-white'
              }`}
            >
              <Box className="w-3 h-3" />
            </button>

            {hasAny3D && onResetCamera3D && (
              <button
                type="button"
                onClick={onResetCamera3D}
                aria-label="Reset 3D camera"
                title="Reset 3D Camera"
                className="h-4 w-4 flex items-center justify-center rounded-[2px] text-[#8e8e8e] hover:text-white"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? 'Exit fullscreen preview' : 'Fullscreen preview'}
              title={isFullscreen ? 'Exit Fullscreen' : 'Maximize Panel'}
              className="h-4 w-4 flex items-center justify-center rounded-[2px] text-[#8e8e8e] hover:text-white"
            >
              {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
          </div>
        </div>
      ) : (
        <div className="h-11 px-3.5 gap-2 border-t border-white/[0.06] bg-[#0c0f16] flex items-center justify-between shrink-0 select-none overflow-x-auto no-scrollbar">
          {/* Left: Timecode, Frame number & Live Stereo VU Meter */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="flex flex-col">
              <div className="flex items-center gap-1 font-mono-tabular leading-tight">
                <span
                  data-testid="transport-timecode"
                  style={{ color: accentColorHex }}
                  className="text-xs font-semibold whitespace-nowrap"
                >
                  {formatTimecode(playhead, composition.fps)}
                </span>
                <span className="hidden md:inline text-[10.5px] text-slate-500 whitespace-nowrap">
                  / {formatTimecode(composition.duration, composition.fps)}
                </span>
              </div>
              <span className="text-[10px] font-mono-tabular text-slate-500">
                Frame {secondsToFrame(playhead, composition.fps)}
              </span>
            </div>

            {/* Stereo VU Peak LED Meter */}
            <div
              title="Master Audio VU Meter (dB)"
              className="hidden md:flex items-center gap-1.5"
            >
              <Volume2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <div className="flex flex-col gap-0.5">
                <div className="w-12 h-1 bg-white/[0.07] rounded-full overflow-hidden flex">
                  <div
                    style={{ width: `${Math.round(audioMeter.left * 100)}%` }}
                    className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-[width] duration-75"
                  />
                </div>
                <div className="w-12 h-1 bg-white/[0.07] rounded-full overflow-hidden flex">
                  <div
                    style={{ width: `${Math.round(audioMeter.right * 100)}%` }}
                    className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-rose-500 transition-[width] duration-75"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Center: Playback Transport Controls */}
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => onSeek(0)}
              aria-label="Jump to start"
              title="Jump to Start (Home)"
              className="h-8 w-8 flex items-center justify-center rounded hover:bg-white/[0.08] text-slate-300 active:scale-95 transition-all"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onStepFrame(-1)}
              aria-label="Previous frame"
              title="Step Previous Frame (Left Arrow)"
              className="h-8 w-8 flex items-center justify-center rounded hover:bg-white/[0.08] text-slate-300 active:scale-95 transition-all"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              aria-label={isPlaying ? 'Pause composition' : 'Play composition'}
              title={isPlaying ? 'Pause (Space / K)' : 'Play (Space / L)'}
              style={{ backgroundColor: accentColorHex }}
              className="h-8 w-10 mx-1 text-black hover:brightness-110 flex items-center justify-center rounded active:scale-95 transition-all"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onStepFrame(1)}
              aria-label="Next frame"
              title="Step Next Frame (Right Arrow)"
              className="h-8 w-8 flex items-center justify-center rounded hover:bg-white/[0.08] text-slate-300 active:scale-95 transition-all"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {onToggleLoop && (
              <button
                type="button"
                onClick={onToggleLoop}
                aria-label={isLooping ? 'Disable loop playback' : 'Enable loop playback'}
                title={isLooping ? 'Looping Enabled' : 'Looping Disabled'}
                className={`h-8 w-8 flex items-center justify-center rounded transition-colors ${
                  isLooping
                    ? 'bg-white/[0.08] text-cyan-300'
                    : 'text-slate-500 hover:text-slate-300 hover:bg-white/[0.06]'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Right: Playback Speed, Proxy Resolution, Guides & Fullscreen */}
          <div className="flex items-center gap-1 shrink-0">
            {onChangePlaybackSpeed && (
              <select
                aria-label="Playback speed"
                title="Playback Speed"
                value={playbackSpeed ?? 1}
                onChange={(e) => onChangePlaybackSpeed(Number(e.target.value))}
                className="h-7 px-2 text-[11px] bg-[#0c0f16] border-white/[0.06] rounded-md border font-mono-tabular text-slate-300 hover:text-white hover:border-white/[0.14] transition-colors cursor-pointer"
              >
                <option value={0.25}>0.25×</option>
                <option value={0.5}>0.5×</option>
                <option value={1}>1.0×</option>
                <option value={1.5}>1.5×</option>
                <option value={2}>2.0×</option>
              </select>
            )}

            <select
              aria-label="Preview resolution"
              title="Proxy Quality"
              value={prefs.previewResolutionScale}
              onChange={(e) => onChangeResolutionScale(Number(e.target.value) as 0.25 | 0.5 | 0.75 | 1)}
              className="h-7 px-2 text-[11px] bg-[#0c0f16] border-white/[0.06] rounded-md border font-mono-tabular text-slate-300 hover:text-white hover:border-white/[0.14] transition-colors cursor-pointer"
            >
              <option value={0.25}>1/4 Proxy</option>
              <option value={0.5}>Half</option>
              <option value={0.75}>3/4</option>
              <option value={1}>Full</option>
            </select>
            <button
              type="button"
              data-testid="viewport-tool-toggle"
              onClick={() => setInteractionTool((t) => (t === 'select' ? 'orbit' : 'select'))}
              aria-label={interactionTool === 'orbit' ? 'Switch to layer select tool' : 'Orbit 3D camera'}
              title={interactionTool === 'orbit' ? '3D Orbit Camera Tool Active (Alt+Drag also orbits)' : 'Switch to 3D Camera Orbit Tool'}
              className={`h-7 px-2 text-[11px] flex items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                interactionTool === 'orbit'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
              }`}
            >
              {interactionTool === 'orbit' ? (
                <Orbit className="w-3.5 h-3.5" />
              ) : (
                <MousePointer2 className="w-3.5 h-3.5" />
              )}
              <span className="hidden md:inline">{interactionTool === 'orbit' ? 'Orbit' : 'Select'}</span>
            </button>
            <button
              type="button"
              data-testid="viewport-3d-grid-toggle"
              onClick={() => setShow3DGuides((v) => !v)}
              aria-label="Toggle 3D stage grid and camera guides"
              title="3D Floor Grid & Axis Guides"
              className={`h-7 px-2 text-[11px] flex items-center justify-center gap-1 rounded-md font-medium transition-colors ${
                show3DGuides || hasAny3D
                  ? 'bg-white/[0.09] text-cyan-300'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
              }`}
            >
              <Box className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">3D</span>
            </button>
            {hasAny3D && onResetCamera3D && (
              <button
                type="button"
                onClick={onResetCamera3D}
                aria-label="Reset 3D camera"
                title="Reset 3D Camera Orbit & Depth"
                className="h-7 w-7 flex items-center justify-center rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onToggleSafeMargins}
              aria-label="Toggle title safe margins"
              title="Title Safe Margins"
              className={`h-8 w-8 hidden sm:flex items-center justify-center rounded-md transition-colors ${
                prefs.showSafeMargins
                  ? 'bg-white/[0.09] text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
              }`}
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleMotionPaths}
              aria-label="Toggle motion paths"
              title="Motion Paths"
              className={`h-8 w-8 hidden sm:flex items-center justify-center rounded-md transition-colors ${
                prefs.showMotionPaths
                  ? 'bg-white/[0.09] text-white'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-white/[0.06]'
              }`}
            >
              <Spline className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              aria-label={isFullscreen ? 'Exit fullscreen preview' : 'Fullscreen preview (F)'}
              title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
              className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 hover:text-white transition-colors"
            >
              {isFullscreen ? (
                <Minimize2 className="w-4 h-4" />
              ) : (
                <Maximize2 className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
});
