import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Box,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Copy,
  Cpu,
  Crosshair,
  Eye,
  EyeOff,
  Film,
  Folder,
  FolderPlus,
  Grid,
  Hand,
  HelpCircle,
  Home,
  Layers,
  Link2,
  Lock,
  Maximize2,
  Minimize2,
  Minus,
  Monitor,
  MousePointer,
  Move,
  Music,
  Paintbrush,
  Palette,
  Pause,
  Play,
  Plus,
  Redo2,
  Repeat,
  RotateCcw,
  Scissors,
  Search,
  Settings,
  Share2,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Spline,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Waves,
  X,
  ZoomIn,
  ZoomOut,
  PanelLeft,
  PanelRight,
} from 'lucide-react';
import type {
  Composition,
  EffectInstance,
  Layer,
  LayerMask,
  LayerType,
  MaskShapeType,
  MediaItem,
  WorkspacePreferences,
} from '../types/editor';
import { formatTimecode, secondsToFrame } from '../engine/timecode';
import { CompositionViewport } from './CompositionViewport';
import { AfterEffectsTimeline } from './AfterEffectsTimeline';
import { ScrubbableNumber } from './ScrubbableNumber';
import { computeWorkAreaBounds } from '../engine/aeTransform';
import {
  EFFECT_CATALOG,
  createEffectInstance,
  getEffectCategory,
  getEffectDefinition,
  type EffectCategory,
  type EffectDefinition,
} from '../engine/colorAndEffects';
import { evaluateAnimatedProperty, upsertKeyframe } from '../engine/keyframes';

interface AfterEffectsWorkspaceProps {
  composition: Composition;
  playhead: number;
  isPlaying: boolean;
  selectedLayerId: string | null;
  mediaMap: Map<string, MediaItem>;
  mediaItems: MediaItem[];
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
  onScaleSelectedLayer?: (scaleMultiplier: number) => void;
  onCommitScaleEdit?: () => void;
  onBeginHistoryGesture?: () => void;
  onCommitHistoryGesture?: () => void;
  onSelectLayer: (layerId: string) => void;
  onCommitTextEdit?: (layerId: string, newContent: string) => void;
  onGetAudioLevels?: () => { left: number; right: number; peak: number };
  isLooping?: boolean;
  onToggleLoop?: () => void;
  playbackSpeed?: number;
  onChangePlaybackSpeed?: (speed: number) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onToggleSnap: () => void;
  onAddLayer: (type: LayerType) => void;
  onOpenMediaBin: () => void;
  onImportClip: () => void;
  onImportAudio: () => void;
  onImportProjectFile: (file: File) => void;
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
  onSetPropertyValue?: (layerId: string, propKey: string, val: number) => void;
  onOpenGraphSegment?: (layerId: string, propKey: string, keyframeId: string) => void;
  onMoveSelectedKeyframes?: (
    refs: any[],
    baseTimes: Record<string, number>,
    deltaSec: number,
    recordHistory: boolean
  ) => void;
  onDeleteSelectedKeyframes?: (refs: any[]) => void;
  onFitKeyframesToClip?: (layerId: string, scope?: 'all' | 'timeRemap' | 'effects') => void;
  onOpenExportModal: () => void;
  onOpenUiSwitcher: () => void;
  onAddMediaToTimeline: (media: MediaItem | MediaItem[]) => void;
  onOpenPluginsManager: () => void;
  onOpenLibrary?: () => void;
  onOpenProjectsHub?: () => void;
  onImportProjectTrigger?: () => void;
  onSaveProject?: () => void;
  onExportProjectBundle?: () => void;
  onOpenWorkspaceSettings?: () => void;
}

