import React, { useState } from 'react';
import { X, Sparkles, Check, Plus, Cpu, Play, User } from 'lucide-react';
import type { EffectType } from '../types/editor';
import type {
  CommunityPlugin,
  PluginEffectStep,
  PluginParamKeyframeSpec,
} from '../engine/plugins';
import { synthesizePluginFromPrompt } from '../engine/plugins';

export type { CommunityPlugin, PluginEffectStep, PluginParamKeyframeSpec };

interface PluginsManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onApplyPlugin: (plugin: CommunityPlugin) => void;
  communityPlugins: CommunityPlugin[];
  onAddCustomPlugin: (plugin: CommunityPlugin) => void;
  selectedLayerName?: string | null;
}

export const PluginsManagerModal: React.FC<PluginsManagerModalProps> = ({
  isOpen,
  onClose,
  onApplyPlugin,
  communityPlugins,
  onAddCustomPlugin,
  selectedLayerName,
}) => {
  const [activeTab, setActiveTab] = useState<'browse' | 'create'>('browse');
  const [aiPrompt, setAiPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  if (!isOpen) return null;

  const handleGeneratePlugin = async () => {
    if (!aiPrompt.trim()) return;
    setIsGenerating(true);
    setErrorMsg('');
    setSuccessMsg('');

    try {
      let pluginData: any = null;
      try {
        const res = await fetch('/api/plugins/generate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: aiPrompt }),
        });
        if (res.ok) {
          const data = await res.json();
          pluginData = data.plugin;
        }
      } catch {
        // Network fallback
      }

      if (!pluginData || !Array.isArray(pluginData.effects) || pluginData.effects.length === 0) {
        pluginData = synthesizePluginFromPrompt(aiPrompt);
      }
      const parsedEffects: PluginEffectStep[] = Array.isArray(pluginData.effects) && pluginData.effects.length > 0
        ? pluginData.effects.map((ef: any) => {
            const keyframesMap: Record<string, PluginParamKeyframeSpec[]> = {};
            if (Array.isArray(ef.keyframes)) {
              for (const kf of ef.keyframes) {
                if (!kf?.paramKey) continue;
                const key = String(kf.paramKey);
                if (!keyframesMap[key]) keyframesMap[key] = [];
                keyframesMap[key].push({
                  position: Number(kf.position ?? 0),
                  value: Number(kf.value ?? 0),
                  interpolation: 'easyEase',
                });
              }
            }
            return {
              type: (ef.type || 'glow') as EffectType,
              label: ef.label || ef.type,
              params: Array.isArray(ef.params)
                ? ef.params.reduce((acc: Record<string, number>, item: any) => {
                    if (item?.key) acc[item.key] = Number(item.value ?? 50);
                    return acc;
                  }, {})
                : (ef.params || {}),
              ...(Object.keys(keyframesMap).length > 0 ? { keyframes: keyframesMap } : {}),
            };
          })
        : [{ type: 'deepGlow', label: 'AI Glow Pass', params: { radius: 40, exposure: 45, threshold: 35 } }];

      const newPlugin: CommunityPlugin = {
        id: `plug_${Date.now()}`,
        name: pluginData.name || 'Custom AI Plugin',
        description: pluginData.description || aiPrompt,
        author: 'You (AI Created)',
        category: pluginData.category || 'Community AI',
        effects: parsedEffects,
      };

      onAddCustomPlugin(newPlugin);
      setSuccessMsg(`Created "${newPlugin.name}"! Click Apply to use it on your clip.`);
      setAiPrompt('');
      setActiveTab('browse');
    } catch (err: any) {
      setErrorMsg(err.message || 'Failed to generate plugin');
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 select-none">
      <div className="w-full max-w-2xl max-h-[90dvh] bg-[#22242b] border border-white/10 rounded-xl shadow-2xl flex flex-col overflow-hidden text-slate-200">
        {/* Top Bar with Plugins Title + Create Button */}
        <div className="h-11 bg-[#1b1c21] border-b border-white/10 px-3 sm:px-4 flex items-center justify-between shrink-0 gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="w-4 h-4 text-indigo-400 shrink-0" />
            <span className="font-bold text-white text-xs sm:text-sm truncate">Plugins</span>
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400 font-mono">
              {communityPlugins.length}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('browse')}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                activeTab === 'browse'
                  ? 'bg-[#323540] text-white border border-white/15'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              Community
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('create')}
              className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center gap-1 transition-colors shadow-sm ${
                activeTab === 'create'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#1473e6] hover:bg-[#1264c7] text-white'
              }`}
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Create</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="text-slate-400 hover:text-white p-1 rounded transition-colors ml-1"
              aria-label="Close plugins modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-4">
          {successMsg && (
            <div className="mb-3 p-2.5 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}
          {errorMsg && (
            <div className="mb-3 p-2.5 rounded bg-red-500/20 border border-red-500/40 text-red-300 text-xs">
              {errorMsg}
            </div>
          )}

          {activeTab === 'browse' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>
                  User-created plugins ready to edit your clips
                  {selectedLayerName ? ` (Target: ${selectedLayerName})` : ' — select a layer first'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {communityPlugins.map((plug) => (
                  <div
                    key={plug.id}
                    className="p-3 rounded-lg bg-[#282a32] border border-white/10 hover:border-indigo-500/50 flex flex-col justify-between transition-all gap-2"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="font-semibold text-white text-xs truncate">{plug.name}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono shrink-0">
                          {plug.category}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 line-clamp-2 mb-1.5">
                        {plug.description}
                      </p>
                      <div className="flex items-center justify-between text-[10px] text-slate-500">
                        <span className="flex items-center gap-1">
                          <User className="w-3 h-3" />
                          {plug.author}
                        </span>
                        <span>
                          {plug.effects.length} FX pass(es)
                          {plug.effects.some((ef) => ef.keyframes && Object.keys(ef.keyframes).length > 0)
                            ? ' • Keyframed'
                            : ''}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onApplyPlugin(plug);
                        onClose();
                      }}
                      className="w-full py-1.5 rounded bg-[#1473e6] hover:bg-[#1264c7] text-white text-xs font-medium flex items-center justify-center gap-1.5 transition-colors shadow-sm"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Use Plugin on Clip</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3 max-w-xl mx-auto">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-indigo-500/20 text-indigo-400 shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white">Create Plugin with AI</h3>
                  <p className="text-[11px] text-slate-400">
                    Describe what the plugin should do, which parts of the clip to edit, and how it should look.
                  </p>
                </div>
              </div>

              <textarea
                rows={3}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="Example: Make a dark anime edit plugin that adds heavy deep glow on highlights, subtle RGB chromatic aberration split on edges, high contrast, and dark vignette."
                className="w-full bg-[#1b1c22] border border-white/15 rounded-lg p-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />

              <button
                type="button"
                disabled={isGenerating || !aiPrompt.trim()}
                onClick={handleGeneratePlugin}
                className="w-full py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-medium text-xs flex items-center justify-center gap-2 shadow-lg transition-all"
              >
                {isGenerating ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Building Plugin...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Create Plugin</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
