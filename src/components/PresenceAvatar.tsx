import React from 'react';
import { SafeImage } from './SafeImage';
import {
  PRESENCE_DOT_COLORS,
  type PresenceStatus,
  formatLastActiveLabel,
} from '../lib/presenceUtils';

interface PresenceAvatarProps {
  src?: string | null;
  name: string;
  sizeClass?: string;
  dotSizeClass?: string;
  ringClass?: string;
  textClass?: string;
  status?: PresenceStatus;
  lastSeenAt?: string | null;
  labelOverride?: string;
  showIndicator?: boolean;
  onClick?: () => void;
  className?: string;
  fallbackIcon?: React.ReactNode;
}

/**
 * Reusable Messenger-style avatar with unclipped outer presence indicator:
 * - Green (#10B981 / bg-emerald-500): Online
 * - Red (#EF4444 / bg-rose-500): Offline
 * - Grey (#94A3B8 / bg-slate-400): Status unavailable or hidden by privacy settings
 */
export const PresenceAvatar: React.FC<PresenceAvatarProps> = ({
  src,
  name,
  sizeClass = 'w-10 h-10',
  dotSizeClass = 'w-3 h-3',
  ringClass = 'ring-2 ring-white dark:ring-[#141C2B]',
  textClass = 'text-xs',
  status = 'hidden',
  lastSeenAt,
  labelOverride,
  showIndicator = true,
  onClick,
  className = '',
  fallbackIcon,
}) => {
  const safeName = (name || 'S').trim();
  const initials = safeName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('') || 'S';

  const statusLabel = labelOverride || formatLastActiveLabel(status, lastSeenAt);
  const dotColor = PRESENCE_DOT_COLORS[status] || PRESENCE_DOT_COLORS.hidden;

  const Wrapper = onClick ? 'button' : 'div';
  const wrapperProps = onClick
    ? { type: 'button' as const, onClick, 'aria-label': `${safeName} — ${statusLabel}` }
    : {};

  return (
    <Wrapper
      {...wrapperProps}
      className={`relative ${sizeClass} shrink-0 ${onClick ? 'cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#1877F2]/50 rounded-full' : ''} ${className}`}
    >
      <div
        className={`w-full h-full rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white ${textClass} font-bold flex items-center justify-center`}
      >
        {src ? (
          <SafeImage src={src} alt={safeName} className="w-full h-full object-cover" />
        ) : fallbackIcon ? (
          fallbackIcon
        ) : (
          initials.slice(0, 1)
        )}
      </div>
      {showIndicator && (
        <span
          role="status"
          aria-label={statusLabel}
          title={statusLabel}
          data-presence-status={status}
          className={`absolute -bottom-0.5 -right-0.5 ${dotSizeClass} rounded-full ${dotColor} ${ringClass} transition-colors duration-200`}
        />
      )}
    </Wrapper>
  );
};
