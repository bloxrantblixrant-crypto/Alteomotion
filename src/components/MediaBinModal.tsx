import React, { useMemo, useRef, useState } from 'react';
import {
  FileAudio,
  Film,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { MediaItem } from '../types/editor';
import { processImportedFile } from '../engine/mediaLoader';

interface MediaBinModalProps {
  isOpen: boolean;
  mode: 'browse' | 'replace';
  mediaItems: MediaItem[];
  accentColorHex: string;
  onClose: () => void;
  onImportMedia: (items: { item: MediaItem; blob: Blob }[]) => Promise<void> | void;
  onAddMediaToTimeline: (media: MediaItem | MediaItem[]) => void;
  onReplaceSelectedLayerMedia: (media: MediaItem) => void;
  onRelinkMedia: (mediaId: string, item: MediaItem, blob: Blob) => Promise<void> | void;
  onDeleteMedia: (mediaId: string) => void;
  onImportFfxFile?: (file: File) => Promise<void> | void;
}

const ACCEPTED_MEDIA_TYPES =
  '.ffx,*/*,video/*,image/*,audio/*,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.svg,.mp4,.mov,.m4v,.webm,.mkv,.avi,.3gp,.mts,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.caf,.aiff,.aif';

export const MediaBinModal: React.FC<MediaBinModalProps> = ({
  isOpen,
  mode,
  mediaItems,
  accentColorHex,
  onClose,
  onImportMedia,
  onAddMediaToTimeline,
  onReplaceSelectedLayerMedia,
  onRelinkMedia,
  onDeleteMedia,
  onImportFfxFile,
}) => {
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<'newest' | 'name' | 'kind'>('newest');
  const [previewItem, setPreviewItem] = useState<MediaItem | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [autoAddTimeline, setAutoAddTimeline] = useState(true);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const relinkInputRef = useRef<HTMLInputElement | null>(null);
  const relinkTargetIdRef = useRef<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = mediaItems.filter((m) => m.name.toLowerCase().includes(q));
    return [...list].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'kind') return a.kind.localeCompare(b.kind);
      return b.createdAt - a.createdAt;
    });
  }, [mediaItems, search, sortBy]);

  if (!isOpen) return null;

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    // Intercept any .ffx files immediately before media checks
    const ffxFiles = files.filter((f) => f.name.toLowerCase().endsWith('.ffx'));
    const regularFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.ffx'));

    for (const ffx of ffxFiles) {
      if (onImportFfxFile) {
        await onImportFfxFile(ffx);
      }
    }

    if (regularFiles.length === 0) return;

    setImporting(true);
    setImportError(null);
    try {
      const results = await Promise.allSettled(regularFiles.map((f) => processImportedFile(f)));
      const processed: { item: MediaItem; blob: Blob }[] = [];
      const failedNames: string[] = [];
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          processed.push(res.value);
        } else {
          failedNames.push(regularFiles[idx]?.name || 'file');
        }
      });

      if (processed.length > 0) {
        await onImportMedia(processed);
        setPreviewItem(processed[0].item);
        if (mode === 'browse' && autoAddTimeline) {
          onAddMediaToTimeline(processed.map((p) => p.item));
        }
      }
      if (failedNames.length > 0) {
        setImportError(`Could not import: ${failedNames.join(', ')}`);
      }
    } catch (err) {
      setImportError((err as Error)?.message || 'Failed to import selected media files.');
    } finally {
      setImporting(false);
    }
  };

  const handleRelinkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = relinkTargetIdRef.current;
    e.target.value = '';
    if (!file || !targetId) return;
    if (file.name.toLowerCase().endsWith('.ffx')) {
      if (onImportFfxFile) await onImportFfxFile(file);
      return;
    }
    setImporting(true);
    setImportError(null);
    try {
      const processed = await processImportedFile(file, targetId);
      await onRelinkMedia(targetId, processed.item, processed.blob);
    } catch (err) {
      setImportError((err as Error)?.message || 'Failed to relink media file.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Media Browser"
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length === 0) return;
        const ffxFiles = files.filter((f) => f.name.toLowerCase().endsWith('.ffx'));
        const regularFiles = files.filter((f) => !f.name.toLowerCase().endsWith('.ffx'));
        for (const ffx of ffxFiles) {
          if (onImportFfxFile) await onImportFfxFile(ffx);
        }
        if (regularFiles.length > 0) {
          const fakeEvent = { target: { files: regularFiles, value: '' } } as unknown as React.ChangeEvent<HTMLInputElement>;
          void handleFilesSelected(fakeEvent);
        }
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
    >
      <div className="w-full sm:max-w-3xl bg-[#0e1118] border border-white/[0.07] rounded-t-xl sm:rounded-xl flex flex-col max-h-[88vh] overflow-hidden shadow-2xl animate-modal-card">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-medium text-white">
              {mode === 'replace' ? 'Replace / Relink Layer Footage' : 'Media Bin & Importer'}
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Import video, transparent PNGs, images, or audio from Files &amp; Photos
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={ACCEPTED_MEDIA_TYPES}
              onChange={handleFilesSelected}
              className="hidden"
            />
            <input
              ref={relinkInputRef}
              type="file"
              accept={ACCEPTED_MEDIA_TYPES}
              onChange={handleRelinkFile}
              className="hidden"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              style={{ backgroundColor: accentColorHex }}
              className="h-8 px-3 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 disabled:opacity-60 hover:brightness-110 transition-all"
            >
              <Upload className="w-3.5 h-3.5" />
              {importing ? 'Processing...' : 'Import Files'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Media Bin"
              className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search, Sort & Auto-add Bar */}
        <div className="px-4 py-2.5 border-b border-white/[0.06] bg-[#0b0e14] flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search imported media..."
              aria-label="Search media"
              className="w-full h-8 pl-8 pr-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
            />
          </div>
          {mode === 'browse' && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 px-1.5 h-8 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoAddTimeline}
                onChange={(e) => setAutoAddTimeline(e.target.checked)}
                className="accent-cyan-400"
              />
              <span>Auto-add to timeline</span>
            </label>
          )}
          <select
            aria-label="Sort media"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'newest' | 'name' | 'kind')}
            className="h-8 px-2.5 rounded-lg bg-[#0e1118] border border-white/[0.07] text-xs text-white focus:outline-none"
          >
            <option value="newest">Newest</option>
            <option value="name">Name</option>
            <option value="kind">Media Type</option>
          </select>
        </div>

        {/* Body: Preview + Grid */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {importError && (
            <div className="px-3 py-2 rounded-lg bg-red-500/10 text-xs text-red-300 flex items-center justify-between gap-2">
              <span>{importError}</span>
              <button
                type="button"
                onClick={() => setImportError(null)}
                className="text-[11px] underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
          {/* Media Preview Stage before inserting */}
          {previewItem && (
            <div className="p-3 rounded-lg border border-white/[0.07] bg-white/[0.025] flex flex-col sm:flex-row items-center gap-3">
              <div className="w-full sm:w-48 h-28 bg-black rounded-md overflow-hidden flex items-center justify-center shrink-0">
                {previewItem.kind === 'video' ? (
                  <video
                    src={previewItem.url}
                    controls
                    playsInline
                    className="max-h-full max-w-full"
                  />
                ) : previewItem.kind === 'image' ? (
                  <img
                    src={previewItem.url}
                    alt={previewItem.name}
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <audio src={previewItem.url} controls className="w-full px-2" />
                )}
              </div>
              <div className="flex-1 min-w-0 space-y-1.5 text-xs">
                <p className="font-medium text-white truncate">{previewItem.name}</p>
                <p className="text-slate-400 font-mono-tabular text-[11px]">
                  {previewItem.kind.toUpperCase()} ·{' '}
                  {previewItem.width ? `${previewItem.width}×${previewItem.height}` : 'Audio'} ·{' '}
                  {previewItem.duration ? `${previewItem.duration.toFixed(1)}s` : 'Still'}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      if (mode === 'replace') onReplaceSelectedLayerMedia(previewItem);
                      else onAddMediaToTimeline(previewItem);
                      onClose();
                    }}
                    style={{ backgroundColor: accentColorHex }}
                    className="h-8 px-3 rounded-md text-xs font-medium text-black inline-flex items-center gap-1 hover:brightness-110 transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {mode === 'replace' ? 'Replace Layer Footage' : 'Add to Timeline'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {filtered.length === 0 ? (
            <div className="border border-dashed border-white/[0.08] bg-white/[0.015] rounded-lg p-8 text-center space-y-2">
              <Film className="w-6 h-6 text-slate-500 mx-auto" />
              <p className="text-xs text-slate-300 font-medium">No media files in bin</p>
              <p className="text-[11px] text-slate-500">
                Tap Import Files to select video, PNG/image, or audio files from your device.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {filtered.map((item) => (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('application/x-alteo-media-id', item.id);
                  }}
                  className="rounded-lg border border-white/[0.06] bg-white/[0.02] hover:border-white/[0.15] transition-colors overflow-hidden flex flex-col"
                >
                  <button
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    className="h-24 w-full bg-black flex items-center justify-center relative overflow-hidden"
                  >
                    {item.thumbnailUrl ? (
                      <img
                        src={item.thumbnailUrl}
                        alt={item.name}
                        className="w-full h-full object-contain"
                      />
                    ) : item.kind === 'audio' ? (
                      <FileAudio className="w-7 h-7 text-emerald-400" />
                    ) : (
                      <ImageIcon className="w-7 h-7 text-slate-500" />
                    )}
                    <span className="absolute top-1.5 left-2 text-[9.5px] font-mono-tabular text-slate-300 uppercase drop-shadow-[0_1px_3px_rgba(0,0,0,0.9)]">
                      {item.kind}
                    </span>
                  </button>
                  <div className="p-2.5 space-y-2">
                    <p className="text-[11px] font-medium text-white truncate">{item.name}</p>
                    <div className="flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (mode === 'replace') onReplaceSelectedLayerMedia(item);
                          else onAddMediaToTimeline(item);
                          onClose();
                        }}
                        className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[10.5px] font-medium text-white transition-colors"
                      >
                        {mode === 'replace' ? 'Replace' : '+ Timeline'}
                      </button>
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            relinkTargetIdRef.current = item.id;
                            relinkInputRef.current?.click();
                          }}
                          title="Relink media file"
                          aria-label={`Relink ${item.name}`}
                          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-white/[0.08] text-slate-400 hover:text-white transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMedia(item.id)}
                          aria-label={`Remove ${item.name}`}
                          className="h-7 w-7 flex items-center justify-center rounded-md hover:bg-red-500/20 text-red-400 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
