import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  Check,
  Code2,
  Copy,
  Download,
  Edit3,
  Film,
  FolderOpen,
  Layers,
  Pipette,
  Plus,
  Scissors,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Wrench,
  X,
} from 'lucide-react';
import type { FPSOption, Project, ResolutionPresetId } from '../types/editor';
import { FPS_OPTIONS, RESOLUTION_PRESETS } from '../engine/projectStore';
import { formatCompactSeconds } from '../engine/timecode';
import {
  canSeekMediaElement,
  canUseMediaRecorder,
  hasDrawableSourceDimensions,
  normalizeError,
} from '../engine/stateGuards';
import { AlteoLogoMark } from './Icons';

interface ProjectsHubProps {
  projects: Project[];
  activeProjectId: string | null;
  recoveryInfo: { savedAt: number; project: Project } | null;
  accentColorHex: string;
  onOpenProject: (project: Project) => void;
  onCreateProject: (params: {
    name: string;
    width: number;
    height: number;
    resolutionPreset: ResolutionPresetId;
    fps: FPSOption;
    duration: number;
  }) => void;
  onDuplicateProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onExportProjectFile?: (project: Project) => void;
  onImportProjectFile?: (file: File) => void;
  onRestoreRecovery: () => void;
  onDismissRecovery: () => void;
  onCloseToEditor?: () => void;
  onOpenDevs?: () => void;
  profileSummary?: {
    displayName: string;
    username?: string;
    avatarSrc: string | null;
    initials: string;
  };
  onOpenProfile?: () => void;
}

