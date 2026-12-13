import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sendEmailVerification, type User } from 'firebase/auth';
import {
  Check,
  Download,
  Film,
  Heart,
  Image as ImageIcon,
  Layers,
  Library,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { Composition, EffectInstance, Layer } from '../types/editor';
import {
  extractPresetFromLayer,
  exportPresetAsBinaryFfx,
  parseFfxFile,
  type AlteoFfxPreset,
} from '../engine/ffxPreset';
import { processImportedFile } from '../engine/mediaLoader';
import {
  CURATED_STARTER_LIBRARY_ITEMS,
  deleteLibraryItem,
  extractLayerEffectsForLibrary,
  formatFileSize,
  publishLibraryItem,
  recordLibraryDownload,
  resolveLibraryItemFile,
  subscribePublicLibraryItems,
  toggleLibraryLike,
  type LibraryItemKind,
  type LibraryItemRecord,
} from '../engine/library';
import type { UserPublicProfile } from '../engine/profile';

interface LibraryModalProps {
  isOpen: boolean;
  user: User | null;
  userProfile?: UserPublicProfile | null;
  composition: Composition;
  selectedLayer: Layer | null;
  customFfxPresets: AlteoFfxPreset[];
  accentColorHex: string;
  onClose: () => void;
  onAddMediaFileToTimeline: (file: File, options?: { chromaKeyHex?: string }) => Promise<void>;
  onApplyEffectsToSelectedLayer: (effects: EffectInstance[], label: string) => void;
  onApplyFfxPresetToSelectedLayer: (preset: AlteoFfxPreset) => void;
  onImportFfxPreset: (preset: AlteoFfxPreset) => Promise<void> | void;
}

type CategoryFilter = 'all' | 'image' | 'effects' | 'ffx' | 'video' | 'greenscreen' | 'sound';

const FILTER_TABS: Array<{ id: CategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'image', label: 'Assets & Images' },
  { id: 'effects', label: 'Video Effects' },
  { id: 'ffx', label: 'FFX Presets' },
  { id: 'video', label: 'Videos' },
  { id: 'greenscreen', label: 'Green Screens' },
  { id: 'sound', label: 'Sounds' },
];

const SHARE_KIND_OPTIONS: Array<{ id: LibraryItemKind; label: string }> = [
  { id: 'image', label: 'Asset / Image' },
  { id: 'effects', label: 'Effects from Video' },
  { id: 'ffx', label: 'FFX Preset' },
  { id: 'video', label: 'Video Clip' },
  { id: 'greenscreen', label: 'Green Screen' },
  { id: 'sound', label: 'Sound / SFX' },
];

function kindLabel(kind: LibraryItemKind): string {
  switch (kind) {
    case 'asset':
    case 'image':
      return 'Asset / Image';
    case 'effects':
      return 'Video Effects';
    case 'ffx':
      return 'FFX Preset';
    case 'video':
      return 'Video Clip';
    case 'greenscreen':
      return 'Green Screen';
    case 'sound':
      return 'Sound / SFX';
  }
}

