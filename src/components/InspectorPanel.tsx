import React, { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Clock,
  Copy,
  Flag,
  Layers,
  Link2,
  Music2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Spline,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { type AlteoFfxPreset, parseFfxFile } from '../engine/ffxPreset';
import type {
  BlendMode,
  Composition,
  EffectInstance,
  EffectType,
  Keyframe,
  Layer,
  LayerMask,
  MaskShapeType,
  ShapePrimitiveType,
  TextPresetId,
} from '../types/editor';
import { EFFECT_CATALOG, createEffectInstance, getEffectDefinition } from '../engine/colorAndEffects';
import {
  buildVelocityPresetKeyframes,
  doesLayerHaveMisalignedKeyframes,
  evaluateAnimatedProperty,
  type VelocityPresetId,
} from '../engine/keyframes';
import { KeyframeDiamondIcon, StopwatchIcon } from './Icons';
import { GraphEditor, type GraphFocusTarget } from './GraphEditor';
import { wouldCreateParentCycle } from '../engine/timeline';

export type InspectorTabId =
  | 'transform'
  | 'graph'
  | 'effects'
  | 'masks'
  | 'text'
  | 'shape'
  | 'timeAudio';

interface InspectorPanelProps {
  composition: Composition;
  selectedLayer: Layer | null;
  playhead: number;
  activeTab: InspectorTabId;
  accentColorHex: string;
  copiedKeyframes: Keyframe[];
  copiedLayerProps: Partial<Layer> | null;
  graphTarget?: GraphFocusTarget | null;
  onOpenGraphForSegment?: (layerId: string, propKey: string, keyframeId: string) => void;
  onToggleTimeRemapShortcut?: (layerId: string) => void;
  onEasyEaseLayerKeyframes?: (layerId: string) => void;
  onChangeTab: (tab: InspectorTabId) => void;
  onUpdateLayer: (layerId: string, patch: Partial<Layer>) => void;
  onSetPropertyValue: (layerId: string, propKey: string, value: number) => void;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onToggleStopwatch: (layerId: string, propKey: string) => void;
  onAddKeyframeAtPlayhead: (layerId: string, propKey: string) => void;
  onUpdatePropertyKeyframes: (
    layerId: string,
    propKey: string,
    keyframes: Keyframe[],
    recordHistory?: boolean
  ) => void;
  onCopyKeyframes: (kfs: Keyframe[]) => void;
  onPasteKeyframes: (layerId: string, propKey: string) => void;
  onCopyLayerProperties: (layer: Layer) => void;
  onPasteLayerProperties: (layerId: string) => void;
  onSetCameraProp: (axis: 'x' | 'y' | 'z' | 'zoom' | 'rotX' | 'rotY' | 'rotZ' | 'fov', value: number) => void;
  onToggleCameraStopwatch: (axis: 'x' | 'y' | 'z' | 'zoom' | 'rotX' | 'rotY' | 'rotZ' | 'fov') => void;
  onResetCamera?: () => void;
  onSeek: (time: number) => void;
  onOpenMediaForReplace: () => void;
  ffxPresets: AlteoFfxPreset[];
  onOpenFfxPresets: () => void;
  onQuickApplyFfx: (preset: AlteoFfxPreset) => void;
  onImportFfxPreset: (preset: AlteoFfxPreset) => Promise<void> | void;
  onMarkBeat?: () => void;
  onAutoDetectBeats?: () => void;
  onDeleteBeatMarker?: (markerId: string) => void;
  onClearBeatMarkers?: () => void;
  onImportAudio?: () => void;
  isDetectingBeats?: boolean;
  onFitKeyframesToClip?: (layerId: string, scope?: 'all' | 'timeRemap' | 'effects') => void;
}

const FONT_FAMILIES = [
  'Outfit',
  'Manrope',
  'Oswald',
  'Playfair Display',
  'Bricolage Grotesque',
  'JetBrains Mono',
];

const FEATURED_EFFECT_CHIPS: Array<{ type: EffectType; label: string }> = [
  { type: 'twixtorPro', label: 'Twixtor Pro' },
  { type: 'deepGlow', label: 'Deep Glow' },
  { type: 'liquidGlass', label: 'Liquid Glass' },
  { type: 'sShake', label: 'S_Shake' },
  { type: 'magicBulletLooks', label: 'Magic Bullet Looks' },
];

const CREATOR_STACK_COMBOS: Array<{ name: string; types: EffectType[] }> = [
  { name: 'Impact Shake', types: ['sShake', 'opticsCompensation'] },
  { name: 'Cyber Glow', types: ['deepGlow', 'chromaticAberration'] },
  { name: 'Film Look', types: ['magicBulletLooks', 'sFilmDamage'] },
  { name: 'Slow-Mo Pro', types: ['twixtorPro', 'directionalBlur'] },
  { name: 'Liquid Glass', types: ['liquidGlass', 'colorGrading'] },
];

export const InspectorPanel: React.FC<InspectorPanelProps> = React.memo(({
  composition,
  selectedLayer,
  playhead,
  activeTab,
  accentColorHex,
  copiedKeyframes,
  copiedLayerProps,
  graphTarget,
  onOpenGraphForSegment,
  onToggleTimeRemapShortcut,
  onEasyEaseLayerKeyframes,
  onChangeTab,
  onUpdateLayer,
  onSetPropertyValue,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onToggleStopwatch,
  onAddKeyframeAtPlayhead,
  onUpdatePropertyKeyframes,
  onCopyKeyframes,
  onPasteKeyframes,
  onCopyLayerProperties,
  onPasteLayerProperties,
  onSetCameraProp,
  onToggleCameraStopwatch,
  onResetCamera,
  onSeek,
  onOpenMediaForReplace,
  ffxPresets,
  onOpenFfxPresets,
  onQuickApplyFfx,
  onImportFfxPreset,
  onMarkBeat,
  onAutoDetectBeats,
  onDeleteBeatMarker,
  onClearBeatMarkers,
  onImportAudio,
  isDetectingBeats = false,
  onFitKeyframesToClip,
}) => {
  const [fxSearch, setFxSearch] = useState('');
  const [preferredGraphProp, setPreferredGraphProp] = useState<string | null>(null);
  const [localGraphTarget, setLocalGraphTarget] = useState<GraphFocusTarget | null>(null);
  const [ffxFeedback, setFfxFeedback] = useState<string | null>(null);
  const [collapsedFxIds, setCollapsedFxIds] = useState<Record<string, boolean>>({});
  const sliderDraggingRef = useRef(false);

  const beginSliderGesture = () => {
    if (!onBeginHistoryGesture) return;
    sliderDraggingRef.current = true;
    onBeginHistoryGesture();
    const finish = () => {
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      sliderDraggingRef.current = false;
      onCommitHistoryGesture?.();
    };
    window.addEventListener('pointerup', finish, { once: true });
    window.addEventListener('pointercancel', finish, { once: true });
  };

  const commitSliderOnBlur = () => {
    if (!sliderDraggingRef.current) return;
    sliderDraggingRef.current = false;
    onCommitHistoryGesture?.();
  };

  const runAtomicBatch = (fn: () => void) => {
    if (sliderDraggingRef.current || !onBeginHistoryGesture || !onCommitHistoryGesture) {
      fn();
      return;
    }
    onBeginHistoryGesture();
    try {
      fn();
    } finally {
      onCommitHistoryGesture();
    }
  };

  const misalignedInfo = React.useMemo(
    () => doesLayerHaveMisalignedKeyframes(selectedLayer),
    [selectedLayer]
  );

  const sliderTrackStyle = (value: number, min: number, max: number): React.CSSProperties => {
    const span = Math.max(0.0001, max - min);
    const pct = Math.max(0, Math.min(100, ((value - min) / span) * 100));
    return {
      '--slider-pct': `${pct.toFixed(2)}%`,
      '--slider-color': accentColorHex,
    } as React.CSSProperties;
  };

  const openGraphForPair = (layerId: string, propKey: string, keyframeId: string) => {
    if (onOpenGraphForSegment) {
      onOpenGraphForSegment(layerId, propKey, keyframeId);
    } else {
      setLocalGraphTarget({ propKey, keyframeId, nonce: Date.now() });
      setPreferredGraphProp(propKey);
      onChangeTab('graph');
    }
  };

  const renderSegmentGraphIcons = (layerId: string, propKey: string, label: string, keyframes: Keyframe[]) => {
    if (keyframes.length < 2) return null;
    const sorted = [...keyframes].sort((a, b) => a.time - b.time);
    return (
      <div className="flex items-center gap-1 overflow-x-auto pt-0.5 no-scrollbar">
        {sorted.slice(0, -1).map((kf, idx) => (
          <button
            key={`${kf.id}-seg`}
            type="button"
            data-testid={`inspector-graph-seg-${propKey}-${idx}`}
            onClick={() => openGraphForPair(layerId, propKey, kf.id)}
            title={`Adjust graph between ${label} keyframe ${idx + 1} and ${idx + 2}`}
            aria-label={`Adjust graph for ${label} keyframes ${idx + 1} to ${idx + 2}`}
            className="h-5 px-1.5 rounded hover:bg-white/[0.07] text-[10px] font-mono-tabular text-slate-400 hover:text-white inline-flex items-center gap-1 shrink-0 transition-colors"
          >
            <Spline className="w-2.5 h-2.5" style={{ color: accentColorHex }} />
            <span>
              {idx + 1}–{idx + 2}
            </span>
          </button>
        ))}
      </div>
    );
  };

  const getDefaultPropValue = (key: string): number => {
    if (key === 'posX') return Math.round(composition.width / 2);
    if (key === 'posY') return Math.round(composition.height / 2);
    if (key === 'scaleX' || key === 'scaleY' || key === 'opacity' || key === 'textReveal') return 100;
    if (key === 'speed') return 1;
    return 0;
  };

  const renderPropSlider = (
    label: string,
    propKey: string,
    min: number,
    max: number,
    step = 1,
    unit = ''
  ) => {
    if (!selectedLayer) return null;
    const prop = selectedLayer.properties[propKey];
    const hasKfs = (prop?.keyframes.length || 0) > 0;
    const currentVal = evaluateAnimatedProperty(prop, playhead);
    const hasKfHere = prop?.keyframes.some((k) => Math.abs(k.time - playhead) < 0.02);
    const defaultVal = getDefaultPropValue(propKey);
    const isModified = Math.abs(currentVal - defaultVal) > (step < 1 ? 0.01 : 0.4);

    return (
      <div key={propKey} className="space-y-0.5 py-0.5">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => onToggleStopwatch(selectedLayer.id, propKey)}
              aria-label={`Stopwatch for ${label}`}
              style={{ color: hasKfs ? accentColorHex : undefined }}
              className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-500 hover:text-slate-200 transition-colors shrink-0"
            >
              <StopwatchIcon active={hasKfs} className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onAddKeyframeAtPlayhead(selectedLayer.id, propKey)}
              aria-label={`Add keyframe for ${label}`}
              style={{ color: hasKfHere ? accentColorHex : undefined }}
              className="w-4 h-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-500 hover:text-white transition-colors shrink-0"
            >
              <KeyframeDiamondIcon filled={!!hasKfHere} className="w-2.5 h-2.5" />
            </button>
            <span className="text-slate-300 font-normal truncate">{label}</span>
          </div>
          <button
            type="button"
            onClick={() => onSetPropertyValue(selectedLayer.id, propKey, defaultVal)}
            title="Click value or double-click slider to reset"
            className={`font-mono-tabular text-[11px] transition-colors cursor-pointer shrink-0 ${
              isModified
                ? 'text-slate-100 hover:text-cyan-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {step < 1 ? currentVal.toFixed(2) : Math.round(currentVal)}
            {unit}
          </button>
        </div>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={currentVal}
          style={sliderTrackStyle(currentVal, min, max)}
          onPointerDown={beginSliderGesture}
          onBlur={commitSliderOnBlur}
          onChange={(e) => onSetPropertyValue(selectedLayer.id, propKey, Number(e.target.value))}
          onDoubleClick={() => onSetPropertyValue(selectedLayer.id, propKey, defaultVal)}
          title="Double-click to reset"
          className="ae-slider w-full"
        />
        {renderSegmentGraphIcons(selectedLayer.id, propKey, label, prop?.keyframes || [])}
      </div>
    );
  };

  const handleAddEffect = (effectType: EffectType) => {
    if (!selectedLayer) return;
    const inst = createEffectInstance(effectType);
    onUpdateLayer(selectedLayer.id, {
      effects: [...selectedLayer.effects, inst],
    });
  };

  const handleApplyCombo = (types: EffectType[]) => {
    if (!selectedLayer) return;
    const newInstances = types.map((t) => createEffectInstance(t));
    onUpdateLayer(selectedLayer.id, {
      effects: [...selectedLayer.effects, ...newInstances],
    });
  };

  const handleReorderEffect = (fxId: string, dir: 'up' | 'down') => {
    if (!selectedLayer) return;
    const idx = selectedLayer.effects.findIndex((e) => e.id === fxId);
    if (idx < 0) return;
    const target = dir === 'up' ? idx - 1 : idx + 1;
    if (target < 0 || target >= selectedLayer.effects.length) return;
    const next = [...selectedLayer.effects];
    const [m] = next.splice(idx, 1);
    next.splice(target, 0, m);
    onUpdateLayer(selectedLayer.id, { effects: next });
  };

  const handleUpdateEffectParam = (fx: EffectInstance, paramKey: string, val: number) => {
    if (!selectedLayer) return;
    const animKey = `effect:${fx.id}:${paramKey}`;
    const existingAnim = selectedLayer.properties[animKey];
    const hasKeyframes = Boolean(existingAnim && existingAnim.keyframes.length > 0);
    const applyUpdate = () => {
      if (hasKeyframes) {
        onSetPropertyValue(selectedLayer.id, animKey, val);
      }
      const nextEffects = selectedLayer.effects.map((item) =>
        item.id === fx.id ? { ...item, params: { ...item.params, [paramKey]: val } } : item
      );
      onUpdateLayer(selectedLayer.id, { effects: nextEffects });
    };
    if (hasKeyframes) {
      runAtomicBatch(applyUpdate);
    } else {
      applyUpdate();
    }
  };

  const handleResetTransform = () => {
    if (!selectedLayer) return;
    const keys = [
      'posX',
      'posY',
      'posZ',
      'scaleX',
      'scaleY',
      'rotation',
      'rotateX',
      'rotateY',
      'opacity',
      'anchorX',
      'anchorY',
      'anchorZ',
      'blur',
      'glow',
    ];
    const nextProps = { ...selectedLayer.properties };
    for (const k of keys) {
      const def = getDefaultPropValue(k);
      nextProps[k] = { value: def, keyframes: [] };
    }
    onUpdateLayer(selectedLayer.id, { opacity: 100, properties: nextProps });
  };

  const handleResetEffectParams = (fx: EffectInstance) => {
    if (!selectedLayer) return;
    const def = getEffectDefinition(fx.type);
    if (!def) return;
    const resetParams: Record<string, number> = {};
    const nextProps = { ...selectedLayer.properties };
    for (const spec of def.params) {
      resetParams[spec.key] = spec.defaultValue;
      const animKey = `effect:${fx.id}:${spec.key}`;
      if (nextProps[animKey]) {
        nextProps[animKey] = { value: spec.defaultValue, keyframes: [] };
      }
    }
    onUpdateLayer(selectedLayer.id, {
      properties: nextProps,
      effects: selectedLayer.effects.map((item) =>
        item.id === fx.id ? { ...item, params: resetParams } : item
      ),
    });
  };

  const handleAddMask = (shape: MaskShapeType) => {
    if (!selectedLayer) return;
    const newMask: LayerMask = {
      id: `msk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: `Mask ${selectedLayer.masks.length + 1} (${shape})`,
      shape,
      enabled: true,
      inverted: false,
      feather: 6,
      expansion: 0,
      opacity: 100,
      vertices: [
        { x: -0.28, y: -0.28 },
        { x: 0.28, y: -0.28 },
        { x: 0.28, y: 0.28 },
        { x: -0.28, y: 0.28 },
      ],
      keyframes: [],
    };
    onUpdateLayer(selectedLayer.id, {
      masks: [...selectedLayer.masks, newMask],
    });
  };

  const tabs: { id: InspectorTabId; label: string }[] = [
    { id: 'transform', label: 'Transform' },
    { id: 'graph', label: 'Graph' },
    { id: 'effects', label: 'Effects' },
    { id: 'masks', label: 'Masks' },
    ...(selectedLayer?.type === 'text' ? [{ id: 'text' as const, label: 'Text' }] : []),
    ...(selectedLayer?.type === 'shape' ? [{ id: 'shape' as const, label: 'Shape' }] : []),
    { id: 'timeAudio', label: 'Timing' },
  ];

  const normalizedFxQuery = fxSearch.trim().toLowerCase();
  const filteredEffects = normalizedFxQuery
    ? EFFECT_CATALOG.filter((e) => e.name.toLowerCase().includes(normalizedFxQuery))
    : EFFECT_CATALOG;

  return (
    <aside
      aria-label="Layer Inspector"
      className="flex flex-col bg-[#0d1017] border-t lg:border-t-0 border-white/[0.06] min-h-0 overflow-hidden"
    >
      {/* Clean Precision Tab Rail */}
      <div className="px-2.5 border-b border-white/[0.06] bg-[#0a0d13] flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onChangeTab(t.id)}
              className={`relative h-9 px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                active
                  ? 'text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{t.label}</span>
              {t.id === 'effects' && selectedLayer && selectedLayer.effects.length > 0 && (
                <span className="text-[10px] font-mono-tabular text-slate-400">
                  {selectedLayer.effects.length}
                </span>
              )}
              {active && (
                <span
                  style={{ backgroundColor: accentColorHex }}
                  className="absolute inset-x-1.5 bottom-0 h-[2px] rounded-t-full"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {!selectedLayer && activeTab !== 'graph' && activeTab !== 'timeAudio' ? (
          <div className="text-center py-12 px-4 text-xs text-slate-400 leading-relaxed">
            Select a layer in the timeline to adjust transform, curves, effects, or masks.
          </div>
        ) : (
          <div key={activeTab} className="animate-tab-panel space-y-4">
            {/* TRANSFORM TAB */}
            {activeTab === 'transform' && selectedLayer && (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.05]">
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-white truncate">
                      {selectedLayer.name}
                    </p>
                    <p className="text-[11px] text-slate-400 capitalize flex items-center gap-1.5 font-mono-tabular">
                      <span>{selectedLayer.type}</span>
                      <span aria-hidden="true">·</span>
                      <span>{(selectedLayer.outPoint - selectedLayer.inPoint).toFixed(2)}s</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={handleResetTransform}
                      title="Reset all transform properties"
                      aria-label="Reset transform properties"
                      className="h-7 w-7 rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white flex items-center justify-center transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onCopyLayerProperties(selectedLayer)}
                      title="Copy layer properties"
                      aria-label="Copy layer properties"
                      className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11px] font-medium text-slate-300 hover:text-white inline-flex items-center gap-1 transition-colors"
                    >
                      <Copy className="w-3 h-3" />
                      Copy
                    </button>
                    <button
                      type="button"
                      disabled={!copiedLayerProps}
                      onClick={() => onPasteLayerProperties(selectedLayer.id)}
                      title="Paste layer properties"
                      aria-label="Paste layer properties"
                      className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11px] font-medium text-slate-300 hover:text-white inline-flex items-center gap-1 disabled:opacity-35 transition-colors"
                    >
                      <Clipboard className="w-3 h-3" />
                      Paste
                    </button>
                  </div>
                </div>

                {/* Compositing & Parenting */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2.5">
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <label className="text-[11px] font-normal text-slate-400 flex items-center gap-1">
                          <Link2 className="w-3 h-3 text-cyan-400" />
                          Parent
                        </label>
                        {selectedLayer.parentId && (
                          <button
                            type="button"
                            onClick={() => onUpdateLayer(selectedLayer.id, { parentId: null })}
                            className="text-[10px] text-cyan-300 hover:underline"
                          >
                            Unlink
                          </button>
                        )}
                      </div>
                      <select
                        aria-label="Parent layer"
                        value={selectedLayer.parentId || ''}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, { parentId: e.target.value || null })
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] hover:border-white/[0.14] text-xs text-white transition-colors focus:outline-none focus:border-white/25"
                      >
                        <option value="">None</option>
                        {composition.layers
                          .filter(
                            (l) =>
                              l.id !== selectedLayer.id &&
                              !wouldCreateParentCycle(selectedLayer.id, l.id, composition.layers)
                          )
                          .map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.name}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-normal text-slate-400">
                        Blend Mode
                      </label>
                      <select
                        aria-label="Blend mode"
                        value={selectedLayer.blendMode}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            blendMode: e.target.value as BlendMode,
                          })
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] hover:border-white/[0.14] text-xs text-white transition-colors focus:outline-none focus:border-white/25"
                      >
                        <option value="normal">Normal</option>
                        <option value="screen">Screen</option>
                        <option value="multiply">Multiply</option>
                        <option value="overlay">Overlay</option>
                        <option value="lighter">Add</option>
                      </select>
                    </div>
                  </div>
                  <div className="space-y-0.5 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <label htmlFor="layer-opacity-slider" className="text-slate-300 font-normal">
                        Layer Opacity
                      </label>
                      <button
                        type="button"
                        onClick={() => onUpdateLayer(selectedLayer.id, { opacity: 100 })}
                        title="Click to reset Layer Opacity to 100%"
                        className="font-mono-tabular text-[11px] text-slate-200 hover:text-cyan-300 transition-colors"
                      >
                        {Math.round(selectedLayer.opacity ?? 100)}%
                      </button>
                    </div>
                    <input
                      id="layer-opacity-slider"
                      type="range"
                      aria-label="Layer Opacity"
                      min={0}
                      max={100}
                      step={1}
                      value={selectedLayer.opacity ?? 100}
                      style={sliderTrackStyle(selectedLayer.opacity ?? 100, 0, 100)}
                      onPointerDown={beginSliderGesture}
                      onBlur={commitSliderOnBlur}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, { opacity: Number(e.target.value) })
                      }
                      onDoubleClick={() => onUpdateLayer(selectedLayer.id, { opacity: 100 })}
                      className="ae-slider w-full"
                    />
                  </div>
                  {selectedLayer.parentId && (
                    <p className="text-[11px] text-cyan-300/85 leading-snug">
                      Following transform of{' '}
                      <span className="font-medium text-white">
                        {composition.layers.find((l) => l.id === selectedLayer.parentId)?.name || 'Parent'}
                      </span>
                    </p>
                  )}
                </div>

                {/* Spatial Transform */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] font-medium text-slate-300">Position &amp; Scale</p>
                    <button
                      type="button"
                      data-testid="inspector-3d-layer-toggle"
                      onClick={() => onUpdateLayer(selectedLayer.id, { is3D: !selectedLayer.is3D })}
                      aria-pressed={!!selectedLayer.is3D}
                      className={`h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                        selectedLayer.is3D
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'bg-white/[0.04] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Box className="w-3 h-3" />
                      <span>{selectedLayer.is3D ? '3D Layer On' : 'Enable 3D'}</span>
                    </button>
                  </div>
                  {renderPropSlider('Position X', 'posX', -composition.width, composition.width * 2, 1, 'px')}
                  {renderPropSlider('Position Y', 'posY', -composition.height, composition.height * 2, 1, 'px')}
                  {renderPropSlider('Position Z', 'posZ', -1600, 1600, 1, 'px')}

                  <div className="flex items-center justify-between pt-0.5">
                    <span className="text-[11px] font-normal text-slate-400">Proportions</span>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(selectedLayer.id, {
                          uniformScale: !selectedLayer.uniformScale,
                        })
                      }
                      className={`h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 transition-colors ${
                        selectedLayer.uniformScale
                          ? 'bg-white/[0.09] text-white'
                          : 'bg-white/[0.03] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Link2 className="w-3 h-3" />
                      {selectedLayer.uniformScale ? 'Uniform' : 'Independent'}
                    </button>
                  </div>
                  {renderPropSlider('Scale X', 'scaleX', 0, 400, 1, '%')}
                  {!selectedLayer.uniformScale && renderPropSlider('Scale Y', 'scaleY', 0, 400, 1, '%')}
                  {renderPropSlider('Rotation Z', 'rotation', -360, 360, 1, '°')}
                </div>

                {/* 3D Orientation & Anchor */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2.5">
                  <p className="text-[11px] font-medium text-slate-300">3D Rotation &amp; Anchor</p>
                  {renderPropSlider('Rotation X', 'rotateX', -360, 360, 1, '°')}
                  {renderPropSlider('Rotation Y', 'rotateY', -360, 360, 1, '°')}
                  {renderPropSlider('Anchor X', 'anchorX', -500, 500, 1, 'px')}
                  {renderPropSlider('Anchor Y', 'anchorY', -500, 500, 1, 'px')}
                  {renderPropSlider('Anchor Z', 'anchorZ', -800, 800, 1, 'px')}
                </div>

                {/* Quick Optics & Opacity */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2.5">
                  <p className="text-[11px] font-medium text-slate-300">Optics &amp; Fade</p>
                  {renderPropSlider('Opacity', 'opacity', 0, 100, 1, '%')}
                  {renderPropSlider('Quick Blur', 'blur', 0, 50, 0.5, 'px')}
                  {renderPropSlider('Quick Glow', 'glow', 0, 100, 1, '%')}
                </div>

                {selectedLayer.type === 'solid' && (
                  <div className="flex items-center justify-between pb-3 border-b border-white/[0.05]">
                    <span className="text-xs text-slate-300 font-normal">Solid Fill Color</span>
                    <input
                      type="color"
                      aria-label="Solid color"
                      value={selectedLayer.solidColor || '#111827'}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, { solidColor: e.target.value })
                      }
                      className="w-10 h-7 bg-transparent border border-white/[0.1] rounded-md cursor-pointer"
                    />
                  </div>
                )}

                {/* 3D Composition Camera Rig */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-medium text-slate-300">
                      3D Composition Camera
                    </p>
                    {onResetCamera && (
                      <button
                        type="button"
                        onClick={onResetCamera}
                        className="text-[10.5px] text-slate-400 hover:text-cyan-300 transition-colors"
                      >
                        Reset Cam
                      </button>
                    )}
                  </div>
                  {(
                    [
                      ['x', 'Camera Pan X', -1000, 1000, 0, 'px'],
                      ['y', 'Camera Pan Y', -1000, 1000, 0, 'px'],
                      ['z', 'Camera Depth Z', -1400, 1400, 0, 'px'],
                      ['rotX', 'Camera Orbit X', -85, 85, 0, '°'],
                      ['rotY', 'Camera Orbit Y', -180, 180, 0, '°'],
                      ['rotZ', 'Camera Roll Z', -180, 180, 0, '°'],
                      ['fov', 'Lens FOV', 18, 110, 50, '°'],
                      ['zoom', 'Camera Zoom', 25, 250, 100, '%'],
                    ] as ['x' | 'y' | 'z' | 'rotX' | 'rotY' | 'rotZ' | 'fov' | 'zoom', string, number, number, number, string][]
                  ).map(([axis, label, min, max, defVal, unit]) => {
                    const prop = composition.camera[axis] || { value: defVal, keyframes: [] };
                    const hasKfs = prop.keyframes.length > 0;
                    const val = evaluateAnimatedProperty(prop, playhead);
                    return (
                      <div key={axis} className="space-y-0.5 py-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => onToggleCameraStopwatch(axis)}
                              aria-label={`Stopwatch for ${label}`}
                              style={{ color: hasKfs ? accentColorHex : undefined }}
                              className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-500 hover:text-white transition-colors"
                            >
                              <StopwatchIcon active={hasKfs} className="w-3.5 h-3.5" />
                            </button>
                            <span className="text-slate-300 font-normal">{label}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => onSetCameraProp(axis, defVal)}
                            title="Click to reset camera axis"
                            className="font-mono-tabular text-[11px] text-slate-200 hover:text-cyan-300 transition-colors"
                          >
                            {Math.round(val)}
                            {unit}
                          </button>
                        </div>
                        <input
                          type="range"
                          aria-label={label}
                          min={min}
                          max={max}
                          value={val}
                          style={sliderTrackStyle(val, min, max)}
                          onPointerDown={beginSliderGesture}
                          onBlur={commitSliderOnBlur}
                          onChange={(e) => onSetCameraProp(axis, Number(e.target.value))}
                          onDoubleClick={() => onSetCameraProp(axis, defVal)}
                          className="ae-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* GRAPH EDITOR TAB */}
            {activeTab === 'graph' && (
              <GraphEditor
                layer={selectedLayer}
                duration={composition.duration}
                playhead={playhead}
                accentColorHex={accentColorHex}
                copiedKeyframes={copiedKeyframes}
                preferredPropKey={preferredGraphProp}
                graphTarget={graphTarget || localGraphTarget}
                onUpdatePropertyKeyframes={onUpdatePropertyKeyframes}
                onBeginHistoryGesture={onBeginHistoryGesture}
                onCommitHistoryGesture={onCommitHistoryGesture}
                onAddKeyframeAtPlayhead={onAddKeyframeAtPlayhead}
                onCopyKeyframes={onCopyKeyframes}
                onPasteKeyframes={onPasteKeyframes}
                onSeek={onSeek}
                onFitKeyframesToClip={onFitKeyframesToClip}
              />
            )}

            {/* EFFECTS & COLOR TAB */}
            {activeTab === 'effects' && selectedLayer && (
              <div className="space-y-4">
                {selectedLayer.type === 'adjustment' && (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-amber-200 leading-snug">
                    <span className="font-medium text-amber-300">Adjustment Layer:</span>{' '}
                    Effects &amp; presets here apply to{' '}
                    {Math.max(
                      0,
                      composition.layers.length -
                        1 -
                        composition.layers.findIndex((l) => l.id === selectedLayer.id)
                    )}{' '}
                    layer(s) below.
                  </div>
                )}

                {/* FFX Presets Quick Section */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-white inline-flex items-center gap-1.5">
                      <Wand2 className="w-3.5 h-3.5 text-cyan-400" />
                      FFX Presets
                    </span>
                    <div className="flex items-center gap-2">
                      <input
                        id="inspector-ffx-file-input"
                        type="file"
                        accept=".ffx,*/*"
                        multiple
                        onChange={async (e) => {
                          const files = Array.from(e.target.files || []);
                          e.target.value = '';
                          if (files.length === 0) return;
                          try {
                            let lastPreset: AlteoFfxPreset | null = null;
                            for (const file of files) {
                              const parsed = await parseFfxFile(file);
                              await onImportFfxPreset(parsed);
                              lastPreset = parsed;
                            }
                            if (lastPreset) {
                              onQuickApplyFfx(lastPreset);
                              setFfxFeedback(`Imported & applied "${lastPreset.name}"`);
                            }
                          } catch (err) {
                            setFfxFeedback(
                              err instanceof Error ? err.message : 'Failed to import .ffx preset'
                            );
                          }
                        }}
                        className="sr-only"
                      />
                      <label
                        htmlFor="inspector-ffx-file-input"
                        style={{ backgroundColor: accentColorHex }}
                        className="h-6 px-2.5 rounded-md text-[10.5px] font-medium text-black inline-flex items-center gap-1 cursor-pointer hover:brightness-110 transition-all"
                      >
                        <Upload className="w-3 h-3" />
                        Import .ffx
                      </label>
                      <button
                        type="button"
                        onClick={onOpenFfxPresets}
                        style={{ color: accentColorHex }}
                        className="text-[11px] font-medium hover:underline"
                      >
                        Browse
                      </button>
                    </div>
                  </div>
                  {ffxFeedback && (
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] text-cyan-300 truncate">{ffxFeedback}</p>
                      {misalignedInfo.misaligned && onFitKeyframesToClip && (
                        <button
                          type="button"
                          onClick={() => onFitKeyframesToClip(selectedLayer.id, 'all')}
                          className="px-2 py-0.5 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-[10.5px] whitespace-nowrap active:scale-95 transition-transform"
                        >
                          Fit to Clip
                        </button>
                      )}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                    {ffxPresets.slice(0, 5).map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => {
                          onQuickApplyFfx(preset);
                          setFfxFeedback(`Applied "${preset.name}" to ${selectedLayer.name}`);
                        }}
                        className="h-7 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-[11px] font-normal text-slate-200 whitespace-nowrap shrink-0 transition-colors active:scale-95"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Misaligned Keyframes Alert Banner */}
                {misalignedInfo.misaligned && onFitKeyframesToClip && (
                  <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-400/25 flex items-center justify-between gap-2 animate-card-in">
                    <div className="min-w-0">
                      <div className="font-medium text-amber-200 text-xs flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>Keyframes extend outside clip</span>
                      </div>
                      <div className="text-[10.5px] text-slate-300 truncate mt-0.5 font-mono-tabular">
                        Span {misalignedInfo.kfDur.toFixed(2)}s · Clip {misalignedInfo.clipDur.toFixed(2)}s
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onFitKeyframesToClip(selectedLayer.id, 'all')}
                      title="Fit all keyframes (Time Remap & effects) to clip duration"
                      className="px-2.5 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-xs whitespace-nowrap active:scale-95 transition-transform shrink-0"
                    >
                      Fit to Clip
                    </button>
                  </div>
                )}

                {/* Effects Browser */}
                <div className="pb-3.5 border-b border-white/[0.05] space-y-2.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      aria-label="Search effects"
                      value={fxSearch}
                      onChange={(e) => setFxSearch(e.target.value)}
                      placeholder="Search effects (Twixtor Pro, Deep Glow, S_Shake...)"
                      className="w-full h-8 pl-8 pr-7 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-white/25 transition-colors"
                    />
                    {fxSearch && (
                      <button
                        type="button"
                        aria-label="Clear effect search"
                        onClick={() => setFxSearch('')}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Creator Combos */}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span className="font-medium text-slate-300 inline-flex items-center gap-1">
                        <Layers className="w-3 h-3 text-cyan-400" />
                        Effect Combos
                      </span>
                      <span>1-click stack</span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
                      {CREATOR_STACK_COMBOS.map((combo) => (
                        <button
                          key={combo.name}
                          type="button"
                          onClick={() => handleApplyCombo(combo.types)}
                          title={`Apply ${combo.name} stack (${combo.types.join(' + ')})`}
                          className="h-6 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-[10.5px] font-normal text-slate-200 hover:text-white whitespace-nowrap shrink-0 transition-colors"
                        >
                          {combo.name}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quick Add */}
                  <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                    {FEATURED_EFFECT_CHIPS.map((chip) => (
                      <button
                        key={chip.type}
                        type="button"
                        onClick={() => handleAddEffect(chip.type)}
                        className="h-6 px-2 rounded-md bg-white/[0.03] hover:bg-white/[0.08] text-[10.5px] font-normal text-cyan-200 whitespace-nowrap shrink-0 transition-colors"
                      >
                        + {chip.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-0.5">
                    <span>Available Effects</span>
                    <span className="font-mono-tabular">{filteredEffects.length}</span>
                  </div>

                  <div
                    role="list"
                    aria-label="Available effects"
                    className="max-h-48 overflow-y-auto rounded-lg border border-white/[0.06] bg-white/[0.02] divide-y divide-white/[0.04]"
                  >
                    {filteredEffects.length === 0 ? (
                      <p className="text-xs text-slate-500 text-center py-4">
                        No matching effects found.
                      </p>
                    ) : (
                      filteredEffects.map((e) => (
                        <button
                          key={e.type}
                          type="button"
                          onClick={() => handleAddEffect(e.type)}
                          aria-label={`Add ${e.name} effect`}
                          className="w-full px-3 py-2 hover:bg-white/[0.05] text-left text-xs text-slate-200 hover:text-white flex items-center justify-between gap-2 transition-colors"
                        >
                          <span className="truncate">{e.name}</span>
                          <span
                            style={{ color: accentColorHex }}
                            className="text-[11px] font-medium inline-flex items-center gap-0.5 shrink-0"
                          >
                            <Plus className="w-3 h-3" />
                            Add
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>

                {/* Active Effects Stack */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-medium text-slate-300">Active Stack</span>
                    <span className="font-mono-tabular text-slate-400">
                      {selectedLayer.effects.length}
                    </span>
                  </div>

                  {selectedLayer.effects.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-4">
                      No effects applied to this layer yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {selectedLayer.effects.map((fx, idx) => {
                        const def = getEffectDefinition(fx.type);
                        const isCollapsed = !!collapsedFxIds[fx.id];
                        return (
                          <div
                            key={fx.id}
                            className={`rounded-lg border transition-colors animate-card-in ${
                              fx.enabled
                                ? 'border-white/[0.06] bg-white/[0.025]'
                                : 'border-white/[0.04] bg-white/[0.015] opacity-70'
                            }`}
                          >
                            <div className="px-3 py-2 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={fx.enabled}
                                  aria-label={`Toggle ${fx.name}`}
                                  onClick={() => {
                                    const next = selectedLayer.effects.map((item) =>
                                      item.id === fx.id
                                        ? { ...item, enabled: !fx.enabled }
                                        : item
                                    );
                                    onUpdateLayer(selectedLayer.id, { effects: next });
                                  }}
                                  style={fx.enabled ? { backgroundColor: accentColorHex } : undefined}
                                  className={`w-7 h-4 rounded-full p-0.5 transition-colors flex items-center shrink-0 ${
                                    fx.enabled ? '' : 'bg-white/[0.12]'
                                  }`}
                                >
                                  <span
                                    className={`w-3 h-3 rounded-full bg-white shadow transition-transform ${
                                      fx.enabled ? 'translate-x-3 bg-black' : 'translate-x-0'
                                    }`}
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCollapsedFxIds((prev) => ({
                                      ...prev,
                                      [fx.id]: !prev[fx.id],
                                    }))
                                  }
                                  className="flex items-center gap-1 min-w-0 text-left text-xs font-medium text-white hover:text-cyan-200 transition-colors"
                                >
                                  {isCollapsed ? (
                                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                  )}
                                  <span className="truncate">{fx.name}</span>
                                </button>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => handleResetEffectParams(fx)}
                                  title={`Reset ${fx.name} parameters`}
                                  aria-label={`Reset ${fx.name}`}
                                  className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-white/[0.08] text-slate-400 hover:text-white transition-colors"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === 0}
                                  onClick={() => handleReorderEffect(fx.id, 'up')}
                                  aria-label={`Move ${fx.name} up`}
                                  className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-white/[0.08] text-slate-400 disabled:opacity-30 transition-colors"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  disabled={idx === selectedLayer.effects.length - 1}
                                  onClick={() => handleReorderEffect(fx.id, 'down')}
                                  aria-label={`Move ${fx.name} down`}
                                  className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-white/[0.08] text-slate-400 disabled:opacity-30 transition-colors"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onUpdateLayer(selectedLayer.id, {
                                      effects: selectedLayer.effects.filter((i) => i.id !== fx.id),
                                    })
                                  }
                                  aria-label={`Remove ${fx.name}`}
                                  className="w-6 h-6 flex items-center justify-center rounded-md hover:bg-red-500/20 text-slate-400 hover:text-red-300 transition-colors"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </div>

                            {!isCollapsed && def && def.params.length > 0 && (
                              <div className="px-3 pb-3 pt-1.5 border-t border-white/[0.05] space-y-2">
                                {def.params.map((spec) => {
                                  const animKey = `effect:${fx.id}:${spec.key}`;
                                  const animProp = selectedLayer.properties[animKey];
                                  const hasKfs = (animProp?.keyframes.length || 0) > 0;
                                  const hasKfHere = animProp?.keyframes.some(
                                    (k) => Math.abs(k.time - playhead) < 0.02
                                  );
                                  const val = hasKfs
                                    ? evaluateAnimatedProperty(animProp, playhead)
                                    : (fx.params[spec.key] ?? spec.defaultValue);
                                  return (
                                    <div key={spec.key} className="space-y-0.5">
                                      <div className="flex items-center justify-between text-[11px]">
                                        <div className="flex items-center gap-1 min-w-0">
                                          <button
                                            type="button"
                                            onClick={() => onToggleStopwatch(selectedLayer.id, animKey)}
                                            aria-label={`Stopwatch for ${fx.name} ${spec.label}`}
                                            style={{ color: hasKfs ? accentColorHex : undefined }}
                                            className="w-5 h-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-500 hover:text-white transition-colors"
                                          >
                                            <StopwatchIcon active={hasKfs} className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onAddKeyframeAtPlayhead(selectedLayer.id, animKey)
                                            }
                                            aria-label={`Add keyframe for ${fx.name} ${spec.label}`}
                                            style={{ color: hasKfHere ? accentColorHex : undefined }}
                                            className="w-4 h-5 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-500 hover:text-white transition-colors"
                                          >
                                            <KeyframeDiamondIcon
                                              filled={!!hasKfHere}
                                              className="w-2.5 h-2.5"
                                            />
                                          </button>
                                          <span className="text-slate-300 truncate">{spec.label}</span>
                                        </div>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleUpdateEffectParam(fx, spec.key, spec.defaultValue)
                                          }
                                          title="Click value or double-click slider to reset"
                                          className="font-mono-tabular text-[11px] text-slate-200 hover:text-cyan-300 transition-colors shrink-0"
                                        >
                                          {spec.step < 1 ? val.toFixed(2) : Math.round(val)}
                                          {spec.unit || ''}
                                        </button>
                                      </div>
                                      <input
                                        type="range"
                                        aria-label={`${fx.name} ${spec.label}`}
                                        min={spec.min}
                                        max={spec.max}
                                        step={spec.step}
                                        value={val}
                                        style={sliderTrackStyle(val, spec.min, spec.max)}
                                        onPointerDown={beginSliderGesture}
                                        onBlur={commitSliderOnBlur}
                                        onChange={(e) =>
                                          handleUpdateEffectParam(fx, spec.key, Number(e.target.value))
                                        }
                                        onDoubleClick={() =>
                                          handleUpdateEffectParam(fx, spec.key, spec.defaultValue)
                                        }
                                        title="Double-click to reset"
                                        className="ae-slider w-full"
                                      />
                                      {renderSegmentGraphIcons(
                                        selectedLayer.id,
                                        animKey,
                                        `${fx.name} ${spec.label}`,
                                        animProp?.keyframes || []
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* MASKS TAB */}
            {activeTab === 'masks' && selectedLayer && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAddMask('rectangle')}
                    className="h-8 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-xs font-normal text-slate-100 transition-colors"
                  >
                    + Rectangle Mask
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddMask('ellipse')}
                    className="h-8 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-xs font-normal text-slate-100 transition-colors"
                  >
                    + Ellipse Mask
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAddMask('path')}
                    className="h-8 px-2.5 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-xs font-normal text-slate-100 transition-colors"
                  >
                    + Pen Path Mask
                  </button>
                </div>

                {selectedLayer.masks.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-4">
                    Add a Rectangle, Ellipse, or Custom Pen-Path mask to isolate or animate matte regions.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {selectedLayer.masks.map((mask) => (
                      <div
                        key={mask.id}
                        className="rounded-lg border border-white/[0.06] bg-white/[0.025] p-3 space-y-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <label className="flex items-center gap-2 text-xs font-medium text-white cursor-pointer">
                            <input
                              type="checkbox"
                              checked={mask.enabled}
                              onChange={(e) =>
                                onUpdateLayer(selectedLayer.id, {
                                  masks: selectedLayer.masks.map((m) =>
                                    m.id === mask.id ? { ...m, enabled: e.target.checked } : m
                                  ),
                                })
                              }
                            />
                            <span>{mask.name}</span>
                          </label>
                          <div className="flex items-center gap-2">
                            <label className="flex items-center gap-1 text-[11px] text-slate-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={mask.inverted}
                                onChange={(e) =>
                                  onUpdateLayer(selectedLayer.id, {
                                    masks: selectedLayer.masks.map((m) =>
                                      m.id === mask.id ? { ...m, inverted: e.target.checked } : m
                                    ),
                                  })
                                }
                              />
                              Invert
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateLayer(selectedLayer.id, {
                                  masks: selectedLayer.masks.filter((m) => m.id !== mask.id),
                                })
                              }
                              aria-label={`Delete ${mask.name}`}
                              className="p-1 rounded-md text-slate-400 hover:text-red-300 hover:bg-red-500/15 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Feather / Expansion / Opacity */}
                        {(
                          [
                            ['feather', 'Mask Feather', 0, 80, 'px'],
                            ['expansion', 'Mask Expansion', -100, 150, '%'],
                            ['opacity', 'Mask Opacity', 0, 100, '%'],
                          ] as ['feather' | 'expansion' | 'opacity', string, number, number, string][]
                        ).map(([field, label, min, max, unit]) => {
                          const propKey = `mask:${mask.id}:${field}`;
                          const prop = selectedLayer.properties[propKey];
                          const hasKfs = (prop?.keyframes.length || 0) > 0;
                          const val = hasKfs
                            ? evaluateAnimatedProperty(prop, playhead)
                            : mask[field];
                          return (
                            <div key={field} className="space-y-1">
                              <div className="flex items-center justify-between text-[11px]">
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => onToggleStopwatch(selectedLayer.id, propKey)}
                                    style={{ color: hasKfs ? accentColorHex : undefined }}
                                    className="text-slate-400 hover:text-white"
                                  >
                                    <StopwatchIcon active={hasKfs} className="w-3 h-3" />
                                  </button>
                                  <span className="text-slate-300">{label}</span>
                                </div>
                                <span className="font-mono-tabular text-slate-200">
                                  {Math.round(val)}
                                  {unit}
                                </span>
                              </div>
                              <input
                                type="range"
                                min={min}
                                max={max}
                                value={val}
                                style={sliderTrackStyle(val, min, max)}
                                onPointerDown={beginSliderGesture}
                                onBlur={commitSliderOnBlur}
                                onChange={(e) => {
                                  const num = Number(e.target.value);
                                  const applyMaskUpdate = () => {
                                    if (hasKfs) onSetPropertyValue(selectedLayer.id, propKey, num);
                                    onUpdateLayer(selectedLayer.id, {
                                      masks: selectedLayer.masks.map((m) =>
                                        m.id === mask.id ? { ...m, [field]: num } : m
                                      ),
                                    });
                                  };
                                  if (hasKfs) runAtomicBatch(applyMaskUpdate);
                                  else applyMaskUpdate();
                                }}
                                className="ae-slider w-full"
                              />
                            </div>
                          );
                        })}

                        {/* Pen Path Vertices & Keyframe Animation */}
                        {mask.shape === 'path' && (
                          <div className="pt-2 border-t border-white/[0.06] space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-[11px] text-slate-300">
                                Path Vertices ({mask.vertices.length})
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const newKf = {
                                      id: `mkf_${Date.now()}`,
                                      time: Number(playhead.toFixed(3)),
                                      vertices: mask.vertices.map((v) => ({ ...v })),
                                    };
                                    const filtered = mask.keyframes.filter(
                                      (k) => Math.abs(k.time - playhead) > 0.02
                                    );
                                    onUpdateLayer(selectedLayer.id, {
                                      masks: selectedLayer.masks.map((m) =>
                                        m.id === mask.id
                                          ? { ...m, keyframes: [...filtered, newKf] }
                                          : m
                                      ),
                                    });
                                  }}
                                  className="h-6 px-2 rounded-md bg-white/[0.05] hover:bg-white/[0.1] text-[10px] font-medium text-cyan-300 transition-colors"
                                >
                                  Key Path ({mask.keyframes.length})
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onUpdateLayer(selectedLayer.id, {
                                      masks: selectedLayer.masks.map((m) =>
                                        m.id === mask.id
                                          ? {
                                              ...m,
                                              vertices: [
                                                ...m.vertices,
                                                { x: 0, y: 0.35 },
                                              ],
                                            }
                                          : m
                                      ),
                                    });
                                  }}
                                  className="h-6 px-2 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-[10px] font-normal text-slate-200 transition-colors"
                                >
                                  + Point
                                </button>
                              </div>
                            </div>
                            <div className="grid grid-cols-2 gap-1.5">
                              {mask.vertices.map((v, idx) => (
                                <div
                                  key={idx}
                                  className="flex items-center gap-1 text-[10px] bg-white/[0.03] px-1.5 py-1 rounded-md border border-white/[0.06]"
                                >
                                  <span className="text-slate-500">P{idx + 1}</span>
                                  <input
                                    type="number"
                                    step={0.05}
                                    min={-0.5}
                                    max={0.5}
                                    value={Number(v.x.toFixed(2))}
                                    onChange={(e) => {
                                      const nx = Number(e.target.value);
                                      onUpdateLayer(selectedLayer.id, {
                                        masks: selectedLayer.masks.map((m) =>
                                          m.id === mask.id
                                            ? {
                                                ...m,
                                                vertices: m.vertices.map((pt, i) =>
                                                  i === idx ? { ...pt, x: nx } : pt
                                                ),
                                              }
                                            : m
                                        ),
                                      });
                                    }}
                                    className="w-12 bg-transparent text-white font-mono-tabular"
                                  />
                                  <input
                                    type="number"
                                    step={0.05}
                                    min={-0.5}
                                    max={0.5}
                                    value={Number(v.y.toFixed(2))}
                                    onChange={(e) => {
                                      const ny = Number(e.target.value);
                                      onUpdateLayer(selectedLayer.id, {
                                        masks: selectedLayer.masks.map((m) =>
                                          m.id === mask.id
                                            ? {
                                                ...m,
                                                vertices: m.vertices.map((pt, i) =>
                                                  i === idx ? { ...pt, y: ny } : pt
                                                ),
                                              }
                                            : m
                                        ),
                                      });
                                    }}
                                    className="w-12 bg-transparent text-white font-mono-tabular"
                                  />
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TEXT TAB */}
            {activeTab === 'text' && selectedLayer?.text && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="block text-[11px] text-slate-400">Text Content</label>
                  <textarea
                    rows={2}
                    value={selectedLayer.text.content}
                    onChange={(e) =>
                      onUpdateLayer(selectedLayer.id, {
                        text: { ...selectedLayer.text!, content: e.target.value },
                      })
                    }
                    className="w-full p-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Font Family</label>
                    <select
                      value={selectedLayer.text.fontFamily}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: { ...selectedLayer.text!, fontFamily: e.target.value },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                    >
                      {FONT_FAMILIES.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Text Preset</label>
                    <select
                      value={selectedLayer.text.preset}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: { ...selectedLayer.text!, preset: e.target.value as TextPresetId },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                    >
                      <option value="none">None</option>
                      <option value="typewriter">Typewriter</option>
                      <option value="trackingExpand">Tracking Expand</option>
                      <option value="slideUp">Slide Up</option>
                      <option value="glowPulse">Glow Pulse</option>
                      <option value="kineticPop">Kinetic Pop</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Font Size</label>
                    <input
                      type="number"
                      min={12}
                      max={400}
                      value={selectedLayer.text.fontSize}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: { ...selectedLayer.text!, fontSize: Number(e.target.value) },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Alignment</label>
                    <div className="grid grid-cols-3 gap-1">
                      {(['left', 'center', 'right'] as const).map((al) => (
                        <button
                          key={al}
                          type="button"
                          onClick={() =>
                            onUpdateLayer(selectedLayer.id, {
                              text: { ...selectedLayer.text!, align: al },
                            })
                          }
                          className={`h-8 rounded-md text-[11px] font-medium capitalize transition-colors ${
                            selectedLayer.text?.align === al
                              ? 'bg-white/[0.11] text-white'
                              : 'bg-white/[0.03] text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {al}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {renderPropSlider('Animated Tracking', 'tracking', -20, 80, 0.5, 'px')}
                {renderPropSlider('Typewriter Reveal', 'textReveal', 0, 100, 1, '%')}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Fill Type</label>
                    <select
                      value={selectedLayer.text.fillType}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: {
                            ...selectedLayer.text!,
                            fillType: e.target.value as 'solid' | 'gradient',
                          },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                    >
                      <option value="solid">Solid Color</option>
                      <option value="gradient">Gradient Fill</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">
                      {selectedLayer.text.fillType === 'solid' ? 'Fill Color' : 'Gradient Colors'}
                    </label>
                    <div className="flex items-center gap-1.5">
                      {selectedLayer.text.fillType === 'solid' ? (
                        <input
                          type="color"
                          value={selectedLayer.text.color}
                          onChange={(e) =>
                            onUpdateLayer(selectedLayer.id, {
                              text: { ...selectedLayer.text!, color: e.target.value },
                            })
                          }
                          className="w-full h-8 rounded-md bg-[#0b0e14] border border-white/[0.07] cursor-pointer"
                        />
                      ) : (
                        <>
                          <input
                            type="color"
                            value={selectedLayer.text.gradientStart}
                            onChange={(e) =>
                              onUpdateLayer(selectedLayer.id, {
                                text: { ...selectedLayer.text!, gradientStart: e.target.value },
                              })
                            }
                            className="flex-1 h-8 rounded-md bg-[#0b0e14] border border-white/[0.07] cursor-pointer"
                          />
                          <input
                            type="color"
                            value={selectedLayer.text.gradientEnd}
                            onChange={(e) =>
                              onUpdateLayer(selectedLayer.id, {
                                text: { ...selectedLayer.text!, gradientEnd: e.target.value },
                              })
                            }
                            className="flex-1 h-8 rounded-md bg-[#0b0e14] border border-white/[0.07] cursor-pointer"
                          />
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Stroke Width</label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={selectedLayer.text.strokeWidth}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: { ...selectedLayer.text!, strokeWidth: Number(e.target.value) },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Glow Intensity</label>
                    <input
                      type="number"
                      min={0}
                      max={60}
                      value={selectedLayer.text.glowIntensity}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          text: { ...selectedLayer.text!, glowIntensity: Number(e.target.value) },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* SHAPE TAB */}
            {activeTab === 'shape' && selectedLayer?.shape && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Shape Tool</label>
                    <select
                      value={selectedLayer.shape.primitive}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          shape: {
                            ...selectedLayer.shape!,
                            primitive: e.target.value as ShapePrimitiveType,
                          },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                    >
                      <option value="rectangle">Rectangle</option>
                      <option value="circle">Circle / Ellipse</option>
                      <option value="polygon">Polygon</option>
                      <option value="star">Star</option>
                      <option value="path">Custom Path</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Fill Mode</label>
                    <select
                      value={selectedLayer.shape.fillType}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          shape: {
                            ...selectedLayer.shape!,
                            fillType: e.target.value as 'solid' | 'gradient' | 'none',
                          },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                    >
                      <option value="solid">Solid</option>
                      <option value="gradient">Gradient</option>
                      <option value="none">Stroke Only</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Width</label>
                    <input
                      type="number"
                      min={10}
                      max={2000}
                      value={selectedLayer.shape.width}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          shape: { ...selectedLayer.shape!, width: Number(e.target.value) },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] text-slate-400">Height</label>
                    <input
                      type="number"
                      min={10}
                      max={2000}
                      value={selectedLayer.shape.height}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          shape: { ...selectedLayer.shape!, height: Number(e.target.value) },
                        })
                      }
                      className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.05] space-y-2">
                  <p className="text-[11px] font-medium text-slate-300">Repeater &amp; Trim</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">
                        Copies ({selectedLayer.shape.repeaterCount})
                      </label>
                      <input
                        type="range"
                        min={1}
                        max={24}
                        value={selectedLayer.shape.repeaterCount}
                        style={sliderTrackStyle(selectedLayer.shape.repeaterCount, 1, 24)}
                        onPointerDown={beginSliderGesture}
                        onBlur={commitSliderOnBlur}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            shape: {
                              ...selectedLayer.shape!,
                              repeaterCount: Number(e.target.value),
                            },
                          })
                        }
                        className="ae-slider w-full"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">
                        Repeater Rotate ({selectedLayer.shape.repeaterRotation}°)
                      </label>
                      <input
                        type="range"
                        min={-90}
                        max={90}
                        value={selectedLayer.shape.repeaterRotation}
                        style={sliderTrackStyle(selectedLayer.shape.repeaterRotation, -90, 90)}
                        onPointerDown={beginSliderGesture}
                        onBlur={commitSliderOnBlur}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            shape: {
                              ...selectedLayer.shape!,
                              repeaterRotation: Number(e.target.value),
                            },
                          })
                        }
                        className="ae-slider w-full"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* TIME & AUDIO TAB */}
            {activeTab === 'timeAudio' && (
              <div className="space-y-4">
                {/* Audio Track Import & Beat Markers */}
                <div className="space-y-2.5 pb-3 border-b border-white/[0.05]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-white">Audio &amp; Beat Markers</span>
                    <span className="text-[11px] font-mono-tabular text-amber-300">
                      {(composition.beatMarkers || []).length}{' '}
                      {(composition.beatMarkers || []).length === 1 ? 'beat' : 'beats'}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    {onImportAudio && (
                      <button
                        type="button"
                        onClick={onImportAudio}
                        className="h-8 px-2 rounded-md bg-emerald-500/12 hover:bg-emerald-500/20 text-[10.5px] font-medium text-emerald-300 inline-flex items-center justify-center gap-1 transition-colors"
                      >
                        <Music2 className="w-3 h-3" />
                        Import Audio
                      </button>
                    )}
                    {onMarkBeat && (
                      <button
                        type="button"
                        onClick={onMarkBeat}
                        className="h-8 px-2 rounded-md bg-amber-500/12 hover:bg-amber-500/20 text-[10.5px] font-medium text-amber-300 inline-flex items-center justify-center gap-1 transition-colors"
                      >
                        <Flag className="w-3 h-3" />
                        Mark Beat (M)
                      </button>
                    )}
                    {onAutoDetectBeats && (
                      <button
                        type="button"
                        disabled={isDetectingBeats}
                        onClick={onAutoDetectBeats}
                        className="h-8 px-2 rounded-md bg-cyan-500/12 hover:bg-cyan-500/20 text-[10.5px] font-medium text-cyan-300 inline-flex items-center justify-center gap-1 disabled:opacity-50 transition-colors"
                      >
                        <Sparkles className="w-3 h-3" />
                        {isDetectingBeats ? 'Analyzing...' : 'Auto Beats'}
                      </button>
                    )}
                  </div>

                  {(composition.beatMarkers || []).length > 0 ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                        <span>Click timestamp to jump playhead</span>
                        {onClearBeatMarkers && (
                          <button
                            type="button"
                            onClick={onClearBeatMarkers}
                            className="text-red-400 hover:underline"
                          >
                            Clear All
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto p-1.5 rounded-lg bg-white/[0.02] border border-white/[0.06]">
                        {(composition.beatMarkers || []).map((bm, i) => (
                          <span
                            key={bm.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 text-[10px] font-mono-tabular text-amber-200"
                          >
                            <button
                              type="button"
                              onClick={() => onSeek(bm.time)}
                              className="hover:text-white"
                            >
                              #{i + 1} {bm.time.toFixed(2)}s
                            </button>
                            {onDeleteBeatMarker && (
                              <button
                                type="button"
                                onClick={() => onDeleteBeatMarker(bm.id)}
                                aria-label={`Remove beat ${i + 1}`}
                                className="text-slate-400 hover:text-red-300"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-[10px] text-slate-400">
                      Import audio or scrub &amp; tap &ldquo;Mark Beat (M)&rdquo; to pin beat markers for snapping edits &amp; keyframes.
                    </p>
                  )}
                </div>

                {selectedLayer && (
                  <>
                {/* Time Remapping */}
                <div className="space-y-2.5 pb-3 border-b border-white/[0.05]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Time Remapping</span>
                    <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedLayer.timeRemap.enabled}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          const trKfs = selectedLayer.properties.timeRemap?.keyframes || [];
                          if (enabled && trKfs.length === 0) {
                            const clipDur = Math.max(
                              0.5,
                              selectedLayer.outPoint - selectedLayer.inPoint
                            );
                            onUpdatePropertyKeyframes(selectedLayer.id, 'timeRemap', [
                              {
                                id: `kf_tr_start_${Date.now()}`,
                                time: Number(selectedLayer.inPoint.toFixed(4)),
                                value: 0,
                                interpolation: 'easyEase',
                                bezier: [0.42, 0, 0.58, 1],
                              },
                              {
                                id: `kf_tr_end_${Date.now() + 1}`,
                                time: Number(selectedLayer.outPoint.toFixed(4)),
                                value: Number(clipDur.toFixed(3)),
                                interpolation: 'easyEase',
                                bezier: [0.42, 0, 0.58, 1],
                              },
                            ]);
                          }
                          onUpdateLayer(selectedLayer.id, {
                            timeRemap: { ...selectedLayer.timeRemap, enabled },
                          });
                        }}
                      />
                      Enable
                    </label>
                  </div>

                  {misalignedInfo.misaligned && onFitKeyframesToClip && (
                    <div className="p-2.5 rounded-lg bg-amber-500/12 border border-amber-400/25 flex items-center justify-between gap-2 animate-card-in">
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-amber-200 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span>Keyframes extend outside clip</span>
                        </div>
                        <div className="text-[10.5px] text-slate-300 truncate mt-0.5 font-mono-tabular">
                          Span {misalignedInfo.kfDur.toFixed(2)}s · Clip {misalignedInfo.clipDur.toFixed(2)}s
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onFitKeyframesToClip(selectedLayer.id, 'all')}
                        title="Proportionally fit Time Remap & all keyframes to clip duration"
                        className="px-2.5 py-1.5 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-medium text-xs whitespace-nowrap active:scale-95 transition-transform shrink-0"
                      >
                        Fit to Clip
                      </button>
                    </div>
                  )}

                  {renderPropSlider(
                    'Time Remap (Source s)',
                    'timeRemap',
                    0,
                    Math.max(10, composition.duration * 2),
                    0.01,
                    's'
                  )}

                  {/* One-Tap Velocity & Speed Ramp Templates */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="block text-[10px] text-slate-400">
                        One-Tap Velocity Curves
                      </span>
                      <div className="flex items-center gap-1">
                        {onToggleTimeRemapShortcut && (
                          <button
                            type="button"
                            onClick={() => onToggleTimeRemapShortcut(selectedLayer.id)}
                            title="Toggle Time Remapping (Ctrl+Alt+T / Cmd+Opt+T)"
                            className="h-5 px-1.5 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[9px] font-mono-tabular text-cyan-300 transition-colors"
                          >
                            Ctrl+Alt+T
                          </button>
                        )}
                        {onEasyEaseLayerKeyframes && (
                          <button
                            type="button"
                            onClick={() => onEasyEaseLayerKeyframes(selectedLayer.id)}
                            title="Easy Ease all keyframes on selected layer (F9)"
                            className="h-5 px-1.5 rounded bg-white/[0.04] hover:bg-white/[0.09] text-[9px] font-mono-tabular text-amber-300 transition-colors"
                          >
                            F9 Ease
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {(
                        [
                          ['reversePeak', 'Reverse Peak Snap (0→Peak→0)'],
                          ['velocity', 'Velocity (Fast-Slow-Fast)'],
                          ['beatImpact', 'Beat Spike'],
                          ['freezeSnap', 'Freeze & Snap'],
                          ['pingPong', 'Ping-Pong Rewind'],
                        ] as [VelocityPresetId, string][]
                      ).map(([presetId, label]) => (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => {
                            const srcDur = Math.max(
                              0.5,
                              selectedLayer.outPoint - selectedLayer.inPoint
                            );
                            const kfs = buildVelocityPresetKeyframes(
                              presetId,
                              selectedLayer.inPoint,
                              selectedLayer.outPoint,
                              srcDur
                            );
                            runAtomicBatch(() => {
                              onUpdatePropertyKeyframes(selectedLayer.id, 'timeRemap', kfs);
                              onUpdateLayer(selectedLayer.id, {
                                timeRemap: {
                                  ...selectedLayer.timeRemap,
                                  enabled: true,
                                  frameBlending: true,
                                  freezeFrameTime: null,
                                  reverse: false,
                                },
                              });
                            });
                          }}
                          className="h-7 px-2.5 rounded-md bg-white/[0.03] hover:bg-white/[0.08] text-[10px] font-normal text-slate-200 truncate transition-colors"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {renderPropSlider('Variable Speed', 'speed', -4.0, 4.0, 0.05, 'x')}

                  {(() => {
                    const currentSpeed = evaluateAnimatedProperty(
                      selectedLayer.properties.speed,
                      playhead
                    );
                    const isSpeedReversed =
                      Boolean(selectedLayer.timeRemap.reverse) !== (currentSpeed < 0);
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] text-slate-400">
                            Quick Speed &amp; Reverse
                          </span>
                          <div className="flex items-center gap-1.5">
                            {isSpeedReversed && (
                              <span className="text-[10px] font-mono-tabular font-medium text-cyan-300">
                                Reverse Active
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setPreferredGraphProp('speed');
                                onChangeTab('graph');
                              }}
                              style={{ color: accentColorHex }}
                              className="text-[10px] font-medium hover:underline"
                            >
                              Speed Graph
                            </button>
                          </div>
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          {([-2, -1, -0.5, 0.5, 1, 2] as number[]).map((spd) => {
                            const active =
                              Math.abs(currentSpeed - spd) < 0.04 &&
                              !selectedLayer.timeRemap.reverse;
                            return (
                              <button
                                key={spd}
                                type="button"
                                onClick={() =>
                                  runAtomicBatch(() => {
                                    onSetPropertyValue(selectedLayer.id, 'speed', spd);
                                    if (selectedLayer.timeRemap.reverse) {
                                      onUpdateLayer(selectedLayer.id, {
                                        timeRemap: {
                                          ...selectedLayer.timeRemap,
                                          enabled: true,
                                          speed: spd,
                                          reverse: false,
                                        },
                                      });
                                    }
                                  })
                                }
                                className={`h-7 rounded-md text-[10px] font-mono-tabular font-medium transition-[background-color,transform] duration-150 active:scale-95 ${
                                  active
                                    ? 'bg-cyan-500/20 text-cyan-200'
                                    : spd < 0
                                    ? 'bg-white/[0.03] hover:bg-white/[0.08] text-cyan-200'
                                    : 'bg-white/[0.03] hover:bg-white/[0.08] text-slate-300'
                                }`}
                              >
                                {spd === -1 ? '-1x Rev' : `${spd}x`}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            const tIn = selectedLayer.inPoint;
                            const tOut = selectedLayer.outPoint;
                            const span = Math.max(0.5, tOut - tIn);
                            const ts = Date.now();
                            runAtomicBatch(() => {
                              onUpdatePropertyKeyframes(selectedLayer.id, 'speed', [
                                {
                                  id: `kf_spd_${ts}_1`,
                                  time: Number(tIn.toFixed(4)),
                                  value: 1.5,
                                  interpolation: 'easyEase',
                                  bezier: [0.42, 0, 0.58, 1],
                                },
                                {
                                  id: `kf_spd_${ts}_2`,
                                  time: Number((tIn + span * 0.5).toFixed(4)),
                                  value: -1.5,
                                  interpolation: 'easyEase',
                                  bezier: [0.42, 0, 0.58, 1],
                                },
                                {
                                  id: `kf_spd_${ts}_3`,
                                  time: Number(tOut.toFixed(4)),
                                  value: 1.5,
                                  interpolation: 'easyEase',
                                  bezier: [0.42, 0, 0.58, 1],
                                },
                              ]);
                              onUpdateLayer(selectedLayer.id, {
                                timeRemap: {
                                  ...selectedLayer.timeRemap,
                                  enabled: true,
                                  frameBlending: true,
                                  reverse: false,
                                  rampPreset: 'constant',
                                },
                              });
                            });
                          }}
                          className="w-full h-7 rounded-md bg-white/[0.04] hover:bg-white/[0.08] text-[10px] font-medium text-cyan-300 transition-[background-color,transform] duration-150 active:scale-[0.98]"
                        >
                          Fwd ↔ Rev Speed Ramp (+1.5x → -1.5x → +1.5x)
                        </button>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">Speed Ramp</label>
                      <select
                        value={selectedLayer.timeRemap.rampPreset}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            timeRemap: {
                              ...selectedLayer.timeRemap,
                              enabled: true,
                              rampPreset: e.target.value as
                                | 'constant'
                                | 'easeRamp'
                                | 'pulse'
                                | 'velocity'
                                | 'beatImpact'
                                | 'pingPong'
                                | 'reversePeak',
                            },
                          })
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-white/25"
                      >
                        <option value="constant">Constant / Keyframed</option>
                        <option value="reversePeak">Reverse Peak Snap (0→Peak→0)</option>
                        <option value="velocity">Velocity (Fast-Slow-Fast)</option>
                        <option value="beatImpact">Beat Impact Spike</option>
                        <option value="easeRamp">Smooth Speed Ramp</option>
                        <option value="pulse">Pulse Ramp</option>
                        <option value="pingPong">Ping-Pong Rewind</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">Playback</label>
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLayer(selectedLayer.id, {
                            timeRemap: {
                              ...selectedLayer.timeRemap,
                              reverse: !selectedLayer.timeRemap.reverse,
                            },
                          })
                        }
                        className={`w-full h-8 rounded-md text-xs font-medium transition-colors duration-150 ${
                          selectedLayer.timeRemap.reverse
                            ? 'bg-cyan-500/20 text-cyan-200'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-300'
                        }`}
                      >
                        {selectedLayer.timeRemap.reverse ? 'Reversed' : 'Forward'}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedLayer.timeRemap.frameBlending}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            timeRemap: {
                              ...selectedLayer.timeRemap,
                              frameBlending: e.target.checked,
                            },
                          })
                        }
                      />
                      Optical Frame Blending
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setPreferredGraphProp('timeRemap');
                        onChangeTab('graph');
                      }}
                      style={{ color: accentColorHex }}
                      className="text-[11px] font-medium hover:underline"
                    >
                      Edit Velocity Graph
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateLayer(selectedLayer.id, {
                          timeRemap: {
                            ...selectedLayer.timeRemap,
                            enabled: true,
                            freezeFrameTime:
                              selectedLayer.timeRemap.freezeFrameTime === null
                                ? Math.max(0, playhead - selectedLayer.startTime)
                                : null,
                          },
                        })
                      }
                      className={`flex-1 h-8 rounded-md text-xs font-medium transition-colors ${
                        selectedLayer.timeRemap.freezeFrameTime !== null
                          ? 'bg-amber-500/20 text-amber-200'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-200'
                      }`}
                    >
                      {selectedLayer.timeRemap.freezeFrameTime !== null
                        ? 'Clear Freeze Frame'
                        : 'Freeze Frame Here'}
                    </button>
                  </div>
                </div>

                {/* Audio Controls */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-white">Audio Mix</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onUpdateLayer(selectedLayer.id, {
                            audio: {
                              ...selectedLayer.audio,
                              muted: !selectedLayer.audio.muted,
                            },
                          })
                        }
                        className={`h-6 px-2.5 rounded-md text-[10px] font-medium transition-colors ${
                          selectedLayer.audio.muted
                            ? 'bg-red-500/20 text-red-300'
                            : 'bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 hover:text-white'
                        }`}
                      >
                        {selectedLayer.audio.muted ? 'Muted' : 'Mute'}
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-300">Track Volume</span>
                      <span className="font-mono-tabular text-slate-100">
                        {selectedLayer.audio.volume}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={200}
                      value={selectedLayer.audio.volume}
                      style={sliderTrackStyle(selectedLayer.audio.volume, 0, 200)}
                      onPointerDown={beginSliderGesture}
                      onBlur={commitSliderOnBlur}
                      onChange={(e) =>
                        onUpdateLayer(selectedLayer.id, {
                          audio: { ...selectedLayer.audio, volume: Number(e.target.value) },
                        })
                      }
                      className="ae-slider w-full"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">Fade In (sec)</label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.1}
                        value={selectedLayer.audio.fadeIn}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            audio: { ...selectedLayer.audio, fadeIn: Number(e.target.value) },
                          })
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[10px] text-slate-400">Fade Out (sec)</label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.1}
                        value={selectedLayer.audio.fadeOut}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            audio: { ...selectedLayer.audio, fadeOut: Number(e.target.value) },
                          })
                        }
                        className="w-full h-8 px-2.5 rounded-md bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-white/25"
                      />
                    </div>
                  </div>

                  {(selectedLayer.type === 'video' ||
                    selectedLayer.type === 'image' ||
                    selectedLayer.type === 'audio') && (
                    <button
                      type="button"
                      onClick={onOpenMediaForReplace}
                      className="w-full h-9 rounded-md bg-white/[0.04] hover:bg-white/[0.09] text-xs font-medium text-cyan-300 inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Replace / Relink Media Footage
                    </button>
                  )}
                </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
});
