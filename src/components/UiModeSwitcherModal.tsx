import React from 'react';
import {
  Check,
  Flame,
  Layers,
  Monitor,
  Sparkles,
  Smartphone,
  Sliders,
  X,
} from 'lucide-react';

export type UiWorkspaceMode = 'alteo' | 'after-effects';

interface UiModeSwitcherModalProps {
  isOpen: boolean;
  currentMode: UiWorkspaceMode;
  onSelectMode: (mode: UiWorkspaceMode) => void;
  onClose: () => void;
}

export const UiModeSwitcherModal: React.FC<UiModeSwitcherModalProps> = ({
  isOpen,
  currentMode,
  onSelectMode,
  onClose,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className="w-full max-w-xl bg-[#1c1f26] border border-white/10 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-slate-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between bg-[#15181f]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center text-white shadow-md shadow-cyan-500/20">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white tracking-wide">
                Choose Interface Mode
              </h2>
              <p className="text-[11px] text-slate-400">
                Trigger anytime with a 3-finger double-tap or Alt+U
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content options */}
        <div className="p-5 space-y-3.5">
          {/* Option 1: AlteoMotion UI */}
          <button
            type="button"
            onClick={() => {
              onSelectMode('alteo');
              onClose();
            }}
            className={`w-full p-4 rounded-xl border text-left transition-all duration-150 flex items-start gap-4 group ${
              currentMode === 'alteo'
                ? 'bg-cyan-500/10 border-cyan-400/60 ring-1 ring-cyan-400/40 shadow-lg shadow-cyan-500/10'
                : 'bg-white/[0.02] border-white/[0.07] hover:bg-white/[0.05] hover:border-white/15'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-[#0b0e14] to-[#1e293b] border border-white/10 flex items-center justify-center shrink-0 shadow-inner group-hover:scale-105 transition-transform">
              <Sparkles className="w-6 h-6 text-cyan-400" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    AlteoMotion UI
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-cyan-400/20 text-cyan-300 border border-cyan-400/30">
                    Modern Glass
                  </span>
                </div>
                {currentMode === 'alteo' && (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-cyan-400">
                    <Check className="w-3.5 h-3.5" />
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Streamlined mobile & desktop glassmorphic layout. Fast contextual drawers,
                clean floating toolbars, and touch-optimized controls.
              </p>
              <div className="mt-2.5 flex items-center gap-3 text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Smartphone className="w-3 h-3 text-slate-400" />
                  Thumb Zone
                </span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Flame className="w-3 h-3 text-cyan-400" />
                  Fluid Animations
                </span>
              </div>
            </div>
          </button>

          {/* Option 2: After Effects UI */}
          <button
            type="button"
            onClick={() => {
              onSelectMode('after-effects');
              onClose();
            }}
            className={`w-full p-4 rounded-xl border text-left transition-all duration-150 flex items-start gap-4 group ${
              currentMode === 'after-effects'
                ? 'bg-indigo-500/10 border-indigo-400/60 ring-1 ring-indigo-400/40 shadow-lg shadow-indigo-500/10'
                : 'bg-white/[0.02] border-white/[0.07] hover:bg-white/[0.05] hover:border-white/15'
            }`}
          >
            <div className="w-12 h-12 rounded-xl bg-[#00005c] border border-[#9999ff]/30 flex items-center justify-center shrink-0 shadow-lg group-hover:scale-105 transition-transform">
              <span className="text-[#9999ff] font-black text-xl tracking-tighter font-mono">
                Ae
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    After Effects UI
                  </span>
                  <span className="text-[10px] px-2 py-0.5 rounded-full font-medium bg-[#9999ff]/20 text-[#bfbfff] border border-[#9999ff]/30">
                    Complete Replica
                  </span>
                </div>
                {currentMode === 'after-effects' && (
                  <span className="flex items-center gap-1 text-[11px] font-medium text-[#9999ff]">
                    <Check className="w-3.5 h-3.5" />
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-400 leading-relaxed">
                Authentic, complete Adobe After Effects CC / 2024 desktop workstation.
                Pixel-accurate top menu bar, tool ribbon, Project & Effect Controls tabs,
                Info/Audio/Preview/Effects palettes, and iconic AE timeline with switches,
                modes, pickwhip, and blue scrubbable values.
              </p>
              <div className="mt-2.5 flex items-center gap-3 text-[11px] text-slate-500">
                <span className="flex items-center gap-1">
                  <Monitor className="w-3 h-3 text-indigo-400" />
                  Screen-Fit Responsive
                </span>
                <span>•</span>
                <span className="flex items-center gap-1">
                  <Layers className="w-3 h-3 text-indigo-400" />
                  Classic AE Docks
                </span>
              </div>
            </div>
          </button>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#15181f] flex items-center justify-between text-xs text-slate-400">
          <span>Gesture: <strong>Double-tap with 3 fingers</strong></span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium text-xs transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
