import { useEffect } from 'react';
import {
  AtSign,
  Bell,
  CheckCircle2,
  Heart,
  MessageCircle,
  MessageSquare,
  School,
  Share2,
  ShieldAlert,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import type { NotificationItem, PublicProfileCard } from '../lib/types';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';

interface NotificationToastContainerProps {
  toasts: NotificationItem[];
  onDismiss: (id: string) => void;
  onOpenItem: (item: NotificationItem) => void;
  publicProfiles?: PublicProfileCard[];
}

function getNotificationIcon(item: NotificationItem) {
  const event = item.eventType || '';
  if (event.startsWith('message_')) return MessageSquare;
  if (event.includes('like')) return Heart;
  if (event.includes('comment')) return MessageCircle;
  if (event.includes('share')) return Share2;
  if (event.includes('follow')) return UserPlus;
  if (event === 'mention' || event === 'tag') return AtSign;
  if (event.startsWith('security_')) return ShieldAlert;
  if (event.startsWith('campus_')) return School;
  if (event.startsWith('ai_')) return Sparkles;
  if (event.includes('verification')) return CheckCircle2;
  return Bell;
}

function getIconColorClass(item: NotificationItem) {
  const cat = item.category || 'system';
  if (cat === 'security') return 'text-amber-500 bg-amber-500/10 dark:bg-amber-500/20';
  if (cat === 'messages') return 'text-blue-500 bg-blue-500/10 dark:bg-blue-500/20';
  if (cat === 'social') return 'text-rose-500 bg-rose-500/10 dark:bg-rose-500/20';
  if (cat === 'followers') return 'text-emerald-500 bg-emerald-500/10 dark:bg-emerald-500/20';
  if (cat === 'campus') return 'text-indigo-500 bg-indigo-500/10 dark:bg-indigo-500/20';
  if (cat === 'ai') return 'text-cyan-500 bg-cyan-500/10 dark:bg-cyan-500/20';
  return 'text-slate-500 bg-slate-500/10 dark:bg-slate-500/20';
}

function formatToastTime(isoString: string) {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    return `${diffHr}h ago`;
  } catch {
    return 'Just now';
  }
}

export function NotificationToastContainer({
  toasts,
  onDismiss,
  onOpenItem,
  publicProfiles,
}: NotificationToastContainerProps) {
  // Auto-dismiss toasts after 6.5 seconds
  useEffect(() => {
    if (toasts.length === 0) return;
    const oldest = toasts[0];
    const timer = setTimeout(() => {
      onDismiss(oldest.id);
    }, 6500);
    return () => clearTimeout(timer);
  }, [toasts, onDismiss]);

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Real-time notifications"
      className="fixed top-16 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-full pointer-events-none"
    >
      {toasts.slice(0, 3).map((item) => {
        const Icon = getNotificationIcon(item);
        const iconColor = getIconColorClass(item);
        const isUrgent = item.priority === 'urgent' || item.category === 'security';

        return (
          <div
            key={item.id}
            role="status"
            className={`pointer-events-auto transform transition-all duration-300 ease-out translate-y-0 opacity-100 flex items-start gap-3 p-3.5 rounded-2xl shadow-xl backdrop-blur-md border ${
              isUrgent
                ? 'bg-amber-950/90 text-amber-100 border-amber-500/60 shadow-amber-950/40'
                : 'bg-white/95 dark:bg-[#141C2B]/95 text-slate-900 dark:text-white border-slate-200 dark:border-slate-800 shadow-slate-950/20'
            }`}
          >
            {/* Sender Avatar or Icon */}
            <div className="shrink-0 relative">
              {item.senderAvatar ? (
                <img
                  src={item.senderAvatar}
                  alt={item.senderName || 'Sender'}
                  className="w-10 h-10 rounded-full object-cover border border-white/20 dark:border-slate-700"
                />
              ) : item.senderName ? (
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white font-bold text-xs uppercase shadow-inner">
                  {item.senderName.slice(0, 2)}
                </div>
              ) : (
                <div className={`w-10 h-10 rounded-full flex items-center justify-center ${iconColor}`}>
                  <Icon className="w-5 h-5" />
                </div>
              )}
              {/* Category mini badge */}
              <div
                className={`absolute -bottom-1 -right-1 p-1 rounded-full ${iconColor} border border-white dark:border-slate-900 shadow-sm`}
              >
                <Icon className="w-2.5 h-2.5" />
              </div>
            </div>

            {/* Content Body */}
            <div className="flex-1 min-w-0 pr-1">
              <div className="flex items-baseline justify-between gap-1 mb-0.5">
                <p className="text-xs font-bold truncate leading-tight flex items-center gap-1.5 flex-wrap">
                  <span className="truncate">{item.senderName || item.title}</span>
                  {(isFounderOwnerAccount(item) ||
                    (item.senderId && isFounderOwnerAccount(publicProfiles?.find((p) => p.ownerId === item.senderId)))) && (
                    <FounderBadge size="xs" />
                  )}
                </p>
                <span className="text-[10px] text-slate-400 dark:text-slate-400 shrink-0">
                  {formatToastTime(item.createdAt)}
                </span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-snug">
                {item.body}
              </p>

              {/* Action Buttons */}
              <div className="mt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onOpenItem(item);
                    onDismiss(item.id);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-[11px] font-semibold transition-colors shadow-sm"
                >
                  View
                </button>
                <button
                  type="button"
                  onClick={() => onDismiss(item.id)}
                  className="px-2 py-1 rounded-lg text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-white text-[11px] font-medium transition-colors"
                >
                  Dismiss
                </button>
              </div>
            </div>

            {/* Close Button */}
            <button
              type="button"
              onClick={() => onDismiss(item.id)}
              aria-label="Dismiss notification"
              className="shrink-0 p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
