import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Download, Film, Share2, Sparkles, X, Zap } from 'lucide-react';
import type {
  Composition,
  ExportBitrate,
  ExportEngineMode,
  ExportFormat,
  FPSOption,
  MediaItem,
  TopazEnhancementOptions,
} from '../types/editor';
import { FPS_OPTIONS } from '../engine/projectStore';
import {
  buildShareableVideoFile,
  detectExportPlatform,
  detectSupportedExportMime,
  exportCompositionVideo,
  fetchCloudCpuCapabilities,
  type CloudCpuCapabilities,
  type ExportResult,
} from '../engine/exporter';
import { computeTopazTargetDimensions, DEFAULT_TOPAZ_OPTIONS } from '../engine/cloudExportPlan';
import { formatExportDuration } from '../engine/exportHelpers';
import { canSeekMediaElement, isAbortError, normalizeError } from '../engine/stateGuards';

interface ExportModalProps {
  isOpen: boolean;
  projectName: string;
  composition: Composition;
  mediaMap: Map<string, MediaItem>;
  accentColorHex: string;
  onBeforeExport?: () => Promise<void> | void;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  isOpen,
  projectName,
  composition,
  mediaMap,
  accentColorHex,
  onBeforeExport,
  onClose,
}) => {
  const [resScale, setResScale] = useState<'720p' | '1080p' | 'source'>('source');
  const [fps, setFps] = useState<FPSOption>(composition.fps);
  const [format, setFormat] = useState<ExportFormat>('mp4');
  const [bitrate, setBitrate] = useState<ExportBitrate>('high');
  const [engineMode, setEngineMode] = useState<ExportEngineMode>('cloud-cpu');
  const [topaz, setTopaz] = useState<TopazEnhancementOptions>({ ...DEFAULT_TOPAZ_OPTIONS });
  const [cloudCaps, setCloudCaps] = useState<CloudCpuCapabilities | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<ExportResult | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void fetchCloudCpuCapabilities().then((caps) => {
      if (!active) return;
      setCloudCaps(caps);
      if (!caps.cloudCpu) {
        setEngineMode('browser');
      }
    });
    return () => {
      active = false;
    };
  }, [isOpen]);

  const hasActiveAudio = useMemo(
    () =>
      composition.layers.some(
        (l) =>
          (l.type === 'audio' || l.type === 'video') &&
          l.visible &&
          !l.audio.muted &&
          l.mediaId &&
          mediaMap.has(l.mediaId) &&
          !mediaMap.get(l.mediaId)?.missing
      ),
    [composition.layers, mediaMap]
  );

  const platform = useMemo(() => detectExportPlatform(), []);
  const supportInfo = useMemo(
    () => detectSupportedExportMime(format, hasActiveAudio),
    [format, hasActiveAudio]
  );

  const shareableFile = useMemo(() => {
    if (!result) return null;
    return buildShareableVideoFile(
      result.blob,
      projectName,
      result.extension,
      result.mimeType
    );
  }, [projectName, result]);

  const canUseWebShareFiles = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
    if (!shareableFile) return true;
    return typeof navigator.canShare !== 'function' || navigator.canShare({ files: [shareableFile] });
  }, [shareableFile]);

  if (!isOpen) return null;

  const computeBaseDims = () => {
    if (resScale === 'source') {
      return { width: composition.width, height: composition.height };
    }
    const targetLong = resScale === '1080p' ? 1920 : 1280;
    const scale = targetLong / Math.max(composition.width, composition.height);
    return {
      width: Math.max(2, Math.round((composition.width * scale) / 2) * 2),
      height: Math.max(2, Math.round((composition.height * scale) / 2) * 2),
    };
  };

  const baseDims = computeBaseDims();
  const dims = computeTopazTargetDimensions(
    baseDims.width,
    baseDims.height,
    Boolean(topaz.enabled && topaz.upscale4k)
  );
  const cloudAvailable = cloudCaps ? cloudCaps.cloudCpu : true;
  const usingCloudCpu = engineMode === 'cloud-cpu' && cloudAvailable;

  const toggleTopazEnabled = () => {
    if (isExporting) return;
    setTopaz((prev) => {
      const nextEnabled = !prev.enabled;
      if (nextEnabled && cloudAvailable) {
        setEngineMode('cloud-cpu');
      }
      return { ...prev, enabled: nextEnabled };
    });
  };

  const toggleTopazOption = (key: 'cartoon' | 'upscale4k' | 'turbo') => {
    if (isExporting) return;
    setTopaz((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleStartExport = async () => {
    setErrorMsg(null);
    setSaveNotice(null);
    setResult(null);
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    setDownloadUrl(null);
    setIsExporting(true);
    setProgress(0);
    setStatusText(
      usingCloudCpu
        ? 'Connecting to Google Cloud CPU renderer...'
        : 'Saving project & preparing renderer...'
    );

    const ac = new AbortController();
    abortRef.current = ac;

    try {
      await onBeforeExport?.();
      const res = await exportCompositionVideo(composition, mediaMap, {
        width: baseDims.width,
        height: baseDims.height,
        fps,
        format,
        bitrate,
        engineMode: usingCloudCpu ? 'cloud-cpu' : 'browser',
        topaz,
        signal: ac.signal,
        onProgress: (p, txt) => {
          setProgress(p);
          setStatusText(txt);
        },
      });
      const url = URL.createObjectURL(res.blob);
      setResult(res);
      setDownloadUrl(url);
      setProgress(1);
      setStatusText(
        res.elapsedMs !== undefined
          ? formatExportDuration(res.elapsedMs, composition.duration)
          : 'Render complete'
      );
    } catch (err) {
      if (!isAbortError(err)) {
        setErrorMsg(normalizeError(err, 'Export failed in this browser.').message);
      } else {
        setStatusText('Export cancelled');
      }
    } finally {
      setIsExporting(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const triggerDirectDownload = async () => {
    if (!result || !downloadUrl) return;
    const safeBase =
      projectName.replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'alteo_ae_export';
    const safeFileName = `${safeBase}.${result.extension}`;

    // Use native File System Save Picker on desktop when supported for clean MP4/WebM save
    const win = window as unknown as {
      showSaveFilePicker?: (opts: unknown) => Promise<{
        createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
      }>;
    };
    if (platform === 'desktop' && typeof win.showSaveFilePicker === 'function') {
      try {
        const handle = await win.showSaveFilePicker({
          suggestedName: safeFileName,
          types: [
            {
              description: 'Video',
              accept: {
                [result.mimeType || 'video/mp4']: [`.${result.extension}`],
              },
            },
          ],
        });
        const writable = await handle.createWritable();
        await writable.write(result.blob);
        await writable.close();
        setSaveNotice('Video saved directly.');
        return;
      } catch (err) {
        if (isAbortError(err)) return;
      }
    }

    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = safeFileName;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setSaveNotice(
      platform === 'ios'
        ? 'Downloaded to Files app. Open Files and tap Share -> Save Video to add to Photos.'
        : platform === 'android'
          ? 'Video saved to Downloads / Gallery.'
          : 'Video download started.'
    );
  };

  const handleShareSheetSave = () => {
    if (!result || !shareableFile) return;

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      // Pass ONLY { files: [mp4File] } synchronously inside click gesture so iOS treats it as a native Video -> "Save Video"
      const shareData: ShareData = { files: [shareableFile] };
      const canShare =
        typeof navigator.canShare !== 'function' || navigator.canShare(shareData);
      if (canShare) {
        navigator
          .share(shareData)
          .then(() => {
            setSaveNotice(
              platform === 'ios'
                ? 'Opened iPhone Share menu — tap "Save Video" to save straight to Photos.'
                : 'Share menu opened.'
            );
          })
          .catch((err: unknown) => {
            if (isAbortError(err)) return;
            if (platform === 'ios') {
              setSaveNotice(
                'Share menu is restricted inside embedded preview frames. Open the Shared App URL directly in Safari, or tap Download Video below -> open in Files -> Save Video.'
              );
            } else {
              void triggerDirectDownload();
            }
          });
        return;
      }
    }

    void triggerDirectDownload();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Export Composition"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
    >
      <div className="w-full sm:max-w-md bg-[#0e1118] border border-white/[0.07] rounded-t-xl sm:rounded-xl p-5 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl animate-modal-card">
        <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
          <div className="flex items-center gap-2">
            <Film className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-medium text-white">Render &amp; Export Composition</h2>
          </div>
          <button
            type="button"
            disabled={isExporting}
            onClick={onClose}
            aria-label="Close Export Modal"
            className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white disabled:opacity-40 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Render Acceleration Engine */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Render Engine</span>
            <span className="text-cyan-300/90">
              {usingCloudCpu ? 'Google Data Center CPU · Never pauses' : 'Background-safe Worker'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <button
              type="button"
              disabled={isExporting || !cloudAvailable}
              data-testid="engine-cloud-cpu"
              onClick={() => setEngineMode('cloud-cpu')}
              className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                usingCloudCpu
                  ? 'bg-cyan-500/15 border-cyan-400/60 text-white'
                  : 'bg-[#0b0e14] border-white/[0.07] text-slate-400 hover:text-white'
              } disabled:opacity-45`}
            >
              <div className="flex items-center gap-1.5 font-medium">
                <Cpu className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                <span>Google Cloud CPU</span>
              </div>
              <div className="text-[10.5px] text-slate-400 mt-0.5 font-mono-tabular">
                {cloudCaps?.cores ? `${cloudCaps.cores} vCPU · Data Center` : 'Data Center CPU'}
              </div>
            </button>
            <button
              type="button"
              disabled={isExporting}
              data-testid="engine-browser-local"
              onClick={() => {
                setEngineMode('browser');
                setTopaz((prev) => ({ ...prev, enabled: false }));
              }}
              className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                !usingCloudCpu
                  ? 'bg-cyan-500/15 border-cyan-400/60 text-white'
                  : 'bg-[#0b0e14] border-white/[0.07] text-slate-400 hover:text-white'
              } disabled:opacity-45`}
            >
              <div className="font-medium">Browser Local</div>
              <div className="text-[10.5px] text-slate-400 mt-0.5">
                On-device Worker
              </div>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Resolution</label>
            <select
              disabled={isExporting}
              value={resScale}
              onChange={(e) => setResScale(e.target.value as '720p' | '1080p' | 'source')}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-white focus:outline-none focus:border-cyan-400/60"
            >
              <option value="source">
                Source ({composition.width}×{composition.height})
              </option>
              <option value="1080p">1080p Scaled</option>
              <option value="720p">720p Fast</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Frame Rate</label>
            <select
              disabled={isExporting}
              value={fps}
              onChange={(e) => setFps(Number(e.target.value) as FPSOption)}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
            >
              {FPS_OPTIONS.map((f) => (
                <option key={f} value={f}>
                  {f} FPS
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Container Format</label>
            <select
              disabled={isExporting}
              value={format}
              onChange={(e) => setFormat(e.target.value as ExportFormat)}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-white focus:outline-none focus:border-cyan-400/60"
            >
              <option value="mp4">MP4 (H.264)</option>
              <option value="mov">MOV (QuickTime)</option>
              <option value="webm">WebM (VP9/VP8)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Bitrate Quality</label>
            <select
              disabled={isExporting}
              value={bitrate}
              onChange={(e) => setBitrate(e.target.value as ExportBitrate)}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-white focus:outline-none focus:border-cyan-400/60"
            >
              <option value="low">Low (2.5 Mbps)</option>
              <option value="medium">Medium (6 Mbps)</option>
              <option value="high">High (12 Mbps)</option>
              <option value="master">Master (24 Mbps)</option>
            </select>
          </div>
        </div>

        {/* AI Enhancement (Topaz) powered by Google Cloud CPU */}
        <div className="rounded-lg border border-white/[0.08] bg-[#0b0e14] p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-medium text-white">
                <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>AI Enhancement (Topaz)</span>
              </div>
              <p className="text-[10.5px] text-slate-400 mt-0.5">
                {topaz.enabled && !topaz.cartoon && !topaz.upscale4k
                  ? `Proteus clarity, denoise & contrast on Google Cloud CPU (${cloudCaps?.cores ? `${cloudCaps.cores} cores` : 'multi-core'})`
                  : `Processed on Google Cloud CPU (${cloudCaps?.cores ? `${cloudCaps.cores} cores` : 'multi-core'})`}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={topaz.enabled}
              aria-label="AI Enhancement (Topaz)"
              data-testid="topaz-ai-toggle"
              disabled={isExporting || !cloudAvailable}
              onClick={toggleTopazEnabled}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
                topaz.enabled
                  ? 'bg-amber-400 border-amber-300'
                  : 'bg-white/[0.08] border-white/[0.12]'
              } disabled:opacity-45`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-black transition-transform ${
                  topaz.enabled ? 'translate-x-6' : 'translate-x-1 bg-slate-300'
                }`}
              />
            </button>
          </div>

          {topaz.enabled && (
            <div
              data-testid="topaz-options-panel"
              className="pt-2 border-t border-white/[0.06] space-y-1.5"
            >
              <button
                type="button"
                role="checkbox"
                aria-checked={topaz.cartoon}
                data-testid="topaz-cartoon-toggle"
                disabled={isExporting}
                onClick={() => toggleTopazOption('cartoon')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md border text-left text-xs transition-colors ${
                  topaz.cartoon
                    ? 'bg-amber-400/12 border-amber-400/50 text-white'
                    : 'bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <div>
                  <div className="font-medium">Cartoon Enhancement</div>
                  <div className="text-[10.5px] text-slate-400">
                    Cel denoising, crisp line edges &amp; vivid contrast
                  </div>
                </div>
                <span
                  className={`h-4 w-4 rounded border flex items-center justify-center text-[10px] ${
                    topaz.cartoon
                      ? 'bg-amber-400 border-amber-300 text-black font-bold'
                      : 'border-white/25 text-transparent'
                  }`}
                >
                  ✓
                </span>
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={topaz.upscale4k}
                data-testid="topaz-4k-toggle"
                disabled={isExporting}
                onClick={() => toggleTopazOption('upscale4k')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md border text-left text-xs transition-colors ${
                  topaz.upscale4k
                    ? 'bg-amber-400/12 border-amber-400/50 text-white'
                    : 'bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <div>
                  <div className="font-medium">Make it 4K</div>
                  <div className="text-[10.5px] text-slate-400">
                    UHD 3840px upscale &amp; detail sharpen on Google Cloud CPU
                  </div>
                </div>
                <span
                  className={`h-4 w-4 rounded border flex items-center justify-center text-[10px] ${
                    topaz.upscale4k
                      ? 'bg-amber-400 border-amber-300 text-black font-bold'
                      : 'border-white/25 text-transparent'
                  }`}
                >
                  ✓
                </span>
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={topaz.turbo}
                data-testid="topaz-turbo-toggle"
                disabled={isExporting}
                onClick={() => toggleTopazOption('turbo')}
                className={`w-full flex items-center justify-between px-2.5 py-2 rounded-md border text-left text-xs transition-colors ${
                  topaz.turbo
                    ? 'bg-amber-400/12 border-amber-400/50 text-white'
                    : 'bg-white/[0.02] border-white/[0.06] text-slate-300 hover:bg-white/[0.05]'
                }`}
              >
                <div>
                  <div className="flex items-center gap-1 font-medium">
                    <Zap className="w-3 h-3 text-amber-300" />
                    <span>Turbo</span>
                  </div>
                  <div className="text-[10.5px] text-slate-400">
                    High-speed multi-core Google Cloud CPU preset
                  </div>
                </div>
                <span
                  className={`h-4 w-4 rounded border flex items-center justify-center text-[10px] ${
                    topaz.turbo
                      ? 'bg-amber-400 border-amber-300 text-black font-bold'
                      : 'border-white/25 text-transparent'
                  }`}
                >
                  ✓
                </span>
              </button>
            </div>
          )}
        </div>

        <div
          data-testid="export-output-summary"
          className="px-3 py-2.5 rounded-lg bg-white/[0.025] text-[11px] text-slate-300 space-y-1 font-mono-tabular"
        >
          <div>
            Output: {dims.width}×{dims.height} · {fps} FPS · {composition.duration}s
            {topaz.enabled && topaz.upscale4k ? ' · 4K UHD' : ''}
          </div>
          <div className="text-[10.5px] font-sans text-slate-400">
            {usingCloudCpu
              ? topaz.enabled
                ? `Pipeline: Google Cloud CPU · Topaz AI (${[
                    topaz.cartoon ? 'Cartoon Cel + Line Crisp' : null,
                    topaz.upscale4k ? '4K UHD Upscale' : null,
                    !topaz.cartoon && !topaz.upscale4k ? 'Clarity + Denoise' : null,
                    topaz.turbo ? 'Turbo' : null,
                  ]
                    .filter(Boolean)
                    .join(' + ')})`
                : 'Pipeline: Google Cloud CPU (fast async render)'
              : 'Pipeline: Browser Local Worker'}
          </div>
          {!usingCloudCpu && supportInfo.usedFallbackFormat && (
            <div className="text-amber-300 font-sans">
              Note: This browser lacks native {format.toUpperCase()} MediaRecorder encoding and will export using WebM fallback ({supportInfo.mimeType || 'video/webm'}).
            </div>
          )}
        </div>

        {(isExporting || progress > 0) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-300">{statusText}</span>
              <span className="font-mono-tabular text-white">
                {Math.round(progress * 100)}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
              <div
                style={{
                  width: `${Math.round(progress * 100)}%`,
                  backgroundColor: accentColorHex,
                }}
                className="h-full transition-all duration-150"
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <p className="text-xs text-red-300 bg-red-500/10 rounded-lg px-3 py-2">
            {errorMsg}
          </p>
        )}

        {result && downloadUrl && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-emerald-300">
                Video ready ({(result.blob.size / (1024 * 1024)).toFixed(2)} MB · .{result.extension}
                {result.processedBy === 'cloud-cpu'
                  ? topaz.enabled
                    ? ` · Google Cloud CPU (${[
                        topaz.cartoon ? 'Cartoon AI' : null,
                        topaz.upscale4k ? '4K' : null,
                        !topaz.cartoon && !topaz.upscale4k ? 'Topaz AI' : null,
                        topaz.turbo ? 'Turbo' : null,
                      ]
                        .filter(Boolean)
                        .join(' + ')})`
                    : ' · Google Cloud CPU'
                  : ''})
              </p>
              <span className="text-[10.5px] font-mono-tabular text-emerald-200/80 uppercase">
                {platform === 'ios' ? 'iPhone / iPad' : platform === 'android' ? 'Android' : 'Desktop'}
              </span>
            </div>

            <video
              src={downloadUrl}
              controls
              playsInline
              preload="auto"
              loop
              muted={false}
              onLoadedMetadata={(e) => {
                const el = e.currentTarget;
                if (canSeekMediaElement(el.readyState, el.duration) && el.currentTime === 0) {
                  try {
                    el.currentTime = Math.min(0.01, Math.max(0.001, (el.duration || 0.1) * 0.1));
                  } catch {
                    // ignore unseekable preview metadata
                  }
                }
              }}
              data-testid="export-preview-video"
              className="w-full max-h-52 rounded-lg bg-black border border-white/[0.06] object-contain"
            />

            {platform === 'ios' ? (
              <div className="space-y-1.5">
                <button
                  type="button"
                  data-testid="export-save-button"
                  onClick={handleShareSheetSave}
                  className="w-full h-9 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Share2 className="w-4 h-4" />
                  Save Video to Photos
                </button>
                <p className="text-[10.5px] text-emerald-200/80 leading-snug">
                  Tap Save Video to Photos, then pick &ldquo;Save Video&rdquo; in the iPhone Share Menu.
                </p>
                <button
                  type="button"
                  onClick={() => void triggerDirectDownload()}
                  className="w-full h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[11px] font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download .{result.extension} Video to Files
                </button>
              </div>
            ) : platform === 'android' ? (
              <div className="space-y-1.5">
                <button
                  type="button"
                  data-testid="export-save-button"
                  onClick={() => void triggerDirectDownload()}
                  className="w-full h-9 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Save Video to Gallery / Downloads
                </button>
                {canUseWebShareFiles && (
                  <button
                    type="button"
                    onClick={handleShareSheetSave}
                    className="w-full h-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-[11px] font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Share Video
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="export-save-button"
                  onClick={() => void triggerDirectDownload()}
                  className="flex-1 h-9 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-black text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Save Video (.{result.extension})
                </button>
                {canUseWebShareFiles && (
                  <button
                    type="button"
                    onClick={handleShareSheetSave}
                    className="h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-4 h-4" />
                    Share
                  </button>
                )}
              </div>
            )}

            {saveNotice && (
              <p className="text-[11px] text-emerald-200 bg-emerald-500/15 rounded-md px-2.5 py-1.5">
                {saveNotice}
              </p>
            )}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {isExporting ? (
            <button
              type="button"
              onClick={handleCancel}
              className="h-9 px-4 rounded-lg bg-red-500/15 text-xs font-medium text-red-200 hover:bg-red-500/25 transition-colors"
            >
              Cancel Render
            </button>
          ) : (
            <button
              type="button"
              data-testid="start-export-button"
              onClick={handleStartExport}
              style={{ backgroundColor: accentColorHex }}
              className="h-9 px-5 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 hover:brightness-110 transition-all active:scale-95"
            >
              <Download className="w-4 h-4" />
              Start Export
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
