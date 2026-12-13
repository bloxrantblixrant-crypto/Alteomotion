import React, { useEffect, useRef, useState } from 'react';
import { computeScrubbedValue } from '../engine/aeTransform';

interface ScrubbableNumberProps {
  value: number;
  onChange: (next: number) => void;
  onBeginGesture?: () => void;
  onCommitGesture?: () => void;
  min?: number;
  max?: number;
  step?: number;
  sensitivity?: number;
  unit?: string;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
}

export const ScrubbableNumber: React.FC<ScrubbableNumberProps> = ({
  value,
  onChange,
  onBeginGesture,
  onCommitGesture,
  min = -Infinity,
  max = Infinity,
  step = 1,
  sensitivity,
  unit = '',
  ariaLabel,
  className = '',
  compact = false,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [isScrubbing, setIsScrubbing] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const formatted = step < 1 ? Number(value.toFixed(2)).toString() : String(Math.round(value));

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const commitDraft = () => {
    const parsed = Number(draft);
    if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
      const clamped = Math.max(min, Math.min(max, parsed));
      const decimals = step < 1 ? Math.min(4, Math.ceil(-Math.log10(step))) : 0;
      const snapped = Number((Math.round(clamped / step) * step).toFixed(decimals));
      onBeginGesture?.();
      onChange(snapped);
      onCommitGesture?.();
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="inline-flex items-center">
        <input
          ref={inputRef}
          type="number"
          aria-label={ariaLabel}
          step={step}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDraft();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setEditing(false);
            }
          }}
          className={`${
            compact ? 'w-11 text-[10px]' : 'w-12 text-[10.5px]'
          } bg-[#111111] border border-[#2680eb] rounded-[2px] px-1 py-0 font-mono-tabular text-right text-[#4ea1ff] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
        />
        {unit && (
          <span className="text-[9.5px] text-[#4ea1ff]/80 font-mono-tabular ml-0.5">{unit}</span>
        )}
      </div>
    );
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    const startX = e.clientX;
    const startVal = value;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) {
        moved = true;
        setIsScrubbing(true);
        onBeginGesture?.();
      }
      const next = computeScrubbedValue(startVal, dx, {
        step,
        min,
        max,
        sensitivity,
        shiftKey: ev.shiftKey,
        altKey: ev.altKey,
      });
      onChange(next);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (moved) {
        setIsScrubbing(false);
        onCommitGesture?.();
      } else {
        setDraft(formatted);
        setEditing(true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onPointerDown={handlePointerDown}
      title="Drag left/right to scrub (Shift: 10×, Alt: 0.1×) or click to type"
      className={`inline-flex items-center justify-end font-mono-tabular text-[#4ea1ff] hover:text-[#7dc4ff] hover:bg-[#161616] rounded-[2px] px-1 py-0 cursor-ew-resize touch-none transition-colors underline decoration-[#4ea1ff]/45 underline-offset-2 ${
        compact ? 'text-[10px]' : 'text-[10.5px]'
      } ${isScrubbing ? 'bg-[#161616] text-[#7dc4ff] decoration-[#7dc4ff]' : ''} ${className}`}
    >
      <span>{formatted}</span>
      {unit && <span className="opacity-80 ml-0.5">{unit}</span>}
    </button>
  );
};
