import React from 'react';
import { ArrowLeft, Code2 } from 'lucide-react';
import { AlteoLogoMark } from './Icons';

interface DevsPageProps {
  accentColorHex: string;
  onBack: () => void;
}

export const DevsPage: React.FC<DevsPageProps> = ({ accentColorHex, onBack }) => {
  return (
    <div className="h-full w-full flex flex-col bg-[#080a0e] text-[#e6e8ec] overflow-hidden select-none">
      {/* Top Header */}
      <header className="h-12 px-4 sm:px-6 border-b border-white/[0.06] bg-[#0a0d12]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0 pt-safe">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to workspace"
            className="h-8 px-2.5 rounded-lg hover:bg-white/[0.06] text-xs font-medium text-slate-300 hover:text-white inline-flex items-center gap-1.5 transition-colors shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="h-3.5 w-px bg-white/[0.08] hidden sm:block" />

          <div className="flex items-center gap-2 min-w-0">
            <AlteoLogoMark className="w-4 h-4 text-[#22d3ee] shrink-0" />
            <span className="text-xs font-medium tracking-tight text-slate-200 whitespace-nowrap">
              Alteo Studio
            </span>
          </div>
        </div>

        <span className="text-xs font-normal text-slate-400">Devs & Credits</span>
      </header>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto flex items-center justify-center p-6">
        <section className="animate-card-in w-full max-w-md rounded-xl border border-white/[0.07] bg-[#0e1118] p-7 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <Code2 className="w-5 h-5 shrink-0" style={{ color: accentColorHex }} />
            <div>
              <p className="text-[11px] font-normal text-slate-400">
                Alteo Studio Team
              </p>
              <h1 className="text-lg font-medium tracking-tight text-white">Credits & Developers</h1>
            </div>
          </div>

          <div className="py-3 border-y border-white/[0.06] space-y-2.5 font-mono-tabular text-sm">
            <p className="text-white font-medium">
              Ceo & founder: Alteo
            </p>
            <p className="text-slate-300">
              co-owner: luke.ffx
            </p>
            <p className="text-slate-300">
              bug tester: kawasaki and luke.ffx
            </p>
            <p className="text-slate-300">
              beta tester: Xavi And Shad
            </p>
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="button"
              onClick={onBack}
              style={{ backgroundColor: accentColorHex }}
              className="h-9 px-5 rounded-lg text-xs font-medium text-[#06080b] inline-flex items-center gap-1.5 transition-[filter,transform] duration-150 hover:brightness-110 active:scale-95"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return</span>
            </button>
          </div>
        </section>
      </main>
    </div>
  );
};
