import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  Check,
  Download,
  Film,
  FolderOpen,
  Library,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Redo2,
  Save,
  Settings,
  Sliders,
  Sparkles,
  Undo2,
  Upload,
  Wand2,
  Waves,
} from 'lucide-react';
import type {
  BeatMarker,
  Composition,
  EffectInstance,
  FPSOption,
  Keyframe,
  Layer,
  LayerType,
  MediaItem,
  Project,
  ResolutionPresetId,
  WorkspacePreferences,
} from './types/editor';
import {
  DEFAULT_WORKSPACE_PREFS,
  createBlankProject,
  createStarterProject,
} from './engine/projectStore';
import {
  clearRecoverySnapshot,
  deleteFfxPresetFromDB,
  deleteMediaFromDB,
  deleteProjectFromDB,
  loadAllMediaFromDB,
  loadAllProjects,
  loadFfxPresetsFromDB,
  loadLastProjectId,
  loadWorkspacePreferences,
  mergeProjectsWithRecovery,
  parseProjectBundle,
  readRecoverySnapshot,
  requestPersistentStorage,
  saveFfxPresetToDB,
  saveLastProjectId,
  saveMediaBlobToDB,
  saveProjectToDB,
  saveWorkspacePreferences,
  serializeProjectBundle,
  writeRecoverySnapshot,
} from './engine/storage';
import {
  BUILTIN_FFX_PRESETS,
  type AlteoFfxPreset,
  applyFfxPresetToLayer,
  parseFFXFile,
  convertParsedFFXToPreset,
} from './engine/ffxPreset';
import {
  assignLayerParent,
  createDefaultLayer,
  cutLayerEndAndFitEdit,
  duplicateLayer,
  fitCompositionDurationToLayers,
  groupLayersIntoPrecomp,
  moveLayerClip,
  moveLayerToIndex,
  reorderLayer,
  splitLayerAtTime,
  trimLayerClip,
  worldDeltaToLocalDelta,
} from './engine/timeline';
import {
  evaluateAnimatedProperty,
  fitLayerKeyframesToClip,
  moveMultiLayerKeyframesFromSnapshots,
  removeMultiLayerKeyframes,
  sortKeyframes,
  upsertKeyframe,
  type KeyframeRef,
} from './engine/keyframes';
import {
  applyRedoStep,
  applyUndoStep,
  canRedoHistory,
  canUndoHistory,
  commitGestureSnapshot,
  createHistoryState,
  pushHistorySnapshot,
  type HistoryState,
} from './engine/history';
import { detectAudioBeats, processImportedFile } from './engine/mediaLoader';
import { clampTime, frameToSeconds } from './engine/timecode';
import {
  captureProjectThumbnail,
  createMediaCache,
  pauseAllRegisteredVideos,
  primeActiveVideosForPlay,
} from './engine/renderer';
import { CompositionAudioEngine } from './engine/audioPlayback';
import { parseAepProjectFile } from './engine/aepImporter';
import { createDefaultCameraState, getCameraAnimatedProp } from './engine/transform3d';
import { AlteoLogoMark } from './components/Icons';
import { ProjectsHub } from './components/ProjectsHub';
import { CompositionViewport } from './components/CompositionViewport';
import { TimelinePanel } from './components/TimelinePanel';
import { InspectorPanel, type InspectorTabId } from './components/InspectorPanel';
import type { GraphFocusTarget } from './components/GraphEditor';
import { MediaBinModal } from './components/MediaBinModal';
import { ExportModal } from './components/ExportModal';
import { WorkspaceModal } from './components/WorkspaceModal';
import { FfxPresetsModal } from './components/FfxPresetsModal';
import { DevsPage } from './components/DevsPage';
import { AuthScreen } from './components/AuthScreen';
import { LibraryModal } from './components/LibraryModal';
import { ProfileModal } from './components/ProfileModal';
import { auth, syncUserProfileDocs } from './firebase';
import {
  getInitials,
  resolveProfileAvatarSrc,
  subscribeUserPublicProfile,
  type UserPublicProfile,
} from './engine/profile';
import { UiModeSwitcherModal, type UiWorkspaceMode } from './components/UiModeSwitcherModal';
import { AfterEffectsWorkspace } from './components/AfterEffectsWorkspace';
import { PluginsManagerModal, type CommunityPlugin } from './components/PluginsManagerModal';
import { BUILTIN_COMMUNITY_PLUGINS, applyPluginToLayer } from './engine/plugins';
import { handleThreeFingerTouchStart, handleFourFingerTouchStart, createThreeFingerTapState } from './engine/touchGestures';

const ACCENT_HEX: Record<WorkspacePreferences['accent'], string> = {
  cyan: '#22d3ee',
  lime: '#a3e635',
  blue: '#3b82f6',
};

