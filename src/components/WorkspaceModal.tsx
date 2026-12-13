import React from 'react';
import { X } from 'lucide-react';
import type {
  AccentTheme,
  Composition,
  FPSOption,
  ResolutionPresetId,
  SurfaceTheme,
  WorkspacePreferences,
  WorkspacePreset,
} from '../types/editor';
import { FPS_OPTIONS, RESOLUTION_PRESETS } from '../engine/projectStore';

interface WorkspaceModalProps {
  isOpen: boolean;
  prefs: WorkspacePreferences;
  composition: Composition;
  accentColorHex: string;
  onClose: () => void;
  onUpdatePrefs: (patch: Partial<WorkspacePreferences>) => void;
  onUpdateComposition: (patch: Partial<Composition>) => void;
}

export const WorkspaceModal: React.FC<WorkspaceModalProps> = ({
  isOpen,
  prefs,
  composition,
  accentColorHex,
  onClose,
  onUpdatePrefs,
  onUpdateComposition,
}) => {
  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Workspace and Composition Settings"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 animate-modal-backdrop"
    >
      <div className="w-full sm:max-w-md bg-[#0e1118] border border-white/[0.07] rounded-t-xl sm:rounded-xl p-5 space-y-4 max-h-[88vh] overflow-y-auto shadow-2xl animate-modal-card">
        <div className="flex items-center justify-between pb-2 border-b border-white/[0.06]">
          <h2 className="text-sm font-medium text-white">Workspace &amp; Composition Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="h-8 w-8 flex items-center justify-center rounded-md hover:bg-white/[0.06] text-slate-400 hover:text-white transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace Customization */}
        <div className="space-y-3 pb-3.5 border-b border-white/[0.06]">
          <p className="text-xs font-medium text-slate-300">Workstation Appearance</p>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">Accent Color</label>
              <div className="flex gap-1">
                {(
                  [
                    ['cyan', '#22d3ee', 'Cyan'],
                    ['lime', '#a3e635', 'Lime'],
                    ['blue', '#3b82f6', 'Blue'],
                  ] as [AccentTheme, string, string][]
                ).map(([id, hex, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdatePrefs({ accent: id })}
                    className={`flex-1 h-8 rounded-md text-[11px] font-medium flex items-center justify-center gap-1 transition-colors ${
                      prefs.accent === id
                        ? 'bg-white/[0.1] text-white'
                        : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full"
                      style={{ backgroundColor: hex }}
                    />
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">Dark Surface</label>
              <div className="flex gap-1">
                {(
                  [
                    ['dark', 'Charcoal'],
                    ['extraDark', 'OLED'],
                  ] as [SurfaceTheme, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onUpdatePrefs({ surface: id })}
                    className={`flex-1 h-8 rounded-md text-[11px] font-medium transition-colors ${
                      prefs.surface === id
                        ? 'bg-white/[0.1] text-white'
                        : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Editing Workspace Preset</label>
            <div className="grid grid-cols-4 gap-1">
              {(
                [
                  ['standard', 'Standard'],
                  ['animation', 'Animation'],
                  ['color', 'Color'],
                  ['audio', 'Audio'],
                ] as [WorkspacePreset, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onUpdatePrefs({ preset: id })}
                  className={`h-8 rounded-md text-[11px] font-medium transition-colors ${
                    prefs.preset === id
                      ? 'bg-white/[0.1] text-white'
                      : 'bg-white/[0.03] text-slate-400 hover:bg-white/[0.06] hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Composition Settings */}
        <div className="space-y-3 text-xs">
          <p className="text-xs font-medium text-slate-300">Composition Settings</p>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">Resolution Preset</label>
            <select
              value={composition.resolutionPreset}
              onChange={(e) => {
                const id = e.target.value as ResolutionPresetId;
                const found = RESOLUTION_PRESETS.find((r) => r.id === id);
                if (found && id !== 'custom') {
                  onUpdateComposition({
                    resolutionPreset: id,
                    width: found.width,
                    height: found.height,
                  });
                } else {
                  onUpdateComposition({ resolutionPreset: 'custom' });
                }
              }}
              className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] text-white focus:outline-none focus:border-cyan-400/60"
            >
              {RESOLUTION_PRESETS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">Width (px)</label>
              <input
                type="number"
                min={128}
                max={3840}
                value={composition.width}
                onChange={(e) =>
                  onUpdateComposition({
                    resolutionPreset: 'custom',
                    width: Math.max(128, Number(e.target.value)),
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">Height (px)</label>
              <input
                type="number"
                min={128}
                max={3840}
                value={composition.height}
                onChange={(e) =>
                  onUpdateComposition({
                    resolutionPreset: 'custom',
                    height: Math.max(128, Number(e.target.value)),
                  })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">FPS</label>
              <select
                value={composition.fps}
                onChange={(e) =>
                  onUpdateComposition({ fps: Number(e.target.value) as FPSOption })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-[#0b0e14] border border-white/[0.07] font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
              >
                {FPS_OPTIONS.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">Duration (s)</label>
              <input
                type="number"
                min={1}
                max={300}
                step={0.5}
                value={composition.duration}
                onChange={(e) =>
                  onUpdateComposition({ duration: Math.max(1, Number(e.target.value)) })
                }
                className="w-full h-9 px-2.5 rounded-lg bg-white/[0.03] border border-white/[0.07] font-mono-tabular text-white focus:outline-none focus:border-cyan-400/60"
              />
            </div>
            <div className="space-y-1.5">
              <label className="block text-[11px] text-slate-400">BG Color</label>
              <input
                type="color"
                value={composition.backgroundColor}
                onChange={(e) =>
                  onUpdateComposition({ backgroundColor: e.target.value })
                }
                className="w-full h-9 rounded-lg bg-white/[0.03] border border-white/[0.07] cursor-pointer"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            style={{ backgroundColor: accentColorHex }}
            className="h-9 px-5 rounded-lg text-xs font-medium text-black hover:brightness-110 transition-all active:scale-95"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
