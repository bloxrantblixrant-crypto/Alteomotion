import React from 'react';

export const AlteoLogoMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="2" width="24" height="24" rx="5" fill="#141821" stroke="#334155" strokeWidth="1.5" />
    <path d="M9.5 20L14 7.5L18.5 20" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M11 16H17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M21.5 11.5L23.5 13.5L21.5 15.5L19.5 13.5Z" fill="#a3e635" />
  </svg>
);

export const StopwatchIcon: React.FC<{ active?: boolean; className?: string }> = ({
  active = false,
  className = 'w-3.5 h-3.5',
}) => (
  <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
    <path d="M6 1.5H10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <path d="M8 1.5V3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    <circle
      cx="8"
      cy="9"
      r="5.2"
      fill={active ? 'currentColor' : 'none'}
      fillOpacity={active ? 0.2 : 0}
      stroke="currentColor"
      strokeWidth="1.35"
    />
    <path d="M8 6.2V9.1L10 10.3" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const KeyframeDiamondIcon: React.FC<{
  filled?: boolean;
  className?: string;
}> = ({ filled = false, className = 'w-3 h-3' }) => (
  <svg viewBox="0 0 12 12" fill="none" className={className} aria-hidden="true">
    <path
      d="M6 1.2L10.8 6L6 10.8L1.2 6Z"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.35"
      strokeLinejoin="round"
    />
  </svg>
);