export default function App() {
  const [projects, setProjects] = useState<Project[]>(() => [createStarterProject()]);
  const [activeProjectId, setActiveProjectId] = useState<string>(() => '');
  const [screen, setScreen] = useState<'editor' | 'projects' | 'devs'>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 'editor';
      if (params.get('view') === 'projects') return 'projects';
      if (params.get('view') === 'devs') return 'devs';
    }
    return 'editor';
  });
  const [returnScreen, setReturnScreen] = useState<'editor' | 'projects'>('editor');

  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [prefs, setPrefs] = useState<WorkspacePreferences>(() => loadWorkspacePreferences());
  const [recoveryInfo, setRecoveryInfo] = useState<{ savedAt: number; project: Project } | null>(
    () => readRecoverySnapshot()
  );

  // Playback & Selection State
  const [playhead, setPlayhead] = useState(1.1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLooping, setIsLooping] = useState(true);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('transform');
  const [graphTarget, setGraphTarget] = useState<GraphFocusTarget | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);

  // Undo / Redo History (Composition snapshots)
  const [historyState, setHistoryState] = useState<HistoryState>(() => createHistoryState());

  // Clipboard
  const [copiedKeyframes, setCopiedKeyframes] = useState<Keyframe[]>([]);
  const [copiedLayerProps, setCopiedLayerProps] = useState<Partial<Layer> | null>(null);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserPublicProfile | null>(null);

  // Modals
  const [mediaModalState, setMediaModalState] = useState<{
    open: boolean;
    mode: 'browse' | 'replace';
  }>({ open: false, mode: 'browse' });
  const [ffxModalOpen, setFfxModalOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [customFfxPresets, setCustomFfxPresets] = useState<AlteoFfxPreset[]>([]);
  const [exportOpen, setExportOpen] = useState(false);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [saveBadge, setSaveBadge] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [isDetectingBeats, setIsDetectingBeats] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [importBanner, setImportBanner] = useState<string | null>(null);

  // Interface Workspace Mode (AlteoMotion UI vs After Effects UI)
  const [uiWorkspaceMode, setUiWorkspaceMode] = useState<UiWorkspaceMode>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('alteo_workspace_ui_mode');
      if (saved === 'after-effects' || saved === 'alteo') return saved;
    }
    return 'alteo';
  });
  const [uiSwitcherOpen, setUiSwitcherOpen] = useState(false);
  const [isLandscape, setIsLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= window.innerHeight : true
  );
  const threeFingerTapRef = useRef(createThreeFingerTapState());
  const [isPluginsManagerOpen, setIsPluginsManagerOpen] = useState(false);

  useEffect(() => {
    const checkOrientation = () => {
      setIsLandscape(window.innerWidth >= window.innerHeight);
    };
    window.addEventListener('resize', checkOrientation);
    window.addEventListener('orientationchange', checkOrientation);
    checkOrientation();
    return () => {
      window.removeEventListener('resize', checkOrientation);
      window.removeEventListener('orientationchange', checkOrientation);
    };
  }, []);

  const handleSelectUiMode = useCallback((mode: UiWorkspaceMode) => {
    setUiWorkspaceMode(mode);
    try {
      localStorage.setItem('alteo_workspace_ui_mode', mode);
    } catch {
      // ignore
    }
  }, []);

  // Three-finger double tap & Alt+U keyboard listener
  useEffect(() => {
    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 3 || e.touches.length === 4) {
        const touches = Array.from(e.touches).map((t) => ({
          clientX: t.clientX,
          clientY: t.clientY,
        }));
        const isDoubleTap =
          e.touches.length === 3
            ? handleThreeFingerTouchStart(threeFingerTapRef.current, touches)
            : handleFourFingerTouchStart(threeFingerTapRef.current, touches);
        if (isDoubleTap) {
          setUiSwitcherOpen(true);
        }
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        (e.altKey && e.key.toLowerCase() === 'u') ||
        (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'a')
      ) {
        e.preventDefault();
        setUiSwitcherOpen((prev) => !prev);
      }
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const audioEngineRef = useRef<CompositionAudioEngine | null>(null);
  const thumbCacheRef = useRef(createMediaCache());
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const clipInputRef = useRef<HTMLInputElement | null>(null);
  const aepInputRef = useRef<HTMLInputElement | null>(null);
  const isHydratedRef = useRef(false);

  // Firebase Authentication State Listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (user) {
        void syncUserProfileDocs(user).catch(() => {});
      } else {
        setUserProfile(null);
      }
    });
    return () => unsub();
  }, []);

  // Live subscription to authenticated creator's PublicProfile
  useEffect(() => {
    if (!authUser) return;
    const unsub = subscribeUserPublicProfile(authUser.uid, (nextProfile) => {
      setUserProfile(nextProfile);
    });
    return () => unsub();
  }, [authUser?.uid]);

  // Initialize from IndexedDB + recovery snapshot on mount
  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        void requestPersistentStorage();
        const [dbProjects, dbMedia, dbPresets] = await Promise.all([
          loadAllProjects().catch(() => [] as Project[]),
          loadAllMediaFromDB().catch(() => [] as MediaItem[]),
          loadFfxPresetsFromDB().catch(() => [] as AlteoFfxPreset[]),
        ]);
        if (!mounted) return;
        setCustomFfxPresets(dbPresets);

        const lastId = loadLastProjectId();
        const recovery = readRecoverySnapshot();
        const { projects: mergedProjects, activeProject: chosenProj, usedRecovery } =
          mergeProjectsWithRecovery(dbProjects, recovery, lastId);

        if (mergedProjects.length > 0 && chosenProj) {
          setProjects(mergedProjects);
          setActiveProjectId(chosenProj.id);
          saveLastProjectId(chosenProj.id);
          const preferredLayer =
            chosenProj.composition.layers[1] || chosenProj.composition.layers[0];
          setSelectedLayerId(preferredLayer?.id || null);
          if (usedRecovery) {
            await saveProjectToDB(chosenProj).catch(() => {});
            clearRecoverySnapshot();
            setRecoveryInfo(null);
          }
        } else {
          const starter = createStarterProject();
          const thumb = await captureProjectThumbnail(
            starter.composition,
            new Map(),
            thumbCacheRef.current
          ).catch(() => '');
          const withThumb = thumb ? { ...starter, thumbnailDataUrl: thumb } : starter;
          if (!mounted) return;
          setProjects([withThumb]);
          setActiveProjectId(withThumb.id);
          saveLastProjectId(withThumb.id);
          const preferredLayer =
            withThumb.composition.layers[1] || withThumb.composition.layers[0];
          setSelectedLayerId(preferredLayer?.id || null);
          await saveProjectToDB(withThumb).catch(() => {});
        }
        if (mounted) {
          setMediaItems(dbMedia);
        }
      } catch {
        if (!mounted) return;
        const starter = createStarterProject();
        setProjects([starter]);
        setActiveProjectId(starter.id);
        setSelectedLayerId(starter.composition.layers[1]?.id || starter.composition.layers[0]?.id || null);
      } finally {
        if (mounted) {
          isHydratedRef.current = true;
          setIsHydrated(true);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const fallbackProject = useMemo(() => createStarterProject(), []);

  const activeProject = useMemo(() => {
    return projects.find((p) => p.id === activeProjectId) || projects[0] || fallbackProject;
  }, [projects, activeProjectId, fallbackProject]);

  const composition = activeProject.composition;

  const mediaMap = useMemo(() => {
    const m = new Map<string, MediaItem>();
    for (const item of mediaItems) {
      m.set(item.id, item);
    }
    return m;
  }, [mediaItems]);
  const mediaMapRef = useRef(mediaMap);
  mediaMapRef.current = mediaMap;

  const selectedLayer = useMemo(
    () => composition.layers.find((l) => l.id === selectedLayerId) || null,
    [composition.layers, selectedLayerId]
  );

  const accentHex = ACCENT_HEX[prefs.accent];

  // Ensure a valid activeProjectId once IndexedDB hydration settles
  useEffect(() => {
    if (!isHydrated) return;
    if (!activeProjectId && projects[0]) {
      setActiveProjectId(projects[0].id);
      const preferred = projects[0].composition.layers[1] || projects[0].composition.layers[0];
      setSelectedLayerId(preferred?.id || null);
    }
  }, [activeProjectId, projects, isHydrated]);

  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const activeProjectIdRef = useRef(activeProject.id);
  activeProjectIdRef.current = activeProject.id;
  const historyRef = useRef<HistoryState>(historyState);
  historyRef.current = historyState;
  const gestureBaselineRef = useRef<Composition | null>(null);

  const resetHistory = useCallback(() => {
    const empty = createHistoryState();
    historyRef.current = empty;
    gestureBaselineRef.current = null;
    setHistoryState(empty);
  }, []);

  const handleBeginHistoryGesture = useCallback(() => {
    if (gestureBaselineRef.current !== null) return;
    const currentProjects = projectsRef.current;
    const target =
      currentProjects.find((p) => p.id === activeProjectIdRef.current) || currentProjects[0];
    if (target) {
      gestureBaselineRef.current = target.composition;
    }
  }, []);

  const handleCommitHistoryGesture = useCallback(() => {
    const baseline = gestureBaselineRef.current;
    gestureBaselineRef.current = null;
    if (!baseline) return;
    const currentProjects = projectsRef.current;
    const target =
      currentProjects.find((p) => p.id === activeProjectIdRef.current) || currentProjects[0];
    if (!target) return;
    const nextHistory = commitGestureSnapshot(historyRef.current, baseline, target.composition);
    if (nextHistory !== historyRef.current) {
      historyRef.current = nextHistory;
      setHistoryState(nextHistory);
    }
  }, []);

  // Persist workspace preferences
  const updatePrefs = useCallback((patch: Partial<WorkspacePreferences>) => {
    const next = { ...prefsRef.current, ...patch };
    prefsRef.current = next;
    setPrefs(next);
    saveWorkspacePreferences(next);
  }, []);

  // Mutate active composition with Undo history (optional immediate persistence for clip/media edits)
  const mutateComposition = useCallback(
    (
      updater: (prev: Composition) => Composition,
      recordHistory = true,
      immediatePersist = false
    ) => {
      const currentProjects = projectsRef.current;
      const target =
        currentProjects.find((p) => p.id === activeProjectIdRef.current) || currentProjects[0];
      if (!target) return;
      const nextComp = updater(target.composition);
      if (nextComp === target.composition) return;
      if (recordHistory && gestureBaselineRef.current === null) {
        const nextHistory = pushHistorySnapshot(
          historyRef.current,
          target.composition,
          nextComp
        );
        if (nextHistory !== historyRef.current) {
          historyRef.current = nextHistory;
          setHistoryState(nextHistory);
        }
      }
      const updatedProj: Project = {
        ...target,
        updatedAt: Date.now(),
        composition: nextComp,
      };
      const nextProjects = currentProjects.map((p) =>
        p.id === updatedProj.id ? updatedProj : p
      );
      projectsRef.current = nextProjects;
      setProjects(nextProjects);
      if (immediatePersist && isHydratedRef.current) {
        writeRecoverySnapshot(updatedProj);
        void saveProjectToDB(updatedProj).catch(() => {});
      }
    },
    []
  );

  const [communityPlugins, setCommunityPlugins] = useState<CommunityPlugin[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const raw = localStorage.getItem('alteo_community_plugins');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      } catch {
        // ignore
      }
    }
    return [];
  });

  const allPlugins = useMemo(
    () => [...communityPlugins, ...BUILTIN_COMMUNITY_PLUGINS],
    [communityPlugins]
  );

  const handleAddCustomPlugin = useCallback((plugin: CommunityPlugin) => {
    setCommunityPlugins((prev) => {
      const next = [plugin, ...prev];
      try {
        localStorage.setItem('alteo_community_plugins', JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const handleApplyPlugin = useCallback(
    (plugin: CommunityPlugin) => {
      let targetLayerId = selectedLayerId;
      mutateComposition((comp) => {
        if (!targetLayerId) {
          targetLayerId = comp.layers[0]?.id || null;
        }
        if (!targetLayerId) return comp;
        return {
          ...comp,
          layers: comp.layers.map((l) =>
            l.id === targetLayerId ? applyPluginToLayer(l, plugin) : l
          ),
        };
      });
      if (targetLayerId && !selectedLayerId) {
        setSelectedLayerId(targetLayerId);
      }
    },
    [selectedLayerId, mutateComposition]
  );

  const allFfxPresets = useMemo(
    () => [...customFfxPresets, ...BUILTIN_FFX_PRESETS],
    [customFfxPresets]
  );

  const playheadRef = useRef(playhead);
  playheadRef.current = playhead;

  const handleApplyFfxPreset = useCallback(
    (
      preset: AlteoFfxPreset,
      options: {
        anchorMode: 'playhead' | 'clipIn';
        replaceEffects: boolean;
        addShake?: boolean;
        shakeIntensity?: 'subtle' | 'medium' | 'heavy';
        fitToClip?: boolean;
      } = {
        anchorMode: 'playhead',
        replaceEffects: false,
        addShake: false,
        shakeIntensity: 'medium',
        fitToClip: false,
      }
    ) => {
      if (!selectedLayerId) return;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== selectedLayerId) return l;
          const anchorTime = options.anchorMode === 'clipIn' ? l.inPoint : playheadRef.current;
          return applyFfxPresetToLayer(l, preset, {
            anchorTime,
            replaceEffects: options.replaceEffects,
            addShake: options.addShake ?? false,
            shakeIntensity: options.shakeIntensity ?? 'medium',
            fitToClip: options.fitToClip ?? false,
          });
        }),
      }));
    },
    [mutateComposition, selectedLayerId]
  );

  const handleImportFfxPreset = useCallback(async (preset: AlteoFfxPreset) => {
    setCustomFfxPresets((prev) => [preset, ...prev.filter((p) => p.id !== preset.id)]);
    await saveFfxPresetToDB(preset).catch(() => {});
  }, []);

  const handleFfxFileDirect = useCallback(
    async (file: File) => {
      try {
        const parsed = await parseFFXFile(file);
        console.log('ParsedFFX JSON:', JSON.stringify(parsed, null, 2));

        const effectNamesList = parsed.effects.map((e) =>
          e.isThirdParty ? `${e.matchName} (Third-Party)` : e.matchName
        );
        const effectNamesText = effectNamesList.length > 0 ? effectNamesList.join(', ') : 'None';

        const transformPropsList = parsed.transforms.map((t) => t.matchName);
        const allTransformNames =
          transformPropsList.length > 0
            ? transformPropsList
            : parsed.allProperties
                .filter((p) => /Position|Scale|Rotate|Opacity/i.test(p.matchName))
                .map((p) => p.matchName);
        const transformPropsText =
          allTransformNames.length > 0
            ? Array.from(new Set(allTransformNames)).join(', ')
            : 'None';

        const decodedValues = parsed.allProperties.flatMap((p) => [
          ...p.staticValues,
          ...p.keyframes.flatMap((k) => k.values),
        ]);
        const decodedValuesText =
          decodedValues.length > 0
            ? `${decodedValues.length} value(s) [${decodedValues.slice(0, 8).join(', ')}${decodedValues.length > 8 ? '...' : ''}]`
            : 'None';

        alert(
          `FFX Loaded: ${file.name}\n\n` +
            `Effects (${parsed.effects.length}): ${effectNamesText}\n` +
            `Transforms (${allTransformNames.length}): ${transformPropsText}\n` +
            `Decoded Values: ${decodedValuesText}` +
            (parsed.warnings.length > 0 ? `\n\nWarnings:\n${parsed.warnings.join('\n')}` : '')
        );

        const preset = convertParsedFFXToPreset(parsed, file.name);
        await handleImportFfxPreset(preset);

        const currentLayers = latestActiveProjectRef.current.composition.layers;
        const targetLayer = currentLayers.find((l) => l.id === selectedLayerId);

        if (targetLayer) {
          mutateComposition((comp) => ({
            ...comp,
            layers: comp.layers.map((l) => {
              if (l.id !== targetLayer.id) return l;
              return applyFfxPresetToLayer(l, preset, {
                anchorTime: playheadRef.current,
                replaceEffects: false,
              });
            }),
          }));
          setImportBanner(`Applied FFX "${preset.name}" to "${targetLayer.name}"`);
        } else {
          const comp = latestActiveProjectRef.current.composition;
          const adjLayer = createDefaultLayer(
            'adjustment',
            comp.width,
            comp.height,
            comp.duration,
            {
              name: `${preset.name} (Adjustment)`,
              inPoint: 0,
              outPoint: comp.duration,
            }
          );
          const appliedLayer = applyFfxPresetToLayer(adjLayer, preset, {
            anchorTime: 0,
            replaceEffects: false,
          });
          mutateComposition((c) => ({
            ...c,
            layers: [appliedLayer, ...c.layers],
          }));
          setSelectedLayerId(appliedLayer.id);
          setImportBanner(`Created Adjustment layer with FFX "${preset.name}"`);
        }
      } catch (err: any) {
        alert('FFX Error: ' + (err?.message || String(err)));
      }
    },
    [handleImportFfxPreset, mutateComposition, selectedLayerId]
  );

  // Track active project id on device (only after hydration settles)
  useEffect(() => {
    if (isHydrated && activeProjectId) {
      saveLastProjectId(activeProjectId);
    }
  }, [activeProjectId, isHydrated]);

  const latestActiveProjectRef = useRef(activeProject);
  latestActiveProjectRef.current = activeProject;

  const flushProjectNow = useCallback(async (explicitProj?: Project) => {
    const proj = explicitProj || latestActiveProjectRef.current;
    if (!proj || !isHydratedRef.current) return;
    writeRecoverySnapshot(proj);
    setSaveBadge('saving');
    try {
      await saveProjectToDB(proj);
      clearRecoverySnapshot();
      setSaveBadge('saved');
    } catch {
      setSaveBadge('idle');
    }
  }, []);

  // Debounced recovery snapshot (never runs before hydration or during pointer drags / playback)
  useEffect(() => {
    if (!isHydrated || !activeProject || isPlaying) return;
    const t = setTimeout(() => {
      writeRecoverySnapshot(activeProject);
    }, 450);
    return () => clearTimeout(t);
  }, [activeProject, isPlaying, isHydrated]);

  // Automatic background saving to IndexedDB + thumbnail refresh (idle-debounced)
  useEffect(() => {
    if (!isHydrated || !activeProject || isPlaying) return;
    setSaveBadge('saving');
    const timer = setTimeout(async () => {
      try {
        const thumb = await captureProjectThumbnail(
          activeProject.composition,
          mediaMap,
          thumbCacheRef.current
        );
        const withThumb = thumb ? { ...activeProject, thumbnailDataUrl: thumb } : activeProject;
        await saveProjectToDB(withThumb);
        clearRecoverySnapshot();
        setSaveBadge('saved');
      } catch {
        setSaveBadge('idle');
      }
    }, 900);
    return () => clearTimeout(timer);
  }, [activeProject, mediaMap, isPlaying, isHydrated]);

  // Immediate flush when user backgrounds app, switches tabs, exports, or leaves
  useEffect(() => {
    const flushNow = () => {
      if (!isHydratedRef.current) return;
      const proj = latestActiveProjectRef.current;
      if (!proj) return;
      writeRecoverySnapshot(proj);
      void saveProjectToDB(proj).catch(() => {});
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // Global window drag-and-drop listener to intercept .ffx files dropped anywhere on screen
  useEffect(() => {
    const handleGlobalDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
    };
    const handleGlobalDrop = async (e: DragEvent) => {
      const files = Array.from(e.dataTransfer?.files || []);
      const ffxFiles = files.filter((f) => f.name.toLowerCase().endsWith('.ffx'));
      if (ffxFiles.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        for (const file of ffxFiles) {
          await handleFfxFileDirect(file);
        }
      }
    };
    window.addEventListener('dragover', handleGlobalDragOver);
    window.addEventListener('drop', handleGlobalDrop);
    return () => {
      window.removeEventListener('dragover', handleGlobalDragOver);
      window.removeEventListener('drop', handleGlobalDrop);
    };
  }, [handleFfxFileDirect]);

  const handleManualSave = async () => {
    setSaveBadge('saving');
    try {
      const thumb = await captureProjectThumbnail(
        activeProject.composition,
        mediaMap,
        thumbCacheRef.current
      ).catch(() => '');
      const updated: Project = {
        ...activeProject,
        thumbnailDataUrl: thumb || activeProject.thumbnailDataUrl,
        updatedAt: Date.now(),
      };
      setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      await saveProjectToDB(updated);
      clearRecoverySnapshot();
      setSaveBadge('saved');
    } catch {
      setSaveBadge('idle');
    }
  };

  const handleExportProjectFile = async (project: Project) => {
    try {
      const bundle = await serializeProjectBundle(project, mediaItems);
      const url = URL.createObjectURL(bundle);
      const safeName = project.name.replace(/[^a-z0-9_-]+/gi, '_') || 'alteo_project';
      const a = document.createElement('a');
      a.href = url;
      a.download = `${safeName}.alteo`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch {
      // ignore serialization/download errors
    }
  };

  const handleImportProjectFile = async (file: File) => {
    try {
      setImportBanner(null);
      if (file.name.toLowerCase().endsWith('.ffx')) {
        await handleFfxFileDirect(file);
        return;
      }
      if (/\.(aep|aepx)$/i.test(file.name)) {
        const res = await parseAepProjectFile(file, { existingMedia: mediaItems });
        if (res.missingMediaPlaceholders.length > 0) {
          setMediaItems((prev) => [...res.missingMediaPlaceholders, ...prev]);
        }
        setProjects((prev) => [res.project, ...prev]);
        setActiveProjectId(res.project.id);
        saveLastProjectId(res.project.id);
        setSelectedLayerId(res.project.composition.layers[0]?.id || null);
        resetHistory();
        playheadRef.current = 0;
        seekEpochRef.current += 1;
        setPlayhead(0);
        await saveProjectToDB(res.project);
        setScreen('editor');
        const parts: string[] = [
          `Imported AE project (${res.stats.layerCount} layers`,
          `${res.stats.layer3DCount} 3D`,
          `${res.stats.effectCount} FX`,
        ];
        if (res.stats.keyframeCount > 0) parts.push(`${res.stats.keyframeCount} keyframes`);
        const summary = `${parts.join(', ')})`;
        setImportBanner(
          res.stats.missingFootageCount > 0
            ? `${summary} — ${res.stats.missingFootageCount} footage item(s) waiting in Media Bin for relink.`
            : summary
        );
        return;
      }

      const { project: importedProj, media: importedMedia } = await parseProjectBundle(file);
      if (importedMedia.length > 0) {
        setMediaItems((prev) => {
          const existingIds = new Set(prev.map((m) => m.id));
          const fresh = importedMedia
            .map((entry) => entry.item)
            .filter((item) => !existingIds.has(item.id));
          return [...fresh, ...prev];
        });
        for (const entry of importedMedia) {
          await saveMediaBlobToDB(entry.item, entry.blob);
        }
      }
      setProjects((prev) => [importedProj, ...prev]);
      setActiveProjectId(importedProj.id);
      saveLastProjectId(importedProj.id);
      setSelectedLayerId(importedProj.composition.layers[0]?.id || null);
      resetHistory();
      playheadRef.current = 0;
      seekEpochRef.current += 1;
      setPlayhead(0);
      await saveProjectToDB(importedProj);
      setScreen('editor');
    } catch (err) {
      setImportBanner(
        err instanceof Error ? err.message : 'Could not parse project file (.alteo, .aep, or .aepx).'
      );
    }
  };

  // Undo / Redo handlers (synchronous ref + state updates so rapid presses & immediate mutations stay consistent)
  const handleUndo = useCallback(() => {
    if (gestureBaselineRef.current !== null) {
      handleCommitHistoryGesture();
    }
    const currentProjects = projectsRef.current;
    const target =
      currentProjects.find((p) => p.id === activeProjectIdRef.current) || currentProjects[0];
    if (!target) return;
    const step = applyUndoStep(historyRef.current, target.composition);
    if (!step) return;
    historyRef.current = step.history;
    setHistoryState(step.history);
    const updatedProj: Project = {
      ...target,
      composition: step.composition,
      updatedAt: Date.now(),
    };
    const nextProjects = currentProjects.map((p) =>
      p.id === updatedProj.id ? updatedProj : p
    );
    projectsRef.current = nextProjects;
    setProjects(nextProjects);
  }, [handleCommitHistoryGesture]);

  const handleRedo = useCallback(() => {
    if (gestureBaselineRef.current !== null) {
      handleCommitHistoryGesture();
    }
    const currentProjects = projectsRef.current;
    const target =
      currentProjects.find((p) => p.id === activeProjectIdRef.current) || currentProjects[0];
    if (!target) return;
    const step = applyRedoStep(historyRef.current, target.composition);
    if (!step) return;
    historyRef.current = step.history;
    setHistoryState(step.history);
    const updatedProj: Project = {
      ...target,
      composition: step.composition,
      updatedAt: Date.now(),
    };
    const nextProjects = currentProjects.map((p) =>
      p.id === updatedProj.id ? updatedProj : p
    );
    projectsRef.current = nextProjects;
    setProjects(nextProjects);
  }, [handleCommitHistoryGesture]);

  const seekEpochRef = useRef(0);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  // Playback loop + synchronized WebAudio (paced cleanly to composition FPS)
  useEffect(() => {
    if (!isPlaying) {
      audioEngineRef.current?.stopAll();
      return;
    }

    if (!audioEngineRef.current) {
      audioEngineRef.current = new CompositionAudioEngine();
    }
    let simTime = playheadRef.current;
    let lastKnownSeekEpoch = seekEpochRef.current;
    void audioEngineRef.current.startAt(composition.layers, mediaMap, simTime).catch(() => {});

    let rafId = 0;
    let lastTs = performance.now();
    let lastCommitTs = lastTs;
    const minCommitIntervalMs = 1000 / Math.min(60, Math.max(24, composition.fps));

    const tick = (now: number) => {
      if (seekEpochRef.current !== lastKnownSeekEpoch) {
        lastKnownSeekEpoch = seekEpochRef.current;
        simTime = playheadRef.current;
        lastTs = now;
        lastCommitTs = now;
      }
      const dt = Math.min(0.1, (now - lastTs) / 1000) * playbackSpeed;
      lastTs = now;
      simTime += dt;
      if (simTime >= composition.duration) {
        if (isLooping) {
          simTime = 0;
          playheadRef.current = 0;
          void audioEngineRef.current?.startAt(composition.layers, mediaMap, 0).catch(() => {});
          lastCommitTs = now;
          setPlayhead(0);
        } else {
          pauseAllRegisteredVideos();
          isPlayingRef.current = false;
          setIsPlaying(false);
          playheadRef.current = composition.duration;
          setPlayhead(composition.duration);
          return;
        }
      } else if (now - lastCommitTs >= minCommitIntervalMs - 1.5) {
        lastCommitTs = now;
        playheadRef.current = simTime;
        setPlayhead(simTime);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      audioEngineRef.current?.stopAll();
    };
  }, [
    isPlaying,
    isLooping,
    playbackSpeed,
    composition.duration,
    composition.fps,
    composition.layers,
    mediaMap,
  ]);

  const handleSeek = useCallback(
    (time: number) => {
      const comp = latestActiveProjectRef.current.composition;
      const clamped = clampTime(time, comp.duration);
      playheadRef.current = clamped;
      seekEpochRef.current += 1;
      setPlayhead(clamped);
      if (isPlayingRef.current) {
        primeActiveVideosForPlay(comp, clamped, mediaMapRef.current);
        void audioEngineRef.current?.startAt(comp.layers, mediaMapRef.current, clamped).catch(() => {});
      }
    },
    []
  );

  const handleStepFrame = useCallback(
    (deltaFrames: number) => {
      pauseAllRegisteredVideos();
      isPlayingRef.current = false;
      setIsPlaying(false);
      const dt = frameToSeconds(deltaFrames, composition.fps);
      handleSeek(playheadRef.current + dt);
    },
    [composition.fps, handleSeek]
  );

  const handleMarkBeat = useCallback(() => {
    const tNow = playheadRef.current;
    mutateComposition((comp) => {
      const existing = comp.beatMarkers || [];
      const t = Number(Math.max(0, Math.min(comp.duration, tNow)).toFixed(3));
      if (existing.some((b) => Math.abs(b.time - t) < 0.04)) {
        return comp;
      }
      const nextMarker: BeatMarker = {
        id: `beat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        time: t,
        source: 'manual',
      };
      return {
        ...comp,
        beatMarkers: [...existing, nextMarker].sort((a, b) => a.time - b.time),
      };
    });
  }, [mutateComposition]);

  const handleDeleteBeatMarker = useCallback(
    (markerId: string) => {
      mutateComposition((comp) => ({
        ...comp,
        beatMarkers: (comp.beatMarkers || []).filter((b) => b.id !== markerId),
      }));
    },
    [mutateComposition]
  );

  const handleClearBeatMarkers = useCallback(() => {
    mutateComposition((comp) => ({
      ...comp,
      beatMarkers: [],
    }));
  }, [mutateComposition]);

  const handleToggleTimeRemapShortcut = useCallback(
    (explicitLayerId?: string) => {
      const targetId = explicitLayerId || selectedLayerId;
      if (!targetId) return;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== targetId) return l;
          const nextEnabled = !l.timeRemap.enabled;
          let nextProps = l.properties;
          if (nextEnabled && (l.properties.timeRemap?.keyframes.length || 0) === 0) {
            const clipDur = Math.max(0.5, Number((l.outPoint - l.inPoint).toFixed(3)));
            let trProp = { value: 0, keyframes: [] as Keyframe[] };
            trProp = upsertKeyframe(trProp, l.inPoint, 0, 'easyEase');
            trProp = upsertKeyframe(trProp, l.outPoint, clipDur, 'easyEase');
            nextProps = { ...l.properties, timeRemap: trProp };
          }
          return {
            ...l,
            timeRemap: { ...l.timeRemap, enabled: nextEnabled },
            properties: nextProps,
          };
        }),
      }));
    },
    [mutateComposition, selectedLayerId]
  );

  const handleEasyEaseLayerKeyframes = useCallback(
    (explicitLayerId?: string) => {
      const targetId = explicitLayerId || selectedLayerId;
      if (!targetId) return;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== targetId) return l;
          const nextProps: Record<string, typeof l.properties[string]> = {};
          for (const [k, prop] of Object.entries(l.properties)) {
            if (!prop) continue;
            nextProps[k] = {
              ...prop,
              keyframes: prop.keyframes.map((kf) => ({
                ...kf,
                interpolation: 'easyEase',
                bezier: [0.42, 0, 0.58, 1],
              })),
            };
          }
          return { ...l, properties: nextProps };
        }),
      }));
    },
    [mutateComposition, selectedLayerId]
  );

  const handleOpenGraphSegment = useCallback(
    (layerId: string, propKey: string, keyframeId: string) => {
      setSelectedLayerId(layerId);
      setGraphTarget({ propKey, keyframeId, nonce: Date.now() });
      setInspectorTab('graph');
      if (prefs.collapsedPanels.right) {
        updatePrefs({
          collapsedPanels: { ...prefs.collapsedPanels, right: false },
        });
      }
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileDrawerOpen(true);
      }
    },
    [prefs.collapsedPanels, updatePrefs]
  );

  const handleMoveLayerToIndex = useCallback(
    (layerId: string, targetIndex: number) => {
      mutateComposition((comp) => ({
        ...comp,
        layers: moveLayerToIndex(comp.layers, layerId, targetIndex),
      }));
    },
    [mutateComposition]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      const inputType =
        tag === 'INPUT' ? ((targetEl as HTMLInputElement).type || 'text').toLowerCase() : '';
      const isTextEntry =
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(targetEl?.isContentEditable) ||
        (tag === 'INPUT' &&
          ['text', 'number', 'search', 'email', 'password', 'url', 'tel'].includes(inputType));

      if ((e.metaKey || e.ctrlKey) && !isTextEntry) {
        const lower = e.key.toLowerCase();
        if (lower === 'z') {
          e.preventDefault();
          if (e.shiftKey) handleRedo();
          else handleUndo();
          return;
        }
        if (lower === 'y') {
          e.preventDefault();
          handleRedo();
          return;
        }
      }

      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (isPlayingRef.current) {
          pauseAllRegisteredVideos();
          isPlayingRef.current = false;
          setIsPlaying(false);
        } else {
          const comp = latestActiveProjectRef.current.composition;
          let startAt = playheadRef.current;
          if (startAt >= comp.duration - 0.02) {
            startAt = 0;
            playheadRef.current = 0;
            seekEpochRef.current += 1;
            setPlayhead(0);
          }
          primeActiveVideosForPlay(comp, startAt, mediaMapRef.current);
          isPlayingRef.current = true;
          setIsPlaying(true);
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(e.shiftKey ? -10 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(e.shiftKey ? 10 : 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleSeek(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        handleSeek(latestActiveProjectRef.current.composition.duration);
      } else if (e.key.toLowerCase() === 'k' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        pauseAllRegisteredVideos();
        isPlayingRef.current = false;
        setIsPlaying(false);
      } else if (e.key.toLowerCase() === 'l' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        const comp = latestActiveProjectRef.current.composition;
        let startAt = playheadRef.current;
        if (startAt >= comp.duration - 0.02) {
          startAt = 0;
          playheadRef.current = 0;
          seekEpochRef.current += 1;
          setPlayhead(0);
        }
        primeActiveVideosForPlay(comp, startAt, mediaMapRef.current);
        isPlayingRef.current = true;
        setIsPlaying(true);
        setPlaybackSpeed(1);
      } else if (e.key.toLowerCase() === 'j' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleStepFrame(-1);
      } else if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        handleToggleTimeRemapShortcut();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleEasyEaseLayerKeyframes();
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        handleMarkBeat();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleSeek,
    handleStepFrame,
    handleMarkBeat,
    handleUndo,
    handleRedo,
    handleToggleTimeRemapShortcut,
    handleEasyEaseLayerKeyframes,
  ]);

  // Property & Keyframe Mutations
  const handleSetPropertyValue = useCallback(
    (layerId: string, propKey: string, val: number) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== layerId) return l;
          const nextProps = { ...l.properties };

          const updateSingleProp = (key: string, v: number) => {
            const p = nextProps[key] || { value: v, keyframes: [] };
            if (p.keyframes.length > 0) {
              nextProps[key] = upsertKeyframe(p, tNow, v, 'easyEase');
            } else {
              nextProps[key] = { ...p, value: v };
            }
          };

          updateSingleProp(propKey, val);
          if (propKey === 'scaleX' && l.uniformScale) {
            updateSingleProp('scaleY', val);
          }

          let nextTimeRemap = l.timeRemap;
          if (propKey === 'speed') {
            const clampedSpeed = Math.max(-4, Math.min(4, val));
            nextTimeRemap = {
              ...l.timeRemap,
              enabled: true,
              speed: clampedSpeed,
            };
          } else if (propKey === 'timeRemap') {
            nextTimeRemap = {
              ...l.timeRemap,
              enabled: true,
            };
          }

          return { ...l, properties: nextProps, timeRemap: nextTimeRemap };
        }),
      }));
    },
    [mutateComposition]
  );

  const handleToggleStopwatch = useCallback(
    (layerId: string, propKey: string) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== layerId) return l;
          const prop = l.properties[propKey] || { value: 0, keyframes: [] };
          if (prop.keyframes.length > 0) {
            const frozen = evaluateAnimatedProperty(prop, tNow);
            return {
              ...l,
              properties: {
                ...l.properties,
                [propKey]: { value: frozen, keyframes: [] },
              },
            };
          } else {
            return {
              ...l,
              properties: {
                ...l.properties,
                [propKey]: upsertKeyframe(prop, tNow, prop.value, 'easyEase'),
              },
            };
          }
        }),
      }));
    },
    [mutateComposition]
  );

  const handleAddKeyframeAtPlayhead = useCallback(
    (layerId: string, propKey: string) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== layerId) return l;
          const prop = l.properties[propKey] || { value: 0, keyframes: [] };
          const val = evaluateAnimatedProperty(prop, tNow);
          return {
            ...l,
            properties: {
              ...l.properties,
              [propKey]: upsertKeyframe(prop, tNow, val, 'easyEase'),
            },
          };
        }),
      }));
    },
    [mutateComposition]
  );

  const handleUpdatePropertyKeyframes = useCallback(
    (layerId: string, propKey: string, keyframes: Keyframe[], recordHistory = true) => {
      mutateComposition(
        (comp) => ({
          ...comp,
          layers: comp.layers.map((l) => {
            if (l.id !== layerId) return l;
            const existing = l.properties[propKey] || { value: 0, keyframes: [] };
            return {
              ...l,
              properties: {
                ...l.properties,
                [propKey]: { ...existing, keyframes: sortKeyframes(keyframes) },
              },
            };
          }),
        }),
        recordHistory
      );
    },
    [mutateComposition]
  );

  const handleMoveSelectedKeyframes = useCallback(
    (
      refs: KeyframeRef[],
      baseTimes: Record<string, number>,
      deltaSec: number,
      recordHistory: boolean
    ) => {
      mutateComposition((comp) => {
        const maxLayerOut = Math.max(comp.duration, ...comp.layers.map((l) => l.outPoint));
        return {
          ...comp,
          layers: moveMultiLayerKeyframesFromSnapshots(comp.layers, refs, baseTimes, deltaSec, {
            minTime: 0,
            maxTime: Math.max(maxLayerOut + 10, maxLayerOut * 1.3, 16),
          }),
        };
      }, recordHistory);
    },
    [mutateComposition]
  );

  const handleDeleteSelectedKeyframes = useCallback(
    (refs: KeyframeRef[]) => {
      mutateComposition((comp) => ({
        ...comp,
        layers: removeMultiLayerKeyframes(comp.layers, refs),
      }));
    },
    [mutateComposition]
  );

  const handleFitKeyframesToClip = useCallback(
    (layerId: string, scope: 'all' | 'timeRemap' | 'effects' = 'all') => {
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) =>
          l.id === layerId ? fitLayerKeyframesToClip(l, scope) : l
        ),
      }));
    },
    [mutateComposition]
  );

  const handleDragSelectedLayer = useCallback(
    (dxComp: number, dyComp: number, dzComp = 0) => {
      if (!selectedLayerId) return;
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const lyr = comp.layers.find((l) => l.id === selectedLayerId);
        if (!lyr || lyr.locked) return comp;
        const { dx, dy } = worldDeltaToLocalDelta(lyr, comp.layers, tNow, dxComp, dyComp);
        const curX = evaluateAnimatedProperty(lyr.properties.posX, tNow);
        const curY = evaluateAnimatedProperty(lyr.properties.posY, tNow);
        const curZ = evaluateAnimatedProperty(lyr.properties.posZ, tNow);
        const nextX = Math.round(curX + dx);
        const nextY = Math.round(curY + dy);
        const nextZ = Math.round(curZ + dzComp);
        return {
          ...comp,
          layers: comp.layers.map((l) => {
            if (l.id !== selectedLayerId) return l;
            const px = l.properties.posX || { value: nextX, keyframes: [] };
            const py = l.properties.posY || { value: nextY, keyframes: [] };
            const pz = l.properties.posZ || { value: 0, keyframes: [] };
            return {
              ...l,
              properties: {
                ...l.properties,
                posX:
                  px.keyframes.length > 0
                    ? upsertKeyframe(px, tNow, nextX, 'easyEase')
                    : { ...px, value: nextX },
                posY:
                  py.keyframes.length > 0
                    ? upsertKeyframe(py, tNow, nextY, 'easyEase')
                    : { ...py, value: nextY },
                ...(Math.abs(dzComp) > 0.001
                  ? {
                      posZ:
                        pz.keyframes.length > 0
                          ? upsertKeyframe(pz, tNow, nextZ, 'easyEase')
                          : { ...pz, value: nextZ },
                    }
                  : {}),
              },
            };
          }),
        };
      });
    },
    [selectedLayerId, mutateComposition]
  );

  const handleScaleSelectedLayer = useCallback(
    (scaleMultiplier: number) => {
      if (!selectedLayerId) return;
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const lyr = comp.layers.find((l) => l.id === selectedLayerId);
        if (!lyr || lyr.locked) return comp;
        const curSX = evaluateAnimatedProperty(lyr.properties.scaleX, tNow);
        const curSY = evaluateAnimatedProperty(lyr.properties.scaleY, tNow);
        const nextSX = Math.max(5, Math.min(1000, Math.round(curSX * scaleMultiplier)));
        const nextSY = lyr.uniformScale
          ? nextSX
          : Math.max(5, Math.min(1000, Math.round(curSY * scaleMultiplier)));
        return {
          ...comp,
          layers: comp.layers.map((l) => {
            if (l.id !== selectedLayerId) return l;
            const sx = l.properties.scaleX || { value: nextSX, keyframes: [] };
            const sy = l.properties.scaleY || { value: nextSY, keyframes: [] };
            return {
              ...l,
              properties: {
                ...l.properties,
                scaleX:
                  sx.keyframes.length > 0
                    ? upsertKeyframe(sx, tNow, nextSX, 'easyEase')
                    : { ...sx, value: nextSX },
                scaleY:
                  sy.keyframes.length > 0
                    ? upsertKeyframe(sy, tNow, nextSY, 'easyEase')
                    : { ...sy, value: nextSY },
              },
            };
          }),
        };
      });
    },
    [selectedLayerId, mutateComposition]
  );

  const handleCommitScaleEdit = useCallback(() => {
    handleCommitHistoryGesture();
  }, [handleCommitHistoryGesture]);

  // Layer Management
  const handleAddLayer = useCallback(
    (type: LayerType) => {
      const newLyr = createDefaultLayer(
        type,
        composition.width,
        composition.height,
        composition.duration
      );
      mutateComposition((comp) => ({
        ...comp,
        layers: [newLyr, ...comp.layers],
      }));
      setSelectedLayerId(newLyr.id);
      if (type === 'text') setInspectorTab('text');
      else if (type === 'shape') setInspectorTab('shape');
      else if (type === 'adjustment') setInspectorTab('effects');
      else setInspectorTab('transform');
    },
    [composition.duration, composition.height, composition.width, mutateComposition]
  );

  const handleAddMediaToTimeline = useCallback(
    (mediaInput: MediaItem | MediaItem[]) => {
      const items = Array.isArray(mediaInput) ? mediaInput : [mediaInput];
      if (items.length === 0) return;

      let firstNewLayerId: string | null = null;
      let firstSafeIn: number | null = null;
      let allAudio = true;

      mutateComposition(
        (comp) => {
          let nextDur = comp.duration;
          const hasForegroundMedia = comp.layers.some(
            (l) => l.type === 'video' || l.type === 'audio' || l.type === 'image'
          );

          let maxMediaDur = 0;
          for (const item of items) {
            if (item.kind !== 'audio') allAudio = false;
            maxMediaDur = Math.max(maxMediaDur, item.duration || comp.duration);
          }

          if (!hasForegroundMedia && maxMediaDur >= 0.5) {
            nextDur = Number(Math.min(300, Math.max(0.5, maxMediaDur)).toFixed(2));
          } else if (maxMediaDur > nextDur) {
            nextDur = Number(Math.min(300, maxMediaDur).toFixed(2));
          }

          const newLayers: Layer[] = [];
          let cursorIn = hasForegroundMedia ? Number(playheadRef.current.toFixed(3)) : 0;

          for (const media of items) {
            const mediaDur = media.duration || nextDur;
            const clipDur = Math.min(nextDur, Math.max(0.5, mediaDur));
            const safeIn =
              cursorIn >= nextDur - 0.35
                ? Math.max(0, Number((nextDur - clipDur).toFixed(3)))
                : cursorIn;
            const safeOut = Number(
              Math.min(nextDur, Math.max(safeIn + 0.5, safeIn + clipDur)).toFixed(3)
            );
            const lyrType: LayerType =
              media.kind === 'video' ? 'video' : media.kind === 'audio' ? 'audio' : 'image';

            const newLyr = createDefaultLayer(
              lyrType,
              comp.width,
              comp.height,
              nextDur,
              {
                name: media.name.replace(/\.[^.]+$/, ''),
                mediaId: media.id,
                inPoint: safeIn,
                outPoint: safeOut,
                startTime: safeIn,
              }
            );
            if (!firstNewLayerId) {
              firstNewLayerId = newLyr.id;
              firstSafeIn = safeIn;
            }
            newLayers.unshift(newLyr);
            if (items.length > 1 && media.kind !== 'audio') {
              cursorIn = Number(Math.min(nextDur, safeOut).toFixed(3));
            }
          }

          return {
            ...comp,
            duration: nextDur,
            layers: [
              ...newLayers,
              ...comp.layers.map((l) =>
                l.type === 'solid' && l.inPoint === 0 && Math.abs(l.outPoint - comp.duration) < 0.05
                  ? { ...l, outPoint: nextDur }
                  : l
              ),
            ],
          };
        },
        true,
        true
      );

      if (firstNewLayerId) {
        setSelectedLayerId(firstNewLayerId);
      }
      if (firstSafeIn !== null && firstSafeIn !== playheadRef.current) {
        playheadRef.current = firstSafeIn;
        seekEpochRef.current += 1;
        setPlayhead(firstSafeIn);
      }
      if (allAudio) {
        setInspectorTab('timeAudio');
      }
    },
    [mutateComposition]
  );

  const handleAutoDetectBeats = useCallback(
    async (explicitBlob?: Blob, layerOffset = 0, clipDuration?: number) => {
      setIsDetectingBeats(true);
      try {
        let targetBlob = explicitBlob;
        let offset = layerOffset;
        let maxWin = clipDuration ?? composition.duration;

        if (!targetBlob) {
          const candidateLayer =
            (selectedLayer &&
              (selectedLayer.type === 'audio' || selectedLayer.type === 'video') &&
              selectedLayer.mediaId &&
              selectedLayer) ||
            composition.layers.find((l) => l.type === 'audio' && l.mediaId) ||
            composition.layers.find((l) => l.type === 'video' && l.mediaId);
          if (!candidateLayer?.mediaId) return;
          const media = mediaMap.get(candidateLayer.mediaId);
          if (!media || media.missing) return;
          offset = candidateLayer.inPoint;
          maxWin = Math.max(0.5, candidateLayer.outPoint - candidateLayer.inPoint);
          const resp = await fetch(media.url);
          targetBlob = await resp.blob();
        }

        const detected = await detectAudioBeats(targetBlob, 64);
        if (detected.length === 0) return;

        mutateComposition((comp) => {
          const manualOnly = (comp.beatMarkers || []).filter((b) => b.source !== 'auto');
          const autoMarkers: BeatMarker[] = detected
            .filter((t) => t <= maxWin + 0.05)
            .map((t, idx) => ({
              id: `beat_auto_${Date.now()}_${idx}`,
              time: Number(Math.min(comp.duration, Math.max(0, offset + t)).toFixed(3)),
              source: 'auto',
            }));
          return {
            ...comp,
            beatMarkers: [...manualOnly, ...autoMarkers].sort((a, b) => a.time - b.time),
          };
        });
      } catch {
        // Ignore decode errors on unsupported audio codecs
      } finally {
        setIsDetectingBeats(false);
      }
    },
    [composition.duration, composition.layers, mediaMap, mutateComposition, selectedLayer]
  );

  const importAndPersistFiles = useCallback(
    async (files: File[], autoBeatForAudio: boolean) => {
      if (files.length === 0) return;
      setImportBanner(null);

      // Intercept any .ffx files immediately before media checks
      const ffxFiles = files.filter((f) => f.name.toLowerCase().endsWith('.ffx'));
      const regularFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.ffx'));

      for (const ffx of ffxFiles) {
        await handleFfxFileDirect(ffx);
      }

      if (regularFiles.length === 0) return;

      const results = await Promise.allSettled(regularFiles.map((f) => processImportedFile(f)));
      const imported: { item: MediaItem; blob: Blob }[] = [];
      const failedNames: string[] = [];

      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          imported.push(res.value);
        } else {
          failedNames.push(regularFiles[idx]?.name || 'file');
        }
      });

      if (imported.length > 0) {
        setMediaItems((prev) => [...imported.map((i) => i.item), ...prev]);
        await Promise.allSettled(imported.map((entry) => saveMediaBlobToDB(entry.item, entry.blob)));
        handleAddMediaToTimeline(imported.map((entry) => entry.item));
        if (autoBeatForAudio) {
          const firstAudio = imported.find((e) => e.item.kind === 'audio');
          if (firstAudio) {
            void handleAutoDetectBeats(firstAudio.blob, 0, firstAudio.item.duration).catch(() => {});
          }
        }
      }

      if (failedNames.length > 0) {
        setImportBanner(`Could not read: ${failedNames.join(', ')}`);
      }
    },
    [handleAddMediaToTimeline, handleAutoDetectBeats]
  );

  const handleImportAudioFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await importAndPersistFiles(files, true);
  };

  const handleImportClipFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    await importAndPersistFiles(files, true);
  };

  const handleCutLayerEnd = useCallback(
    (layerId: string) => {
      const tNow = playheadRef.current;
      let nextDuration = composition.duration;
      mutateComposition((comp) => {
        const fitted = cutLayerEndAndFitEdit(comp, layerId, tNow);
        nextDuration = fitted.duration;
        return fitted;
      });
      if (tNow > nextDuration) {
        playheadRef.current = nextDuration;
        seekEpochRef.current += 1;
        setPlayhead(nextDuration);
      }
    },
    [composition.duration, mutateComposition]
  );

  const handleCommitClipEdit = useCallback(() => {
    let clampedPlayhead: number | null = null;
    mutateComposition((comp) => {
      const fitted = fitCompositionDurationToLayers(comp, { trimFullSpanSolids: true });
      if (playheadRef.current > fitted.duration) {
        clampedPlayhead = fitted.duration;
      }
      return fitted;
    }, false);
    handleCommitHistoryGesture();
    if (clampedPlayhead !== null) {
      playheadRef.current = clampedPlayhead;
      seekEpochRef.current += 1;
      setPlayhead(clampedPlayhead);
    }
  }, [mutateComposition, handleCommitHistoryGesture]);

  // Stable UI action callbacks so memoized Timeline / Viewport / Inspector never thrash during playback
  const handleTogglePlay = useCallback(() => {
    if (isPlayingRef.current) {
      pauseAllRegisteredVideos();
      isPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }
    const comp = latestActiveProjectRef.current.composition;
    let startAt = playheadRef.current;
    if (startAt >= comp.duration - 0.02) {
      startAt = 0;
      playheadRef.current = 0;
      seekEpochRef.current += 1;
      setPlayhead(0);
    }
    primeActiveVideosForPlay(comp, startAt, mediaMapRef.current);
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, []);
  const handleChangeResolutionScale = useCallback(
    (scale: 0.25 | 0.5 | 0.75 | 1) => updatePrefs({ previewResolutionScale: scale }),
    [updatePrefs]
  );
  const handleToggleSafeMargins = useCallback(
    () => updatePrefs({ showSafeMargins: !prefs.showSafeMargins }),
    [prefs.showSafeMargins, updatePrefs]
  );
  const handleToggleMotionPaths = useCallback(
    () => updatePrefs({ showMotionPaths: !prefs.showMotionPaths }),
    [prefs.showMotionPaths, updatePrefs]
  );
  const handleResizeTimelineHeight = useCallback(
    (h: number) => updatePrefs({ timelineHeightPx: h }),
    [updatePrefs]
  );
  const handleToggleSnap = useCallback(
    () => updatePrefs({ snapToPlayhead: !prefs.snapToPlayhead }),
    [prefs.snapToPlayhead, updatePrefs]
  );
  const handleOpenMediaBinBrowse = useCallback(
    () => setMediaModalState({ open: true, mode: 'browse' }),
    []
  );
  const handleOpenMediaBinReplace = useCallback(
    () => setMediaModalState({ open: true, mode: 'replace' }),
    []
  );
  const handleTriggerClipInput = useCallback(() => clipInputRef.current?.click(), []);
  const handleTriggerAudioInput = useCallback(() => audioInputRef.current?.click(), []);
  const handleOpenFfxModal = useCallback(() => setFfxModalOpen(true), []);
  const handleOpenLibraryModal = useCallback(() => setLibraryOpen(true), []);
  const handleQuickApplyFfx = useCallback(
    (preset: AlteoFfxPreset) => handleApplyFfxPreset(preset),
    [handleApplyFfxPreset]
  );
  const handleApplyEffectsFromLibrary = useCallback(
    (effects: EffectInstance[]) => {
      let chosenTargetId: string | null = null;
      mutateComposition((comp) => {
        const targetId = selectedLayerId || comp.layers[0]?.id;
        if (!targetId) return comp;
        chosenTargetId = targetId;
        return {
          ...comp,
          layers: comp.layers.map((l) => {
            if (l.id !== targetId) return l;
            const stamped = effects.map((fx, idx) => ({
              ...fx,
              id: `fx_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
              params: { ...(fx.params || {}) },
            }));
            return { ...l, effects: [...l.effects, ...stamped] };
          }),
        };
      });
      if (chosenTargetId) {
        setSelectedLayerId(chosenTargetId);
      }
      setInspectorTab('effects');
    },
    [mutateComposition, selectedLayerId]
  );
  const handleTriggerAutoDetectBeats = useCallback(() => {
    void handleAutoDetectBeats();
  }, [handleAutoDetectBeats]);

  const handleUpdateLayer = useCallback(
    (layerId: string, patch: Partial<Layer>) => {
      mutateComposition((comp) => {
        let nextLayers = comp.layers;
        if ('parentId' in patch) {
          nextLayers = assignLayerParent(
            nextLayers,
            layerId,
            patch.parentId ?? null,
            playheadRef.current
          );
          const { parentId: _omitParentId, parentBindPos: _omitBind, ...rest } = patch;
          if (Object.keys(rest).length > 0) {
            nextLayers = nextLayers.map((l) => (l.id === layerId ? { ...l, ...rest } : l));
          }
        } else {
          nextLayers = nextLayers.map((l) => (l.id === layerId ? { ...l, ...patch } : l));
        }
        return { ...comp, layers: nextLayers };
      });
    },
    [mutateComposition]
  );

  const handleCommitTextEdit = useCallback(
    (layerId: string, newContent: string) => {
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) =>
          l.id === layerId && l.text ? { ...l, text: { ...l.text, content: newContent } } : l
        ),
      }));
    },
    [mutateComposition]
  );
  const handleSplitLayer = useCallback(
    (layerId: string) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => ({
        ...comp,
        layers: splitLayerAtTime(comp.layers, layerId, tNow),
      }));
    },
    [mutateComposition]
  );
  const handleDuplicateLayer = useCallback(
    (layerId: string) => {
      let duplicatedLayerId: string | null = null;
      mutateComposition((comp) => {
        const res = duplicateLayer(comp.layers, layerId);
        if (res.newLayerId) duplicatedLayerId = res.newLayerId;
        return { ...comp, layers: res.layers };
      });
      if (duplicatedLayerId) {
        setSelectedLayerId(duplicatedLayerId);
      }
    },
    [mutateComposition]
  );
  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      let nextSelectedId: string | null = null;
      mutateComposition((comp) => {
        const remaining = comp.layers.filter((l) => l.id !== layerId);
        nextSelectedId = remaining[0]?.id || null;
        return fitCompositionDurationToLayers(
          { ...comp, layers: remaining },
          { trimFullSpanSolids: true }
        );
      });
      setSelectedLayerId(nextSelectedId);
    },
    [mutateComposition]
  );
  const handleReorderLayer = useCallback(
    (layerId: string, dir: 'up' | 'down') => {
      mutateComposition((comp) => ({
        ...comp,
        layers: reorderLayer(comp.layers, layerId, dir),
      }));
    },
    [mutateComposition]
  );
  const handleGroupPrecomp = useCallback(
    (layerId: string) => {
      mutateComposition((comp) => groupLayersIntoPrecomp(comp, [layerId]));
    },
    [mutateComposition]
  );
  const handleMoveClip = useCallback(
    (layerId: string, dt: number) => {
      mutateComposition(
        (comp) => {
          const target = comp.layers.find((l) => l.id === layerId);
          const effectiveDur = target ? Math.max(comp.duration, target.outPoint + dt + 1) : comp.duration;
          const nextLayers = comp.layers.map((l) =>
            l.id === layerId ? moveLayerClip(l, dt, effectiveDur) : l
          );
          const maxOut = Math.max(0.5, ...nextLayers.map((l) => l.outPoint));
          return {
            ...comp,
            duration: Number(Math.max(comp.duration, maxOut).toFixed(4)),
            layers: nextLayers,
          };
        },
        false
      );
    },
    [mutateComposition]
  );
  const handleTrimClip = useCallback(
    (layerId: string, edge: 'in' | 'out', newTime: number) => {
      mutateComposition(
        (comp) => {
          const effectiveDur = Math.max(comp.duration, newTime + 1);
          const nextLayers = comp.layers.map((l) =>
            l.id === layerId ? trimLayerClip(l, edge, newTime, effectiveDur) : l
          );
          const maxOut = Math.max(0.5, ...nextLayers.map((l) => l.outPoint));
          return {
            ...comp,
            duration: Number(Math.max(comp.duration, maxOut).toFixed(4)),
            layers: nextLayers,
          };
        },
        false
      );
    },
    [mutateComposition]
  );
  const handleSetClipBounds = useCallback(
    (layerId: string, inPoint: number, outPoint: number, startTime: number) => {
      mutateComposition(
        (comp) => {
          const nextLayers = comp.layers.map((l) =>
            l.id === layerId
              ? {
                  ...l,
                  inPoint: Number(inPoint.toFixed(4)),
                  outPoint: Number(outPoint.toFixed(4)),
                  startTime: Number(startTime.toFixed(4)),
                }
              : l
          );
          const maxOut = Math.max(0.5, ...nextLayers.map((l) => l.outPoint));
          const nextDuration = Number(Math.max(comp.duration, maxOut).toFixed(4));
          return {
            ...comp,
            duration: nextDuration,
            layers: nextLayers,
          };
        },
        false
      );
    },
    [mutateComposition]
  );
  const handlePasteKeyframes = useCallback(
    (layerId: string, propKey: string) => {
      if (copiedKeyframes.length === 0) return;
      const first = copiedKeyframes[0];
      const tNow = playheadRef.current;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) => {
          if (l.id !== layerId) return l;
          const prop = l.properties[propKey] || { value: first.value, keyframes: [] };
          return {
            ...l,
            properties: {
              ...l.properties,
              [propKey]: upsertKeyframe(prop, tNow, first.value, first.interpolation),
            },
          };
        }),
      }));
    },
    [copiedKeyframes, mutateComposition]
  );
  const handleCopyLayerProperties = useCallback((lyr: Layer) => {
    setCopiedLayerProps({
      blendMode: lyr.blendMode,
      opacity: lyr.opacity ?? 100,
      effects: lyr.effects.map((e) => ({ ...e, params: { ...e.params } })),
    });
  }, []);
  const handlePasteLayerProperties = useCallback(
    (layerId: string) => {
      if (!copiedLayerProps) return;
      mutateComposition((comp) => ({
        ...comp,
        layers: comp.layers.map((l) =>
          l.id === layerId
            ? {
                ...l,
                blendMode: copiedLayerProps.blendMode || l.blendMode,
                opacity:
                  copiedLayerProps.opacity !== undefined
                    ? copiedLayerProps.opacity
                    : l.opacity,
                effects: copiedLayerProps.effects
                  ? copiedLayerProps.effects.map((e) => ({
                      ...e,
                      id: `fx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    }))
                  : l.effects,
              }
            : l
        ),
      }));
    },
    [copiedLayerProps, mutateComposition]
  );
  const handleSetCameraProp = useCallback(
    (axis: 'x' | 'y' | 'z' | 'zoom' | 'rotX' | 'rotY' | 'rotZ' | 'fov', value: number) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const prop = getCameraAnimatedProp(comp.camera, axis);
        const nextProp =
          prop.keyframes.length > 0
            ? upsertKeyframe(prop, tNow, value, 'easyEase')
            : { ...prop, value };
        return {
          ...comp,
          camera: { ...comp.camera, [axis]: nextProp },
        };
      });
    },
    [mutateComposition]
  );
  const handleToggleCameraStopwatch = useCallback(
    (axis: 'x' | 'y' | 'z' | 'zoom' | 'rotX' | 'rotY' | 'rotZ' | 'fov') => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const prop = getCameraAnimatedProp(comp.camera, axis);
        const nextProp =
          prop.keyframes.length > 0
            ? { value: evaluateAnimatedProperty(prop, tNow), keyframes: [] }
            : upsertKeyframe(prop, tNow, prop.value, 'easyEase');
        return {
          ...comp,
          camera: { ...comp.camera, [axis]: nextProp },
        };
      });
    },
    [mutateComposition]
  );
  const handleOrbitCamera3D = useCallback(
    (dRotYDeg: number, dRotXDeg: number) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const rotYProp = getCameraAnimatedProp(comp.camera, 'rotY');
        const rotXProp = getCameraAnimatedProp(comp.camera, 'rotX');
        const nextRotY = Number((evaluateAnimatedProperty(rotYProp, tNow) + dRotYDeg).toFixed(1));
        const nextRotX = Math.max(
          -85,
          Math.min(85, Number((evaluateAnimatedProperty(rotXProp, tNow) + dRotXDeg).toFixed(1)))
        );
        return {
          ...comp,
          camera: {
            ...comp.camera,
            rotY:
              rotYProp.keyframes.length > 0
                ? upsertKeyframe(rotYProp, tNow, nextRotY, 'easyEase')
                : { ...rotYProp, value: nextRotY },
            rotX:
              rotXProp.keyframes.length > 0
                ? upsertKeyframe(rotXProp, tNow, nextRotX, 'easyEase')
                : { ...rotXProp, value: nextRotX },
          },
        };
      });
    },
    [mutateComposition]
  );
  const handleDollyCamera3D = useCallback(
    (dz: number) => {
      const tNow = playheadRef.current;
      mutateComposition((comp) => {
        const zProp = getCameraAnimatedProp(comp.camera, 'z');
        const nextZ = Math.max(
          -1400,
          Math.min(1400, Math.round(evaluateAnimatedProperty(zProp, tNow) + dz))
        );
        return {
          ...comp,
          camera: {
            ...comp.camera,
            z:
              zProp.keyframes.length > 0
                ? upsertKeyframe(zProp, tNow, nextZ, 'easyEase')
                : { ...zProp, value: nextZ },
          },
        };
      });
    },
    [mutateComposition]
  );
  const handleResetCamera3D = useCallback(() => {
    mutateComposition((comp) => ({
      ...comp,
      camera: createDefaultCameraState(),
    }));
  }, [mutateComposition]);

  // Workspace preset switching aligns inspector tab automatically
  const handleUpdatePrefs = (patch: Partial<WorkspacePreferences>) => {
    updatePrefs(patch);
    if (patch.preset === 'animation') setInspectorTab('graph');
    else if (patch.preset === 'color') setInspectorTab('effects');
    else if (patch.preset === 'audio') setInspectorTab('timeAudio');
    else if (patch.preset === 'standard') setInspectorTab('transform');
  };

  const bgSurface = prefs.surface === 'extraDark' ? 'bg-[#030405]' : 'bg-[#0b0c0e]';

  const isLocalAutostart =
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [isGuestMode, setIsGuestMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('alteo_guest_mode') === 'true';
    } catch {
      return false;
    }
  });

  const handleContinueAsGuest = useCallback(() => {
    setIsGuestMode(true);
    try {
      localStorage.setItem('alteo_guest_mode', 'true');
    } catch {}
  }, []);

  const handleSignOut = useCallback(() => {
    setIsGuestMode(false);
    try {
      localStorage.removeItem('alteo_guest_mode');
    } catch {}
    void signOut(auth);
  }, []);

  const allowBypassAuth = isLocalAutostart || isGuestMode;

  // AUTH GATE: Require login or account creation before using the app
  if (!authReady && !allowBypassAuth) {
    return (
      <div className="h-full w-full flex flex-col items-center justify-center bg-[#0b0c0e] text-[#e6e8ec] gap-3">
        <AlteoLogoMark className="w-8 h-8 text-[#22d3ee]" />
        <p className="text-xs font-medium text-slate-400">Checking account session...</p>
      </div>
    );
  }

  if (!authUser && !allowBypassAuth) {
    return <AuthScreen accentColorHex={accentHex} onContinueAsGuest={handleContinueAsGuest} />;
  }

  const profileDisplayName =
    userProfile?.displayName ||
    authUser?.displayName ||
    authUser?.email?.split('@')[0] ||
    'Creator';
  const profileUsername = userProfile?.username;
  const profileAvatarSrc = authUser ? resolveProfileAvatarSrc(userProfile, authUser) : '';
  const profileInitials = getInitials(profileDisplayName, authUser?.email);

  // DEVS VIEW
  if (screen === 'devs') {
    return (
      <DevsPage
        accentColorHex={accentHex}
        onBack={() => setScreen(returnScreen)}
      />
    );
  }

  // PROJECTS HUB VIEW
  if (screen === 'projects') {
    return (
      <>
        <ProjectsHub
          projects={projects}
          activeProjectId={activeProject.id}
          recoveryInfo={recoveryInfo}
          accentColorHex={accentHex}
          profileSummary={{
            displayName: profileDisplayName,
            username: profileUsername,
            avatarSrc: profileAvatarSrc,
            initials: profileInitials,
          }}
          onOpenProfile={() => setProfileOpen(true)}
        onOpenProject={(p) => {
          setActiveProjectId(p.id);
          setSelectedLayerId(p.composition.layers[0]?.id || null);
          resetHistory();
          playheadRef.current = 0;
          seekEpochRef.current += 1;
          setPlayhead(0);
          setScreen('editor');
        }}
        onCreateProject={async ({ name, width, height, resolutionPreset, fps, duration }) => {
          const created = createBlankProject(
            name,
            width,
            height,
            resolutionPreset,
            fps,
            duration
          );
          setProjects((prev) => [created, ...prev]);
          setActiveProjectId(created.id);
          setSelectedLayerId(created.composition.layers[0]?.id || null);
          resetHistory();
          playheadRef.current = 0;
          seekEpochRef.current += 1;
          setPlayhead(0);
          setScreen('editor');
          await saveProjectToDB(created).catch(() => {});
        }}
        onDuplicateProject={async (id) => {
          const src = projects.find((p) => p.id === id);
          if (!src) return;
          const dup: Project = {
            ...JSON.parse(JSON.stringify(src)),
            id: `proj_${Date.now()}`,
            name: `${src.name} Copy`,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          setProjects((prev) => [dup, ...prev]);
          await saveProjectToDB(dup).catch(() => {});
        }}
        onRenameProject={async (id, newName) => {
          setProjects((prev) =>
            prev.map((p) => (p.id === id ? { ...p, name: newName, updatedAt: Date.now() } : p))
          );
          const target = projects.find((p) => p.id === id);
          if (target) await saveProjectToDB({ ...target, name: newName }).catch(() => {});
        }}
        onDeleteProject={async (id) => {
          const remaining = projects.filter((p) => p.id !== id);
          await deleteProjectFromDB(id).catch(() => {});
          if (remaining.length === 0) {
            const fresh = createStarterProject();
            setProjects([fresh]);
            setActiveProjectId(fresh.id);
            await saveProjectToDB(fresh).catch(() => {});
          } else {
            setProjects(remaining);
            if (activeProjectId === id) {
              setActiveProjectId(remaining[0].id);
            }
          }
        }}
        onExportProjectFile={handleExportProjectFile}
        onImportProjectFile={handleImportProjectFile}
        onRestoreRecovery={() => {
          if (!recoveryInfo) return;
          const rec = recoveryInfo.project;
          setProjects((prev) => {
            const exists = prev.some((p) => p.id === rec.id);
            return exists ? prev.map((p) => (p.id === rec.id ? rec : p)) : [rec, ...prev];
          });
          setActiveProjectId(rec.id);
          setSelectedLayerId(rec.composition.layers[0]?.id || null);
          resetHistory();
          setRecoveryInfo(null);
          clearRecoverySnapshot();
          setScreen('editor');
        }}
        onDismissRecovery={() => {
          setRecoveryInfo(null);
          clearRecoverySnapshot();
        }}
          onCloseToEditor={() => setScreen('editor')}
          onOpenDevs={() => {
            setReturnScreen('projects');
            setScreen('devs');
          }}
        />
        {authUser && (
          <ProfileModal
            isOpen={profileOpen}
            user={authUser}
            profile={userProfile}
            accentColorHex={accentHex}
            onClose={() => setProfileOpen(false)}
            onProfileSaved={(updated) => setUserProfile(updated)}
            onSignOut={() => {
              setProfileOpen(false);
              handleSignOut();
            }}
          />
        )}
      </>
    );
  }

  // MAIN WORKSTATION EDITOR VIEW
  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          await importAndPersistFiles(files, false);
        }
      }}
      className={`h-full w-full flex flex-col ${bgSurface} text-[#e6e8ec] overflow-hidden select-none`}
    >
      <input
        ref={audioInputRef}
        data-testid="direct-audio-input"
        type="file"
        multiple
        accept=".ffx,*/*,audio/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.caf,.aiff,.aif,.wma"
        onChange={handleImportAudioFiles}
        className="hidden"
      />
      <input
        ref={clipInputRef}
        data-testid="direct-clip-input"
        type="file"
        multiple
        accept=".ffx,*/*,video/*,image/*,audio/*,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.svg,.mp4,.mov,.m4v,.webm,.mkv,.avi,.3gp,.mts,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.caf,.aiff,.aif"
        onChange={handleImportClipFiles}
        className="hidden"
      />
      <input
        ref={aepInputRef}
        data-testid="editor-import-aep-input"
        type="file"
        accept=".ffx,*/*,.aep,.aepx,.alteo,.json,application/octet-stream,application/x-vnd.adobe.aftereffects.project"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleImportProjectFile(f);
          e.target.value = '';
        }}
        className="hidden"
      />
      {importBanner && (
        <div
          className={`px-3 py-1.5 border-b text-xs flex items-center justify-between gap-2 shrink-0 ${
            importBanner.startsWith('Imported ')
              ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-100'
              : 'bg-red-500/15 border-red-500/40 text-red-200'
          }`}
        >
          <span>{importBanner}</span>
          <button type="button" onClick={() => setImportBanner(null)} className="underline shrink-0">
            Dismiss
          </button>
        </div>
      )}
      {uiWorkspaceMode === 'after-effects' ? (
        <AfterEffectsWorkspace
          composition={composition}
          playhead={playhead}
          isPlaying={isPlaying}
          selectedLayerId={selectedLayerId}
          mediaMap={mediaMap}
          mediaItems={mediaItems}
          prefs={prefs}
          accentColorHex={accentHex}
          onTogglePlay={handleTogglePlay}
          onStepFrame={handleStepFrame}
          onSeek={handleSeek}
          onChangeResolutionScale={handleChangeResolutionScale}
          onToggleSafeMargins={handleToggleSafeMargins}
          onToggleMotionPaths={handleToggleMotionPaths}
          onDragSelectedLayer={handleDragSelectedLayer}
          onOrbitCamera3D={handleOrbitCamera3D}
          onDollyCamera3D={handleDollyCamera3D}
          onResetCamera3D={handleResetCamera3D}
          onScaleSelectedLayer={handleScaleSelectedLayer}
          onCommitScaleEdit={handleCommitScaleEdit}
          onBeginHistoryGesture={handleBeginHistoryGesture}
          onCommitHistoryGesture={handleCommitHistoryGesture}
          onSelectLayer={setSelectedLayerId}
          onCommitTextEdit={handleCommitTextEdit}
          onGetAudioLevels={() => audioEngineRef.current?.getAudioLevels() ?? { left: 0, right: 0, peak: 0 }}
          isLooping={isLooping}
          onToggleLoop={() => setIsLooping((v) => !v)}
          playbackSpeed={playbackSpeed}
          onChangePlaybackSpeed={setPlaybackSpeed}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndoHistory(historyState)}
          canRedo={canRedoHistory(historyState)}
          onToggleSnap={handleToggleSnap}
          onAddLayer={handleAddLayer}
          onOpenMediaBin={handleOpenMediaBinBrowse}
          onImportClip={handleTriggerClipInput}
          onImportAudio={handleTriggerAudioInput}
          onImportProjectFile={handleImportProjectFile}
          onSplitLayer={handleSplitLayer}
          onCutLayerEnd={handleCutLayerEnd}
          onDuplicateLayer={handleDuplicateLayer}
          onDeleteLayer={handleDeleteLayer}
          onReorderLayer={handleReorderLayer}
          onMoveLayerToIndex={handleMoveLayerToIndex}
          onGroupPrecomp={handleGroupPrecomp}
          onUpdateLayer={handleUpdateLayer}
          onMoveClip={handleMoveClip}
          onTrimClip={handleTrimClip}
          onSetClipBounds={handleSetClipBounds}
          onCommitClipEdit={handleCommitClipEdit}
          onMarkBeat={handleMarkBeat}
          onDeleteBeatMarker={handleDeleteBeatMarker}
          onToggleStopwatch={handleToggleStopwatch}
          onSetPropertyValue={handleSetPropertyValue}
          onOpenGraphSegment={handleOpenGraphSegment}
          onMoveSelectedKeyframes={handleMoveSelectedKeyframes}
          onDeleteSelectedKeyframes={handleDeleteSelectedKeyframes}
          onFitKeyframesToClip={handleFitKeyframesToClip}
          onOpenExportModal={() => setExportOpen(true)}
          onOpenUiSwitcher={() => setUiSwitcherOpen(true)}
          onAddMediaToTimeline={handleAddMediaToTimeline}
          onOpenPluginsManager={() => setIsPluginsManagerOpen(true)}
          onOpenLibrary={() => setLibraryOpen(true)}
          onOpenProjectsHub={() => setScreen('projects')}
          onImportProjectTrigger={() => aepInputRef.current?.click()}
          onSaveProject={() => void handleManualSave()}
          onExportProjectBundle={() => void handleExportProjectFile(activeProject)}
          onOpenWorkspaceSettings={() => setWorkspaceOpen(true)}
        />
      ) : (
        <>
          {/* Top Workstation Toolbar */}
      <header className="h-11 px-2.5 sm:px-4 border-b border-white/[0.06] bg-[#0a0d13]/95 backdrop-blur-md flex items-center justify-between gap-1.5 sm:gap-2 shrink-0 pt-safe overflow-x-auto no-scrollbar">
        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 shrink-0">
          <button
            type="button"
            onClick={async () => {
              await handleManualSave();
              setScreen('projects');
            }}
            aria-label="Open Projects Hub"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] flex items-center gap-1.5 transition-[background-color,transform] duration-150 active:scale-95 shrink-0"
          >
            <AlteoLogoMark className="w-4 h-4 text-[#22d3ee]" />
            <span className="text-[13px] font-medium tracking-[-0.01em] text-white whitespace-nowrap">
              Alteo<span className="hidden sm:inline text-slate-400 font-normal"> Studio</span>
            </span>
          </button>

          <span className="hidden sm:block w-px h-3.5 bg-white/[0.07] shrink-0" />

          <span className="hidden sm:inline text-xs font-normal text-slate-300 truncate max-w-[180px]">
            {activeProject.name}
          </span>
        </div>

        {/* Center Undo / Redo & Save Ghost Controls */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canUndoHistory(historyState)}
            onClick={handleUndo}
            aria-label="Undo"
            title="Undo (Ctrl+Z)"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-30 transition-[background-color,transform] duration-150 active:scale-90"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedoHistory(historyState)}
            onClick={handleRedo}
            aria-label="Redo"
            title="Redo (Ctrl+Shift+Z)"
            className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-300 disabled:opacity-30 transition-[background-color,transform] duration-150 active:scale-90"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
          <span className="w-px h-3.5 bg-white/[0.07] mx-1" />
          <button
            type="button"
            onClick={handleManualSave}
            aria-label="Save project"
            title={saveBadge === 'saved' ? 'Saved on device' : 'Save project to device'}
            className="h-7 px-2 flex items-center justify-center gap-1.5 rounded-md hover:bg-white/[0.06] text-slate-300 hover:text-white text-[11.5px] font-normal transition-[background-color,transform] duration-150 active:scale-95"
          >
            {saveBadge === 'saved' ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Save className="w-3.5 h-3.5" />
            )}
            <span className="hidden sm:inline">
              {saveBadge === 'saving' ? 'Saving' : saveBadge === 'saved' ? 'Saved' : 'Save'}
            </span>
          </button>
        </div>

        {/* Right Actions: Tools, Panels, Export, Account */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => aepInputRef.current?.click()}
            aria-label="Import AEP or ALTEO project"
            title="Import Adobe After Effects (.aep / .aepx) or .alteo project"
            className="hidden md:inline-flex h-7 px-2.5 rounded-md hover:bg-white/[0.06] text-[11.5px] font-normal text-slate-300 hover:text-white items-center gap-1.5 whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-95"
          >
            <Upload className="w-3.5 h-3.5 text-slate-400" />
            <span>Import .aep</span>
          </button>

          <button
            type="button"
            onClick={() => setFfxModalOpen(true)}
            aria-label="Open FFX Presets"
            className="h-7 px-2.5 rounded-md hover:bg-white/[0.06] text-[11.5px] font-medium text-cyan-300 inline-flex items-center gap-1.5 whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-95"
          >
            <Wand2 className="w-3.5 h-3.5" />
            <span>FFX</span>
          </button>

          <button
            type="button"
            onClick={() => setMediaModalState({ open: true, mode: 'browse' })}
            aria-label="Open Media Bin"
            className="hidden sm:inline-flex h-7 px-2.5 rounded-md hover:bg-white/[0.06] text-[11.5px] font-normal text-slate-300 hover:text-white items-center gap-1.5 whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-95"
          >
            <FolderOpen className="w-3.5 h-3.5 text-slate-400" />
            <span>Media</span>
          </button>

          <span className="hidden lg:block w-px h-3.5 bg-white/[0.07] mx-0.5" />

          <button
            type="button"
            onClick={() =>
              updatePrefs({
                collapsedPanels: {
                  ...prefs.collapsedPanels,
                  left: !prefs.collapsedPanels.left,
                },
              })
            }
            aria-label="Toggle Left Media Panel"
            className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-slate-200 transition-[background-color,transform] duration-150 active:scale-90"
          >
            {prefs.collapsedPanels.left ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              updatePrefs({
                collapsedPanels: {
                  ...prefs.collapsedPanels,
                  right: !prefs.collapsedPanels.right,
                },
              })
            }
            aria-label="Toggle Right Inspector Panel"
            className="hidden lg:flex h-7 w-7 items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-slate-200 transition-[background-color,transform] duration-150 active:scale-90"
          >
            {prefs.collapsedPanels.right ? (
              <PanelRightOpen className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setWorkspaceOpen(true)}
            aria-label="Workspace & Composition Settings"
            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-slate-200 transition-[background-color,transform] duration-150 active:scale-90"
          >
            <Settings className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setUiSwitcherOpen(true)}
            title="Switch Workspace UI (or Double-tap with 3 fingers, Alt+U)"
            className="h-7 px-2 rounded-md hover:bg-white/[0.08] text-[11px] font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5 transition-[background-color,transform] duration-150 active:scale-95 border border-white/10"
          >
            <span className="w-3.5 h-3.5 rounded bg-[#00005c] text-[#9999ff] font-mono font-black text-[9px] flex items-center justify-center">
              Ae
            </span>
            <span className="hidden sm:inline">UI Mode</span>
          </button>

          <button
            type="button"
            onClick={() => setExportOpen(true)}
            style={{ backgroundColor: accentHex }}
            className="h-7 px-3 rounded-md text-[11.5px] font-medium text-black inline-flex items-center gap-1.5 whitespace-nowrap transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95"
          >
            <Download className="w-3.5 h-3.5" />
            Export
          </button>

          <span className="hidden sm:block w-px h-3.5 bg-white/[0.07] mx-0.5" />

          <button
            type="button"
            onClick={() => {
              setReturnScreen('editor');
              setScreen('devs');
            }}
            aria-label="Open Devs Page"
            className="h-7 px-2 rounded-md hover:bg-white/[0.06] text-[11.5px] font-normal text-slate-400 hover:text-white inline-flex items-center whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-95"
          >
            <span>devs</span>
          </button>

          <button
            type="button"
            data-testid="open-profile-btn"
            onClick={() => setProfileOpen(true)}
            title={`Customize profile (${profileDisplayName}${profileUsername ? ` · @${profileUsername}` : ''})`}
            aria-label="Customize Profile"
            className="h-7 px-1.5 rounded-md hover:bg-white/[0.06] text-[11.5px] font-normal text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap transition-[background-color,transform] duration-150 active:scale-95"
          >
            {profileAvatarSrc ? (
              <img
                src={profileAvatarSrc}
                alt={profileDisplayName}
                referrerPolicy="no-referrer"
                className="w-5 h-5 rounded-full object-cover shrink-0"
              />
            ) : (
              <span className="w-5 h-5 rounded-full bg-white/[0.1] text-[10px] font-medium text-cyan-300 flex items-center justify-center shrink-0">
                {profileInitials}
              </span>
            )}
            <span className="hidden md:inline max-w-[96px] truncate">{profileDisplayName}</span>
            {profileUsername && (
              <span className="hidden xl:inline text-[11px] text-slate-400 font-mono-tabular max-w-[84px] truncate">
                @{profileUsername}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              handleSignOut();
            }}
            title="Sign out"
            aria-label="Sign out"
            className="h-7 w-7 rounded-md hover:bg-red-500/15 text-slate-400 hover:text-red-300 flex items-center justify-center transition-[background-color,color,transform] duration-150 active:scale-95"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Main Workstation Area (Edge-to-Edge Studio Panes) */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Top/Middle Split: [Left Media/Project Bin] | [Viewport] | [Right Inspector] */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Desktop Left Project & Media Sidebar */}
          {!prefs.collapsedPanels.left && (
            <aside
              onDragOver={(e) => e.preventDefault()}
              onDrop={async (e) => {
                const files = Array.from(e.dataTransfer.files || []);
                if (files.length > 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  await importAndPersistFiles(files, false);
                }
              }}
              className="hidden lg:flex w-60 flex-col bg-[#0b0e14] border-r border-white/[0.06] shrink-0 overflow-hidden"
            >
              <div className="h-9 px-3.5 border-b border-white/[0.06] flex items-center justify-between text-xs font-medium text-slate-300">
                <span>Project Bin</span>
                <button
                  type="button"
                  onClick={() => setMediaModalState({ open: true, mode: 'browse' })}
                  className="h-6 px-2 rounded-md hover:bg-white/[0.06] text-[11px] text-cyan-300 inline-flex items-center gap-1 font-medium transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  Import
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                {mediaItems.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2.5">
                    <Film className="w-5 h-5 text-slate-500 mx-auto" />
                    <p className="text-[11.5px] text-slate-400 leading-relaxed">
                      Import video, PNGs, or audio to drag onto the timeline.
                    </p>
                    <button
                      type="button"
                      onClick={() => setMediaModalState({ open: true, mode: 'browse' })}
                      className="h-7 px-3 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-[11.5px] font-medium text-white transition-colors"
                    >
                      Browse Files
                    </button>
                  </div>
                ) : (
                  mediaItems.map((m) => (
                    <div
                      key={m.id}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('application/x-alteo-media-id', m.id);
                      }}
                      className="p-2 rounded-lg hover:bg-white/[0.04] transition-colors duration-150 flex items-center gap-2.5 cursor-grab"
                    >
                      <div className="w-9 h-9 rounded-md bg-black flex items-center justify-center overflow-hidden shrink-0">
                        {m.thumbnailUrl ? (
                          <img src={m.thumbnailUrl} alt={m.name} className="w-full h-full object-cover" />
                        ) : (
                          <Waves className="w-4 h-4 text-emerald-400" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-[11.5px] font-normal text-slate-100 truncate">{m.name}</p>
                        <button
                          type="button"
                          onClick={() => handleAddMediaToTimeline(m)}
                          className="text-[11px] text-cyan-300/90 hover:text-cyan-200 hover:underline"
                        >
                          + Add to Comp
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </aside>
          )}

          {/* Center Composition Preview */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
            <CompositionViewport
              composition={composition}
              playhead={playhead}
              isPlaying={isPlaying}
              selectedLayerId={selectedLayerId}
              mediaMap={mediaMap}
              prefs={prefs}
              accentColorHex={accentHex}
              onTogglePlay={handleTogglePlay}
              onStepFrame={handleStepFrame}
              onSeek={handleSeek}
              onChangeResolutionScale={handleChangeResolutionScale}
              onToggleSafeMargins={handleToggleSafeMargins}
              onToggleMotionPaths={handleToggleMotionPaths}
              onDragSelectedLayer={handleDragSelectedLayer}
              onOrbitCamera3D={handleOrbitCamera3D}
              onDollyCamera3D={handleDollyCamera3D}
              onResetCamera3D={handleResetCamera3D}
              onScaleSelectedLayer={handleScaleSelectedLayer}
              onCommitScaleEdit={handleCommitScaleEdit}
              onBeginHistoryGesture={handleBeginHistoryGesture}
              onCommitHistoryGesture={handleCommitHistoryGesture}
              onSelectLayer={setSelectedLayerId}
              onCommitTextEdit={handleCommitTextEdit}
              onGetAudioLevels={() => audioEngineRef.current?.getAudioLevels() ?? { left: 0, right: 0, peak: 0 }}
              isLooping={isLooping}
              onToggleLoop={() => setIsLooping((v) => !v)}
              playbackSpeed={playbackSpeed}
              onChangePlaybackSpeed={setPlaybackSpeed}
            />
          </div>

          {/* Desktop Right Inspector */}
          {!prefs.collapsedPanels.right && (
            <div className="hidden lg:flex w-80 xl:w-[360px] flex-col min-h-0 shrink-0 border-l border-white/[0.06] overflow-hidden">
              <InspectorPanel
                composition={composition}
                selectedLayer={selectedLayer}
                playhead={playhead}
                activeTab={inspectorTab}
                accentColorHex={accentHex}
                copiedKeyframes={copiedKeyframes}
                copiedLayerProps={copiedLayerProps}
                graphTarget={graphTarget}
                onOpenGraphForSegment={handleOpenGraphSegment}
                onToggleTimeRemapShortcut={handleToggleTimeRemapShortcut}
                onEasyEaseLayerKeyframes={handleEasyEaseLayerKeyframes}
                onChangeTab={setInspectorTab}
                onUpdateLayer={handleUpdateLayer}
                onSetPropertyValue={handleSetPropertyValue}
                onBeginHistoryGesture={handleBeginHistoryGesture}
                onCommitHistoryGesture={handleCommitHistoryGesture}
                onToggleStopwatch={handleToggleStopwatch}
                onAddKeyframeAtPlayhead={handleAddKeyframeAtPlayhead}
                onUpdatePropertyKeyframes={handleUpdatePropertyKeyframes}
                onCopyKeyframes={setCopiedKeyframes}
                onPasteKeyframes={handlePasteKeyframes}
                onCopyLayerProperties={handleCopyLayerProperties}
                onPasteLayerProperties={handlePasteLayerProperties}
                onSetCameraProp={handleSetCameraProp}
                onToggleCameraStopwatch={handleToggleCameraStopwatch}
                onResetCamera={handleResetCamera3D}
                onSeek={handleSeek}
                onOpenMediaForReplace={handleOpenMediaBinReplace}
                ffxPresets={allFfxPresets}
                onOpenFfxPresets={handleOpenFfxModal}
                onQuickApplyFfx={handleQuickApplyFfx}
                onImportFfxPreset={handleImportFfxPreset}
                onMarkBeat={handleMarkBeat}
                onAutoDetectBeats={handleTriggerAutoDetectBeats}
                onDeleteBeatMarker={handleDeleteBeatMarker}
                onClearBeatMarkers={handleClearBeatMarkers}
                onImportAudio={handleTriggerAudioInput}
                isDetectingBeats={isDetectingBeats}
                onFitKeyframesToClip={handleFitKeyframesToClip}
              />
            </div>
          )}
        </div>

        {/* Drag-and-Drop Timeline Target */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={async (e) => {
            e.preventDefault();
            const files = Array.from(e.dataTransfer.files || []);
            if (files.length > 0) {
              await importAndPersistFiles(files, false);
              return;
            }
            const mId = e.dataTransfer.getData('application/x-alteo-media-id');
            if (mId) {
              const found = mediaMap.get(mId);
              if (found) handleAddMediaToTimeline(found);
            }
          }}
          className="shrink-0 lg:border-t lg:border-white/[0.06] overflow-hidden"
        >
          <TimelinePanel
            composition={composition}
            playhead={playhead}
            selectedLayerId={selectedLayerId}
            mediaMap={mediaMap}
            snapToPlayhead={prefs.snapToPlayhead}
            accentColorHex={accentHex}
            heightPx={prefs.timelineHeightPx}
            onResizeHeight={handleResizeTimelineHeight}
            onSelectLayer={setSelectedLayerId}
            onSeek={handleSeek}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={canUndoHistory(historyState)}
            canRedo={canRedoHistory(historyState)}
            onBeginHistoryGesture={handleBeginHistoryGesture}
            onCommitHistoryGesture={handleCommitHistoryGesture}
            onToggleSnap={handleToggleSnap}
            onAddLayer={handleAddLayer}
            onOpenMediaBin={handleOpenMediaBinBrowse}
            onOpenLibrary={handleOpenLibraryModal}
            onImportClip={handleTriggerClipInput}
            onImportAudio={handleTriggerAudioInput}
            onSplitLayer={handleSplitLayer}
            onCutLayerEnd={handleCutLayerEnd}
            onDuplicateLayer={handleDuplicateLayer}
            onDeleteLayer={handleDeleteLayer}
            onReorderLayer={handleReorderLayer}
            onMoveLayerToIndex={handleMoveLayerToIndex}
            onGroupPrecomp={handleGroupPrecomp}
            onUpdateLayer={handleUpdateLayer}
            onMoveClip={handleMoveClip}
            onTrimClip={handleTrimClip}
            onSetClipBounds={handleSetClipBounds}
            onCommitClipEdit={handleCommitClipEdit}
            onMarkBeat={handleMarkBeat}
            onDeleteBeatMarker={handleDeleteBeatMarker}
            onToggleStopwatch={handleToggleStopwatch}
            onOpenGraphSegment={handleOpenGraphSegment}
            onMoveSelectedKeyframes={handleMoveSelectedKeyframes}
            onDeleteSelectedKeyframes={handleDeleteSelectedKeyframes}
            onFitKeyframesToClip={handleFitKeyframesToClip}
          />
        </div>

        {/* Mobile Bottom Contextual Toolbar (iPhone Thumb Zone) */}
        <nav
          aria-label="Mobile Tool Switcher"
          className="lg:hidden h-12 px-2 border-t border-white/[0.06] bg-[#0a0d13]/95 backdrop-blur-md flex items-center justify-around shrink-0 pb-safe"
        >
          {(
            [
              ['transform', 'Transform', Sliders],
              ['graph', 'Graph', Sparkles],
              ['effects', 'Effects', Sparkles],
              ['masks', 'Masks', Sliders],
              ['timeAudio', 'Time/Audio', Waves],
            ] as [InspectorTabId, string, typeof Sliders][]
          ).map(([tabId, label, Icon]) => {
            const active = mobileDrawerOpen && inspectorTab === tabId;
            return (
              <button
                key={tabId}
                type="button"
                onClick={() => {
                  if (mobileDrawerOpen && inspectorTab === tabId) {
                    setMobileDrawerOpen(false);
                  } else {
                    setInspectorTab(tabId);
                    setMobileDrawerOpen(true);
                  }
                }}
                style={active ? { color: accentHex } : undefined}
                className={`relative min-h-[36px] px-2.5 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-normal transition-colors ${
                  active ? 'bg-white/[0.06]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setLibraryOpen(true)}
            aria-label="Library"
            style={libraryOpen ? { color: accentHex } : undefined}
            className={`min-h-[36px] px-2.5 rounded-lg flex flex-col items-center justify-center gap-0.5 text-[10.5px] font-normal transition-colors ${
              libraryOpen ? 'bg-white/[0.06]' : 'text-cyan-300'
            }`}
          >
            <Library className="w-3.5 h-3.5" />
            <span>Library</span>
          </button>
        </nav>
      </div>

      {/* Mobile Inspector Bottom Sheet */}
      {mobileDrawerOpen && (
        <div className="lg:hidden fixed inset-x-0 bottom-12 z-40 max-h-[58vh] flex flex-col rounded-t-2xl border-t border-white/[0.08] bg-[#0d1017] shadow-2xl overflow-hidden animate-sheet-up">
          <div className="h-9 px-3.5 border-b border-white/[0.06] flex items-center justify-between shrink-0">
            <span className="text-xs font-medium text-white">
              {selectedLayer ? selectedLayer.name : 'Inspector'}
            </span>
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(false)}
              className="text-xs text-cyan-300 font-medium px-2.5 py-1 rounded-md hover:bg-white/[0.06] transition-colors"
            >
              Done
            </button>
          </div>
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <InspectorPanel
              composition={composition}
              selectedLayer={selectedLayer}
              playhead={playhead}
              activeTab={inspectorTab}
              accentColorHex={accentHex}
              copiedKeyframes={copiedKeyframes}
              copiedLayerProps={copiedLayerProps}
              graphTarget={graphTarget}
              onOpenGraphForSegment={handleOpenGraphSegment}
              onToggleTimeRemapShortcut={handleToggleTimeRemapShortcut}
              onEasyEaseLayerKeyframes={handleEasyEaseLayerKeyframes}
              onChangeTab={setInspectorTab}
              onUpdateLayer={handleUpdateLayer}
              onSetPropertyValue={handleSetPropertyValue}
              onBeginHistoryGesture={handleBeginHistoryGesture}
              onCommitHistoryGesture={handleCommitHistoryGesture}
              onToggleStopwatch={handleToggleStopwatch}
              onAddKeyframeAtPlayhead={handleAddKeyframeAtPlayhead}
              onUpdatePropertyKeyframes={handleUpdatePropertyKeyframes}
              onCopyKeyframes={setCopiedKeyframes}
              onPasteKeyframes={handlePasteKeyframes}
              onCopyLayerProperties={handleCopyLayerProperties}
              onPasteLayerProperties={handlePasteLayerProperties}
              onSetCameraProp={handleSetCameraProp}
              onToggleCameraStopwatch={handleToggleCameraStopwatch}
              onResetCamera={handleResetCamera3D}
              onSeek={handleSeek}
              onOpenMediaForReplace={handleOpenMediaBinReplace}
              ffxPresets={allFfxPresets}
              onOpenFfxPresets={handleOpenFfxModal}
              onQuickApplyFfx={handleQuickApplyFfx}
              onImportFfxPreset={handleImportFfxPreset}
              onMarkBeat={handleMarkBeat}
              onAutoDetectBeats={handleTriggerAutoDetectBeats}
              onDeleteBeatMarker={handleDeleteBeatMarker}
              onClearBeatMarkers={handleClearBeatMarkers}
              onImportAudio={handleTriggerAudioInput}
              isDetectingBeats={isDetectingBeats}
              onFitKeyframesToClip={handleFitKeyframesToClip}
            />
          </div>
        </div>
      )}
        </>
      )}

      {/* Modals */}
      <MediaBinModal
        isOpen={mediaModalState.open}
        mode={mediaModalState.mode}
        mediaItems={mediaItems}
        accentColorHex={accentHex}
        onClose={() => setMediaModalState({ open: false, mode: 'browse' })}
        onImportFfxFile={handleFfxFileDirect}
        onImportMedia={async (imported) => {
          setMediaItems((prev) => [...imported.map((i) => i.item), ...prev]);
          await Promise.allSettled(imported.map((entry) => saveMediaBlobToDB(entry.item, entry.blob)));
          void flushProjectNow();
        }}
        onAddMediaToTimeline={handleAddMediaToTimeline}
        onReplaceSelectedLayerMedia={(media) => {
          if (!selectedLayerId) return;
          mutateComposition(
            (comp) => ({
              ...comp,
              layers: comp.layers.map((l) =>
                l.id === selectedLayerId
                  ? {
                      ...l,
                      mediaId: media.id,
                      name: media.name.replace(/\.[^.]+$/, ''),
                    }
                  : l
              ),
            }),
            true,
            true
          );
        }}
        onRelinkMedia={async (mediaId, item, blob) => {
          setMediaItems((prev) => prev.map((m) => (m.id === mediaId ? item : m)));
          await saveMediaBlobToDB(item, blob).catch(() => {});
          void flushProjectNow();
        }}
        onDeleteMedia={async (mediaId) => {
          setMediaItems((prev) => prev.filter((m) => m.id !== mediaId));
          await deleteMediaFromDB(mediaId).catch(() => {});
        }}
      />

      <ExportModal
        isOpen={exportOpen}
        projectName={activeProject.name}
        composition={composition}
        mediaMap={mediaMap}
        accentColorHex={accentHex}
        onBeforeExport={() => flushProjectNow()}
        onClose={() => setExportOpen(false)}
      />

      <PluginsManagerModal
        isOpen={isPluginsManagerOpen}
        onClose={() => setIsPluginsManagerOpen(false)}
        communityPlugins={allPlugins}
        onAddCustomPlugin={handleAddCustomPlugin}
        onApplyPlugin={handleApplyPlugin}
        selectedLayerName={selectedLayer?.name || null}
      />

      <WorkspaceModal
        isOpen={workspaceOpen}
        prefs={prefs}
        composition={composition}
        accentColorHex={accentHex}
        onClose={() => setWorkspaceOpen(false)}
        onUpdatePrefs={handleUpdatePrefs}
        onUpdateComposition={(patch) =>
          mutateComposition((comp) => ({ ...comp, ...patch }))
        }
      />

      <FfxPresetsModal
        isOpen={ffxModalOpen}
        presets={allFfxPresets}
        selectedLayer={selectedLayer}
        playhead={playhead}
        accentColorHex={accentHex}
        onClose={() => setFfxModalOpen(false)}
        onImportPreset={async (preset) => {
          setCustomFfxPresets((prev) => [preset, ...prev.filter((p) => p.id !== preset.id)]);
          await saveFfxPresetToDB(preset).catch(() => {});
        }}
        onDeletePreset={async (presetId) => {
          setCustomFfxPresets((prev) => prev.filter((p) => p.id !== presetId));
          await deleteFfxPresetFromDB(presetId).catch(() => {});
        }}
        onApplyPreset={(preset, opts) => {
          handleApplyFfxPreset(preset, opts);
          setInspectorTab('effects');
        }}
      />

      <LibraryModal
        isOpen={libraryOpen}
        user={authUser}
        userProfile={userProfile}
        composition={composition}
        selectedLayer={selectedLayer}
        customFfxPresets={customFfxPresets}
        accentColorHex={accentHex}
        onClose={() => setLibraryOpen(false)}
        onAddMediaFileToTimeline={async (file) => {
          await importAndPersistFiles([file], true);
        }}
        onApplyEffectsToSelectedLayer={(effects) => {
          handleApplyEffectsFromLibrary(effects);
        }}
        onApplyFfxPresetToSelectedLayer={(preset) => {
          handleQuickApplyFfx(preset);
          setInspectorTab('effects');
        }}
        onImportFfxPreset={handleImportFfxPreset}
      />

      {authUser && (
        <>
          <ProfileModal
            isOpen={profileOpen}
            user={authUser}
            profile={userProfile}
            accentColorHex={accentHex}
            onClose={() => setProfileOpen(false)}
            onProfileSaved={(updated) => setUserProfile(updated)}
            onSignOut={() => {
              setProfileOpen(false);
              handleSignOut();
            }}
          />
        </>
      )}

      <UiModeSwitcherModal
        isOpen={uiSwitcherOpen}
        currentMode={uiWorkspaceMode}
        onSelectMode={handleSelectUiMode}
        onClose={() => setUiSwitcherOpen(false)}
      />
    </div>
  );
}
