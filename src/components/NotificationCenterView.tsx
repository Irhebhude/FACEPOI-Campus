import { useMemo, useState } from 'react';
import {
  AtSign,
  Bell,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Filter,
  Heart,
  MessageCircle,
  MessageSquare,
  School,
  Settings,
  Share2,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type { NotificationItem, PublicProfileCard } from '../lib/types';
import { PresenceAvatar } from './PresenceAvatar';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';
import type { ResolvedPresenceView } from '../lib/presenceUtils';

interface NotificationCenterViewProps {
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkAsRead: (id: string) => void;
  onMarkAllAsRead: () => void;
  onDeleteNotification: (id: string) => void;
  onOpenItem: (item: NotificationItem) => void;
  onOpenSettings?: () => void;
  presenceMap?: Record<string, ResolvedPresenceView>;
  publicProfiles?: PublicProfileCard[];
}

type FilterKey =
  | 'all'
  | 'unread'
  | 'messages'
  | 'social'
  | 'comments'
  | 'followers'
  | 'mentions'
  | 'security'
  | 'campus'
  | 'ai';

const FILTER_TABS: Array<{ id: FilterKey; label: string; icon: any }> = [
  { id: 'all', label: 'All', icon: Bell },
  { id: 'unread', label: 'Unread', icon: CheckCircle2 },
  { id: 'messages', label: 'Messages', icon: MessageSquare },
  { id: 'social', label: 'Likes & Reactions', icon: Heart },
  { id: 'comments', label: 'Comments', icon: MessageCircle },
  { id: 'followers', label: 'Followers', icon: UserPlus },
  { id: 'mentions', label: 'Mentions & Tags', icon: AtSign },
  { id: 'security', label: 'Security Alerts', icon: ShieldAlert },
  { id: 'campus', label: 'Campus Updates', icon: School },
  { id: 'ai', label: 'Campus AI', icon: Sparkles },
];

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

function formatNotificationTime(isoString: string): string {
  try {
    const diffMs = Date.now() - new Date(isoString).getTime();
    const diffSec = Math.floor(diffMs / 1000);
    if (diffSec < 60) return 'Just now';
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.floor(diffHr / 24);
    if (diffDays < 7) return `${diffDays}d ago`;
    return new Date(isoString).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return 'Recently';
  }
}

export function NotificationCenterView({
  notifications,
  unreadCount,
  onMarkAsRead,
  onMarkAllAsRead,
  onDeleteNotification,
  onOpenItem,
  onOpenSettings,
  presenceMap = {},
  publicProfiles = [],
}: NotificationCenterViewProps) {
  const [selectedFilter, setSelectedFilter] = useState<FilterKey>('all');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 15;

  const filteredNotifications = useMemo(() => {
    return notifications.filter((item) => {
      if (selectedFilter === 'all') return true;
      if (selectedFilter === 'unread') return !item.read;
      if (selectedFilter === 'messages') {
        return item.category === 'messages' || item.eventType?.startsWith('message_');
      }
      if (selectedFilter === 'social') {
        return (
          item.category === 'social' &&
          (item.eventType?.includes('like') || item.eventType?.includes('reaction'))
        );
      }
      if (selectedFilter === 'comments') {
        return item.eventType?.includes('comment');
      }
      if (selectedFilter === 'followers') {
        return item.category === 'followers' || item.eventType?.includes('follow');
      }
      if (selectedFilter === 'mentions') {
        return item.eventType === 'mention' || item.eventType === 'tag';
      }
      if (selectedFilter === 'security') {
        return item.category === 'security' || item.eventType?.startsWith('security_');
      }
      if (selectedFilter === 'campus') {
        return item.category === 'campus' || item.eventType?.startsWith('campus_');
      }
      if (selectedFilter === 'ai') {
        return item.category === 'ai' || item.eventType?.startsWith('ai_');
      }
      return true;
    });
  }, [notifications, selectedFilter]);

  const displayedNotifications = useMemo(() => {
    return filteredNotifications.slice(0, page * PAGE_SIZE);
  }, [filteredNotifications, page]);

  const hasMore = displayedNotifications.length < filteredNotifications.length;

  return (
    <div className="space-y-4">
      {/* Header bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-blue-500/10 dark:bg-blue-500/20 text-[#1877F2] flex items-center justify-center">
            <Bell className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-white leading-tight">
                Notification Center
              </h2>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-[#1877F2] text-white text-[11px] font-bold">
                  {unreadCount} unread
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Live updates across messages, campus community, security alerts &amp; FACEPOI Campus AI.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllAsRead}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#1877F2]" />
              Mark all read
            </button>
          )}
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors"
            >
              <Settings className="w-3.5 h-3.5" />
              Settings
            </button>
          )}
        </div>
      </div>

      {/* Filter tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto md:overflow-visible md:flex-wrap pb-1 no-scrollbar">
        {FILTER_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = selectedFilter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSelectedFilter(tab.id);
                setPage(1);
              }}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold shrink-0 transition-colors ${
                isActive
                  ? 'bg-[#1877F2] text-white shadow-sm'
                  : 'bg-white dark:bg-[#141C2B] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
              {tab.id === 'unread' && unreadCount > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                    isActive ? 'bg-white/20 text-white' : 'bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400'
                  }`}
                >
                  {unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Notification list */}
      {displayedNotifications.length === 0 ? (
        <div className="p-12 text-center rounded-2xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-400">
            <Filter className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No notifications found
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto mt-1">
              {selectedFilter === 'unread'
                ? 'All caught up! You have read all notifications.'
                : selectedFilter === 'security'
                ? 'No security alerts on your account. All systems are secure.'
                : 'Activity across campus, messages, and student interactions will appear here in real time.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {displayedNotifications.map((item) => {
            const Icon = getNotificationIcon(item);
            const iconColor = getIconColorClass(item);
            const isUrgent = item.priority === 'urgent' || item.category === 'security';

            return (
              <div
                key={item.id}
                className={`group flex items-start gap-3 p-3.5 rounded-2xl transition-all duration-200 border ${
                  !item.read
                    ? isUrgent
                      ? 'bg-amber-500/5 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800/60'
                      : 'bg-blue-50/50 dark:bg-blue-950/20 border-blue-200 dark:border-blue-900/50'
                    : 'bg-white dark:bg-[#141C2B] border-slate-200/80 dark:border-slate-800/80 hover:border-slate-300 dark:hover:border-slate-700'
                }`}
              >
                {/* Sender Avatar / Icon */}
                <div className="shrink-0 relative cursor-pointer" onClick={() => onOpenItem(item)}>
                  {item.senderId && (item.senderAvatar || item.senderName) ? (
                    <PresenceAvatar
                      src={item.senderAvatar}
                      name={item.senderName || 'Student'}
                      sizeClass="w-11 h-11"
                      dotSizeClass="w-2.5 h-2.5"
                      ringClass="ring-2 ring-white dark:ring-[#141C2B]"
                      status={presenceMap[item.senderId]?.status || 'hidden'}
                      lastSeenAt={presenceMap[item.senderId]?.lastSeenAt}
                      labelOverride={presenceMap[item.senderId]?.label}
                    />
                  ) : item.senderAvatar ? (
                    <img
                      src={item.senderAvatar}
                      alt={item.senderName || 'Avatar'}
                      className="w-11 h-11 rounded-full object-cover border border-white/40 dark:border-slate-700 shadow-sm"
                    />
                  ) : item.senderName ? (
                    <div className="w-11 h-11 rounded-full bg-gradient-to-br from-blue-600 to-indigo-700 flex items-center justify-center text-white font-bold text-sm uppercase shadow-inner">
                      {item.senderName.slice(0, 2)}
                    </div>
                  ) : (
                    <div className={`w-11 h-11 rounded-2xl flex items-center justify-center ${iconColor}`}>
                      <Icon className="w-5 h-5" />
                    </div>
                  )}

                  {/* Category badge */}
                  <div
                    className={`absolute -bottom-1 -right-1 p-1 rounded-full ${iconColor} border border-white dark:border-slate-900 shadow-xs`}
                  >
                    <Icon className="w-2.5 h-2.5" />
                  </div>
                </div>

                {/* Main Content */}
                <div
                  className="flex-1 min-w-0 cursor-pointer"
                  onClick={() => onOpenItem(item)}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <p className="text-xs font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5 flex-wrap">
                      {item.senderName ? <span>{item.senderName}</span> : null}
                      {(isFounderOwnerAccount(item) ||
                        (item.senderId && isFounderOwnerAccount(publicProfiles?.find((p) => p.ownerId === item.senderId)))) && (
                        <FounderBadge size="xs" />
                      )}
                      {item.senderName ? <span className="text-slate-400">·</span> : null}
                      <span className="truncate">{item.title}</span>
                    </p>
                    <span className="text-[10px] text-slate-400 dark:text-slate-400 shrink-0">
                      {formatNotificationTime(item.createdAt)}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 mt-0.5 leading-snug">
                    {item.body}
                  </p>

                  {/* Metadata Tag / Action Link */}
                  <div className="flex items-center gap-2 mt-2">
                    <span className="text-[10px] font-medium text-[#1877F2] hover:underline flex items-center gap-0.5">
                      Open details
                      <ChevronRight className="w-3 h-3" />
                    </span>
                    {item.targetUniversityId && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-500 uppercase tracking-wider font-semibold">
                        {item.targetUniversityId}
                      </span>
                    )}
                  </div>
                </div>

                {/* Actions & Unread Indicator */}
                <div className="shrink-0 flex items-center gap-1">
                  {!item.read && (
                    <button
                      type="button"
                      onClick={() => onMarkAsRead(item.id)}
                      title="Mark as read"
                      aria-label="Mark notification as read"
                      className="p-1.5 rounded-lg text-blue-600 dark:text-blue-400 hover:bg-blue-100/60 dark:hover:bg-blue-900/40 transition-colors"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onDeleteNotification(item.id)}
                    title="Delete notification"
                    aria-label="Delete notification"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors opacity-0 group-hover:opacity-100 focus:opacity-100"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  {!item.read && (
                    <span
                      title="Unread"
                      className="w-2.5 h-2.5 rounded-full bg-[#1877F2] shrink-0 ml-1"
                    />
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination: Load More */}
      {hasMore && (
        <div className="text-center pt-2">
          <button
            type="button"
            onClick={() => setPage((p) => p + 1)}
            className="px-4 py-2 rounded-xl bg-white dark:bg-[#141C2B] hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors shadow-sm"
          >
            Load older notifications
          </button>
        </div>
      )}
    </div>
  );
}
