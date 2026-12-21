import React from 'react';
import { ShieldCheck } from 'lucide-react';
import {
  FOUNDER_OWNER_BADGE_LABEL,
  FOUNDER_OWNER_TOOLTIP,
} from '../lib/founderUtils';

export interface FounderBadgeProps {
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}

/**
 * Exclusive red verification badge reserved solely for the server-authorized
 * FOUNDER_OWNER account (Prosper Ozoya Irhebhude · FACEPOI CAMPUS).
 * Strictly distinct from the blue academic student verification checkmark.
 */
export const FounderBadge: React.FC<FounderBadgeProps> = ({
  size = 'sm',
  className = '',
}) => {
  const sizeClasses =
    size === 'xs'
      ? 'px-1.5 py-0.5 text-[9px] gap-1 tracking-[0.04em]'
      : size === 'md'
        ? 'px-2.5 py-1 text-[11px] gap-1.5 tracking-[0.05em]'
        : 'px-2 py-0.5 text-[10px] gap-1 tracking-[0.045em]';

  const iconClasses =
    size === 'xs' ? 'w-2.5 h-2.5' : size === 'md' ? 'w-3.5 h-3.5' : 'w-3 h-3';

  return (
    <span
      role="img"
      aria-label={FOUNDER_OWNER_TOOLTIP}
      title={FOUNDER_OWNER_TOOLTIP}
      data-founder-badge="true"
      className={`group relative inline-flex items-center justify-center rounded-md bg-gradient-to-r from-red-700 via-red-600 to-rose-600 text-white font-extrabold uppercase whitespace-nowrap shrink-0 leading-none shadow-sm ring-1 ring-red-500/40 select-none ${sizeClasses} ${className}`}
    >
      <ShieldCheck className={`${iconClasses} shrink-0 text-white`} strokeWidth={2.5} />
      <span>{FOUNDER_OWNER_BADGE_LABEL}</span>
    </span>
  );
};