export const LibraryModal: React.FC<LibraryModalProps> = ({
  isOpen,
  user,
  userProfile,
  composition,
  selectedLayer,
  customFfxPresets,
  accentColorHex,
  onClose,
  onAddMediaFileToTimeline,
  onApplyEffectsToSelectedLayer,
  onApplyFfxPresetToSelectedLayer,
  onImportFfxPreset,
}) => {
  const [viewTab, setViewTab] = useState<'browse' | 'upload'>('browse');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [scope, setScope] = useState<'community' | 'mine'>('community');
  const [search, setSearch] = useState('');
  const [remoteItems, setRemoteItems] = useState<LibraryItemRecord[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(true);
  const [likedMap, setLikedMap] = useState<Record<string, boolean>>({});
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Inline sound preview player
  const [playingSoundId, setPlayingSoundId] = useState<string | null>(null);
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const audioObjectUrlRef = useRef<string | null>(null);

  // Share / Upload form state
  const [shareKind, setShareKind] = useState<LibraryItemKind>('image');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [chromaKeyHex, setChromaKeyHex] = useState('#00ff00');
  const [sourceLayerId, setSourceLayerId] = useState<string>(
    selectedLayer?.id || composition.layers[0]?.id || ''
  );
  const [selectedFfxId, setSelectedFfxId] = useState<string>('from_layer');
  const [uploadedFfxPreset, setUploadedFfxPreset] = useState<AlteoFfxPreset | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState<string | null>(null);
  const [verifyingRefresh, setVerifyingRefresh] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ffxFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setLoadingRemote(true);
    const unsub = subscribePublicLibraryItems(
      (items) => {
        setRemoteItems(items);
        setLoadingRemote(false);
      },
      (err) => {
        setLoadingRemote(false);
        const rawMsg = err instanceof Error ? err.message : '';
        if (rawMsg && !rawMsg.startsWith('{')) {
          setErrorMessage(rawMsg);
        } else {
          setStatusMessage('Offline or restricted Community Library sync — showing starter packs.');
        }
      }
    );
    return () => {
      unsub();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      if (audioPreviewRef.current) {
        audioPreviewRef.current.pause();
        audioPreviewRef.current = null;
      }
      if (audioObjectUrlRef.current) {
        URL.revokeObjectURL(audioObjectUrlRef.current);
        audioObjectUrlRef.current = null;
      }
      setPlayingSoundId(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (selectedLayer?.id) {
      setSourceLayerId(selectedLayer.id);
    }
  }, [selectedLayer?.id]);

  const allItems = useMemo(() => {
    const merged = [...remoteItems, ...CURATED_STARTER_LIBRARY_ITEMS];
    const q = search.trim().toLowerCase();
    return merged.filter((item) => {
      if (scope === 'mine' && (!user || item.ownerId !== user.uid)) return false;
      if (category !== 'all') {
        if (category === 'image') {
          if (item.kind !== 'image' && item.kind !== 'asset') return false;
        } else if (item.kind !== category) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.authorName.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [remoteItems, search, scope, user, category]);

  const layersWithEffects = useMemo(
    () => composition.layers.filter((l) => l.effects.length > 0),
    [composition.layers]
  );

  const activeSourceLayer = useMemo(
    () =>
      composition.layers.find((l) => l.id === sourceLayerId) ||
      selectedLayer ||
      composition.layers[0] ||
      null,
    [composition.layers, sourceLayerId, selectedLayer]
  );

  if (!isOpen) return null;

  const stopAudioPreview = () => {
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
    }
    if (audioObjectUrlRef.current) {
      URL.revokeObjectURL(audioObjectUrlRef.current);
      audioObjectUrlRef.current = null;
    }
    setPlayingSoundId(null);
  };

  const handleToggleSoundPreview = async (item: LibraryItemRecord) => {
    if (playingSoundId === item.id) {
      stopAudioPreview();
      return;
    }
    stopAudioPreview();
    setBusyItemId(item.id);
    setErrorMessage(null);
    try {
      const file = await resolveLibraryItemFile(item);
      const url = URL.createObjectURL(file);
      audioObjectUrlRef.current = url;
      const audio = new Audio(url);
      audioPreviewRef.current = audio;
      audio.onended = () => {
        setPlayingSoundId(null);
      };
      await audio.play();
      setPlayingSoundId(item.id);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to preview audio clip.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleUseItemInEdit = async (item: LibraryItemRecord) => {
    setBusyItemId(item.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      if (item.kind === 'effects' && item.effectsPayload) {
        onApplyEffectsToSelectedLayer(item.effectsPayload, item.title);
        void recordLibraryDownload(item).catch(() => {});
        setStatusMessage(`Applied "${item.title}" effects to ${selectedLayer?.name || 'selected layer'}.`);
      } else if (item.kind === 'ffx' && item.ffxPresetPayload) {
        await onImportFfxPreset(item.ffxPresetPayload);
        onApplyFfxPresetToSelectedLayer(item.ffxPresetPayload);
        void recordLibraryDownload(item).catch(() => {});
        setStatusMessage(`Applied FFX "${item.title}" to ${selectedLayer?.name || 'selected layer'}.`);
      } else {
        const file = await resolveLibraryItemFile(item);
        await onAddMediaFileToTimeline(file, {
          chromaKeyHex: item.kind === 'greenscreen' ? item.chromaKeyHex || '#00ff00' : undefined,
        });
        void recordLibraryDownload(item).catch(() => {});
        setStatusMessage(`Added "${item.title}" to your Timeline & Project Bin.`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to load item from Library.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleDownloadItem = async (item: LibraryItemRecord) => {
    setBusyItemId(item.id);
    setErrorMessage(null);
    try {
      let blob: Blob;
      let filename: string;
      const safeName = item.title.replace(/[^a-zA-Z0-9._-]+/g, '_') || 'alteo_asset';
      if (item.kind === 'ffx' && item.ffxPresetPayload) {
        const bin = exportPresetAsBinaryFfx(item.ffxPresetPayload);
        const copy = new Uint8Array(bin.byteLength);
        copy.set(bin);
        blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
        filename = `${safeName}.ffx`;
      } else if (item.kind === 'effects' && item.effectsPayload) {
        blob = new Blob([JSON.stringify(item.effectsPayload, null, 2)], {
          type: 'application/json',
        });
        filename = `${safeName}.effects.json`;
      } else {
        const file = await resolveLibraryItemFile(item);
        blob = file;
        filename = file.name;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      void recordLibraryDownload(item).catch(() => {});
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to download item.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleLike = async (item: LibraryItemRecord) => {
    if (item.isSeed || !user) {
      setLikedMap((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
      return;
    }
    const currentlyLiked = Boolean(likedMap[item.id]);
    setLikedMap((prev) => ({ ...prev, [item.id]: !currentlyLiked }));
    try {
      await toggleLibraryLike(item.id, user.uid, currentlyLiked);
    } catch {
      setLikedMap((prev) => ({ ...prev, [item.id]: currentlyLiked }));
    }
  };

  const handleDelete = async (item: LibraryItemRecord) => {
    setBusyItemId(item.id);
    setErrorMessage(null);
    try {
      await deleteLibraryItem(item);
      setStatusMessage(`Removed "${item.title}" from the Community Library.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to delete item.');
    } finally {
      setBusyItemId(null);
    }
  };

  const handleSelectUploadFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    e.target.value = '';
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.ffx')) {
      setShareKind('ffx');
      void handleSelectFfxFile({ target: { files: [file], value: '' } } as any);
      return;
    }
    setUploadFile(file);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 80));
    }
  };

  const handleSelectFfxFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMessage(null);
    try {
      const parsed = await parseFfxFile(file);
      setUploadedFfxPreset(parsed);
      setSelectedFfxId('uploaded_file');
      if (!title.trim()) setTitle(parsed.name.slice(0, 80));
      if (!description.trim()) setDescription(parsed.description.slice(0, 400));
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Invalid .ffx preset file.');
    }
  };

  const handlePublishSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage(null);
    setStatusMessage(null);

    if (!user) {
      setErrorMessage('Sign in with your account to publish assets to the Community Library.');
      return;
    }

    if (!title.trim()) {
      setErrorMessage('Please enter a title for your Library share.');
      return;
    }

    setUploading(true);
    setUploadProgressText('Validating...');
    try {
      const resolvedAuthorName =
        userProfile?.displayName ||
        user.displayName ||
        user.email?.split('@')[0] ||
        'Creator';

      if (shareKind === 'effects') {
        if (!activeSourceLayer || activeSourceLayer.effects.length === 0) {
          throw new Error('Select a layer with at least one effect to share effects from your video.');
        }
        const effectsPayload = extractLayerEffectsForLibrary(activeSourceLayer);
        await publishLibraryItem({
          user,
          authorName: resolvedAuthorName,
          kind: 'effects',
          title,
          description: description || `Effect stack from ${activeSourceLayer.name}`,
          tags: tagsText || 'effects',
          effectsPayload,
          onProgress: setUploadProgressText,
        });
      } else if (shareKind === 'ffx') {
        let presetToShare: AlteoFfxPreset | null = null;
        if (selectedFfxId === 'uploaded_file' && uploadedFfxPreset) {
          presetToShare = uploadedFfxPreset;
        } else if (selectedFfxId === 'from_layer') {
          if (!activeSourceLayer) {
            throw new Error('Select a layer or upload a .ffx file to share an FFX preset.');
          }
          presetToShare = extractPresetFromLayer(
            activeSourceLayer,
            title.trim(),
            activeSourceLayer.inPoint
          );
        } else {
          presetToShare = customFfxPresets.find((p) => p.id === selectedFfxId) || null;
        }
        if (!presetToShare) {
          throw new Error('Choose or upload an FFX preset to share.');
        }
        await publishLibraryItem({
          user,
          authorName: resolvedAuthorName,
          kind: 'ffx',
          title,
          description: description || presetToShare.description,
          tags: tagsText || 'ffx, preset',
          ffxPresetPayload: {
            ...presetToShare,
            name: title.trim(),
            author: resolvedAuthorName,
          },
          onProgress: setUploadProgressText,
        });
      } else {
        if (!uploadFile) {
          throw new Error(`Please choose a ${kindLabel(shareKind)} file to upload.`);
        }
        setUploadProgressText('Extracting thumbnail & waveform...');
        const processed = await processImportedFile(uploadFile);
        const thumbUrl =
          processed.item.thumbnailUrl && processed.item.thumbnailUrl.startsWith('data:')
            ? processed.item.thumbnailUrl
            : undefined;
        await publishLibraryItem({
          user,
          authorName: resolvedAuthorName,
          kind: shareKind,
          title,
          description,
          tags: tagsText,
          file: uploadFile,
          thumbnailDataUrl: thumbUrl,
          width: processed.item.width,
          height: processed.item.height,
          durationSec: processed.item.duration,
          waveform: processed.item.waveform,
          chromaKeyHex: shareKind === 'greenscreen' ? chromaKeyHex : undefined,
          onProgress: setUploadProgressText,
        });
        if (processed.item.url.startsWith('blob:')) {
          URL.revokeObjectURL(processed.item.url);
        }
      }

      setTitle('');
      setDescription('');
      setTagsText('');
      setUploadFile(null);
      setUploadedFfxPreset(null);
      setViewTab('browse');
      setCategory('all');
      setStatusMessage('Published to Community Library.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Upload failed. Please try again.');
    } finally {
      setUploading(false);
      setUploadProgressText(null);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setErrorMessage(null);
    try {
      await sendEmailVerification(user);
      setStatusMessage(`Verification email sent to ${user.email}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to send verification email right now.');
    }
  };

  const handleRefreshVerification = async () => {
    if (!user) return;
    setVerifyingRefresh(true);
    setErrorMessage(null);
    try {
      await user.reload();
      if (user.emailVerified) {
        setStatusMessage('Email verified. You can now publish to the Community Library.');
      } else {
        setErrorMessage('Email is still unverified. Check your inbox and click the verification link.');
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to refresh verification status right now.'
      );
    } finally {
      setVerifyingRefresh(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Community Library"
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files || []);
        if (files.length === 0) return;
        const ffxFile = files.find((f) => f.name.toLowerCase().endsWith('.ffx'));
        if (ffxFile) {
          setViewTab('upload');
          setShareKind('ffx');
          void handleSelectFfxFile({ target: { files: [ffxFile], value: '' } } as any);
        } else if (files[0]) {
          setViewTab('upload');
          void handleSelectUploadFile({ target: { files: [files[0]], value: '' } } as any);
        }
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-5 animate-modal-backdrop"
    >
      <div className="w-full max-w-5xl h-[90vh] max-h-[860px] rounded-xl border border-white/[0.07] bg-[#0e1118] text-[#e6e8ec] flex flex-col overflow-hidden shadow-2xl animate-modal-card">
        {/* Top Modal Header */}
        <header className="h-14 px-4 sm:px-5 border-b border-white/[0.06] bg-[#0b0e14] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <Library className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-medium text-white truncate">Community Library</h2>
              <p className="text-[11px] text-slate-400 truncate">
                Assets, Images, Video Effects, FFX Presets, Videos, Green Screens &amp; Sounds
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="flex items-center p-0.5 rounded-lg bg-white/[0.04]">
              <button
                type="button"
                onClick={() => setViewTab('browse')}
                className={`h-7 px-3 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewTab === 'browse' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                Browse
              </button>
              <button
                type="button"
                onClick={() => setViewTab('upload')}
                style={viewTab === 'upload' ? { backgroundColor: accentColorHex, color: '#06080b' } : undefined}
                className={`h-7 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  viewTab === 'upload' ? '' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Share / Upload</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close Library"
              className="h-8 w-8 rounded-md hover:bg-white/[0.06] flex items-center justify-center text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Status / Error / Verification Banners */}
        {(statusMessage || errorMessage || (user && !user.emailVerified)) && (
          <div className="px-4 sm:px-5 pt-3 space-y-2 shrink-0">
            {user && !user.emailVerified && (
              <div className="rounded-lg bg-amber-500/10 border border-amber-500/25 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-200">
                <span>
                  Verify <strong className="font-medium">{user.email}</strong> to publish assets to the Community Library.
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleResendVerification}
                    className="h-7 px-2.5 rounded-md bg-amber-400 text-black font-medium text-[11px]"
                  >
                    Resend Link
                  </button>
                  <button
                    type="button"
                    disabled={verifyingRefresh}
                    onClick={handleRefreshVerification}
                    className="h-7 px-2.5 rounded-md bg-white/[0.06] text-amber-100 text-[11px] inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${verifyingRefresh ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>
              </div>
            )}
            {statusMessage && (
              <div className="rounded-lg bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  {statusMessage}
                </span>
                <button type="button" onClick={() => setStatusMessage(null)} className="underline text-[11px]">
                  Dismiss
                </button>
              </div>
            )}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-200 flex items-center justify-between gap-2"
              >
                <span>{errorMessage}</span>
                <button type="button" onClick={() => setErrorMessage(null)} className="underline text-[11px]">
                  Dismiss
                </button>
              </div>
            )}
          </div>
        )}

        {/* BROWSE TAB */}
        {viewTab === 'browse' ? (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Search & Category Controls */}
            <div className="px-4 sm:px-5 py-3 border-b border-white/[0.06] bg-[#0b0e14] space-y-2.5 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search assets, effects, .ffx presets, green screens, sounds..."
                    aria-label="Search Community Library"
                    className="w-full h-9 pl-8 pr-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
                  />
                </div>

                <div className="flex items-center p-0.5 rounded-lg bg-white/[0.04]">
                  <button
                    type="button"
                    onClick={() => setScope('community')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      scope === 'community' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Community
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('mine')}
                    className={`h-7 px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                      scope === 'mine' ? 'bg-white/[0.1] text-white' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    My Uploads
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
                {FILTER_TABS.map((tab) => {
                  const active = category === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setCategory(tab.id)}
                      className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-cyan-500/15 text-white'
                          : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Items Grid */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5">
              {loadingRemote && allItems.length === 0 ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {[1, 2, 3].map((k) => (
                    <div
                      key={k}
                      className="h-56 rounded-lg border border-white/[0.06] bg-white/[0.02]"
                    />
                  ))}
                </div>
              ) : allItems.length === 0 ? (
                <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center p-6 space-y-3">
                  <Library className="w-7 h-7 text-slate-500" />
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-white">No matching library items</p>
                    <p className="text-xs text-slate-400 max-w-sm">
                      Try another category or share your first clip, sound, green screen, effect stack, or .ffx preset.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setViewTab('upload')}
                    style={{ backgroundColor: accentColorHex }}
                    className="h-9 px-4 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 hover:brightness-110 transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Share to Library</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {allItems.map((item) => {
                    const isOwner = Boolean(user && item.ownerId === user.uid);
                    const isBusy = busyItemId === item.id;
                    const isLiked = Boolean(likedMap[item.id]);
                    const isSoundPlaying = playingSoundId === item.id;

                    return (
                      <article
                        key={item.id}
                        className="rounded-lg border border-white/[0.06] bg-white/[0.02] hover:border-white/[0.14] transition-colors overflow-hidden flex flex-col"
                      >
                        {/* Visual Preview Slot */}
                        <div className="relative h-36 bg-[#07090d] border-b border-white/[0.05] flex items-center justify-center overflow-hidden">
                          {item.thumbnailDataUrl ? (
                            <img
                              src={item.thumbnailDataUrl}
                              alt={item.title}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : item.kind === 'sound' ? (
                            <div className="w-full h-full px-4 flex flex-col items-center justify-center gap-2.5 bg-[#0a1016]">
                              <div className="w-full h-12 flex items-center justify-center gap-1">
                                {(item.waveform || [0.3, 0.7, 0.9, 0.5, 0.8, 0.4, 0.6, 0.2]).slice(0, 24).map((v, idx) => (
                                  <span
                                    key={idx}
                                    className="w-1.5 rounded-sm bg-emerald-400/80"
                                    style={{ height: `${Math.max(14, Math.round(v * 100))}%` }}
                                  />
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleToggleSoundPreview(item)}
                                className="h-8 px-3 rounded-md bg-emerald-500/15 text-xs font-medium text-emerald-200 inline-flex items-center gap-1.5 hover:bg-emerald-500/25 transition-colors"
                              >
                                {isSoundPlaying ? (
                                  <>
                                    <Pause className="w-3.5 h-3.5" />
                                    <span>Pause Sound</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3.5 h-3.5" />
                                    <span>Preview Sound</span>
                                  </>
                                )}
                              </button>
                            </div>
                          ) : item.kind === 'greenscreen' ? (
                            <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-[#07220d]">
                              <Film className="w-7 h-7 text-emerald-300" />
                              <span className="text-xs font-medium text-emerald-200">
                                Chroma Key {item.chromaKeyHex || '#00FF00'}
                              </span>
                            </div>
                          ) : item.kind === 'effects' ? (
                            <div className="w-full h-full p-3.5 flex flex-col justify-center gap-1.5 bg-[#0d111a]">
                              <div className="flex items-center gap-1.5 text-cyan-300 text-xs font-medium">
                                <Sparkles className="w-4 h-4" />
                                <span>{item.effectsPayload?.length || 0} Effects</span>
                              </div>
                              <p className="text-[11px] text-slate-300 line-clamp-2">
                                {(item.effectsPayload || []).map((e) => e.name).join(' · ') || 'Custom effect stack'}
                              </p>
                            </div>
                          ) : item.kind === 'ffx' ? (
                            <div className="w-full h-full p-3.5 flex flex-col justify-center gap-1.5 bg-[#10101c]">
                              <div className="flex items-center gap-1.5 text-cyan-300 text-xs font-medium">
                                <Wand2 className="w-4 h-4" />
                                <span>FFX Preset</span>
                              </div>
                              <p className="text-[11px] text-slate-300 line-clamp-2">
                                {item.ffxPresetPayload?.effects.map((e) => e.name).join(' · ') ||
                                  'Keyframe animation + effects'}
                              </p>
                            </div>
                          ) : item.kind === 'video' ? (
                            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#0b0e15]">
                              <Film className="w-6 h-6 text-cyan-400" />
                              <span className="text-[11px] text-slate-400">Video Clip</span>
                            </div>
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#0b0e15]">
                              <ImageIcon className="w-6 h-6 text-slate-400" />
                              <span className="text-[11px] text-slate-400">Asset / Image</span>
                            </div>
                          )}
                        </div>

                        {/* Content Body */}
                        <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                          <div className="space-y-1">
                            <h3 className="text-[13.5px] font-medium text-white truncate">{item.title}</h3>
                            <p className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5 font-mono-tabular">
                              <span>{item.authorName}</span>
                              <span aria-hidden="true">·</span>
                              <span>{kindLabel(item.kind)}</span>
                              {item.durationSec ? (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{item.durationSec.toFixed(1)}s</span>
                                </>
                              ) : (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>{formatFileSize(item.fileSize)}</span>
                                </>
                              )}
                            </p>
                            {item.description && (
                              <p className="text-xs text-slate-400 line-clamp-2 pt-0.5 leading-relaxed">
                                {item.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-white/[0.05]">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleUseItemInEdit(item)}
                                style={{ backgroundColor: accentColorHex }}
                                className="h-7 px-2.5 rounded-md text-[11px] font-medium text-black inline-flex items-center gap-1 hover:brightness-110 disabled:opacity-50 whitespace-nowrap transition-all"
                              >
                                {item.kind === 'effects' || item.kind === 'ffx' ? (
                                  <Wand2 className="w-3 h-3" />
                                ) : (
                                  <Plus className="w-3 h-3" />
                                )}
                                <span>
                                  {isBusy
                                    ? 'Loading...'
                                    : item.kind === 'effects'
                                      ? 'Apply Effects'
                                      : item.kind === 'ffx'
                                        ? 'Apply FFX'
                                        : 'Use in Edit'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDownloadItem(item)}
                                aria-label={`Download ${item.title}`}
                                title="Download file"
                                className="h-7 w-7 rounded-md text-slate-400 flex items-center justify-center hover:text-white hover:bg-white/[0.06] disabled:opacity-50 transition-colors"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleLike(item)}
                                aria-label={`Like ${item.title}`}
                                className={`h-7 px-2 rounded-md text-[11px] font-mono-tabular inline-flex items-center gap-1 transition-colors ${
                                  isLiked
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'text-slate-400 hover:text-white hover:bg-white/[0.06]'
                                }`}
                              >
                                <Heart className={`w-3 h-3 ${isLiked ? 'fill-current' : ''}`} />
                                <span>{item.likesCount + (item.isSeed && isLiked ? 1 : 0)}</span>
                              </button>

                              {isOwner && !item.isSeed && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleDelete(item)}
                                  aria-label={`Delete ${item.title}`}
                                  title="Delete upload"
                                  className="h-7 w-7 rounded-md text-red-400 flex items-center justify-center hover:bg-red-500/15 transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        ) : (
          /* UPLOAD / SHARE TAB */
          <form onSubmit={handlePublishSubmit} className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-300">What are you sharing?</p>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-1.5">
                {SHARE_KIND_OPTIONS.map((opt) => {
                  const active = shareKind === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setShareKind(opt.id);
                        setUploadFile(null);
                        setErrorMessage(null);
                      }}
                      className={`h-9 px-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-cyan-500/15 text-white'
                          : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Source Picker based on Share Kind */}
            {shareKind === 'effects' ? (
              <div className="rounded-lg bg-white/[0.025] p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-medium text-white">
                  <Layers className="w-4 h-4 text-cyan-400" />
                  <span>Select Video / Layer to Share Effects From</span>
                </div>
                {composition.layers.length === 0 ? (
                  <p className="text-xs text-slate-400">Add a layer with effects in your edit first.</p>
                ) : (
                  <>
                    <select
                      aria-label="Source layer for effects"
                      value={activeSourceLayer?.id || ''}
                      onChange={(e) => setSourceLayerId(e.target.value)}
                      className="w-full h-10 px-3 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none"
                    >
                      {composition.layers.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name} ({l.effects.length} effect{l.effects.length === 1 ? '' : 's'})
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-slate-300">
                      {activeSourceLayer && activeSourceLayer.effects.length > 0
                        ? `Effects included: ${activeSourceLayer.effects.map((e) => e.name).join(', ')}`
                        : `Selected layer has 0 effects. ${
                            layersWithEffects.length > 0
                              ? `Try "${layersWithEffects[0].name}".`
                              : 'Add effects in the Inspector Effects tab first.'
                          }`}
                    </p>
                  </>
                )}
              </div>
            ) : shareKind === 'ffx' ? (
              <div className="rounded-lg bg-white/[0.025] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-white">FFX Preset Source</span>
                  <input
                    ref={ffxFileInputRef}
                    type="file"
                    accept=".ffx,*/*"
                    onChange={handleSelectFfxFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => ffxFileInputRef.current?.click()}
                    className="h-8 px-3 rounded-md bg-white/[0.06] text-xs font-medium text-cyan-300 inline-flex items-center gap-1.5 hover:bg-white/[0.11] transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload .ffx File</span>
                  </button>
                </div>
                <select
                  aria-label="FFX preset source"
                  value={selectedFfxId}
                  onChange={(e) => setSelectedFfxId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-xs text-white focus:outline-none"
                >
                  <option value="from_layer">
                    Extract from current layer ({activeSourceLayer?.name || 'None'})
                  </option>
                  {uploadedFfxPreset && (
                    <option value="uploaded_file">
                      Uploaded .ffx: {uploadedFfxPreset.name}
                    </option>
                  )}
                  {customFfxPresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      Saved FFX: {p.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-white/[0.1] bg-white/[0.02] p-5 space-y-3 text-center">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={
                    shareKind === 'sound'
                      ? '.ffx,*/*,audio/*,.mp3,.wav,.m4a,.aac,.ogg'
                      : shareKind === 'video'
                        ? '.ffx,*/*,video/*,.mp4,.mov,.webm'
                        : shareKind === 'greenscreen'
                          ? '.ffx,*/*,video/*,image/*,.mp4,.mov,.webm,.png,.jpg'
                          : '.ffx,*/*,image/*,.png,.jpg,.jpeg,.webp,.svg'
                  }
                  onChange={handleSelectUploadFile}
                  className="hidden"
                />
                <Upload className="w-5 h-5 text-cyan-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-xs font-medium text-white">
                    {uploadFile
                      ? uploadFile.name
                      : `Choose ${/^[aeiou]/i.test(kindLabel(shareKind)) ? 'an' : 'a'} ${kindLabel(shareKind)} file`}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {uploadFile
                      ? `${formatFileSize(uploadFile.size)} · Ready to share`
                      : 'Supports images, MP4/MOV/WebM clips, green screens, and MP3/WAV/M4A sounds'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-4 rounded-lg bg-white/[0.06] text-xs font-medium text-white hover:bg-white/[0.11] transition-colors"
                >
                  {uploadFile ? 'Change File' : 'Browse Device'}
                </button>

                {shareKind === 'greenscreen' && (
                  <div className="pt-2 flex items-center justify-center gap-2 text-xs text-slate-300">
                    <label htmlFor="lib-chroma-color">Key Color:</label>
                    <select
                      id="lib-chroma-color"
                      value={chromaKeyHex}
                      onChange={(e) => setChromaKeyHex(e.target.value)}
                      className="h-8 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-xs text-white"
                    >
                      <option value="#00ff00">Pure Green (#00FF00)</option>
                      <option value="#00b140">Studio Green (#00B140)</option>
                      <option value="#0047bb">Chroma Blue (#0047BB)</option>
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Metadata Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="lib-title" className="block text-xs font-medium text-slate-300">
                  Title
                </label>
                <input
                  id="lib-title"
                  type="text"
                  required
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Smooth Whip Zoom FFX"
                  className="w-full h-10 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-cyan-400/60"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="lib-tags" className="block text-xs font-medium text-slate-300">
                  Tags (comma-separated)
                </label>
                <input
                  id="lib-tags"
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  placeholder="e.g. shake, velocity, glow"
                  className="w-full h-10 px-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white focus:outline-none focus:border-cyan-400/60"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="lib-description" className="block text-xs font-medium text-slate-300">
                Description
              </label>
              <textarea
                id="lib-description"
                rows={3}
                maxLength={400}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe how editors should use this asset, preset, or sound..."
                className="w-full p-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white resize-none focus:outline-none focus:border-cyan-400/60"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setViewTab('browse')}
                className="h-9 px-3.5 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={uploading}
                style={{ backgroundColor: accentColorHex }}
                className="h-9 px-5 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 hover:brightness-110 disabled:opacity-50 transition-all active:scale-95"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploading ? uploadProgressText || 'Uploading...' : 'Publish to Library'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
