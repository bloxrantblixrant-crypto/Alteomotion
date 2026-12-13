import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileCode2,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { Layer } from '../types/editor';
import {
  type AlteoFfxPreset,
  type FfxPresetCategory,
  exportPresetAsBinaryFfx,
  extractPresetFromLayer,
  parseFfxFile,
} from '../engine/ffxPreset';

interface FfxPresetsModalProps {
  isOpen: boolean;
  presets: AlteoFfxPreset[];
  selectedLayer: Layer | null;
  playhead: number;
  accentColorHex: string;
  onClose: () => void;
  onImportPreset: (preset: AlteoFfxPreset) => Promise<void> | void;
  onDeletePreset: (presetId: string) => Promise<void> | void;
  onApplyPreset: (
    preset: AlteoFfxPreset,
    options: {
      anchorMode: 'playhead' | 'clipIn';
      replaceEffects: boolean;
      addShake: boolean;
      shakeIntensity?: 'subtle' | 'medium' | 'heavy';
      fitToClip?: boolean;
    }
  ) => void;
}

const CATEGORIES: Array<'All' | FfxPresetCategory> = [
  'All',
  'Imported',
  'Shake & Impact',
  'Effects & CC',
  'Velocity & Time',
  'Text & Motion',
];

export const FfxPresetsModal: React.FC<FfxPresetsModalProps> = ({
  isOpen,
  presets,
  selectedLayer,
  playhead,
  accentColorHex,
  onClose,
  onImportPreset,
  onDeletePreset,
  onApplyPreset,
}) => {
  const [category, setCategory] = useState<'All' | FfxPresetCategory>('All');
  const [search, setSearch] = useState('');
  const [anchorMode, setAnchorMode] = useState<'playhead' | 'clipIn'>('playhead');
  const [replaceEffects, setReplaceEffects] = useState(false);
  const [addShake, setAddShake] = useState(false);
  const [shakeIntensity, setShakeIntensity] = useState<'subtle' | 'medium' | 'heavy'>('medium');
  const [fitToClip, setFitToClip] = useState(false);
  const [appliedPresetId, setAppliedPresetId] = useState<string | null>(null);
  const [saveName, setSaveName] = useState('');
  const [importError, setImportError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return presets.filter((p) => {
      if (category !== 'All' && p.category !== category) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        (p.rawMatchNames || []).some((m) => m.toLowerCase().includes(q))
      );
    });
  }, [presets, category, search]);

  if (!isOpen) return null;

  const processFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setImportError(null);
    setStatusMessage(null);

    let importedCount = 0;
    const errors: string[] = [];

    for (const file of files) {
      try {
        const parsed = await parseFfxFile(file);
        await onImportPreset(parsed);
        importedCount++;
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'Invalid FFX'}`);
      }
    }

    if (importedCount > 0) {
      setCategory('Imported');
      setStatusMessage(
        `Imported ${importedCount} .ffx preset${importedCount > 1 ? 's' : ''} to library.`
      );
    }
    if (errors.length > 0) {
      setImportError(errors.join(' | '));
    }
  };

  const handleImportFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    await processFiles(files);
    e.target.value = '';
  };

  const handleSaveCurrentLayerPreset = async () => {
    if (!selectedLayer) return;
    const name = saveName.trim() || `${selectedLayer.name} Preset`;
    const created = extractPresetFromLayer(selectedLayer, name, selectedLayer.inPoint);
    await onImportPreset(created);
    setSaveName('');
    setCategory('Imported');
    setStatusMessage(`Saved "${created.name}" to your FFX Preset Library.`);
  };

  const handleDownloadFfx = (preset: AlteoFfxPreset) => {
    const bin = exportPresetAsBinaryFfx(preset);
    const copy = new Uint8Array(bin.byteLength);
    copy.set(bin);
    const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const safeName = preset.name.replace(/[^a-z0-9_-]+/gi, '_') || 'alteo_preset';
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.ffx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="After Effects FFX Presets"
      onDragOver={(e) => e.preventDefault()}
      onDrop={async (e) => {
        e.preventDefault();
        const dropped = Array.from(e.dataTransfer.files || []);
        await processFiles(dropped);
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
    >
      <div className="w-full sm:max-w-3xl bg-[#0e1118] border border-white/[0.07] rounded-t-xl sm:rounded-xl flex flex-col max-h-[90vh] overflow-hidden shadow-2xl animate-modal-card">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-cyan-400 shrink-0" />
              <h2 className="text-sm font-medium text-white truncate">
                After Effects FFX Presets
              </h2>
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              Select or drop Adobe After Effects <span className="font-mono-tabular">.ffx</span> files from iPhone Files
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <input
              id="ffx-modal-file-input"
              ref={fileInputRef}
              type="file"
              accept=".ffx,*/*"
              multiple
              onChange={handleImportFiles}
              className="sr-only"
            />
            <label
              htmlFor="ffx-modal-file-input"
              style={{ backgroundColor: accentColorHex }}
              className="h-8 px-3 rounded-lg text-xs font-medium text-black inline-flex items-center gap-1.5 cursor-pointer hover:brightness-110 transition-all"
            >
              <Upload className="w-3.5 h-3.5" />
              Import .ffx
            </label>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close FFX Presets"
              className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Apply Options + Search + Category Filter */}
        <div className="px-4 py-3 border-b border-white/[0.06] bg-[#0b0e14] space-y-2.5 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search .ffx presets, match names (ADBE, S_Shake)..."
                aria-label="Search FFX presets"
                className="w-full h-8 pl-8 pr-3 rounded-lg bg-white/[0.03] border border-white/[0.07] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
              <select
                aria-label="Preset keyframe anchor"
                value={anchorMode}
                onChange={(e) => setAnchorMode(e.target.value as 'playhead' | 'clipIn')}
                className="h-8 px-2.5 rounded-lg bg-[#0e1118] border border-white/[0.07] text-slate-200 focus:outline-none"
              >
                <option value="playhead">Anchor at Playhead ({playhead.toFixed(2)}s)</option>
                <option value="clipIn">Anchor at Clip In</option>
              </select>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={addShake}
                  onChange={(e) => setAddShake(e.target.checked)}
                />
                Add Extra Shake
              </label>
              {addShake && (
                <select
                  aria-label="Extra shake intensity"
                  value={shakeIntensity}
                  onChange={(e) =>
                    setShakeIntensity(e.target.value as 'subtle' | 'medium' | 'heavy')
                  }
                  className="h-8 px-2.5 rounded-lg bg-[#0e1118] border border-white/[0.07] text-slate-200 focus:outline-none"
                >
                  <option value="subtle">Subtle Shake</option>
                  <option value="medium">Medium Shake</option>
                  <option value="heavy">Heavy Shake</option>
                </select>
              )}
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={replaceEffects}
                  onChange={(e) => setReplaceEffects(e.target.checked)}
                />
                Replace FX
              </label>
              <label className="flex items-center gap-1.5 text-amber-300 cursor-pointer whitespace-nowrap font-medium">
                <input
                  type="checkbox"
                  checked={fitToClip}
                  onChange={(e) => setFitToClip(e.target.checked)}
                />
                Fit to Clip
              </label>
            </div>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar pb-0.5">
            {CATEGORIES.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`h-7 px-2.5 rounded-md text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-cyan-500/15 text-white'
                      : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          {/* Save Selected Layer as FFX Preset */}
          {selectedLayer && (
            <div className="flex items-center gap-2 pt-2.5 border-t border-white/[0.06]">
              <input
                type="text"
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder={`Save "${selectedLayer.name}" FX & keyframes as .ffx...`}
                aria-label="New preset name"
                className="flex-1 h-8 px-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] text-[11px] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/60"
              />
              <button
                type="button"
                onClick={handleSaveCurrentLayerPreset}
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-[11px] font-medium text-cyan-300 inline-flex items-center gap-1 shrink-0 transition-colors"
              >
                <Plus className="w-3 h-3" />
                Save Layer Preset
              </button>
            </div>
          )}

          {statusMessage && (
            <div className="px-3 py-1.5 rounded-lg bg-emerald-500/12 text-[11px] text-emerald-300 flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}
          {importError && (
            <div className="px-3 py-1.5 rounded-lg bg-red-500/12 text-[11px] text-red-300">
              {importError}
            </div>
          )}
        </div>

        {/* Preset List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {filtered.length === 0 ? (
            <div className="col-span-full py-10 text-center space-y-2">
              <FileCode2 className="w-6 h-6 text-slate-500 mx-auto" />
              <p className="text-xs text-slate-400">
                {category === 'Imported'
                  ? 'No imported .ffx presets yet. Tap "Import .ffx" to load an After Effects preset file.'
                  : 'No presets match your filter.'}
              </p>
            </div>
          ) : (
            filtered.map((preset) => {
              const animTrackCount = Object.keys(preset.propertyKeyframes).length;
              const isJustApplied = appliedPresetId === preset.id;
              const metaParts = [
                preset.sourceFormat === 'ae-binary-ffx'
                  ? 'AE .FFX'
                  : preset.sourceFormat === 'alteo-ffx-json'
                  ? '.ALTEO-FFX'
                  : preset.category,
                preset.effects.length > 0 ? `${preset.effects.length} FX` : null,
                animTrackCount > 0 ? `${animTrackCount} keyframed` : null,
                preset.timeRemap?.enabled ? 'Time Remap' : null,
              ].filter(Boolean);
              return (
                <div
                  key={preset.id}
                  className="p-3.5 rounded-lg bg-white/[0.025] border border-white/[0.06] hover:border-white/[0.14] transition-colors duration-150 flex flex-col justify-between gap-2.5 animate-card-in"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[12.5px] font-medium text-white truncate">{preset.name}</p>
                        <p className="text-[10.5px] font-mono-tabular text-slate-400 mt-0.5 truncate">
                          {metaParts.join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDownloadFfx(preset)}
                          title={`Download ${preset.name}.ffx`}
                          aria-label={`Download ${preset.name}.ffx`}
                          className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-white/[0.08] text-slate-400 hover:text-white transition-colors duration-150"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {!preset.isBuiltin && (
                          <button
                            type="button"
                            onClick={() => onDeletePreset(preset.id)}
                            title={`Delete ${preset.name}`}
                            aria-label={`Delete ${preset.name}`}
                            className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-red-500/20 text-red-400 transition-colors duration-150"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 leading-snug">
                      {preset.description}
                    </p>

                    {preset.rawMatchNames && preset.rawMatchNames.length > 0 && (
                      <p className="text-[10px] font-mono-tabular text-slate-500 truncate">
                        AE: {preset.rawMatchNames.slice(0, 4).join(', ')}
                      </p>
                    )}

                    {preset.warnings && preset.warnings.length > 0 && (
                      <p className="text-[10px] text-amber-300/90 leading-snug">
                        {preset.warnings[0]}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={!selectedLayer}
                      onClick={() => {
                        onApplyPreset(preset, {
                          anchorMode,
                          replaceEffects,
                          addShake,
                          shakeIntensity,
                          fitToClip,
                        });
                        setAppliedPresetId(preset.id);
                        setStatusMessage(`Applied "${preset.name}" to ${selectedLayer?.name}.`);
                      }}
                      className={`flex-1 h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-[background-color,transform] duration-150 active:scale-[0.98] ${
                        isJustApplied
                          ? 'bg-emerald-500/20 text-emerald-200'
                          : 'bg-white/[0.06] hover:bg-white/[0.11] text-white'
                      }`}
                    >
                      {isJustApplied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                          Applied
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                          {selectedLayer
                            ? `Apply to ${selectedLayer.name}`
                            : 'Select a layer first'}
                        </>
                      )}
                    </button>
                    {selectedLayer && (
                      <button
                        type="button"
                        onClick={() => {
                          onApplyPreset(preset, {
                            anchorMode,
                            replaceEffects,
                            addShake,
                            shakeIntensity,
                            fitToClip,
                          });
                          onClose();
                        }}
                        title="Apply preset and return to inspector"
                        className="h-8 px-2.5 rounded-md hover:bg-white/[0.08] text-[11px] font-medium text-cyan-300 shrink-0 transition-colors"
                      >
                        Apply &amp; Close
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