export const AfterEffectsWorkspace: React.FC<AfterEffectsWorkspaceProps> = ({
  composition,
  playhead,
  isPlaying,
  selectedLayerId,
  mediaMap,
  mediaItems,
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
  onScaleSelectedLayer,
  onCommitScaleEdit,
  onBeginHistoryGesture,
  onCommitHistoryGesture,
  onSelectLayer,
  onCommitTextEdit,
  onGetAudioLevels,
  isLooping,
  onToggleLoop,
  playbackSpeed,
  onChangePlaybackSpeed,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onToggleSnap,
  onAddLayer,
  onOpenMediaBin,
  onImportClip,
  onImportAudio,
  onImportProjectFile,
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
  onSetPropertyValue,
  onOpenGraphSegment,
  onMoveSelectedKeyframes,
  onDeleteSelectedKeyframes,
  onFitKeyframesToClip,
  onOpenExportModal,
  onOpenUiSwitcher,
  onAddMediaToTimeline,
  onOpenPluginsManager,
  onOpenLibrary,
  onOpenProjectsHub,
  onImportProjectTrigger,
  onSaveProject,
  onExportProjectBundle,
  onOpenWorkspaceSettings,
}) => {
  // Navigation tabs in left panel
  const [leftTab, setLeftTab] = useState<'project' | 'effectControls'>('project');
  // Right palettes tabs (AE 2026 features contextual Properties panel right beside Effects & Presets)
  const [activeRightPalette, setActiveRightPalette] = useState<
    'properties' | 'effects' | 'preview' | 'character' | 'audio'
  >('properties');
  const [activeWorkspace, setActiveWorkspace] = useState<
    'Default' | 'Review' | 'Learn' | 'Small Screen' | 'Standard' | 'Effects' | 'Animation' | 'Minimal'
  >('Default');
  const [propSections, setPropSections] = useState({
    transform: true,
    align: false,
    audio: false,
    effectsMasks: true,
  });
  const [effectLabels, setEffectLabels] = useState<Record<string, string>>({});
  const [collapsedPropsFx, setCollapsedPropsFx] = useState<Record<string, boolean>>({});
  const [propsFxSearch, setPropsFxSearch] = useState('');
  const [propsFxCategory, setPropsFxCategory] = useState<'All' | EffectCategory>('All');
  const [showAllEffectsInProps, setShowAllEffectsInProps] = useState(false);
  const [viewerLocked, setViewerLocked] = useState(false);
  const [unifiedToolEnabled, setUnifiedToolEnabled] = useState(true);
  const [activeMenu, setActiveMenu] = useState<string | null>(null);
  const [aeSearchFilter, setAeSearchFilter] = useState('');
  const [effectsSearchFilter, setEffectsSearchFilter] = useState('');
  const [activeTool, setActiveTool] = useState<
    'select' | 'hand' | 'zoom' | 'rotate' | 'camera' | 'panBehind' | 'rect' | 'pen' | 'type'
  >('select');
  const [focusedPanel, setFocusedPanel] = useState<'project' | 'viewer' | 'timeline' | 'properties'>('timeline');
  const [expandedLayers, setExpandedLayers] = useState<Record<string, boolean>>({});
  const [workArea, setWorkArea] = useState<{ start: number; end: number }>({
    start: 0,
    end: composition.duration,
  });
  const [projectFoldersOpen, setProjectFoldersOpen] = useState<{
    assets: boolean;
    comps: boolean;
    audio: boolean;
  }>({
    assets: true,
    comps: true,
    audio: true,
  });

  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 || window.innerHeight > window.innerWidth : false
  );

  // Auto-collapse side docks on compact landscape & portrait viewports so viewport + timeline fit comfortably
  const [leftPanelCollapsed, setLeftPanelCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 || window.innerHeight > window.innerWidth : false
  );
  const [rightPanelCollapsed, setRightPanelCollapsed] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 || window.innerHeight > window.innerWidth : false
  );
  // Resizable timeline percentage height of workspace area (fits all portrait & landscape heights)
  const [timelinePct, setTimelinePct] = useState(44);
  const isDraggingSplitterRef = useRef(false);
  const bodyAreaRef = useRef<HTMLDivElement | null>(null);
  const menuBarRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setWorkArea((prev) => ({
      start: Math.max(0, Math.min(prev.start, Math.max(0, composition.duration - 0.2))),
      end: Math.min(composition.duration, Math.max(prev.end || composition.duration, 0.2)),
    }));
  }, [composition.id, composition.duration]);

  useEffect(() => {
    const syncViewport = () => {
      const compact = window.innerWidth < 1024 || window.innerHeight > window.innerWidth;
      setIsCompactViewport((prev) => {
        if (prev !== compact && compact) {
          setLeftPanelCollapsed(true);
          setRightPanelCollapsed(true);
        }
        return compact;
      });
    };
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  const handleSplitterPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = bodyAreaRef.current;
    if (!container) return;
    isDraggingSplitterRef.current = true;
    const rect = container.getBoundingClientRect();

    const onMove = (ev: PointerEvent) => {
      if (!isDraggingSplitterRef.current || rect.height <= 0) return;
      const distFromBottom = rect.bottom - ev.clientY;
      const pct = (distFromBottom / rect.height) * 100;
      setTimelinePct(Math.round(Math.max(26, Math.min(68, pct))));
    };

    const onUp = () => {
      isDraggingSplitterRef.current = false;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Close menus when clicking/tapping outside the menu bar
  useEffect(() => {
    if (!activeMenu) return;
    const handlePointerDownOutside = (ev: PointerEvent) => {
      if (menuBarRef.current && menuBarRef.current.contains(ev.target as Node)) return;
      setActiveMenu(null);
    };
    window.addEventListener('pointerdown', handlePointerDownOutside);
    return () => window.removeEventListener('pointerdown', handlePointerDownOutside);
  }, [activeMenu]);

  // Authentic After Effects Keyboard Shortcuts
  useEffect(() => {
    const onAeKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }

      const lower = e.key.toLowerCase();

      if ((e.metaKey || e.ctrlKey) && lower === 'd') {
        if (!selectedLayerId) return;
        e.preventDefault();
        if (e.shiftKey) onSplitLayer(selectedLayerId);
        else onDuplicateLayer(selectedLayerId);
        return;
      }

      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (lower === 'v') setActiveTool('select');
      else if (lower === 'h') setActiveTool('hand');
      else if (lower === 'z') setActiveTool('zoom');
      else if (lower === 'w') setActiveTool('rotate');
      else if (lower === 'c') setActiveTool('camera');
      else if (lower === 'y') setActiveTool('panBehind');
      else if (lower === 'q') setActiveTool('rect');
      else if (lower === 'g') setActiveTool('pen');
      else if (lower === 'b') {
        e.preventDefault();
        setWorkArea((prev) => computeWorkAreaBounds(prev.start, prev.end, 'start', playhead, composition.duration));
      } else if (lower === 'n') {
        e.preventDefault();
        setWorkArea((prev) => computeWorkAreaBounds(prev.start, prev.end, 'end', playhead, composition.duration));
      } else if (['p', 's', 'r', 't', 'a', 'u'].includes(lower) && selectedLayerId) {
        e.preventDefault();
        setExpandedLayers((prev) => ({ ...prev, [selectedLayerId]: true }));
        setFocusedPanel('timeline');
      } else if (e.key === '[' && selectedLayerId) {
        e.preventDefault();
        onTrimClip(selectedLayerId, 'in', playhead);
        onCommitClipEdit?.();
      } else if (e.key === ']' && selectedLayerId) {
        e.preventDefault();
        onTrimClip(selectedLayerId, 'out', Math.max(0.2, playhead));
        onCommitClipEdit?.();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLayerId) {
        e.preventDefault();
        onDeleteLayer(selectedLayerId);
      }
    };

    window.addEventListener('keydown', onAeKeyDown);
    return () => window.removeEventListener('keydown', onAeKeyDown);
  }, [
    selectedLayerId,
    playhead,
    composition.duration,
    onDuplicateLayer,
    onSplitLayer,
    onDeleteLayer,
    onTrimClip,
    onCommitClipEdit,
  ]);

  const selectedLayer = useMemo(
    () => composition.layers.find((l) => l.id === selectedLayerId),
    [composition.layers, selectedLayerId]
  );

  // Group effects by category across the complete catalog
  const categorizedEffects = useMemo(() => {
    const map = new Map<string, EffectDefinition[]>();
    for (const fx of EFFECT_CATALOG) {
      const cat = getEffectCategory(fx.type);
      if (
        effectsSearchFilter &&
        !fx.name.toLowerCase().includes(effectsSearchFilter.toLowerCase()) &&
        !cat.toLowerCase().includes(effectsSearchFilter.toLowerCase())
      ) {
        continue;
      }
      const list = map.get(cat) || [];
      list.push(fx);
      map.set(cat, list);
    }
    return map;
  }, [effectsSearchFilter]);

  const filteredPropsAllEffects = useMemo(() => {
    const term = propsFxSearch.trim().toLowerCase();
    return EFFECT_CATALOG.filter((fx) => {
      const cat = getEffectCategory(fx.type);
      if (propsFxCategory !== 'All' && cat !== propsFxCategory) return false;
      if (!term) return true;
      return fx.name.toLowerCase().includes(term) || cat.toLowerCase().includes(term);
    });
  }, [propsFxSearch, propsFxCategory]);

  const filteredMedia = useMemo(() => {
    if (!aeSearchFilter) return mediaItems;
    const term = aeSearchFilter.toLowerCase();
    return mediaItems.filter((m) => m.name.toLowerCase().includes(term));
  }, [mediaItems, aeSearchFilter]);

  const currentFrame = secondsToFrame(playhead, composition.fps);
  const timecodeStr = formatTimecode(playhead, composition.fps);

  const handleApplyEffect = (fxDef: EffectDefinition, focusEffectControls = true) => {
    if (!selectedLayerId) return;
    const newEffect = createEffectInstance(fxDef.type);
    onUpdateLayer(selectedLayerId, {
      effects: [...(selectedLayer?.effects || []), newEffect],
    });
    if (focusEffectControls) {
      setLeftTab('effectControls');
    }
  };

  const handleUpdateEffectParam = (fx: EffectInstance, paramKey: string, val: number) => {
    if (!selectedLayer) return;
    const animKey = `effect:${fx.id}:${paramKey}`;
    const existingAnim = selectedLayer.properties[animKey];
    const hasKeyframes = Boolean(existingAnim && existingAnim.keyframes.length > 0);
    const nextEffects = selectedLayer.effects.map((item) =>
      item.id === fx.id ? { ...item, params: { ...item.params, [paramKey]: val } } : item
    );
    if (hasKeyframes) {
      if (onSetPropertyValue) {
        onSetPropertyValue(selectedLayer.id, animKey, val);
        onUpdateLayer(selectedLayer.id, { effects: nextEffects });
      } else {
        onUpdateLayer(selectedLayer.id, {
          effects: nextEffects,
          properties: {
            ...selectedLayer.properties,
            [animKey]: upsertKeyframe(existingAnim, playhead, val, 'easyEase'),
          },
        });
      }
      return;
    }
    onUpdateLayer(selectedLayer.id, { effects: nextEffects });
  };

  const handleResetEffectParams = (fx: EffectInstance) => {
    if (!selectedLayer) return;
    const resetFx = createEffectInstance(fx.type);
    const nextProps = { ...selectedLayer.properties };
    for (const key of Object.keys(resetFx.params)) {
      const animKey = `effect:${fx.id}:${key}`;
      if (nextProps[animKey]) {
        nextProps[animKey] = { value: resetFx.params[key], keyframes: [] };
      }
    }
    onUpdateLayer(selectedLayer.id, {
      properties: nextProps,
      effects: selectedLayer.effects.map((item) =>
        item.id === fx.id ? { ...item, params: resetFx.params } : item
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

  const handleApplyWorkspace = (
    ws: 'Default' | 'Review' | 'Learn' | 'Small Screen' | 'Standard' | 'Effects' | 'Animation' | 'Minimal'
  ) => {
    setActiveWorkspace(ws);
    if (ws === 'Minimal' || ws === 'Small Screen') {
      setLeftPanelCollapsed(true);
      setRightPanelCollapsed(true);
      setTimelinePct(36);
      return;
    }
    if (!isCompactViewport) {
      setLeftPanelCollapsed(false);
      setRightPanelCollapsed(false);
    }
    if (ws === 'Default') {
      setLeftTab('project');
      setActiveRightPalette('properties');
      setTimelinePct(40);
    } else if (ws === 'Review') {
      setLeftPanelCollapsed(true);
      if (!isCompactViewport) setRightPanelCollapsed(false);
      setActiveRightPalette('preview');
      setTimelinePct(32);
    } else if (ws === 'Learn') {
      setLeftTab('project');
      setActiveRightPalette('properties');
      setTimelinePct(42);
    } else if (ws === 'Standard') {
      setLeftTab('project');
      setActiveRightPalette('effects');
      setTimelinePct(42);
    } else if (ws === 'Effects') {
      setLeftTab('effectControls');
      setActiveRightPalette('effects');
      setTimelinePct(40);
    } else if (ws === 'Animation') {
      setLeftTab('project');
      setActiveRightPalette('preview');
      setTimelinePct(50);
    }
  };

  const resetSelectedLayerTransform = () => {
    if (!selectedLayer) return;
    const cx = Math.round(composition.width / 2);
    const cy = Math.round(composition.height / 2);
    onUpdateLayer(selectedLayer.id, {
      properties: {
        ...selectedLayer.properties,
        posX: { ...(selectedLayer.properties.posX || { value: cx, keyframes: [] }), value: cx },
        posY: { ...(selectedLayer.properties.posY || { value: cy, keyframes: [] }), value: cy },
        scaleX: { ...(selectedLayer.properties.scaleX || { value: 100, keyframes: [] }), value: 100 },
        scaleY: { ...(selectedLayer.properties.scaleY || { value: 100, keyframes: [] }), value: 100 },
        rotation: { ...(selectedLayer.properties.rotation || { value: 0, keyframes: [] }), value: 0 },
        opacity: { ...(selectedLayer.properties.opacity || { value: 100, keyframes: [] }), value: 100 },
      },
    });
  };

  const updateLayerPropValue = (propKey: string, val: number) => {
    if (!selectedLayer) return;
    const existing = selectedLayer.properties[propKey] || { value: val, keyframes: [] };
    onUpdateLayer(selectedLayer.id, {
      properties: {
        ...selectedLayer.properties,
        [propKey]: { ...existing, value: val },
      },
    });
  };

  const AE_2026_LABELS = ['#2680eb', '#ef4444', '#f59e0b', '#10b981', '#a855f7', '#ec4899'];

  return (
    <div className="w-full h-full flex-1 min-h-0 bg-[#1e1e1e] text-[#cccccc] flex flex-col font-sans select-none overflow-hidden text-[11px]">
      {/* 1. Adobe After Effects 2026 Top Application Menu Bar */}
      <header
        ref={menuBarRef}
        className="h-6 bg-[#1e1e1e] border-b border-[#141414] flex items-center justify-between px-1.5 shrink-0 z-40 whitespace-nowrap overflow-visible"
      >
        <div className="flex items-center gap-0.5 min-w-0">
          {/* Adobe Ae 2026 Badge */}
          <div className="flex items-center gap-1.5 mr-1 shrink-0">
            <span className="w-4 h-4 rounded-[2px] bg-[#00005b] border border-[#9999ff]/40 flex items-center justify-center text-[#9999ff] font-mono font-bold text-[10px] leading-none">
              Ae
            </span>
            <span className="font-normal text-[#b8b8b8] text-[10.5px] hidden lg:inline">
              Adobe After Effects (Beta)
            </span>
          </div>

          {/* Menus */}
          {[
            {
              id: 'file',
              label: 'File',
              items: [
                { label: 'New Solid / Layer (Ctrl+Y)', action: () => onAddLayer('solid') },
                ...(onOpenProjectsHub
                  ? [{ label: 'Open Projects Hub...', action: onOpenProjectsHub }]
                  : []),
                ...(onOpenWorkspaceSettings
                  ? [{ label: 'Composition Settings... (Ctrl+K)', action: onOpenWorkspaceSettings }]
                  : []),
                { divider: true },
                { label: 'Import Media File... (Ctrl+I)', action: onImportClip },
                { label: 'Import Audio...', action: onImportAudio },
                ...(onImportProjectTrigger
                  ? [{ label: 'Import .AEP / .AEPX / .ALTEO...', action: onImportProjectTrigger }]
                  : []),
                { label: 'Open Media Bin...', action: onOpenMediaBin },
                { divider: true },
                ...(onSaveProject
                  ? [{ label: 'Save Project (Ctrl+S)', action: onSaveProject }]
                  : []),
                ...(onExportProjectBundle
                  ? [{ label: 'Download .ALTEO Bundle', action: onExportProjectBundle }]
                  : []),
                { label: 'Export / Render Queue (Ctrl+M)', action: onOpenExportModal },
                { divider: true },
                { label: 'Switch UI Workspace (Alt+U)', action: onOpenUiSwitcher },
              ],
            },
            {
              id: 'edit',
              label: 'Edit',
              items: [
                { label: 'Undo (Ctrl+Z)', action: onUndo, disabled: !canUndo },
                { label: 'Redo (Ctrl+Y)', action: onRedo, disabled: !canRedo },
                { divider: true },
                { label: 'Plugins (Browse & AI Creator)...', action: onOpenPluginsManager },
                { divider: true },
                {
                  label: 'Duplicate Layer (Ctrl+D)',
                  action: () => selectedLayerId && onDuplicateLayer(selectedLayerId),
                },
                {
                  label: 'Split Layer (Ctrl+Shift+D)',
                  action: () => selectedLayerId && onSplitLayer(selectedLayerId),
                },
                {
                  label: 'Delete Layer (Delete)',
                  action: () => selectedLayerId && onDeleteLayer(selectedLayerId),
                },
              ],
            },
            {
              id: 'plugins',
              label: 'Plugins',
              items: [
                { label: 'Browse Community & AI Plugins...', action: onOpenPluginsManager },
                { label: '+ Create Plugin with AI...', action: onOpenPluginsManager },
              ],
            },
            {
              id: 'composition',
              label: 'Comp',
              items: [
                ...(onOpenWorkspaceSettings
                  ? [{ label: 'Composition Settings... (Ctrl+K)', action: onOpenWorkspaceSettings }]
                  : []),
                { label: 'Add to Render Queue (Ctrl+M)', action: onOpenExportModal },
                {
                  label: 'Trim Comp to Work Area',
                  action: () => onCommitClipEdit && onCommitClipEdit(),
                },
                { label: 'Toggle Safe Margins', action: onToggleSafeMargins },
              ],
            },
            {
              id: 'layer',
              label: 'Layer',
              items: [
                ...(onOpenLibrary
                  ? [{ label: 'Library', action: onOpenLibrary }, { divider: true }]
                  : []),
                { label: 'New > Text (Ctrl+Alt+Shift+T)', action: () => onAddLayer('text') },
                { label: 'New > Solid... (Ctrl+Y)', action: () => onAddLayer('solid') },
                { label: 'New > Shape Layer', action: () => onAddLayer('shape') },
                { label: 'New > Adjustment Layer (Ctrl+Alt+Y)', action: () => onAddLayer('adjustment') },
                { label: 'New > Camera 3D', action: () => onAddLayer('null') },
                { label: 'New > Null Object (Ctrl+Alt+Shift+Y)', action: () => onAddLayer('null') },
                { divider: true },
                {
                  label: 'Pre-compose... (Ctrl+Shift+C)',
                  action: () => selectedLayerId && onGroupPrecomp(selectedLayerId),
                },
              ],
            },
            {
              id: 'animation',
              label: 'Anim',
              items: [
                {
                  label: 'Toggle Position Keyframe',
                  action: () => selectedLayerId && onToggleStopwatch(selectedLayerId, 'posX'),
                },
                {
                  label: 'Fit Keyframes to Clip',
                  action: () => selectedLayerId && onFitKeyframesToClip?.(selectedLayerId),
                },
              ],
            },
            {
              id: 'window',
              label: 'Window',
              items: [
                {
                  label: 'Properties Panel (AE 2026)',
                  action: () => {
                    setRightPanelCollapsed(false);
                    setActiveRightPalette('properties');
                  },
                },
                {
                  label: 'Effects & Presets',
                  action: () => {
                    setRightPanelCollapsed(false);
                    setActiveRightPalette('effects');
                  },
                },
                {
                  label: leftPanelCollapsed ? 'Show Project Panel' : 'Hide Project Panel',
                  action: () => setLeftPanelCollapsed((v) => !v),
                },
                {
                  label: rightPanelCollapsed ? 'Show Right Palettes' : 'Hide Right Palettes',
                  action: () => setRightPanelCollapsed((v) => !v),
                },
                { divider: true },
                { label: 'Workspace: Default (2026)', action: () => handleApplyWorkspace('Default') },
                { label: 'Workspace: Effects', action: () => handleApplyWorkspace('Effects') },
                { label: 'Workspace: Animation', action: () => handleApplyWorkspace('Animation') },
                { divider: true },
                { label: 'Switch UI Workspace (Alt+U)', action: onOpenUiSwitcher },
              ],
            },
          ].map((menu) => (
            <div key={menu.id} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setActiveMenu(activeMenu === menu.id ? null : menu.id)}
                className={`px-1 sm:px-2 py-0.5 rounded text-[10px] sm:text-[10.5px] hover:bg-[#383a42] text-slate-300 hover:text-white transition-colors touch-manipulation ${
                  activeMenu === menu.id ? 'bg-[#383a42] text-white' : ''
                }`}
              >
                {menu.label}
              </button>
              {activeMenu === menu.id && (
                <div
                  className={`absolute top-full mt-0.5 min-w-[205px] max-h-[75dvh] overflow-y-auto bg-[#2b2d33] border border-[#18191c] rounded shadow-2xl py-1 z-50 text-[11px] text-slate-200 ${
                    menu.id === 'window' || menu.id === 'animation' ? 'right-0 sm:left-0 sm:right-auto' : 'left-0'
                  }`}
                >
                  {menu.items.map((item, idx) =>
                    item.divider ? (
                      <div key={idx} className="my-1 border-t border-[#18191c]" />
                    ) : (
                      <button
                        key={idx}
                        type="button"
                        disabled={item.disabled}
                        onClick={() => {
                          setActiveMenu(null);
                          item.action?.();
                        }}
                        className="w-full px-3 py-1.5 text-left hover:bg-[#1473e6] hover:text-white disabled:opacity-40 disabled:hover:bg-transparent transition-colors flex items-center justify-between touch-manipulation"
                      >
                        <span>{item.label}</span>
                      </button>
                    )
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Right workspace switch & Render */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenUiSwitcher}
            className="px-1.5 py-0.5 rounded-[2px] bg-[#2a2a2a] hover:bg-[#343434] border border-[#141414] text-[10px] text-[#b8b8b8] hover:text-white flex items-center gap-1 transition-colors whitespace-nowrap"
            title="Switch Workspace UI (or Double-tap with 3 fingers)"
          >
            <Sliders className="w-2.5 h-2.5 text-[#8e8e8e]" />
            <span className="hidden sm:inline">Switch UI</span>
            <span className="sm:hidden">UI</span>
          </button>
          <button
            type="button"
            onClick={onOpenExportModal}
            className="px-2 py-0.5 rounded-[2px] bg-[#2680eb] hover:bg-[#1e6fd1] text-white text-[10px] font-medium transition-colors whitespace-nowrap"
          >
            Render
          </button>
        </div>
      </header>

      {/* 2. After Effects 2026 Tool Ribbon & Underline Workspace Switcher */}
      <div className="h-[28px] bg-[#232323] border-b border-[#141414] flex items-center justify-between px-1.5 shrink-0 gap-1 overflow-hidden">
        <div className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto no-scrollbar">
          {/* Classic AE Home Icon */}
          {onOpenProjectsHub && (
            <>
              <button
                type="button"
                onClick={onOpenProjectsHub}
                title="Home / Projects Hub"
                aria-label="Home Projects Hub"
                className="w-5.5 h-5 shrink-0 rounded-[2px] flex items-center justify-center text-[#b8b8b8] hover:bg-[#323232] hover:text-white transition-colors"
              >
                <Home className="w-3.5 h-3.5" />
              </button>
              <div className="h-3.5 w-px bg-[#141414] mx-1 shrink-0" />
            </>
          )}

          {[
            { id: 'select', label: 'Selection Tool (V)', icon: MousePointer },
            { id: 'hand', label: 'Hand Tool (H)', icon: Hand },
            { id: 'zoom', label: 'Zoom Tool (Z)', icon: ZoomIn },
            { id: 'rotate', label: 'Rotation Tool (W)', icon: RotateCcw },
            { id: 'camera', label: 'Unified Camera Tool (C)', icon: Compass },
            { id: 'panBehind', label: 'Pan Behind / Anchor Point (Y)', icon: Move },
            { id: 'rect', label: 'Shape Tool (Q)', icon: Box },
            { id: 'pen', label: 'Pen Tool (G)', icon: Spline },
            { id: 'type', label: 'Horizontal Type Tool (Ctrl+T)', icon: Type },
          ].map((tool) => {
            const Icon = tool.icon;
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                aria-label={tool.label}
                onClick={() => {
                  setActiveTool(tool.id as any);
                  if (tool.id === 'type') onAddLayer('text');
                  if (tool.id === 'rect') onAddLayer('shape');
                }}
                title={tool.label}
                className={`w-5.5 h-5 shrink-0 rounded-[2px] flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-[#363636] text-[#4ea1ff] ring-1 ring-[#2680eb]/60'
                    : 'text-[#b8b8b8] hover:bg-[#303030] hover:text-white'
                }`}
              >
                <Icon className="w-3 h-3" />
              </button>
            );
          })}

          {(activeTool === 'rect' || activeTool === 'pen' || activeTool === 'type') && (
            <>
              <div className="h-3.5 w-px bg-[#141414] mx-1 hidden md:block shrink-0" />
              <div className="hidden md:flex items-center gap-1 text-[10px] text-[#b8b8b8] shrink-0">
                <span>Fill:</span>
                <div className="w-3 h-3 rounded-[1px] bg-white border border-black/50" />
                <span className="ml-0.5">Stroke:</span>
                <div className="w-3 h-3 rounded-[1px] border-2 border-[#ef4444] bg-transparent" />
              </div>
            </>
          )}

          <div className="h-3.5 w-px bg-[#141414] mx-1 hidden sm:block shrink-0" />

          {/* AE Unified & Snapping checkboxes */}
          <label className="hidden md:flex items-center gap-1 text-[10px] text-[#b8b8b8] cursor-pointer hover:text-white whitespace-nowrap shrink-0 mr-1.5">
            <input
              type="checkbox"
              checked={unifiedToolEnabled}
              onChange={(e) => setUnifiedToolEnabled(e.target.checked)}
              className="accent-[#4ea1ff] rounded-[1px] w-2.5 h-2.5"
            />
            <span>Unified</span>
          </label>
          <label className="hidden sm:flex items-center gap-1 text-[10px] text-[#b8b8b8] cursor-pointer hover:text-white whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={prefs.snapToPlayhead}
              onChange={onToggleSnap}
              className="accent-[#4ea1ff] rounded-[1px] w-2.5 h-2.5"
            />
            <span>Snapping</span>
          </label>
        </div>

        {/* Workspace Switcher Tabs (Flat AE underline style matching IMG_9028) & Dock Toggles */}
        <div className="flex items-center gap-1.5 shrink-0 pl-1 border-l border-[#141414] sm:border-l-0 h-full">
          <div className="hidden lg:flex items-center gap-1 text-[10.5px] h-full mr-1">
            {(['Default', 'Review', 'Learn', 'Small Screen', 'Standard'] as const).map((ws) => (
              <button
                key={ws}
                type="button"
                onClick={() => handleApplyWorkspace(ws)}
                className={`px-2 h-full border-b-2 transition-colors whitespace-nowrap flex items-center ${
                  activeWorkspace === ws
                    ? 'text-white border-white font-medium'
                    : 'text-[#8e8e8e] border-transparent hover:text-[#d4d4d4]'
                }`}
              >
                {ws}
              </button>
            ))}
            {onOpenLibrary && (
              <button
                type="button"
                onClick={onOpenLibrary}
                className="px-2 h-full border-b-2 border-transparent text-[#8e8e8e] hover:text-[#d4d4d4] transition-colors whitespace-nowrap flex items-center"
                title="Open AlteoMotion Community Library"
              >
                Libraries
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setLeftPanelCollapsed((v) => !v)}
            title={leftPanelCollapsed ? 'Show Project Panel' : 'Hide Project Panel'}
            className={`px-1.5 py-0.5 rounded-[2px] text-[9.5px] flex items-center gap-1 transition-colors whitespace-nowrap lg:hidden ${
              !leftPanelCollapsed
                ? 'bg-[#353535] text-white'
                : 'text-[#9a9a9a] hover:text-white'
            }`}
          >
            <PanelLeft className="w-2.5 h-2.5" />
            <span>Project</span>
          </button>
          <button
            type="button"
            onClick={() => setRightPanelCollapsed((v) => !v)}
            title={rightPanelCollapsed ? 'Show Properties & Effects' : 'Hide Properties & Effects'}
            className={`px-1.5 py-0.5 rounded-[2px] text-[9.5px] flex items-center gap-1 transition-colors whitespace-nowrap lg:hidden ${
              !rightPanelCollapsed
                ? 'bg-[#353535] text-white'
                : 'text-[#9a9a9a] hover:text-white'
            }`}
          >
            <PanelRight className="w-2.5 h-2.5" />
            <span>Properties</span>
          </button>
        </div>
      </div>

      {/* Main AE 2026 Asymmetric Docking Grid: Left/Center (Top Panels + Full Timeline Underneath) | Right Full-Height Palettes */}
      <div className="relative flex-1 min-h-0 flex overflow-hidden">
        {/* Left + Center + Bottom Timeline Region */}
        <div ref={bodyAreaRef} className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
          {/* Top Row: Project / Effect Controls + Composition Viewer */}
          <div className="relative flex-1 min-h-0 flex overflow-hidden">
            {/* Left Dock: Project Panel & Effect Controls Panel (Overlay drawer on compact screens so Comp Viewer is never crushed) */}
            {!leftPanelCollapsed && (
              <aside
                onPointerDown={() => setFocusedPanel('project')}
                className={`${
                  isCompactViewport
                    ? 'absolute inset-y-0 left-0 z-30 w-64 max-w-[82vw] shadow-2xl'
                    : 'w-56 lg:w-64 shrink-0'
                } bg-[#232323] flex flex-col overflow-hidden border ${
                  focusedPanel === 'project' ? 'border-[#2680eb]/85' : 'border-[#141414]'
                }`}
              >
          {/* Panel Tabs */}
          <div className="h-[24px] bg-[#1d1d1d] border-b border-[#141414] flex items-center justify-between px-1 gap-1 shrink-0">
            <div className="flex items-center gap-0.5 h-full min-w-0">
              <button
                type="button"
                onClick={() => setLeftTab('project')}
                className={`px-2.5 h-full text-[10.5px] font-medium flex items-center gap-1.5 transition-colors ${
                  leftTab === 'project'
                    ? 'text-white bg-[#232323]'
                    : 'text-[#8e8e8e] hover:text-[#d4d4d4]'
                }`}
              >
                <span>Project</span>
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('effectControls')}
                className={`px-2.5 h-full text-[10.5px] font-medium flex items-center gap-1 transition-colors min-w-0 ${
                  leftTab === 'effectControls'
                    ? 'text-white bg-[#232323]'
                    : 'text-[#8e8e8e] hover:text-[#d4d4d4]'
                }`}
              >
                <span className="whitespace-nowrap">Effect Controls</span>
                {selectedLayer && (
                  <span className="text-[10px] text-[#4ea1ff] truncate max-w-[60px]">
                    · {selectedLayer.name}
                  </span>
                )}
              </button>
            </div>
            {isCompactViewport && (
              <button
                type="button"
                aria-label="Close Project Panel"
                onClick={() => setLeftPanelCollapsed(true)}
                className="p-1 rounded-[2px] hover:bg-white/10 text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Tab 1: Project Panel Content */}
          {leftTab === 'project' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
              {/* Footage / Comp Header Card (Click opens Composition Settings) */}
              <button
                type="button"
                onClick={() => onOpenWorkspaceSettings?.()}
                title="Click to open Composition Settings (Ctrl+K)"
                className="w-full px-2 py-1.5 border-b border-[#191919] bg-[#232323] hover:bg-[#2a2a2a] flex items-center gap-2 text-left shrink-0 transition-colors"
              >
                <div className="w-11 h-11 bg-[#121212] rounded-[2px] border border-[#111111] flex items-center justify-center overflow-hidden shrink-0">
                  <Film className="w-4 h-4 text-[#4ea1ff]" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] font-semibold text-white truncate">
                    {composition.name || 'Comp 1'}
                  </p>
                  <p className="text-[10px] text-slate-400 font-mono-tabular">
                    {composition.width} × {composition.height} ({composition.fps}.00 fps)
                  </p>
                  <p className="text-[10px] text-[#4ea1ff] font-mono-tabular">
                    {formatTimecode(composition.duration, composition.fps)} · 8 bpc
                  </p>
                </div>
              </button>

              {/* Project Search Bar */}
              <div className="px-2 py-1 border-b border-[#141414] bg-[#1a1a1a] flex items-center gap-1.5 shrink-0">
                <Search className="w-3 h-3 text-slate-400 shrink-0" />
                <input
                  type="text"
                  aria-label="Search project bin"
                  value={aeSearchFilter}
                  onChange={(e) => setAeSearchFilter(e.target.value)}
                  placeholder="Search project items..."
                  className="w-full bg-transparent text-[10.5px] text-white placeholder-slate-500 focus:outline-none"
                />
                {aeSearchFilter && (
                  <button
                    type="button"
                    aria-label="Clear project search"
                    onClick={() => setAeSearchFilter('')}
                    className="text-slate-400 hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {/* Items Table (with real collapsible AE Folder Tree) */}
              <div className="flex-1 overflow-y-auto">
                <div className="grid grid-cols-12 text-[9.5px] font-medium text-slate-400 px-2 py-1 border-b border-[#111111] bg-[#1b1b1b] sticky top-0 z-10">
                  <span className="col-span-6">Name</span>
                  <span className="col-span-3">Type</span>
                  <span className="col-span-3 text-right">Duration</span>
                </div>

                {/* Folder: 01_Assets */}
                {!aeSearchFilter && (
                  <button
                    type="button"
                    onClick={() =>
                      setProjectFoldersOpen((f) => ({ ...f, assets: !f.assets }))
                    }
                    className="w-full grid grid-cols-12 items-center px-1.5 py-1 text-[10.5px] text-slate-300 border-b border-white/[0.02] hover:bg-white/[0.03] text-left"
                  >
                    <div className="col-span-8 flex items-center gap-1 truncate">
                      {projectFoldersOpen.assets ? (
                        <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                      <Folder className="w-3 h-3 text-[#d9a441] shrink-0" />
                      <span className="truncate">01_Assets</span>
                    </div>
                    <span className="col-span-4 text-[9.5px] text-slate-500 text-right">
                      Folder ({filteredMedia.filter((m) => m.kind !== 'audio').length})
                    </span>
                  </button>
                )}

                {(aeSearchFilter || projectFoldersOpen.assets) &&
                  filteredMedia
                    .filter((m) => m.kind !== 'audio')
                    .map((m) => (
                      <div
                        key={m.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-alteo-media-id', m.id);
                        }}
                        onDoubleClick={() => onAddMediaToTimeline(m)}
                        title="Double-click or drag to add to active composition"
                        className="grid grid-cols-12 items-center pl-5 pr-2 py-1 text-[10.5px] hover:bg-[#2680eb]/25 cursor-pointer border-b border-white/[0.02] group"
                      >
                        <div className="col-span-7 flex items-center gap-1.5 truncate">
                          <span className="w-2 h-2 rounded-[1px] bg-[#8fa8be] shrink-0" />
                          <span className="text-slate-200 truncate">{m.name}</span>
                        </div>
                        <span className="col-span-2 text-[9.5px] text-slate-400 uppercase truncate">
                          {m.kind}
                        </span>
                        <div className="col-span-3 flex items-center justify-end gap-1">
                          <span className="text-[9.5px] text-slate-400 font-mono-tabular group-hover:hidden">
                            {m.duration ? formatTimecode(m.duration, composition.fps) : 'Still'}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddMediaToTimeline(m);
                            }}
                            className="hidden group-hover:inline text-[9px] text-[#4ea1ff] hover:underline"
                          >
                            + Add
                          </button>
                        </div>
                      </div>
                    ))}

                {/* Folder: 02_Compositions */}
                {!aeSearchFilter && (
                  <button
                    type="button"
                    onClick={() =>
                      setProjectFoldersOpen((f) => ({ ...f, comps: !f.comps }))
                    }
                    className="w-full grid grid-cols-12 items-center px-1.5 py-1 text-[10.5px] text-slate-300 border-b border-white/[0.02] hover:bg-white/[0.03] text-left"
                  >
                    <div className="col-span-8 flex items-center gap-1 truncate">
                      {projectFoldersOpen.comps ? (
                        <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                      <Folder className="w-3 h-3 text-[#d9a441] shrink-0" />
                      <span className="truncate">02_Compositions</span>
                    </div>
                    <span className="col-span-4 text-[9.5px] text-slate-500 text-right">Folder (1)</span>
                  </button>
                )}

                {(aeSearchFilter || projectFoldersOpen.comps) && (
                  <button
                    type="button"
                    onClick={() => setFocusedPanel('viewer')}
                    onDoubleClick={() => onOpenWorkspaceSettings?.()}
                    title="Double-click for Composition Settings"
                    className="w-full grid grid-cols-12 items-center pl-5 pr-2 py-1 text-[10.5px] bg-[#2680eb]/15 hover:bg-[#2680eb]/25 cursor-pointer border-b border-white/[0.03] text-left"
                  >
                    <div className="col-span-7 flex items-center gap-1.5 truncate">
                      <span className="w-2 h-2 rounded-[1px] bg-[#b895a8] shrink-0" />
                      <span className="text-white truncate font-medium">
                        {composition.name || 'Comp 1'}
                      </span>
                    </div>
                    <span className="col-span-2 text-[9.5px] text-slate-400 truncate">Comp</span>
                    <span className="col-span-3 text-[9.5px] text-[#4ea1ff] font-mono-tabular text-right">
                      {formatTimecode(composition.duration, composition.fps)}
                    </span>
                  </button>
                )}

                {/* Folder: 03_Audio */}
                {!aeSearchFilter && (
                  <button
                    type="button"
                    onClick={() =>
                      setProjectFoldersOpen((f) => ({ ...f, audio: !f.audio }))
                    }
                    className="w-full grid grid-cols-12 items-center px-1.5 py-1 text-[10.5px] text-slate-300 border-b border-white/[0.02] hover:bg-white/[0.03] text-left"
                  >
                    <div className="col-span-8 flex items-center gap-1 truncate">
                      {projectFoldersOpen.audio ? (
                        <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                      )}
                      <Folder className="w-3 h-3 text-[#d9a441] shrink-0" />
                      <span className="truncate">03_Audio</span>
                    </div>
                    <span className="col-span-4 text-[9.5px] text-slate-500 text-right">
                      Folder ({filteredMedia.filter((m) => m.kind === 'audio').length})
                    </span>
                  </button>
                )}

                {(aeSearchFilter || projectFoldersOpen.audio) &&
                  filteredMedia
                    .filter((m) => m.kind === 'audio')
                    .map((m) => (
                      <div
                        key={m.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData('application/x-alteo-media-id', m.id);
                        }}
                        onDoubleClick={() => onAddMediaToTimeline(m)}
                        title="Double-click or drag to add audio to composition"
                        className="grid grid-cols-12 items-center pl-5 pr-2 py-1 text-[10.5px] hover:bg-[#2680eb]/25 cursor-pointer border-b border-white/[0.02] group"
                      >
                        <div className="col-span-7 flex items-center gap-1.5 truncate">
                          <Music className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span className="text-slate-200 truncate">{m.name}</span>
                        </div>
                        <span className="col-span-2 text-[9.5px] text-slate-400 uppercase truncate">
                          WAV
                        </span>
                        <span className="col-span-3 text-[9.5px] text-slate-400 font-mono-tabular text-right">
                          {m.duration ? formatTimecode(m.duration, composition.fps) : '00:00'}
                        </span>
                      </div>
                    ))}

                {filteredMedia.length === 0 && (
                  <div className="p-3 text-center text-slate-500 text-[10px]">
                    Import clips or audio below to populate 01_Assets.
                  </div>
                )}
              </div>

              {/* Bottom AE Project Footer */}
              <div className="h-[22px] bg-[#1e1e1e] border-t border-[#141414] flex items-center justify-between px-2 text-[#8e8e8e] shrink-0 text-[9.5px]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onImportClip}
                    title="Import Footage"
                    className="hover:text-white"
                  >
                    <FolderPlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onAddLayer('solid')}
                    title="New Composition / Solid"
                    className="hover:text-white"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <span className="font-mono-tabular text-[9px] text-[#7a7a7a]">8 bpc</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenMediaBin}
                  className="text-[9.5px] text-[#9e9e9e] hover:text-white hover:underline"
                >
                  Browse Bin
                </button>
              </div>
            </div>
          )}

          {/* Tab 2: Effect Controls Content */}
          {leftTab === 'effectControls' && (
            <div className="flex-1 flex flex-col min-h-0 overflow-y-auto p-2 space-y-2">
              {!selectedLayer ? (
                <div className="p-6 text-center text-slate-500 text-[11px]">
                  Select a layer to view its Effect Controls.
                </div>
              ) : (
                <>
                  <div className="p-2 rounded bg-[#2a2c32] border border-white/[0.06] flex items-center justify-between">
                    <div>
                      <p className="text-[11.5px] font-semibold text-white">
                        {selectedLayer.name}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Type: {selectedLayer.type} • Opacity: {selectedLayer.opacity}%
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveRightPalette('effects')}
                      className="px-2 py-1 rounded bg-[#1473e6] text-white text-[10px] font-medium hover:bg-[#1264c7]"
                    >
                      + Add FX
                    </button>
                  </div>

                  {/* Applied effects list (AE 2026 v26.5 Modernized Effect Controls with Color Labels) */}
                  {selectedLayer.effects.length === 0 ? (
                    <div className="p-4 text-center text-slate-500 text-[11px] border border-dashed border-white/10 rounded">
                      No effects applied to this layer yet.
                    </div>
                  ) : (
                    selectedLayer.effects.map((fx, fxIdx) => {
                      const fxLabel = effectLabels[fx.id] || AE_2026_LABELS[fxIdx % AE_2026_LABELS.length];
                      return (
                      <div
                        key={fx.id}
                        className="rounded border border-[#141414] bg-[#252525] overflow-hidden flex flex-col"
                      >
                        <div className="h-6 pr-2 bg-[#1e1e1e] border-b border-[#141414] flex items-center justify-between text-[11px] font-medium text-slate-200">
                          <div className="flex items-center gap-1.5 h-full min-w-0">
                            <button
                              type="button"
                              title="Cycle Effect Color Label (AE 2026)"
                              onClick={() => {
                                const curIdx = AE_2026_LABELS.indexOf(fxLabel);
                                const next = AE_2026_LABELS[(curIdx + 1) % AE_2026_LABELS.length];
                                setEffectLabels((prev) => ({ ...prev, [fx.id]: next }));
                              }}
                              style={{ backgroundColor: fxLabel }}
                              className="w-2 h-full shrink-0 hover:brightness-125 transition-all"
                            />
                            <button
                              type="button"
                              title={fx.enabled ? 'Disable Effect (fx)' : 'Enable Effect (fx)'}
                              onClick={() => {
                                const nextEffects = [...selectedLayer.effects];
                                nextEffects[fxIdx] = { ...fx, enabled: !fx.enabled };
                                onUpdateLayer(selectedLayer.id, { effects: nextEffects });
                              }}
                              className={`px-1 rounded text-[9.5px] font-mono font-bold ${
                                fx.enabled ? 'text-[#2680eb]' : 'text-slate-600'
                              }`}
                            >
                              fx
                            </button>
                            <span className="truncate">{fx.name}</span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              title="Reset Effect Parameters"
                              onClick={() => {
                                const resetFx = createEffectInstance(fx.type);
                                const nextEffects = [...selectedLayer.effects];
                                nextEffects[fxIdx] = { ...fx, params: resetFx.params };
                                onUpdateLayer(selectedLayer.id, { effects: nextEffects });
                              }}
                              className="text-[9.5px] text-slate-400 hover:text-white px-1"
                            >
                              Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const nextEffects = selectedLayer.effects.filter(
                                  (_, idx) => idx !== fxIdx
                                );
                                onUpdateLayer(selectedLayer.id, { effects: nextEffects });
                              }}
                              className="text-slate-400 hover:text-red-400"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                        {/* Parameters */}
                        <div className="p-2 space-y-1.5 text-[11px]">
                          {(getEffectDefinition(fx.type)?.params ||
                            Object.keys(fx.params || {}).map((k) => ({
                              key: k,
                              label: k,
                              min: 0,
                              max: 100,
                              step: 1,
                              defaultValue: fx.params[k] ?? 0,
                              unit: '',
                            }))).map((spec) => {
                            const animKey = `effect:${fx.id}:${spec.key}`;
                            const animProp = selectedLayer.properties[animKey];
                            const hasKfs = (animProp?.keyframes.length || 0) > 0;
                            const rawVal = hasKfs
                              ? evaluateAnimatedProperty(animProp, playhead)
                              : (fx.params?.[spec.key] ?? spec.defaultValue);
                            return (
                              <div key={spec.key} className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1 min-w-0">
                                  <button
                                    type="button"
                                    aria-label={`Stopwatch ${fx.name} ${spec.label}`}
                                    onClick={() => onToggleStopwatch(selectedLayer.id, animKey)}
                                    className={hasKfs ? 'text-[#3ea6ff] shrink-0' : 'text-slate-500 hover:text-slate-300 shrink-0'}
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                  </button>
                                  <span className="text-slate-300 truncate text-[10px]" title={spec.label}>
                                    {spec.label}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                  <input
                                    type="range"
                                    min={spec.min}
                                    max={spec.max}
                                    step={spec.step}
                                    value={rawVal}
                                    onChange={(e) => handleUpdateEffectParam(fx, spec.key, Number(e.target.value))}
                                    className="w-14 accent-[#2680eb] h-1"
                                  />
                                  <ScrubbableNumber
                                    compact
                                    value={rawVal}
                                    step={spec.step}
                                    min={spec.min}
                                    max={spec.max}
                                    unit={spec.unit || ''}
                                    ariaLabel={`Effect Controls ${fx.name} ${spec.label}`}
                                    onBeginGesture={onBeginHistoryGesture}
                                    onCommitGesture={onCommitHistoryGesture}
                                    onChange={(val) => handleUpdateEffectParam(fx, spec.key, val)}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                      );
                    })
                  )}
                </>
              )}
            </div>
          )}
        </aside>
        )}

        {/* Center: Composition Viewer Panel (AE 2026) */}
        <div
          onPointerDown={() => setFocusedPanel('viewer')}
          className={`flex-1 min-w-0 flex flex-col bg-[#1b1b1b] overflow-hidden border ${
            focusedPanel === 'viewer' ? 'border-[#2680eb]/85' : 'border-[#141414]'
          }`}
        >
          {/* Comp Tab Header */}
          <div className="h-[24px] bg-[#1d1d1d] border-b border-[#141414] flex items-center justify-between px-1.5 shrink-0">
            <div className="flex items-center gap-1 h-full">
              <div className="h-full px-2.5 bg-[#232323] border-r border-[#141414] text-[10.5px] font-medium text-[#e0e0e0] flex items-center gap-1.5">
                <span>Composition: {composition.name || 'Comp 1'}</span>
                <button
                  type="button"
                  onClick={() => setViewerLocked((v) => !v)}
                  title={viewerLocked ? 'Unlock Viewer' : 'Lock Viewer'}
                  className={viewerLocked ? 'text-[#4ea1ff]' : 'text-[#7a7a7a] hover:text-white'}
                >
                  {viewerLocked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5" />}
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#8a8a8a]">
              <span className="text-[#4ea1ff] font-mono-tabular">{timecodeStr}</span>
              <span>•</span>
              <span className="font-mono-tabular">F: {currentFrame}</span>
            </div>
          </div>

          {/* Flowchart Breadcrumb Row (matching AE Comp › Layer breadcrumb bar in IMG_9028) */}
          <div className="h-[20px] bg-[#212121] border-b border-[#161616] px-2.5 flex items-center gap-1.5 text-[10px] text-[#8e8e8e] shrink-0 truncate">
            <span className="text-[#c8c8c8] font-medium truncate">{composition.name || 'Comp 1'}</span>
            <span>›</span>
            <span className="text-[#8e8e8e] truncate">
              {selectedLayer ? selectedLayer.name : 'Active Camera'}
            </span>
          </div>

          {/* Viewport Canvas */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            <CompositionViewport
              composition={composition}
              playhead={playhead}
              isPlaying={isPlaying}
              selectedLayerId={selectedLayerId}
              mediaMap={mediaMap}
              prefs={prefs}
              accentColorHex={accentColorHex}
              onTogglePlay={onTogglePlay}
              onStepFrame={onStepFrame}
              onSeek={onSeek}
              onChangeResolutionScale={onChangeResolutionScale}
              onToggleSafeMargins={onToggleSafeMargins}
              onToggleMotionPaths={onToggleMotionPaths}
              onDragSelectedLayer={onDragSelectedLayer}
              onOrbitCamera3D={onOrbitCamera3D}
              onDollyCamera3D={onDollyCamera3D}
              onResetCamera3D={onResetCamera3D}
              onScaleSelectedLayer={onScaleSelectedLayer}
              onCommitScaleEdit={onCommitScaleEdit}
              onBeginHistoryGesture={onBeginHistoryGesture}
              onCommitHistoryGesture={onCommitHistoryGesture}
              onSelectLayer={onSelectLayer}
              onCommitTextEdit={onCommitTextEdit}
              onGetAudioLevels={onGetAudioLevels}
              isLooping={isLooping}
              onToggleLoop={onToggleLoop}
              playbackSpeed={playbackSpeed}
              onChangePlaybackSpeed={onChangePlaybackSpeed}
              compact
              aeTool={activeTool}
              onRotateSelectedLayer={(dDeg) => {
                if (!selectedLayer) return;
                const cur = evaluateAnimatedProperty(selectedLayer.properties.rotation, playhead);
                const next = Number((cur + dDeg).toFixed(1));
                if (onSetPropertyValue) onSetPropertyValue(selectedLayer.id, 'rotation', next);
                else updateLayerPropValue('rotation', next);
              }}
              onPanBehindSelectedLayer={(dx, dy) => {
                if (!selectedLayer) return;
                const ax = evaluateAnimatedProperty(selectedLayer.properties.anchorX, playhead);
                const ay = evaluateAnimatedProperty(selectedLayer.properties.anchorY, playhead);
                const nextAx = Math.round(ax + dx);
                const nextAy = Math.round(ay + dy);
                if (onSetPropertyValue) {
                  onSetPropertyValue(selectedLayer.id, 'anchorX', nextAx);
                  onSetPropertyValue(selectedLayer.id, 'anchorY', nextAy);
                } else {
                  updateLayerPropValue('anchorX', nextAx);
                  updateLayerPropValue('anchorY', nextAy);
                }
              }}
            />
          </div>
        </div>
          </div>

          {/* Draggable Splitter between Viewer & Timeline */}
          <div
            onPointerDown={handleSplitterPointerDown}
            title="Drag to resize Timeline height"
            className="h-1 bg-[#141414] hover:bg-[#2680eb]/80 cursor-row-resize shrink-0 flex items-center justify-center transition-colors touch-none"
          />

          {/* Bottom Half: Full-Width After Effects Timeline (spans underneath Project + Comp Viewer like AE 2026) */}
          <div
            style={{ height: `${timelinePct}%` }}
            className="min-h-[115px] max-h-[68%] bg-[#1d1d1d] flex flex-col shrink-0 overflow-hidden"
          >
            <AfterEffectsTimeline
              composition={composition}
              playhead={playhead}
              selectedLayerId={selectedLayerId}
              mediaMap={mediaMap}
              snapToPlayhead={prefs.snapToPlayhead}
              accentColorHex={accentColorHex}
              expandedLayers={expandedLayers}
              onToggleLayerExpanded={(layerId) =>
                setExpandedLayers((prev) => ({ ...prev, [layerId]: !prev[layerId] }))
              }
              workArea={workArea}
              onChangeWorkArea={setWorkArea}
              isFocused={focusedPanel === 'timeline'}
              onFocusPanel={() => setFocusedPanel('timeline')}
              onSelectLayer={onSelectLayer}
              onSeek={onSeek}
              onUndo={onUndo}
              onRedo={onRedo}
              canUndo={canUndo}
              canRedo={canRedo}
              onToggleSnap={onToggleSnap}
              onAddLayer={onAddLayer}
              onOpenMediaBin={onOpenMediaBin}
              onImportClip={onImportClip}
              onImportAudio={onImportAudio}
              onSplitLayer={onSplitLayer}
              onCutLayerEnd={onCutLayerEnd}
              onDuplicateLayer={onDuplicateLayer}
              onDeleteLayer={onDeleteLayer}
              onReorderLayer={onReorderLayer}
              onMoveLayerToIndex={onMoveLayerToIndex}
              onGroupPrecomp={onGroupPrecomp}
              onUpdateLayer={onUpdateLayer}
              onMoveClip={onMoveClip}
              onTrimClip={onTrimClip}
              onSetClipBounds={onSetClipBounds}
              onCommitClipEdit={onCommitClipEdit}
              onToggleStopwatch={onToggleStopwatch}
              onSetPropertyValue={onSetPropertyValue}
              onBeginHistoryGesture={onBeginHistoryGesture}
              onCommitHistoryGesture={onCommitHistoryGesture}
              onMoveSelectedKeyframes={onMoveSelectedKeyframes}
              onFitKeyframesToClip={onFitKeyframesToClip}
            />
          </div>
        </div>

        {/* Full-Height Right Dock on Desktop (Overlay drawer on compact viewports): Stacked AE Preview + Properties/Palettes */}
        {!rightPanelCollapsed && (
        <aside
          onPointerDown={() => setFocusedPanel('properties')}
          className={`${
            isCompactViewport
              ? 'absolute inset-y-0 right-0 z-30 w-64 max-w-[82vw] shadow-2xl'
              : 'w-68 xl:w-[292px] shrink-0'
          } bg-[#232323] flex flex-col overflow-hidden border ${
            focusedPanel === 'properties' ? 'border-[#2680eb]/85' : 'border-[#141414]'
          }`}
        >
          {/* Dedicated Top AE Preview Dock Panel (Desktop matching IMG_9028 top-right Preview panel) */}
          <div className="hidden lg:flex flex-col shrink-0 border-b-[3px] border-[#141414]">
            <div className="h-[24px] bg-[#1d1d1d] border-b border-[#141414] flex items-center justify-between px-2">
              <span className="h-full px-1.5 bg-[#232323] text-[10.5px] font-medium text-[#e0e0e0] flex items-center">
                Preview
              </span>
              <span className="text-[9.5px] font-mono-tabular text-[#8a8a8a]">{composition.fps} fps</span>
            </div>
            <div className="px-2 py-1.5 bg-[#232323] flex items-center justify-between gap-1">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => onSeek(0)}
                  title="First Frame (Home)"
                  className="p-1 rounded-[2px] hover:bg-[#323232] text-[#b8b8b8] hover:text-white"
                >
                  <SkipBack className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onStepFrame(-1)}
                  title="Previous Frame (Page Up)"
                  className="p-1 rounded-[2px] hover:bg-[#323232] text-[#b8b8b8] hover:text-white"
                >
                  <ArrowLeft className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={onTogglePlay}
                  title="Play / Pause (Space)"
                  className="px-2 py-1 rounded-[2px] bg-[#303030] hover:bg-[#3c3c3c] border border-[#141414] text-[#4ea1ff]"
                >
                  {isPlaying ? <Pause className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                </button>
                <button
                  type="button"
                  onClick={() => onStepFrame(1)}
                  title="Next Frame (Page Down)"
                  className="p-1 rounded-[2px] hover:bg-[#323232] text-[#b8b8b8] hover:text-white"
                >
                  <ArrowRight className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => onSeek(composition.duration)}
                  title="Last Frame (End)"
                  className="p-1 rounded-[2px] hover:bg-[#323232] text-[#b8b8b8] hover:text-white"
                >
                  <SkipForward className="w-3 h-3" />
                </button>
              </div>
              {onToggleLoop && (
                <button
                  type="button"
                  onClick={onToggleLoop}
                  title={isLooping ? 'Looping Enabled' : 'Looping Disabled'}
                  className={`p-1 rounded-[2px] ${
                    isLooping ? 'text-[#4ea1ff]' : 'text-[#7a7a7a] hover:text-white'
                  }`}
                >
                  <Repeat className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Palette Selector Tabs */}
          <div className="h-[24px] bg-[#1d1d1d] border-b border-[#141414] flex items-center justify-between px-1 gap-0.5 shrink-0">
            <div className="flex items-center gap-0.5 h-full overflow-x-auto no-scrollbar">
              {(
                [
                  ['properties', 'Properties'],
                  ['effects', 'Effects'],
                  ['preview', 'Preview'],
                  ['character', 'Character'],
                  ['audio', 'Audio'],
                ] as const
              ).map(([tabId, label]) => {
                const active = activeRightPalette === tabId;
                return (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setActiveRightPalette(tabId)}
                    className={`px-2 h-full text-[10px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'text-white bg-[#232323]'
                        : 'text-[#8e8e8e] hover:text-[#d4d4d4]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
            {isCompactViewport && (
              <button
                type="button"
                aria-label="Close Palettes Panel"
                onClick={() => setRightPanelCollapsed(true)}
                className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Palette Body */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {/* Palette: AE 2026 Contextual Properties Panel (flat Spectrum 2 inspector matching IMG_9028) */}
            {activeRightPalette === 'properties' && (
              <div className="divide-y divide-[#2f2f2f]">
                {!selectedLayer ? (
                  <div className="p-5 text-center text-[#8a8a8a] text-[11px]">
                    Select a layer in the Timeline to view its Properties.
                  </div>
                ) : (
                  <>
                    {/* Flat Properties Header Row */}
                    <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 bg-[#232323]">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[10.5px] font-semibold text-[#e0e0e0] shrink-0">Properties</span>
                        <span className="text-[10.5px] text-[#9e9e9e] truncate">
                          {selectedLayer.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const curIdx = AE_2026_LABELS.indexOf(selectedLayer.colorTag);
                          const next = AE_2026_LABELS[(curIdx + 1) % AE_2026_LABELS.length];
                          onUpdateLayer(selectedLayer.id, { colorTag: next });
                        }}
                        style={{ backgroundColor: selectedLayer.colorTag }}
                        className="w-2.5 h-2.5 rounded-[1px] shrink-0 border border-black/40"
                        title="Cycle Layer Label Color"
                      />
                    </div>

                    {/* Layer Transform Section (Clean flat hairline layout matching IMG_9028) */}
                    <div className="bg-[#232323]">
                      <div className="h-6 px-2 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => setPropSections((s) => ({ ...s, transform: !s.transform }))}
                          className="flex items-center gap-1 text-[10.5px] font-semibold text-[#d4d4d4] hover:text-white"
                        >
                          {propSections.transform ? <ChevronDown className="w-3 h-3 text-[#8e8e8e]" /> : <ChevronRight className="w-3 h-3 text-[#8e8e8e]" />}
                          <span>Layer Transform</span>
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onUpdateLayer(selectedLayer.id, { is3D: !selectedLayer.is3D })}
                            className={`px-1 rounded text-[9.5px] font-medium ${
                              selectedLayer.is3D ? 'text-[#4ea1ff]' : 'text-[#7a7a7a] hover:text-white'
                            }`}
                            title="Toggle 3D Layer"
                          >
                            3D
                          </button>
                          <button
                            type="button"
                            onClick={resetSelectedLayerTransform}
                            className="text-[10px] text-[#4ea1ff] hover:underline"
                          >
                            Reset
                          </button>
                        </div>
                      </div>

                      {propSections.transform && (
                        <div className="px-2.5 pb-2 pt-0.5 space-y-1 text-[10.5px]">
                          {[
                            {
                              label: 'Anchor Point',
                              keys: selectedLayer.is3D ? ['anchorX', 'anchorY', 'anchorZ'] : ['anchorX', 'anchorY'],
                              unit: '',
                              min: -4000,
                              max: 4000,
                            },
                            {
                              label: 'Position',
                              keys: selectedLayer.is3D ? ['posX', 'posY', 'posZ'] : ['posX', 'posY'],
                              unit: '',
                              min: -8000,
                              max: 8000,
                            },
                            {
                              label: 'Scale',
                              keys: ['scaleX', 'scaleY'],
                              unit: '%',
                              linkUniform: true,
                              min: 0,
                              max: 2000,
                            },
                            {
                              label: selectedLayer.is3D ? 'Z Rotation' : 'Rotation',
                              keys: selectedLayer.is3D ? ['rotateX', 'rotateY', 'rotation'] : ['rotation'],
                              unit: '°',
                              min: -3600,
                              max: 3600,
                            },
                            {
                              label: 'Opacity',
                              keys: ['opacity'],
                              unit: '%',
                              min: 0,
                              max: 100,
                            },
                          ].map((row) => {
                            const hasKfs = row.keys.some((k) => Boolean(selectedLayer.properties[k]?.keyframes?.length));
                            return (
                              <div key={row.label} className="flex items-center justify-between gap-2 h-[19px]">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => onToggleStopwatch(selectedLayer.id, row.keys[0])}
                                    title={`Toggle ${row.label} Keyframes`}
                                    className={hasKfs ? 'text-[#3ea6ff]' : 'text-[#6e6e6e] hover:text-white'}
                                  >
                                    <Clock className="w-2.5 h-2.5" />
                                  </button>
                                  <span className="text-[#c8c8c8] truncate">{row.label}</span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {row.linkUniform && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onUpdateLayer(selectedLayer.id, {
                                          uniformScale: !selectedLayer.uniformScale,
                                        })
                                      }
                                      title={selectedLayer.uniformScale ? 'Unlink Scale' : 'Constrain Proportions'}
                                      className={`p-0.5 rounded-[2px] ${
                                        selectedLayer.uniformScale
                                          ? 'text-[#4ea1ff]'
                                          : 'text-[#686868] hover:text-white'
                                      }`}
                                    >
                                      <Link2 className="w-2.5 h-2.5" />
                                    </button>
                                  )}
                                  {row.keys.map((propKey) => {
                                    const prop = selectedLayer.properties[propKey];
                                    const curVal = prop ? Math.round(evaluateAnimatedProperty(prop, playhead)) : 0;
                                    return (
                                      <ScrubbableNumber
                                        key={propKey}
                                        value={curVal}
                                        min={row.min}
                                        max={row.max}
                                        step={1}
                                        unit={row.unit}
                                        ariaLabel={`${row.label} ${propKey}`}
                                        onBeginGesture={onBeginHistoryGesture}
                                        onCommitGesture={onCommitHistoryGesture}
                                        onChange={(v) => {
                                          if (row.linkUniform && selectedLayer.uniformScale) {
                                            if (onSetPropertyValue) {
                                              onSetPropertyValue(selectedLayer.id, 'scaleX', v);
                                              onSetPropertyValue(selectedLayer.id, 'scaleY', v);
                                            } else {
                                              onUpdateLayer(selectedLayer.id, {
                                                properties: {
                                                  ...selectedLayer.properties,
                                                  scaleX: {
                                                    ...(selectedLayer.properties.scaleX || { value: v, keyframes: [] }),
                                                    value: v,
                                                  },
                                                  scaleY: {
                                                    ...(selectedLayer.properties.scaleY || { value: v, keyframes: [] }),
                                                    value: v,
                                                  },
                                                },
                                              });
                                            }
                                          } else if (onSetPropertyValue) {
                                            onSetPropertyValue(selectedLayer.id, propKey, v);
                                          } else {
                                            updateLayerPropValue(propKey, v);
                                          }
                                        }}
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

                    {/* Align Accordion */}
                    <div className="bg-[#232323]">
                      <button
                        type="button"
                        onClick={() => setPropSections((s) => ({ ...s, align: !s.align }))}
                        className="w-full h-6 px-2 flex items-center justify-between text-[10.5px] font-semibold text-[#d4d4d4] hover:text-white"
                      >
                        <span className="flex items-center gap-1">
                          {propSections.align ? <ChevronDown className="w-3 h-3 text-[#8e8e8e]" /> : <ChevronRight className="w-3 h-3 text-[#8e8e8e]" />}
                          <span>Align</span>
                        </span>
                      </button>
                      {propSections.align && (
                        <div className="px-2 pb-2 grid grid-cols-6 gap-1">
                          {[
                            { id: 'left', icon: AlignLeft, title: 'Align Left', fn: () => updateLayerPropValue('posX', Math.round(composition.width * 0.15)) },
                            { id: 'centerH', icon: AlignCenter, title: 'Align Horizontally Center', fn: () => updateLayerPropValue('posX', Math.round(composition.width / 2)) },
                            { id: 'right', icon: AlignRight, title: 'Align Right', fn: () => updateLayerPropValue('posX', Math.round(composition.width * 0.85)) },
                            { id: 'top', icon: ArrowUp, title: 'Align Top', fn: () => updateLayerPropValue('posY', Math.round(composition.height * 0.15)) },
                            { id: 'centerV', icon: AlignJustify, title: 'Align Vertically Center', fn: () => updateLayerPropValue('posY', Math.round(composition.height / 2)) },
                            { id: 'bottom', icon: ArrowDown, title: 'Align Bottom', fn: () => updateLayerPropValue('posY', Math.round(composition.height * 0.85)) },
                          ].map((a) => {
                            const Icon = a.icon;
                            return (
                              <button
                                key={a.id}
                                type="button"
                                onClick={a.fn}
                                title={a.title}
                                className="h-6 rounded-[2px] bg-[#1d1d1d] hover:bg-[#2680eb] text-[#b8b8b8] hover:text-white flex items-center justify-center transition-colors border border-[#141414]"
                              >
                                <Icon className="w-3 h-3" />
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Audio Accordion */}
                    <div className="bg-[#232323]">
                      <button
                        type="button"
                        onClick={() => setPropSections((s) => ({ ...s, audio: !s.audio }))}
                        className="w-full h-6 px-2 flex items-center justify-between text-[10.5px] font-semibold text-[#d4d4d4] hover:text-white"
                      >
                        <span className="flex items-center gap-1">
                          {propSections.audio ? <ChevronDown className="w-3 h-3 text-[#8e8e8e]" /> : <ChevronRight className="w-3 h-3 text-[#8e8e8e]" />}
                          <span>Audio</span>
                        </span>
                        <span className="text-[9.5px] text-[#8a8a8a] font-mono-tabular">
                          {selectedLayer.audio.muted ? 'Muted' : `${selectedLayer.audio.volume ?? 100}%`}
                        </span>
                      </button>
                      {propSections.audio && (
                        <div className="p-2 flex items-center justify-between gap-2 border-t border-[#141414] text-[10px]">
                          <input
                            type="range"
                            min="0"
                            max="200"
                            value={selectedLayer.audio.volume ?? 100}
                            onChange={(e) =>
                              onUpdateLayer(selectedLayer.id, {
                                audio: { ...selectedLayer.audio, volume: Number(e.target.value) },
                              })
                            }
                            aria-label="Layer Audio Volume"
                            className="w-24 accent-[#388bff] h-1"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateLayer(selectedLayer.id, {
                                audio: { ...selectedLayer.audio, muted: !selectedLayer.audio.muted },
                              })
                            }
                            className={`px-2 py-0.5 rounded border shrink-0 ${
                              selectedLayer.audio.muted
                                ? 'bg-[#1d1d1d] border-white/10 text-slate-400'
                                : 'bg-[#1473e6]/20 border-[#1473e6]/50 text-[#4ea1ff]'
                            }`}
                          >
                            {selectedLayer.audio.muted ? 'Unmute' : 'Active'}
                          </button>
                        </div>
                      )}
                    </div>

                    {/* Effects & Masks (flat hairline AE section showing active layer effects + masks + expandable All Effects catalog) */}
                    <div className="bg-[#232323]">
                      <button
                        type="button"
                        onClick={() => setPropSections((s) => ({ ...s, effectsMasks: !s.effectsMasks }))}
                        className="w-full h-6 px-2 flex items-center justify-between text-[10.5px] font-semibold text-[#d4d4d4] hover:text-white"
                      >
                        <span className="flex items-center gap-1">
                          {propSections.effectsMasks ? <ChevronDown className="w-3 h-3 text-[#8e8e8e]" /> : <ChevronRight className="w-3 h-3 text-[#8e8e8e]" />}
                          <span>Effects &amp; Masks</span>
                        </span>
                        <span className="text-[9.5px] text-[#8a8a8a] font-mono-tabular font-normal">
                          {selectedLayer.effects.length} fx · {selectedLayer.masks.length} msk
                        </span>
                      </button>
                      {propSections.effectsMasks && (
                        <div className="px-2 pb-2 pt-1 space-y-2 border-t border-[#2c2c2c] text-[10px]">
                          {/* 1. Selected Layer's Applied Effects */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between">
                              <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                                Layer Effects ({selectedLayer.effects.length})
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowAllEffectsInProps(true)}
                                className="text-[9.5px] text-[#4ea1ff] hover:underline"
                              >
                                + Browse All
                              </button>
                            </div>

                            {selectedLayer.effects.length === 0 ? (
                              <p className="text-[10px] text-[#7a7a7a] py-0.5 leading-snug">
                                No effects on &ldquo;{selectedLayer.name}&rdquo; yet. Click Browse All or select an effect below to apply.
                              </p>
                            ) : (
                              <div className="space-y-1.5">
                                {selectedLayer.effects.map((fx, fxIdx) => {
                                  const fxLabel = effectLabels[fx.id] || AE_2026_LABELS[fxIdx % AE_2026_LABELS.length];
                                  const isFxCollapsed = Boolean(collapsedPropsFx[fx.id]);
                                  const def = getEffectDefinition(fx.type);
                                  const paramSpecs = def?.params || Object.keys(fx.params || {}).map((k) => ({
                                    key: k,
                                    label: k,
                                    min: 0,
                                    max: 100,
                                    step: 1,
                                    defaultValue: fx.params[k] ?? 0,
                                    unit: '',
                                  }));

                                  return (
                                    <div
                                      key={fx.id}
                                      className={`rounded border border-[#141414] bg-[#1e1e1e] overflow-hidden ${
                                        fx.enabled ? '' : 'opacity-65'
                                      }`}
                                    >
                                      <div className="h-6 pr-1.5 bg-[#181818] border-b border-[#141414] flex items-center justify-between gap-1">
                                        <div className="flex items-center gap-1 h-full min-w-0">
                                          <button
                                            type="button"
                                            title="Cycle Effect Label Color"
                                            onClick={() => {
                                              const curIdx = AE_2026_LABELS.indexOf(fxLabel);
                                              const next = AE_2026_LABELS[(curIdx + 1) % AE_2026_LABELS.length];
                                              setEffectLabels((prev) => ({ ...prev, [fx.id]: next }));
                                            }}
                                            style={{ backgroundColor: fxLabel }}
                                            className="w-1.5 h-full shrink-0 hover:brightness-125"
                                          />
                                          <button
                                            type="button"
                                            aria-label={`Toggle ${fx.name}`}
                                            title={fx.enabled ? 'Disable Effect (fx)' : 'Enable Effect (fx)'}
                                            onClick={() => {
                                              const nextEffects = [...selectedLayer.effects];
                                              nextEffects[fxIdx] = { ...fx, enabled: !fx.enabled };
                                              onUpdateLayer(selectedLayer.id, { effects: nextEffects });
                                            }}
                                            className={`px-1 rounded text-[9px] font-mono font-bold shrink-0 ${
                                              fx.enabled ? 'text-[#4ea1ff]' : 'text-slate-600'
                                            }`}
                                          >
                                            fx
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setCollapsedPropsFx((prev) => ({
                                                ...prev,
                                                [fx.id]: !prev[fx.id],
                                              }))
                                            }
                                            className="flex items-center gap-0.5 min-w-0 text-left font-medium text-slate-200 hover:text-white"
                                          >
                                            {isFxCollapsed ? (
                                              <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" />
                                            ) : (
                                              <ChevronDown className="w-3 h-3 shrink-0 text-slate-400" />
                                            )}
                                            <span className="truncate text-[10.5px]">{fx.name}</span>
                                          </button>
                                        </div>

                                        <div className="flex items-center gap-0.5 shrink-0">
                                          <button
                                            type="button"
                                            title={`Reset ${fx.name}`}
                                            aria-label={`Reset ${fx.name}`}
                                            onClick={() => handleResetEffectParams(fx)}
                                            className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-white/10"
                                          >
                                            <RotateCcw className="w-2.5 h-2.5" />
                                          </button>
                                          <button
                                            type="button"
                                            title={`Remove ${fx.name}`}
                                            aria-label={`Remove ${fx.name}`}
                                            onClick={() => {
                                              const nextEffects = selectedLayer.effects.filter((_, idx) => idx !== fxIdx);
                                              onUpdateLayer(selectedLayer.id, { effects: nextEffects });
                                            }}
                                            className="p-0.5 rounded text-slate-400 hover:text-red-400 hover:bg-red-500/10"
                                          >
                                            <X className="w-2.5 h-2.5" />
                                          </button>
                                        </div>
                                      </div>

                                      {!isFxCollapsed && (
                                        <div className="p-1.5 space-y-1.5">
                                          {paramSpecs.map((spec) => {
                                            const animKey = `effect:${fx.id}:${spec.key}`;
                                            const animProp = selectedLayer.properties[animKey];
                                            const hasKfs = (animProp?.keyframes.length || 0) > 0;
                                            const rawVal = hasKfs
                                              ? evaluateAnimatedProperty(animProp, playhead)
                                              : (fx.params?.[spec.key] ?? spec.defaultValue);
                                            const displayVal =
                                              spec.step < 1 ? Number(rawVal.toFixed(2)) : Math.round(rawVal);

                                            return (
                                              <div key={spec.key} className="space-y-0.5">
                                                <div className="flex items-center justify-between gap-1.5">
                                                  <div className="flex items-center gap-1 min-w-0">
                                                    <button
                                                      type="button"
                                                      onClick={() => onToggleStopwatch(selectedLayer.id, animKey)}
                                                      title={`Animate ${fx.name} ${spec.label}`}
                                                      aria-label={`Stopwatch for ${fx.name} ${spec.label}`}
                                                      className={
                                                        hasKfs
                                                          ? 'text-[#3ea6ff] shrink-0'
                                                          : 'text-slate-500 hover:text-slate-300 shrink-0'
                                                      }
                                                    >
                                                      <Clock className="w-2.5 h-2.5" />
                                                    </button>
                                                    <span className="text-[10px] text-slate-300 truncate" title={spec.label}>
                                                      {spec.label}
                                                    </span>
                                                  </div>
                                                    <ScrubbableNumber
                                                      compact
                                                      value={displayVal}
                                                      step={spec.step}
                                                      min={spec.min}
                                                      max={spec.max}
                                                      unit={spec.unit || ''}
                                                      ariaLabel={`${fx.name} ${spec.label} value`}
                                                      onBeginGesture={onBeginHistoryGesture}
                                                      onCommitGesture={onCommitHistoryGesture}
                                                      onChange={(v) => handleUpdateEffectParam(fx, spec.key, v)}
                                                    />
                                                </div>
                                                <input
                                                  type="range"
                                                  aria-label={`${fx.name} ${spec.label}`}
                                                  min={spec.min}
                                                  max={spec.max}
                                                  step={spec.step}
                                                  value={rawVal}
                                                  onChange={(e) =>
                                                    handleUpdateEffectParam(fx, spec.key, Number(e.target.value))
                                                  }
                                                  onDoubleClick={() =>
                                                    handleUpdateEffectParam(fx, spec.key, spec.defaultValue)
                                                  }
                                                  className="w-full accent-[#3ea6ff] h-1"
                                                />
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

                          {/* 2. Selected Layer's Masks */}
                          <div className="pt-1.5 border-t border-[#141414] space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9.5px] font-semibold uppercase tracking-wider text-slate-400">
                                Masks ({selectedLayer.masks.length})
                              </span>
                              <div className="flex items-center gap-1">
                                {(
                                  [
                                    ['rectangle', '+Rect'],
                                    ['ellipse', '+Oval'],
                                    ['path', '+Path'],
                                  ] as const
                                ).map(([shape, btnLabel]) => (
                                  <button
                                    key={shape}
                                    type="button"
                                    onClick={() => handleAddMask(shape)}
                                    className="px-1.5 py-0.5 rounded bg-[#1d1d1d] hover:bg-[#323232] border border-white/10 text-[9px] text-slate-300 hover:text-white"
                                  >
                                    {btnLabel}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {selectedLayer.masks.length > 0 && (
                              <div className="space-y-1.5">
                                {selectedLayer.masks.map((mask) => (
                                  <div
                                    key={mask.id}
                                    className="p-1.5 rounded bg-[#1e1e1e] border border-[#141414] space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-1">
                                      <label className="flex items-center gap-1.5 text-[10px] text-slate-200 cursor-pointer truncate">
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
                                          className="accent-[#3ea6ff]"
                                        />
                                        <span className="truncate font-medium">{mask.name}</span>
                                      </label>
                                      <div className="flex items-center gap-1 shrink-0">
                                        <label className="flex items-center gap-0.5 text-[9.5px] text-slate-400 cursor-pointer">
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
                                            className="accent-[#3ea6ff]"
                                          />
                                          Inv
                                        </label>
                                        <button
                                          type="button"
                                          aria-label={`Delete ${mask.name}`}
                                          onClick={() =>
                                            onUpdateLayer(selectedLayer.id, {
                                              masks: selectedLayer.masks.filter((m) => m.id !== mask.id),
                                            })
                                          }
                                          className="p-0.5 text-slate-400 hover:text-red-400"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </div>
                                    </div>
                                    {(
                                      [
                                        ['feather', 'Feather', 0, 80, 'px'],
                                        ['expansion', 'Expansion', -100, 150, '%'],
                                        ['opacity', 'Opacity', 0, 100, '%'],
                                      ] as const
                                    ).map(([field, label, min, max, unit]) => (
                                      <div key={field} className="flex items-center justify-between gap-1.5">
                                        <span className="text-[9.5px] text-slate-400 w-14 truncate">{label}</span>
                                        <input
                                          type="range"
                                          aria-label={`${mask.name} ${label}`}
                                          min={min}
                                          max={max}
                                          value={mask[field]}
                                          onChange={(e) => {
                                            const num = Number(e.target.value);
                                            onUpdateLayer(selectedLayer.id, {
                                              masks: selectedLayer.masks.map((m) =>
                                                m.id === mask.id ? { ...m, [field]: num } : m
                                              ),
                                            });
                                          }}
                                          className="flex-1 accent-[#3ea6ff] h-1"
                                        />
                                        <span className="font-mono-tabular text-[9.5px] text-[#4ea1ff] w-9 text-right">
                                          {Math.round(mask[field])}
                                          {unit}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* 3. Every Other Effect (Complete Effects Catalog Browser inside Properties -> Effects & Masks) */}
                          <div className="pt-1.5 border-t border-[#141414] space-y-1.5">
                            <button
                              type="button"
                              onClick={() => setShowAllEffectsInProps((v) => !v)}
                              className="w-full flex items-center justify-between text-[9.5px] font-semibold uppercase tracking-wider text-slate-300 hover:text-white"
                            >
                              <span className="flex items-center gap-1">
                                {showAllEffectsInProps ? (
                                  <ChevronDown className="w-3 h-3 text-[#4ea1ff]" />
                                ) : (
                                  <ChevronRight className="w-3 h-3 text-slate-400" />
                                )}
                                <span>All Effects ({EFFECT_CATALOG.length})</span>
                              </span>
                              <span className="text-[9px] font-normal text-slate-400 normal-case">
                                Click to apply
                              </span>
                            </button>

                            {showAllEffectsInProps && (
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-1">
                                  <div className="flex-1 flex items-center gap-1 px-1.5 py-1 rounded bg-[#181818] border border-[#111111]">
                                    <Search className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                    <input
                                      type="text"
                                      aria-label="Search all effects in Properties"
                                      value={propsFxSearch}
                                      onChange={(e) => setPropsFxSearch(e.target.value)}
                                      placeholder={`Search ${EFFECT_CATALOG.length} effects...`}
                                      className="w-full bg-transparent text-[10px] text-white placeholder-slate-500 focus:outline-none"
                                    />
                                    {propsFxSearch && (
                                      <button
                                        type="button"
                                        aria-label="Clear properties effect search"
                                        onClick={() => setPropsFxSearch('')}
                                        className="text-slate-400 hover:text-white"
                                      >
                                        <X className="w-2.5 h-2.5" />
                                      </button>
                                    )}
                                  </div>
                                  <select
                                    aria-label="Filter effects by category"
                                    value={propsFxCategory}
                                    onChange={(e) => setPropsFxCategory(e.target.value as 'All' | EffectCategory)}
                                    className="w-24 bg-[#181818] border border-[#111111] rounded px-1 py-1 text-[9.5px] text-slate-200 focus:outline-none"
                                  >
                                    <option value="All">All Types</option>
                                    <option value="Blur & Sharpen">Blur &amp; Sharpen</option>
                                    <option value="Color Correction">Color</option>
                                    <option value="Glow & Lighting">Glow &amp; Light</option>
                                    <option value="Distortion">Distortion</option>
                                    <option value="Stylization">Stylize</option>
                                    <option value="Time & Speed">Time &amp; Speed</option>
                                    <option value="Boris FX (S_)">Boris FX (S_)</option>
                                  </select>
                                </div>

                                <div
                                  role="list"
                                  aria-label="All available effects"
                                  className="max-h-52 overflow-y-auto rounded bg-[#1a1a1a] border border-[#141414] divide-y divide-white/[0.04]"
                                >
                                  {filteredPropsAllEffects.length === 0 ? (
                                    <p className="p-3 text-center text-slate-500 text-[10px]">
                                      No matching effects found.
                                    </p>
                                  ) : (
                                    filteredPropsAllEffects.map((fxDef) => {
                                      const appliedCount = selectedLayer.effects.filter(
                                        (e) => e.type === fxDef.type
                                      ).length;
                                      return (
                                        <button
                                          key={fxDef.type}
                                          type="button"
                                          onClick={() => handleApplyEffect(fxDef, false)}
                                          className="w-full px-2 py-1 text-left hover:bg-[#1473e6] hover:text-white text-slate-200 flex items-center justify-between gap-1.5 transition-colors group/fxitem"
                                        >
                                          <div className="min-w-0 flex items-center gap-1.5">
                                            <span
                                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                                appliedCount > 0 ? 'bg-[#3ea6ff]' : 'bg-slate-600'
                                              }`}
                                            />
                                            <span className="truncate text-[10.5px]">{fxDef.name}</span>
                                          </div>
                                          <span className="text-[9.5px] text-[#4ea1ff] group-hover/fxitem:text-white shrink-0 font-medium">
                                            {appliedCount > 0 ? `+ Add (${appliedCount})` : '+ Add'}
                                          </span>
                                        </button>
                                      );
                                    })
                                  )}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* 4. Layer Utility Actions */}
                          <div className="pt-1.5 border-t border-[#141414] space-y-1.5">
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() => onSplitLayer(selectedLayer.id)}
                                className="py-1 px-2 rounded bg-[#1d1d1d] hover:bg-[#323232] border border-white/10 text-slate-200 flex items-center justify-center gap-1"
                              >
                                <Scissors className="w-3 h-3" />
                                <span>Split Layer</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => onGroupPrecomp(selectedLayer.id)}
                                className="py-1 px-2 rounded bg-[#1d1d1d] hover:bg-[#323232] border border-white/10 text-slate-200 flex items-center justify-center gap-1"
                              >
                                <Layers className="w-3 h-3" />
                                <span>Pre-compose</span>
                              </button>
                            </div>
                            {onOpenLibrary && (
                              <button
                                type="button"
                                onClick={onOpenLibrary}
                                className="w-full py-1 px-2 rounded-[2px] bg-[#2a2a2a] hover:bg-[#343434] border border-[#141414] text-[#b8b8b8] hover:text-white font-medium flex items-center justify-center gap-1.5 transition-colors"
                              >
                                <Sparkles className="w-3 h-3 text-[#8e8e8e]" />
                                <span>Open AlteoMotion Library</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Palette: Effects & Presets */}
            {activeRightPalette === 'effects' && (
              <div className="p-2 space-y-2">
                <div className="px-2 py-1.5 rounded bg-[#1e2024] border border-[#18191c] flex items-center gap-1.5">
                  <Search className="w-3 h-3 text-slate-400 shrink-0" />
                  <input
                    type="text"
                    value={effectsSearchFilter}
                    onChange={(e) => setEffectsSearchFilter(e.target.value)}
                    placeholder="Search Effects & Presets..."
                    className="w-full bg-transparent text-[11px] text-white placeholder-slate-500 focus:outline-none"
                  />
                  {effectsSearchFilter && (
                    <button
                      type="button"
                      onClick={() => setEffectsSearchFilter('')}
                      className="text-slate-400 hover:text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="space-y-1">
                  {Array.from(categorizedEffects.entries()).map(([cat, fxList]) => (
                    <details
                      key={cat}
                      open={Boolean(effectsSearchFilter)}
                      className="group border border-[#18191c] rounded bg-[#26282d] overflow-hidden"
                    >
                      <summary className="px-2 py-1 bg-[#1f2025] cursor-pointer text-[11px] font-semibold text-slate-300 hover:text-white flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <Folder className="w-3 h-3 text-amber-400" />
                          {cat}
                        </span>
                        <span className="text-[10px] text-slate-500 font-normal">
                          {fxList.length}
                        </span>
                      </summary>
                      <div className="p-1 space-y-0.5">
                        {fxList.map((fx) => (
                          <button
                            key={fx.type}
                            type="button"
                            onClick={() => handleApplyEffect(fx)}
                            className="w-full text-left px-2 py-1 rounded hover:bg-[#1473e6] hover:text-white text-slate-300 text-[11px] flex items-center justify-between transition-colors group/item"
                          >
                            <span>{fx.name}</span>
                            <span className="text-[10px] text-slate-500 group-hover/item:text-white/80">
                              + Apply
                            </span>
                          </button>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </div>
            )}

            {/* Palette: Preview Controls */}
            {activeRightPalette === 'preview' && (
              <div className="space-y-3 bg-[#26282d] p-3 rounded border border-[#18191c]">
                <p className="text-[11px] font-semibold text-white">Preview Controls</p>
                <div className="flex items-center justify-center gap-2 py-2">
                  <button
                    type="button"
                    onClick={() => onSeek(0)}
                    title="First Frame (Home)"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onStepFrame(-1)}
                    title="Previous Frame (Page Up)"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePlay}
                    title="Play / Pause (Spacebar)"
                    className="w-9 h-9 rounded-full bg-[#1473e6] hover:bg-[#1264c7] text-white flex items-center justify-center shadow-md transition-colors"
                  >
                    {isPlaying ? (
                      <Pause className="w-4 h-4 fill-white" />
                    ) : (
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onStepFrame(1)}
                    title="Next Frame (Page Down)"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onSeek(composition.duration)}
                    title="Last Frame (End)"
                    className="p-1.5 rounded hover:bg-white/10 text-slate-300 hover:text-white"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                </div>

                <div className="border-t border-white/10 pt-2 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Frame Rate:</span>
                    <span className="font-mono text-white">{composition.fps} fps</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-slate-400">Loop Playback:</span>
                    <button
                      type="button"
                      onClick={onToggleLoop}
                      className={`text-[10.5px] px-2 py-0.5 rounded ${
                        isLooping
                          ? 'bg-[#1473e6] text-white font-medium'
                          : 'bg-white/5 text-slate-400'
                      }`}
                    >
                      {isLooping ? 'Loop' : 'Once'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Palette: Character */}
            {activeRightPalette === 'character' && (
              <div className="space-y-3 bg-[#26282d] p-3 rounded border border-[#18191c]">
                <p className="text-[11px] font-semibold text-white">Character & Font</p>
                {selectedLayer?.type === 'text' && selectedLayer.text ? (
                  <div className="space-y-2 text-[11px]">
                    <div>
                      <label className="text-slate-400 text-[10px]">Font Family</label>
                      <select
                        value={selectedLayer.text.fontFamily}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            text: { ...selectedLayer.text!, fontFamily: e.target.value },
                          })
                        }
                        className="w-full mt-1 bg-[#1c1d20] border border-white/10 rounded px-2 py-1 text-white text-[11px]"
                      >
                        {['Outfit', 'Inter', 'Montserrat', 'Roboto', 'Arial', 'Impact'].map(
                          (f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          )
                        )}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-slate-400 text-[10px]">Size (px)</label>
                        <input
                          type="number"
                          value={selectedLayer.text.fontSize}
                          onChange={(e) =>
                            onUpdateLayer(selectedLayer.id, {
                              text: {
                                ...selectedLayer.text!,
                                fontSize: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full mt-1 bg-[#1c1d20] border border-white/10 rounded px-2 py-1 text-white text-[11px]"
                        />
                      </div>
                      <div>
                        <label className="text-slate-400 text-[10px]">Line Height</label>
                        <input
                          type="number"
                          step="0.1"
                          value={selectedLayer.text.lineHeight || 1.1}
                          onChange={(e) =>
                            onUpdateLayer(selectedLayer.id, {
                              text: {
                                ...selectedLayer.text!,
                                lineHeight: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full mt-1 bg-[#1c1d20] border border-white/10 rounded px-2 py-1 text-white text-[11px]"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-slate-500 text-[11px] text-center py-4">
                    Select a text layer to edit typography.
                  </div>
                )}
              </div>
            )}

            {/* Palette: Audio Meter */}
            {activeRightPalette === 'audio' && (
              <div className="space-y-3 bg-[#26282d] p-3 rounded border border-[#18191c]">
                <p className="text-[11px] font-semibold text-white">Audio Levels</p>
                <div className="h-28 flex items-center justify-around bg-[#1c1d20] rounded p-2 border border-white/5">
                  <div className="h-full w-4 bg-[#141517] rounded-sm overflow-hidden flex flex-col justify-end p-0.5">
                    <div
                      className="w-full bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500 rounded-sm transition-all duration-75"
                      style={{ height: `${Math.round((onGetAudioLevels?.().left || 0) * 100)}%` }}
                    />
                  </div>
                  <div className="h-full w-4 bg-[#141517] rounded-sm overflow-hidden flex flex-col justify-end p-0.5">
                    <div
                      className="w-full bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500 rounded-sm transition-all duration-75"
                      style={{ height: `${Math.round((onGetAudioLevels?.().right || 0) * 100)}%` }}
                    />
                  </div>
                </div>
                <p className="text-center text-[10px] text-slate-400 font-mono">
                  -∞ dB to 0.0 dB (Stereo)
                </p>
              </div>
            )}
          </div>
        </aside>
        )}
      </div>
    </div>
  );
};

function ArrowLeft(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m12 19-7-7 7-7" />
      <path d="M19 12H5" />
    </svg>
  );
}