export const ProjectsHub: React.FC<ProjectsHubProps> = ({
  projects,
  activeProjectId,
  recoveryInfo,
  accentColorHex,
  onOpenProject,
  onCreateProject,
  onDuplicateProject,
  onRenameProject,
  onDeleteProject,
  onExportProjectFile,
  onImportProjectFile,
  onRestoreRecovery,
  onDismissRecovery,
  onCloseToEditor,
  onOpenDevs,
  profileSummary,
  onOpenProfile,
}) => {
  const [search, setSearch] = useState('');
  const [showNewModal, setShowNewModal] = useState(false);
  const [showToolsModal, setShowToolsModal] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Auto Remove BG & Video state
  type BgMode = 'auto' | 'all' | 'single' | 'picked' | 'green' | 'blue' | 'white' | 'black';
  const [bgMediaSrc, setBgMediaSrc] = useState<string | null>(null);
  const [bgMediaType, setBgMediaType] = useState<'image' | 'video' | null>(null);
  const [bgProcessedSrc, setBgProcessedSrc] = useState<string | null>(null);
  const [bgMode, setBgMode] = useState<BgMode>('auto');
  const [bgTolerance, setBgTolerance] = useState(32);
  const [bgFeather, setBgFeather] = useState(3);
  const [bgDespill, setBgDespill] = useState(65);
  const [pickedColor, setPickedColor] = useState<{ r: number; g: number; b: number; hex: string } | null>(null);
  const [isEyedropperActive, setIsEyedropperActive] = useState(false);
  const [isProcessingBg, setIsProcessingBg] = useState(false);
  const [isVideoPlayingBg, setIsVideoPlayingBg] = useState(false);
  const [isExportingVideo, setIsExportingVideo] = useState(false);
  const [videoExportProgress, setVideoExportProgress] = useState(0);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const bgVideoRef = useRef<HTMLVideoElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgAnimFrameRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  // New project form state
  const [newName, setNewName] = useState('Untitled Comp');
  const [presetId, setPresetId] = useState<ResolutionPresetId>('vertical_9_16');
  const [customW, setCustomW] = useState(1080);
  const [customH, setCustomH] = useState(1920);
  const [fps, setFps] = useState<FPSOption>(30);
  const [duration, setDuration] = useState(8);

  const filtered = projects.filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase())
  );

  const handleSelectPreset = (id: ResolutionPresetId) => {
    setPresetId(id);
    const p = RESOLUTION_PRESETS.find((r) => r.id === id);
    if (p && id !== 'custom') {
      setCustomW(p.width);
      setCustomH(p.height);
    }
  };

  const handleSubmitNew = (e: React.FormEvent) => {
    e.preventDefault();
    const safeName = newName.trim() || 'Untitled Comp';
    onCreateProject({
      name: safeName,
      width: Math.max(128, Math.min(3840, customW)),
      height: Math.max(128, Math.min(3840, customH)),
      resolutionPreset: presetId,
      fps,
      duration: Math.max(1, Math.min(300, duration)),
    });
    setShowNewModal(false);
  };

  const processFrameToCanvas = useCallback(
    (
      source: CanvasImageSource,
      width: number,
      height: number,
      mode: BgMode,
      tol: number,
      feather: number,
      despill: number,
      customColor: { r: number; g: number; b: number } | null,
      targetCtx: CanvasRenderingContext2D
    ) => {
      if (!hasDrawableSourceDimensions(width, height)) return;
      targetCtx.clearRect(0, 0, width, height);
      try {
        targetCtx.drawImage(source, 0, 0, width, height);
      } catch {
        return;
      }
      const imgData = targetCtx.getImageData(0, 0, width, height);
      const d = imgData.data;

      // Smart 48 perimeter border points collection
      const samplePoints: number[] = [];
      const stepX = Math.max(1, Math.floor(width / 16));
      const stepY = Math.max(1, Math.floor(height / 10));

      // Top edge (y = 2)
      for (let x = 0; x < width; x += stepX) {
        samplePoints.push((2 * width + x) * 4);
      }
      // Bottom edge (y = height - 3)
      for (let x = 0; x < width; x += stepX) {
        samplePoints.push(((Math.max(0, height - 3)) * width + x) * 4);
      }
      // Left edge (x = 2)
      for (let y = 0; y < height; y += stepY) {
        samplePoints.push((y * width + 2) * 4);
      }
      // Right edge (x = width - 3)
      for (let y = 0; y < height; y += stepY) {
        samplePoints.push((y * width + Math.max(0, width - 3)) * 4);
      }

      let sampleSumR = 0;
      let sampleSumG = 0;
      let sampleSumB = 0;
      let validSamples = 0;

      // Palette of unique background color clusters
      const bgClusters: Array<{ r: number; g: number; b: number }> = [];

      for (const idx of samplePoints) {
        if (idx >= 0 && idx < d.length - 3) {
          const sr = d[idx];
          const sg = d[idx + 1];
          const sb = d[idx + 2];
          sampleSumR += sr;
          sampleSumG += sg;
          sampleSumB += sb;
          validSamples++;

          const exists = bgClusters.some(
            (c) => Math.hypot(c.r - sr, c.g - sg, c.b - sb) < 28
          );
          if (!exists && bgClusters.length < 8) {
            bgClusters.push({ r: sr, g: sg, b: sb });
          }
        }
      }

      const avgR = validSamples > 0 ? sampleSumR / validSamples : 128;
      const avgG = validSamples > 0 ? sampleSumG / validSamples : 128;
      const avgB = validSamples > 0 ? sampleSumB / validSamples : 128;

      let keyR = avgR;
      let keyG = avgG;
      let keyB = avgB;

      if (mode === 'picked' && customColor) {
        keyR = customColor.r;
        keyG = customColor.g;
        keyB = customColor.b;
      } else if (mode === 'green') {
        keyR = 34;
        keyG = 210;
        keyB = 54;
      } else if (mode === 'blue') {
        keyR = 20;
        keyG = 75;
        keyB = 215;
      } else if (mode === 'white') {
        keyR = 248;
        keyG = 248;
        keyB = 248;
      } else if (mode === 'black') {
        keyR = 12;
        keyG = 12;
        keyB = 12;
      } else if (mode === 'single') {
        keyR = d[0];
        keyG = d[1];
        keyB = d[2];
      }

      const tolFactor = tol * 3.4;
      const featherRange = Math.max(1, feather * 8);
      const innerTol = Math.max(0, tolFactor - featherRange);
      const outerTol = tolFactor + featherRange;
      const despillNorm = Math.max(0, Math.min(1, despill / 100));

      const smoothstep = (minVal: number, maxVal: number, val: number): number => {
        if (val <= minVal) return 0;
        if (val >= maxVal) return 1;
        const t = (val - minVal) / (maxVal - minVal);
        return t * t * (3 - 2 * t);
      };

      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];

        if (mode === 'green') {
          // Chroma key algorithm with despill
          const diff = g - Math.max(r, b);
          if (diff > 0) {
            const alphaRatio = 1 - smoothstep(innerTol * 0.25, outerTol * 0.75, diff * 2);
            d[i + 3] = Math.round(d[i + 3] * alphaRatio);

            // Despill green fringe
            if (despillNorm > 0 && d[i + 3] > 0) {
              const maxRB = Math.max(r, b);
              if (g > maxRB) {
                const excess = (g - maxRB) * despillNorm;
                d[i + 1] = Math.max(0, Math.min(255, Math.round(g - excess)));
              }
            }
          }
        } else if (mode === 'blue') {
          // Studio blue screen algorithm with despill
          const diff = b - Math.max(r, g);
          if (diff > 0) {
            const alphaRatio = 1 - smoothstep(innerTol * 0.25, outerTol * 0.75, diff * 2);
            d[i + 3] = Math.round(d[i + 3] * alphaRatio);

            // Despill blue fringe
            if (despillNorm > 0 && d[i + 3] > 0) {
              const maxRG = Math.max(r, g);
              if (b > maxRG) {
                const excess = (b - maxRG) * despillNorm;
                d[i + 2] = Math.max(0, Math.min(255, Math.round(b - excess)));
              }
            }
          }
        } else if (mode === 'white') {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
          if (lum > 180 && sat < 0.2) {
            const dist = 255 - lum;
            const alphaFactor = smoothstep(innerTol * 0.4, outerTol * 0.8, dist * 3);
            d[i + 3] = Math.round(d[i + 3] * alphaFactor);
          }
        } else if (mode === 'black') {
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (lum < 70) {
            const alphaFactor = smoothstep(innerTol * 0.4, outerTol * 0.8, lum * 3);
            d[i + 3] = Math.round(d[i + 3] * alphaFactor);
          }
        } else if (mode === 'all' || mode === 'auto') {
          let minDist = Math.hypot(r - keyR, g - keyG, b - keyB);
          const avgDist = Math.hypot(r - avgR, g - avgG, b - avgB);
          if (avgDist < minDist) minDist = avgDist;

          for (const c of bgClusters) {
            const cd = Math.hypot(r - c.r, g - c.g, b - c.b);
            if (cd < minDist) minDist = cd;
          }

          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;

          if (minDist <= outerTol || (sat < 0.18 && (maxC > 215 || maxC < 40))) {
            const alphaFactor = smoothstep(innerTol, outerTol, minDist);
            d[i + 3] = Math.round(d[i + 3] * alphaFactor);

            if (despillNorm > 0 && d[i + 3] > 0 && d[i + 3] < 255) {
              const blendFactor = (1 - alphaFactor) * despillNorm;
              const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
              d[i] = Math.round(r * (1 - blendFactor) + lum * blendFactor);
              d[i + 1] = Math.round(g * (1 - blendFactor) + lum * blendFactor);
              d[i + 2] = Math.round(b * (1 - blendFactor) + lum * blendFactor);
            }
          }
        } else {
          // Single or Picked color
          const dist = Math.hypot(r - keyR, g - keyG, b - keyB);
          if (dist <= outerTol) {
            const alphaFactor = smoothstep(innerTol, outerTol, dist);
            d[i + 3] = Math.round(d[i + 3] * alphaFactor);

            if (despillNorm > 0 && d[i + 3] > 0 && d[i + 3] < 255) {
              const blendFactor = (1 - alphaFactor) * despillNorm;
              const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
              d[i] = Math.round(r * (1 - blendFactor) + lum * blendFactor);
              d[i + 1] = Math.round(g * (1 - blendFactor) + lum * blendFactor);
              d[i + 2] = Math.round(b * (1 - blendFactor) + lum * blendFactor);
            }
          }
        }
      }
      targetCtx.putImageData(imgData, 0, 0);
    },
    []
  );

  const processVideoFrame = useCallback(() => {
    const vid = bgVideoRef.current;
    const canvas = bgCanvasRef.current;
    if (!vid || !canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    if (canvas.width !== (vid.videoWidth || 640) || canvas.height !== (vid.videoHeight || 360)) {
      canvas.width = vid.videoWidth || 640;
      canvas.height = vid.videoHeight || 360;
    }

    if (vid.readyState >= 2) {
      processFrameToCanvas(
        vid,
        canvas.width,
        canvas.height,
        bgMode,
        bgTolerance,
        bgFeather,
        bgDespill,
        pickedColor,
        ctx
      );
    }

    if (!vid.paused && !vid.ended) {
      bgAnimFrameRef.current = requestAnimationFrame(processVideoFrame);
    }
  }, [bgMode, bgTolerance, bgFeather, bgDespill, pickedColor, processFrameToCanvas]);

  useEffect(() => {
    const vid = bgVideoRef.current;
    if (!vid || bgMediaType !== 'video') return;
    const onPlay = () => {
      setIsVideoPlayingBg(true);
      processVideoFrame();
    };
    const onPause = () => {
      setIsVideoPlayingBg(false);
      if (bgAnimFrameRef.current) cancelAnimationFrame(bgAnimFrameRef.current);
      processVideoFrame();
    };
    const onSeeked = () => {
      processVideoFrame();
    };
    vid.addEventListener('play', onPlay);
    vid.addEventListener('pause', onPause);
    vid.addEventListener('seeked', onSeeked);
    return () => {
      vid.removeEventListener('play', onPlay);
      vid.removeEventListener('pause', onPause);
      vid.removeEventListener('seeked', onSeeked);
      if (bgAnimFrameRef.current) cancelAnimationFrame(bgAnimFrameRef.current);
    };
  }, [bgMediaType, processVideoFrame]);

  const handleProcessRemoveBg = useCallback(
    (
      srcUrl: string,
      type: 'image' | 'video',
      mode: BgMode = bgMode,
      tol: number = bgTolerance,
      feather: number = bgFeather,
      despill: number = bgDespill,
      customColor: { r: number; g: number; b: number } | null = pickedColor
    ) => {
      setIsProcessingBg(true);
      if (type === 'image') {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth || 640;
          canvas.height = img.naturalHeight || 360;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) {
            setIsProcessingBg(false);
            return;
          }
          processFrameToCanvas(img, canvas.width, canvas.height, mode, tol, feather, despill, customColor, ctx);
          setBgProcessedSrc(canvas.toDataURL('image/png'));
          setIsProcessingBg(false);
        };
        img.onerror = () => setIsProcessingBg(false);
        img.src = srcUrl;
      } else {
        setIsProcessingBg(false);
        setTimeout(() => {
          if (bgVideoRef.current && bgCanvasRef.current) {
            processVideoFrame();
          }
        }, 150);
      }
    },
    [bgMode, bgTolerance, bgFeather, bgDespill, pickedColor, processFrameToCanvas, processVideoFrame]
  );

  const handleSampleColor = (clientX: number, clientY: number, target: HTMLElement) => {
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    let srcW = 0;
    let srcH = 0;
    if (bgMediaType === 'image') {
      const img = target as HTMLImageElement;
      srcW = img.naturalWidth || rect.width;
      srcH = img.naturalHeight || rect.height;
    } else if (bgMediaType === 'video' && bgVideoRef.current) {
      srcW = bgVideoRef.current.videoWidth || rect.width;
      srcH = bgVideoRef.current.videoHeight || rect.height;
    }
    if (srcW <= 0 || srcH <= 0) return;

    const scale = Math.min(rect.width / srcW, rect.height / srcH);
    const displayedW = srcW * scale;
    const displayedH = srcH * scale;
    const offsetX = (rect.width - displayedW) / 2;
    const offsetY = (rect.height - displayedH) / 2;

    const clickRelX = clientX - rect.left - offsetX;
    const clickRelY = clientY - rect.top - offsetY;

    if (clickRelX < 0 || clickRelY < 0 || clickRelX > displayedW || clickRelY > displayedH) return;

    const canvasX = Math.floor((clickRelX / displayedW) * srcW);
    const canvasY = Math.floor((clickRelY / displayedH) * srcH);

    const canvas = document.createElement('canvas');
    canvas.width = srcW;
    canvas.height = srcH;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    try {
      if (bgMediaType === 'image') {
        const imgEl = target as HTMLImageElement;
        if (!hasDrawableSourceDimensions(imgEl.naturalWidth, imgEl.naturalHeight)) return;
        ctx.drawImage(imgEl, 0, 0, srcW, srcH);
      } else if (bgMediaType === 'video' && bgVideoRef.current) {
        const vidEl = bgVideoRef.current;
        if (!hasDrawableSourceDimensions(vidEl.videoWidth, vidEl.videoHeight) || vidEl.readyState < 2) return;
        ctx.drawImage(vidEl, 0, 0, srcW, srcH);
      }
    } catch {
      return;
    }

    const pixel = ctx.getImageData(canvasX, canvasY, 1, 1).data;
    const r = pixel[0];
    const g = pixel[1];
    const b = pixel[2];
    const hex = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;

    const newColor = { r, g, b, hex };
    setPickedColor(newColor);
    setBgMode('picked');
    setIsEyedropperActive(false);

    if (bgMediaSrc && bgMediaType) {
      handleProcessRemoveBg(bgMediaSrc, bgMediaType, 'picked', bgTolerance, bgFeather, bgDespill, newColor);
    }
  };

  const handleExportTransparentVideo = useCallback(async () => {
    const vid = bgVideoRef.current;
    const canvas = bgCanvasRef.current;
    if (!vid || !canvas || bgMediaType !== 'video') return;

    try {
      if (typeof MediaRecorder === 'undefined') {
        return;
      }
      setIsExportingVideo(true);
      setVideoExportProgress(0);

      const mimeTypes = [
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
        'video/mp4;codecs=avc1.42E01E',
        'video/mp4',
      ];
      const selectedMime =
        mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || '';

      const stream = canvas.captureStream(30);
      const recorderOpts: MediaRecorderOptions = { videoBitsPerSecond: 8000000 };
      if (selectedMime) recorderOpts.mimeType = selectedMime;

      let recorder: MediaRecorder;
      try {
        recorder = new MediaRecorder(stream, recorderOpts);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      const originalTime = vid.currentTime;
      const originalPaused = vid.paused;
      try {
        if (!vid.paused) vid.pause();
      } catch {
        // ignore
      }
      if (canSeekMediaElement(vid.readyState, vid.duration)) {
        try {
          vid.currentTime = 0;
        } catch {
          // ignore
        }
      }

      let exportTimeoutId: ReturnType<typeof setTimeout> | null = null;
      let stopped = false;

      const clearExportListeners = () => {
        if (exportTimeoutId !== null) {
          clearTimeout(exportTimeoutId);
          exportTimeoutId = null;
        }
        vid.removeEventListener('timeupdate', onTimeUpdate);
        vid.removeEventListener('ended', cleanupAndStop);
      };

      recorder.onerror = () => {
        clearExportListeners();
        setIsExportingVideo(false);
        if (canSeekMediaElement(vid.readyState, vid.duration)) {
          try {
            vid.currentTime = originalTime;
          } catch {
            // ignore
          }
        }
      };

      recorder.onstop = () => {
        clearExportListeners();
        const actualMime = recorder.mimeType || selectedMime || 'video/webm';
        const isMp4 = actualMime.includes('mp4');
        const blob = new Blob(chunks, { type: actualMime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `alteo_transparent_video_${Date.now()}.${isMp4 ? 'mp4' : 'webm'}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        setIsExportingVideo(false);
        setVideoExportProgress(100);
        if (canSeekMediaElement(vid.readyState, vid.duration)) {
          try {
            vid.currentTime = originalTime;
          } catch {
            // ignore
          }
        }
        if (!originalPaused) {
          vid.play().catch(() => {});
        }
      };

      if (canUseMediaRecorder(recorder.state, 'start')) {
        recorder.start(100);
      }

      const duration = Math.max(1, Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : 5);
      const onTimeUpdate = () => {
        const p = Math.min(99, Math.round((vid.currentTime / duration) * 100));
        setVideoExportProgress(p);
      };

      const cleanupAndStop = () => {
        if (stopped) return;
        stopped = true;
        clearExportListeners();
        if (canUseMediaRecorder(recorder.state, 'stop')) {
          try {
            recorder.stop();
          } catch {
            setIsExportingVideo(false);
          }
        } else {
          setIsExportingVideo(false);
        }
      };

      vid.addEventListener('timeupdate', onTimeUpdate);
      vid.addEventListener('ended', cleanupAndStop);

      exportTimeoutId = setTimeout(() => {
        cleanupAndStop();
      }, (duration + 1.5) * 1000);

      await vid.play().catch(() => {
        cleanupAndStop();
      });
    } catch (err) {
      console.error('Failed to export transparent video:', normalizeError(err, 'Video export failed'));
      setIsExportingVideo(false);
    }
  }, [bgMediaType]);

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length > 0 && onImportProjectFile) {
          for (const file of files) {
            onImportProjectFile(file);
          }
        }
      }}
      className="h-full w-full flex flex-col bg-[#080a0e] text-[#e6e8ec] overflow-hidden relative"
    >
      {/* Top Workstation Header */}
      <header className="h-12 px-4 sm:px-6 border-b border-white/[0.06] bg-[#0a0d13]/95 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 pt-safe">
        <div className="flex items-center gap-2.5 min-w-0">
          <AlteoLogoMark className="w-5 h-5 text-[#22d3ee] shrink-0" />
          <div className="min-w-0">
            <h1 className="text-[13.5px] font-medium tracking-[-0.01em] text-white whitespace-nowrap">
              Alteo Studio
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {onImportProjectFile && (
            <>
              <input
                ref={importInputRef}
                type="file"
                multiple
                data-testid="hub-import-project-input"
                accept=".ffx,*/*,.alteo,.json,.aep,.aepx,application/json,application/octet-stream,application/x-vnd.adobe.aftereffects.project"
                onChange={(e) => {
                  const files = Array.from(e.target.files || []);
                  for (const file of files) {
                    onImportProjectFile(file);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                title="Import .alteo bundle or Adobe After Effects (.aep / .aepx) project"
                className="h-8 px-2.5 rounded-md hover:bg-white/[0.06] text-xs font-normal text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Import .alteo / .aep</span>
              </button>
              <a
                href="/api/export/source-zip"
                download="alteo-studio-source.zip"
                title="Download complete source code as .zip for GitHub"
                className="h-8 px-2.5 rounded-md hover:bg-white/[0.06] text-xs font-normal text-slate-300 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-cyan-400" />
                <span className="hidden sm:inline">Export Source (.zip)</span>
              </a>
            </>
          )}
          {onCloseToEditor && activeProjectId && (
            <button
              type="button"
              onClick={onCloseToEditor}
              className="h-8 px-2.5 rounded-md hover:bg-white/[0.06] text-xs font-normal text-slate-300 hover:text-white transition-colors whitespace-nowrap"
            >
              Return to Comp
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowNewModal(true)}
            style={{ backgroundColor: accentColorHex }}
            className="h-8 px-3 rounded-md text-xs font-medium text-[#06080b] flex items-center gap-1.5 hover:brightness-110 transition-all whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Project
          </button>
          {onOpenDevs && (
            <button
              type="button"
              onClick={onOpenDevs}
              aria-label="Open Devs Page"
              className="h-8 px-2.5 rounded-md hover:bg-white/[0.06] text-xs font-normal text-slate-400 hover:text-white transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Code2 className="w-3.5 h-3.5 text-cyan-300" />
              <span>devs</span>
            </button>
          )}
          {onOpenProfile && profileSummary && (
            <button
              type="button"
              onClick={onOpenProfile}
              aria-label="Customize Profile"
              className="h-8 px-2 rounded-md hover:bg-white/[0.06] text-xs font-normal text-slate-200 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              {profileSummary.avatarSrc ? (
                <img
                  src={profileSummary.avatarSrc}
                  alt={profileSummary.displayName}
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded-full object-cover"
                />
              ) : (
                <span className="w-5 h-5 rounded-full bg-white/[0.1] text-[10px] font-medium text-cyan-300 flex items-center justify-center">
                  {profileSummary.initials}
                </span>
              )}
              <span className="max-w-[110px] truncate">{profileSummary.displayName}</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-7 max-w-6xl w-full mx-auto space-y-6 pb-24">
        {recoveryInfo && (
          <div className="p-4 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              <p className="font-medium text-amber-200">Unsaved session recovered</p>
              <p className="text-slate-300 mt-0.5">
                {recoveryInfo.project.name} · Auto-saved{' '}
                {new Date(recoveryInfo.savedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onRestoreRecovery}
                className="h-8 px-3 rounded-md bg-amber-400 hover:bg-amber-300 text-black text-xs font-medium transition-colors"
              >
                Restore Work
              </button>
              <button
                type="button"
                onClick={onDismissRecovery}
                className="h-8 px-3 rounded-md hover:bg-white/[0.06] text-xs text-slate-300 transition-colors"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Search & Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/[0.05]">
          <div>
            <h2 className="text-xl font-medium text-white tracking-[-0.02em]">Recent Projects</h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {projects.length} {projects.length === 1 ? 'composition' : 'compositions'} stored locally
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter projects..."
              aria-label="Filter projects"
              className="w-full h-9 pl-9 pr-3.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60 transition-colors"
            />
          </div>
        </div>

        {/* Projects Grid */}
        {filtered.length === 0 ? (
          <div className="border border-dashed border-white/[0.08] rounded-xl p-10 text-center space-y-3 bg-white/[0.015]">
            <Film className="w-7 h-7 text-slate-500 mx-auto" />
            <p className="text-sm font-medium text-slate-200">No matching compositions</p>
            <p className="text-xs text-slate-400">
              Create a new After Effects-style composition with custom resolution and FPS.
            </p>
            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              style={{ backgroundColor: accentColorHex }}
              className="h-9 px-4 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 hover:brightness-110 transition-all"
            >
              <Plus className="w-4 h-4" />
              Create Composition
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filtered.map((proj) => {
              const isRenaming = renamingId === proj.id;
              return (
                <div
                  key={proj.id}
                  className="rounded-xl border border-white/[0.06] bg-[#0d1017] hover:border-white/[0.14] transition-colors overflow-hidden flex flex-col"
                >
                  {/* Thumbnail Preview */}
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj)}
                    aria-label={`Open project ${proj.name}`}
                    className="relative h-36 w-full bg-[#07090d] border-b border-white/[0.05] flex items-center justify-center overflow-hidden group text-left"
                  >
                    {proj.thumbnailDataUrl ? (
                      <img
                        src={proj.thumbnailDataUrl}
                        alt={proj.name}
                        className="w-full h-full object-contain group-hover:scale-[1.02] transition-transform"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 text-slate-500">
                        <Film className="w-6 h-6" />
                        <span className="text-[11px] font-mono-tabular">
                          {proj.composition.width}×{proj.composition.height}
                        </span>
                      </div>
                    )}
                    <div className="absolute bottom-2 right-2.5 text-[10.5px] font-mono-tabular text-slate-300/85 drop-shadow">
                      {proj.composition.fps} fps · {formatCompactSeconds(proj.composition.duration)}
                    </div>
                  </button>

                  {/* Project Info & Actions */}
                  <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                    <div>
                      {isRenaming ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (renameDraft.trim()) {
                              onRenameProject(proj.id, renameDraft.trim());
                            }
                            setRenamingId(null);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            autoFocus
                            aria-label="New project name"
                            className="flex-1 h-8 px-2.5 rounded-md bg-white/[0.04] border border-cyan-400/60 text-xs text-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="h-8 px-2.5 rounded-md bg-slate-200 text-black text-xs font-medium"
                          >
                            Save
                          </button>
                        </form>
                      ) : (
                        <h3 className="text-[13.5px] font-medium text-white truncate">{proj.name}</h3>
                      )}
                      <p className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                        {proj.composition.width}×{proj.composition.height} ·{' '}
                        {proj.composition.layers.length} layers
                      </p>
                    </div>

                    <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.05]">
                      <button
                        type="button"
                        onClick={() => onOpenProject(proj)}
                        className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors"
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        Open
                      </button>
                      <div className="flex items-center gap-0.5">
                        {onExportProjectFile && (
                          <button
                            type="button"
                            onClick={() => onExportProjectFile(proj)}
                            title="Save .alteo project file to device"
                            aria-label={`Save file ${proj.name}`}
                            className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-cyan-300 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(proj.id);
                            setRenameDraft(proj.name);
                          }}
                          aria-label={`Rename ${proj.name}`}
                          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicateProject(proj.id)}
                          aria-label={`Duplicate ${proj.name}`}
                          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteProject(proj.id)}
                          aria-label={`Delete ${proj.name}`}
                          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-red-500/15 text-slate-400 hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* New Project Modal */}
      {showNewModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Create New Composition"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
        >
          <form
            onSubmit={handleSubmitNew}
            className="w-full sm:max-w-md bg-[#0e1118] border border-white/[0.07] rounded-t-2xl sm:rounded-xl p-5 sm:p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-card"
          >
            <div className="flex items-center justify-between pb-2 border-b border-white/[0.05]">
              <h2 className="text-sm font-medium text-white">New Composition</h2>
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                aria-label="Close modal"
                className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.07] text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="new-proj-name" className="block text-xs font-normal text-slate-300">
                Project Name
              </label>
              <input
                id="new-proj-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                required
                className="w-full h-9 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-cyan-400/60"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="new-proj-preset" className="block text-xs font-normal text-slate-300">
                Resolution Preset
              </label>
              <select
                id="new-proj-preset"
                value={presetId}
                onChange={(e) => handleSelectPreset(e.target.value as ResolutionPresetId)}
                className="w-full h-9 px-3 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-cyan-400/60"
              >
                {RESOLUTION_PRESETS.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="new-proj-w" className="block text-xs font-normal text-slate-300">
                  Width (px)
                </label>
                <input
                  id="new-proj-w"
                  type="number"
                  min={128}
                  max={3840}
                  value={customW}
                  onChange={(e) => {
                    setPresetId('custom');
                    setCustomW(Number(e.target.value));
                  }}
                  className="w-full h-9 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="new-proj-h" className="block text-xs font-normal text-slate-300">
                  Height (px)
                </label>
                <input
                  id="new-proj-h"
                  type="number"
                  min={128}
                  max={3840}
                  value={customH}
                  onChange={(e) => {
                    setPresetId('custom');
                    setCustomH(Number(e.target.value));
                  }}
                  className="w-full h-9 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="new-proj-fps" className="block text-xs font-normal text-slate-300">
                  Frame Rate (FPS)
                </label>
                <select
                  id="new-proj-fps"
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value) as FPSOption)}
                  className="w-full h-9 px-3 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
                >
                  {FPS_OPTIONS.map((f) => (
                    <option key={f} value={f}>
                      {f} FPS
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="new-proj-dur" className="block text-xs font-normal text-slate-300">
                  Duration (sec)
                </label>
                <input
                  id="new-proj-dur"
                  type="number"
                  min={1}
                  max={300}
                  step={0.5}
                  value={duration}
                  onChange={(e) => setDuration(Number(e.target.value))}
                  className="w-full h-9 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowNewModal(false)}
                className="h-9 px-4 rounded-lg hover:bg-white/[0.06] text-xs font-normal text-slate-300 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                style={{ backgroundColor: accentColorHex }}
                className="h-9 px-5 rounded-lg text-xs font-medium text-black hover:brightness-110 transition-all active:scale-95"
              >
                Create Project
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bottom Floating Bar with "tools" button */}
      <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0d1017]/92 border border-white/[0.07] backdrop-blur-md shadow-2xl">
        <button
          type="button"
          onClick={() => setShowToolsModal(true)}
          className="h-7 px-3 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors active:scale-95"
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>tools</span>
        </button>
        <span className="w-px h-3.5 bg-white/[0.08]" />
        <span className="text-[11px] text-slate-400 font-normal pr-1 whitespace-nowrap">Auto Remove BG &amp; Video Suite</span>
      </div>

      {/* Tools Modal (Auto Remove BG) */}
      {showToolsModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Alteo Studio Tools"
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-modal-backdrop"
        >
          <div className="w-full max-w-2xl bg-[#0e1118] border border-white/[0.07] rounded-xl p-6 space-y-5 max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-card">
            <div className="flex items-center justify-between border-b border-white/[0.06] pb-3.5">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-cyan-400" />
                <h2 className="text-sm sm:text-base font-medium text-white">Alteo Creator Tools</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowToolsModal(false)}
                aria-label="Close tools modal"
                className="h-7 w-7 rounded-md hover:bg-white/[0.07] flex items-center justify-center text-slate-400 hover:text-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-medium text-white flex items-center gap-1.5">
                    <Scissors className="w-4 h-4 text-cyan-400" />
                    Auto Remove Background (Image &amp; Video)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Instantly extract subjects from photos &amp; videos with intelligent multi-color &amp; single-color ambient keying.
                  </p>
                </div>
                <input
                  ref={bgInputRef}
                  type="file"
                  accept=".ffx,*/*,image/*,video/*"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                      if (f.name.toLowerCase().endsWith('.ffx') && onImportProjectFile) {
                        onImportProjectFile(f);
                        e.target.value = '';
                        return;
                      }
                      const url = URL.createObjectURL(f);
                      const isVid = f.type.startsWith('video');
                      setBgMediaSrc(url);
                      setBgMediaType(isVid ? 'video' : 'image');
                      setBgProcessedSrc(null);
                      handleProcessRemoveBg(url, isVid ? 'video' : 'image', bgMode, bgTolerance);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => bgInputRef.current?.click()}
                  style={{ backgroundColor: accentColorHex }}
                  className="h-8 px-3.5 rounded-lg text-black text-xs font-medium inline-flex items-center gap-1.5 hover:brightness-110 transition-all shrink-0"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload Media
                </button>
              </div>

              {bgMediaSrc ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-slate-300">Original Source</span>
                        {isEyedropperActive && (
                          <span className="text-[10.5px] text-cyan-300">
                            Click preview to sample
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setIsEyedropperActive((prev) => !prev)}
                          className={`h-6 px-2 rounded-md text-[11px] font-medium inline-flex items-center gap-1 transition-colors ${
                            isEyedropperActive
                              ? 'bg-cyan-500 text-black'
                              : 'hover:bg-white/[0.08] text-slate-300'
                          }`}
                          title="Pick background color to remove directly from the preview"
                        >
                          <Pipette className="w-3 h-3" />
                          <span>{isEyedropperActive ? 'Picking...' : 'Pick Color'}</span>
                        </button>
                        {bgMediaType === 'video' && (
                          <button
                            type="button"
                            onClick={() => {
                              if (bgVideoRef.current) {
                                if (bgVideoRef.current.paused) bgVideoRef.current.play().catch(() => {});
                                else bgVideoRef.current.pause();
                              }
                            }}
                            className="h-6 px-2 rounded-md text-[11px] text-cyan-300 font-medium hover:bg-white/[0.08]"
                          >
                            {isVideoPlayingBg ? 'Pause' : 'Play'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div
                      className={`h-48 rounded-lg bg-[#090c11] border border-white/[0.06] flex items-center justify-center overflow-hidden relative select-none ${
                        isEyedropperActive ? 'cursor-crosshair' : ''
                      }`}
                      onClick={(e) => {
                        const target = e.currentTarget.querySelector(bgMediaType === 'image' ? 'img' : 'video') as HTMLElement | null;
                        if (target) {
                          handleSampleColor(e.clientX, e.clientY, target);
                        }
                      }}
                    >
                      {bgMediaType === 'image' ? (
                        <img
                          src={bgMediaSrc}
                          alt="Original"
                          className="max-h-full max-w-full object-contain pointer-events-none"
                        />
                      ) : (
                        <video
                          ref={bgVideoRef}
                          src={bgMediaSrc}
                          controls={!isEyedropperActive}
                          playsInline
                          className="max-h-full max-w-full object-contain pointer-events-none"
                        />
                      )}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <span className="text-[11px] font-medium text-cyan-300 flex items-center justify-between">
                      <span>Transparent Matte Result</span>
                      {isProcessingBg ? (
                        <span className="text-[10.5px] text-amber-300 font-normal">Processing...</span>
                      ) : isExportingVideo ? (
                        <span className="text-[10.5px] text-emerald-400 font-mono-tabular font-normal">
                          Exporting {videoExportProgress}%
                        </span>
                      ) : null}
                    </span>
                    <div
                      className="h-48 rounded-lg bg-[#090c11] border border-white/[0.08] flex items-center justify-center overflow-hidden relative"
                      style={{
                        backgroundImage:
                          'linear-gradient(45deg, #181c26 25%, transparent 25%), linear-gradient(-45deg, #181c26 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #181c26 75%), linear-gradient(-45deg, transparent 75%, #181c26 75%)',
                        backgroundSize: '16px 16px',
                        backgroundPosition: '0 0, 0 8px, 8px -8px, -8px 0px',
                      }}
                    >
                      {bgMediaType === 'image' ? (
                        bgProcessedSrc ? (
                          <img src={bgProcessedSrc} alt="Processed" className="max-h-full max-w-full object-contain" />
                        ) : (
                          <span className="text-xs text-slate-500">Ready to extract</span>
                        )
                      ) : (
                        <canvas ref={bgCanvasRef} className="max-h-full max-w-full object-contain" />
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="h-36 rounded-lg border border-dashed border-white/[0.08] bg-white/[0.02] flex flex-col items-center justify-center gap-2.5 text-center p-4">
                  <Sparkles className="w-5 h-5 text-cyan-400" />
                  <p className="text-xs text-slate-300 font-medium">Upload a video or photo to auto-remove background</p>
                  <button
                    type="button"
                    onClick={() => bgInputRef.current?.click()}
                    className="h-8 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors"
                  >
                    Select File
                  </button>
                </div>
              )}

              {bgMediaSrc && (
                <div className="space-y-4 pt-3 border-t border-white/[0.06]">
                  {/* Mode Buttons */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>Detection & Keying Mode</span>
                      {pickedColor && (
                        <div className="flex items-center gap-1.5 text-xs text-slate-300">
                          <span className="text-[10.5px] text-slate-400">Sampled</span>
                          <span
                            className="w-3 h-3 rounded-full border border-white/25 inline-block"
                            style={{ backgroundColor: pickedColor.hex }}
                          />
                          <span className="font-mono-tabular text-cyan-300 uppercase">{pickedColor.hex}</span>
                        </div>
                      )}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-8 gap-1">
                      {(
                        [
                          { id: 'auto', label: 'Auto Detect' },
                          { id: 'all', label: 'All Colors' },
                          { id: 'single', label: 'Single Color' },
                          { id: 'picked', label: pickedColor ? 'Sampled' : 'Eyedropper' },
                          { id: 'green', label: 'Green Screen' },
                          { id: 'blue', label: 'Blue Screen' },
                          { id: 'white', label: 'White Screen' },
                          { id: 'black', label: 'Black Screen' },
                        ] as const
                      ).map(({ id, label }) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => {
                            if (id === 'picked' && !pickedColor) {
                              setIsEyedropperActive(true);
                              return;
                            }
                            setBgMode(id);
                            if (bgMediaSrc && bgMediaType) {
                              handleProcessRemoveBg(bgMediaSrc, bgMediaType, id, bgTolerance, bgFeather, bgDespill, pickedColor);
                            }
                          }}
                          className={`h-7 px-2 rounded-md text-[11px] font-medium transition-colors flex items-center justify-center gap-1 ${
                            bgMode === id
                              ? 'bg-cyan-500/15 text-cyan-200'
                              : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.07] hover:text-white'
                          }`}
                        >
                          {id === 'picked' && pickedColor && (
                            <span
                              className="w-2 h-2 rounded-full inline-block"
                              style={{ backgroundColor: pickedColor.hex }}
                            />
                          )}
                          <span>{label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Tuning Sliders: Tolerance, Feather, Despill */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 bg-white/[0.025] p-3.5 rounded-lg">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Tolerance</span>
                        <span className="font-mono-tabular text-cyan-300">{bgTolerance}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={90}
                        value={bgTolerance}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setBgTolerance(val);
                          if (bgMediaSrc && bgMediaType) {
                            handleProcessRemoveBg(bgMediaSrc, bgMediaType, bgMode, val, bgFeather, bgDespill, pickedColor);
                          }
                        }}
                        style={
                          {
                            '--slider-pct': `${Math.max(0, Math.min(100, ((bgTolerance - 5) / (90 - 5)) * 100))}%`,
                            '--slider-color': accentColorHex,
                          } as React.CSSProperties
                        }
                        className="ae-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Edge Feather</span>
                        <span className="font-mono-tabular text-cyan-300">{bgFeather}px</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={10}
                        value={bgFeather}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setBgFeather(val);
                          if (bgMediaSrc && bgMediaType) {
                            handleProcessRemoveBg(bgMediaSrc, bgMediaType, bgMode, bgTolerance, val, bgDespill, pickedColor);
                          }
                        }}
                        style={
                          {
                            '--slider-pct': `${Math.max(0, Math.min(100, (bgFeather / 10) * 100))}%`,
                            '--slider-color': accentColorHex,
                          } as React.CSSProperties
                        }
                        className="ae-slider w-full"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] text-slate-300">
                        <span>Color Despill</span>
                        <span className="font-mono-tabular text-cyan-300">{bgDespill}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={bgDespill}
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          setBgDespill(val);
                          if (bgMediaSrc && bgMediaType) {
                            handleProcessRemoveBg(bgMediaSrc, bgMediaType, bgMode, bgTolerance, bgFeather, val, pickedColor);
                          }
                        }}
                        style={
                          {
                            '--slider-pct': `${Math.max(0, Math.min(100, bgDespill))}%`,
                            '--slider-color': accentColorHex,
                          } as React.CSSProperties
                        }
                        className="ae-slider w-full"
                      />
                    </div>
                  </div>

                  {/* Export Buttons */}
                  {bgMediaType === 'image' && bgProcessedSrc && (
                    <div className="flex items-center justify-end gap-2 pt-1">
                      <a
                        href={bgProcessedSrc}
                        download={`alteo_removed_bg_${Date.now()}.png`}
                        className="h-9 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-medium inline-flex items-center gap-1.5 transition-colors active:scale-95"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export Transparent PNG
                      </a>
                    </div>
                  )}

                  {bgMediaType === 'video' && (
                    <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-1">
                      <span className="text-[11px] text-slate-400">
                        Extract live keyed frames or full transparent video.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const canvas = bgCanvasRef.current;
                            if (canvas) {
                              try {
                                const dataUrl = canvas.toDataURL('image/png');
                                const a = document.createElement('a');
                                a.href = dataUrl;
                                a.download = `alteo_video_frame_${Date.now()}.png`;
                                a.click();
                              } catch {
                                // ignore security/empty canvas export error
                              }
                            }
                          }}
                          className="h-9 px-3.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.11] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-cyan-400" />
                          Export Frame PNG
                        </button>
                        <button
                          type="button"
                          disabled={isExportingVideo}
                          onClick={handleExportTransparentVideo}
                          className="h-9 px-4 rounded-lg bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-black text-xs font-medium inline-flex items-center gap-1.5 transition-colors active:scale-95"
                        >
                          <Download className="w-3.5 h-3.5" />
                          {isExportingVideo ? `Exporting (${videoExportProgress}%)` : 'Export Transparent WebM Video'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
