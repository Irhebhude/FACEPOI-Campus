import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  BarChart2,
  Bookmark,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Flag,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Repeat2,
  Send,
  Share2,
  Sparkles,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CampusPost,
  CampusStory,
  PostComment,
  PostMediaItem,
  PublicProfileCard,
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { formatRelativeTime } from '../lib/mediaUtils';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';
import { filterVisibleStories, getPollResults } from '../lib/socialUtils';
import { SafeImage } from './SafeImage';
import { ImageLightbox } from './ImageLightbox';
import { MEDIA_ASSETS } from '../data/seedData';
import {
  STORY_BG,
  StoryCreatorModal,
  StoryViewerModal,
  type CreateStoryPayload,
} from './StoriesView';
import { PresenceAvatar } from './PresenceAvatar';
import { PRESENCE_DOT_COLORS, type ResolvedPresenceView } from '../lib/presenceUtils';
import { FeedSkeleton } from './ViewSkeletons';

interface FeedViewProps {
  activeUniversity: UniversityRecord;
  posts: CampusPost[];
  stories: CampusStory[];
  commentsByPost: Record<string, PostComment[]>;
  activePostCommentsId: string | null;
  onExpandComments: (postId: string | null) => void;
  scope: 'campus' | 'global';
  onScopeChange: (scope: 'campus' | 'global') => void;
  lowBandwidth: boolean;
  authUid: string | null;
  profile: StudentProfile | null;
  isAdmin: boolean;
  publicProfiles: PublicProfileCard[];
  onOpenVerify: () => void;
  onOpenFullComposer: (presetCategory?: CampusPost['category'], editingPost?: CampusPost | null) => void;
  onOpenStoriesDashboard: () => void;
  onDeletePost: (postId: string) => Promise<void>;
  onToggleLike: (post: CampusPost) => Promise<void>;
  onToggleRepost: (post: CampusPost) => Promise<void>;
  onToggleBookmark: (post: CampusPost) => Promise<void>;
  onVotePoll: (post: CampusPost, optionId: string) => Promise<void>;
  onAddComment: (post: CampusPost, body: string) => Promise<void>;
  onCreateStory: (payload: CreateStoryPayload) => Promise<void>;
  onViewStory: (storyId: string) => void;
  onReactStory: (story: CampusStory, emoji: string) => Promise<void>;
  onReplyStory: (story: CampusStory, replyText: string) => Promise<void>;
  onDeleteStory: (storyId: string) => Promise<void>;
  onReportPost: (post: CampusPost, reason: string) => Promise<void>;
  followedUserIds?: string[];
  onToggleFollowAuthor?: (authorId: string, authorName: string) => Promise<void>;
  onSharePost?: (post: CampusPost) => void;
  presenceMap?: Record<string, ResolvedPresenceView>;
  feedLoading?: boolean;
  isRefreshing?: boolean;
  hasMorePosts?: boolean;
  loadingMorePosts?: boolean;
  onLoadMorePosts?: () => void;
}

type ReactionKey = 'like' | 'love' | 'insightful' | 'celebrate';

const CATEGORY_TABS: { id: 'all' | CampusPost['category']; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'campus', label: 'Campus' },
  { id: 'academic', label: 'Academic' },
  { id: 'discussion', label: 'Discussion' },
  { id: 'journalism', label: 'Journalism' },
  { id: 'announcement', label: 'Official' },
];

const REACTION_META: Record<ReactionKey, { label: string; colorClass: string; badge: string }> = {
  like: { label: 'Like', colorClass: 'text-[#1877F2]', badge: '👍' },
  love: { label: 'Love', colorClass: 'text-rose-600', badge: '❤️' },
  insightful: { label: 'Insightful', colorClass: 'text-amber-600', badge: '💡' },
  celebrate: { label: 'Celebrate', colorClass: 'text-emerald-600', badge: '🎉' },
};

function getInitials(name?: string | null): string {
  if (!name) return 'FC';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function FeedView({
  activeUniversity,
  posts,
  stories,
  commentsByPost,
  activePostCommentsId,
  onExpandComments,
  scope,
  onScopeChange,
  lowBandwidth,
  authUid,
  profile,
  isAdmin,
  publicProfiles,
  onOpenVerify,
  onOpenFullComposer,
  onOpenStoriesDashboard,
  onDeletePost,
  onToggleLike,
  onToggleRepost,
  onToggleBookmark,
  onVotePoll,
  onAddComment,
  onCreateStory,
  onViewStory,
  onReactStory,
  onReplyStory,
  onDeleteStory,
  onReportPost,
  followedUserIds = [],
  onToggleFollowAuthor,
  onSharePost,
  presenceMap = {},
  feedLoading = false,
  isRefreshing = false,
  hasMorePosts = false,
  loadingMorePosts = false,
  onLoadMorePosts,
}: FeedViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'all' | CampusPost['category']>('all');
  const [hashtagFilter, setHashtagFilter] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  const [storyCreatorOpen, setStoryCreatorOpen] = useState(false);
  const [viewingStoryId, setViewingStoryId] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reportingPost, setReportingPost] = useState<CampusPost | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reactionPickerPostId, setReactionPickerPostId] = useState<string | null>(null);
  const [localReactions, setLocalReactions] = useState<Record<string, ReactionKey>>({});
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hasMorePosts || loadingMorePosts || !onLoadMorePosts) return;
    const node = loadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          onLoadMorePosts();
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMorePosts, loadingMorePosts, onLoadMorePosts]);

  const firstName = (profile?.fullName || '').trim().split(/\s+/)[0] || '';
  const profileAvatar = profile?.avatarUrl || profile?.avatarDataUrl;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setReportingPost(null);
        setReactionPickerPostId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const scopedPosts =
    scope === 'global'
      ? posts.filter((p) => p.visibility !== 'campus_only' || p.universityId === activeUniversity.id)
      : posts.filter((p) => p.universityId === activeUniversity.id);

  const filteredPosts = scopedPosts.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (hashtagFilter) {
      const normalized = hashtagFilter.toLowerCase();
      const allTags = [...(p.hashtags || []), ...(p.tags || [])];
      const hasTag = allTags.some(
        (t) => (t.startsWith('#') ? t : `#${t}`).toLowerCase() === normalized
      );
      if (!hasTag) return false;
    }
    return true;
  });

  const visibleStories = useMemo(
    () =>
      filterVisibleStories(stories, {
        activeUniversityId: activeUniversity.id,
        scope,
        viewerUid: authUid,
      }),
    [stories, activeUniversity.id, scope, authUid]
  );

  const handleReactionSelect = async (post: CampusPost, reaction: ReactionKey) => {
    setReactionPickerPostId(null);
    if (!authUid) {
      onOpenVerify();
      return;
    }
    const alreadyLiked = post.likedBy.includes(authUid);
    setLocalReactions((prev) => ({ ...prev, [post.id]: reaction }));
    if (!alreadyLiked) {
      await onToggleLike(post);
    }
  };

  const handleShare = (post: CampusPost) => {
    const text = `${post.authorName} on FACEPOI Campus (${activeUniversity.shortName}): ${post.body.slice(0, 140)}`;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopiedId(post.id);
      setTimeout(() => setCopiedId(null), 1800);
    }
    onSharePost?.(post);
  };

  const resolveAuthorAvatar = (authorId: string, embeddedAvatar?: string) => {
    if (embeddedAvatar) return embeddedAvatar;
    if (authorId === profile?.ownerId && profileAvatar) return profileAvatar;
    const card = publicProfiles.find((p) => p.ownerId === authorId);
    return card?.avatarUrl || card?.avatarDataUrl;
  };

  return (
    <div className="space-y-4">
      {/* Full-Screen Composer Entry Card */}
      <section className="fb-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="w-10 h-10 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white flex items-center justify-center font-bold text-xs shrink-0 select-none">
            {profileAvatar ? (
              <SafeImage src={profileAvatar} alt={profile?.fullName || 'Avatar'} className="w-full h-full object-cover" />
            ) : (
              getInitials(profile?.fullName)
            )}
          </div>
          <button
            type="button"
            onClick={() => (authUid ? onOpenFullComposer('campus', null) : onOpenVerify())}
            className="flex-1 h-10 px-4 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] hover:bg-slate-200/80 dark:hover:bg-[#253249] text-left text-sm text-slate-500 dark:text-slate-300 transition-colors truncate"
          >
            {authUid
              ? `What's on your mind${firstName ? `, ${firstName}` : ''}?`
              : `Share something with ${activeUniversity.shortName}…`}
          </button>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800/80 pt-2 grid grid-cols-3 gap-1">
          <button
            type="button"
            onClick={() => (authUid ? onOpenFullComposer('campus', null) : onOpenVerify())}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
          >
            <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Photo / Video</span>
          </button>
          <button
            type="button"
            onClick={() => (authUid ? onOpenFullComposer('academic', null) : onOpenVerify())}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-4 h-4 text-[#1877F2] shrink-0" />
            <span className="truncate">Study Note</span>
          </button>
          <button
            type="button"
            onClick={() => (authUid ? setStoryCreatorOpen(true) : onOpenVerify())}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Story</span>
          </button>
        </div>
      </section>

      {/* Portrait Stories Tray at Top of Home Feed */}
      <section aria-label="Campus stories" className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Campus Stories ({visibleStories.length})
          </h2>
          <button
            type="button"
            onClick={onOpenStoriesDashboard}
            className="text-xs font-semibold text-[#1877F2] hover:underline inline-flex items-center gap-0.5 whitespace-nowrap shrink-0"
          >
            <span>Stories Dashboard</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
          {/* Create Story Card */}
          <button
            type="button"
            onClick={() => (authUid ? setStoryCreatorOpen(true) : onOpenVerify())}
            className="group relative shrink-0 w-[112px] h-[196px] rounded-2xl overflow-hidden fb-card flex flex-col text-left focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
          >
            <div className="relative h-[142px] w-full gradient-campus-hero overflow-hidden">
              {!lowBandwidth && (
                <img
                  src={profileAvatar || MEDIA_ASSETS.heroCampus}
                  alt={activeUniversity.shortName}
                  decoding="async"
                  className="w-full h-full object-cover opacity-75 group-hover:scale-105 transition-transform duration-300"
                />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#07152E]/60 to-transparent" />
              <div className="absolute top-2.5 left-2.5 w-8 h-8 rounded-full overflow-hidden bg-[#1877F2] ring-2 ring-white text-white text-[11px] font-bold flex items-center justify-center">
                {profileAvatar ? (
                  <SafeImage src={profileAvatar} alt="You" className="w-full h-full object-cover" />
                ) : (
                  getInitials(profile?.fullName)
                )}
              </div>
            </div>
            <div className="relative flex-1 bg-white dark:bg-[#141C2B] flex items-end justify-center pb-2.5 px-2">
              <span className="absolute -top-4 left-1/2 -translate-x-1/2 w-8 h-8 rounded-full bg-[#1877F2] text-white border-[3px] border-white dark:border-[#141C2B] flex items-center justify-center shadow-sm group-hover:bg-[#166FE5] transition-colors">
                <Plus className="w-4 h-4 stroke-[2.5]" />
              </span>
              <span className="text-[12px] font-semibold text-slate-900 dark:text-white leading-tight">
                Create story
              </span>
            </div>
          </button>

          {/* Live Student Stories */}
          {visibleStories.map((story) => {
            const mediaSrc = story.mediaUrl || story.mediaDataUrl;
            const isVideo = story.mediaType === 'video' && Boolean(mediaSrc);
            const authorAvatar = resolveAuthorAvatar(story.authorId, story.authorAvatar);

            return (
              <button
                key={story.id}
                type="button"
                onClick={() => setViewingStoryId(story.id)}
                className="group relative shrink-0 w-[112px] h-[196px] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200/70 dark:border-slate-800 shadow-sm text-left focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
              >
                {mediaSrc && isVideo && !lowBandwidth ? (
                  <video
                    src={mediaSrc}
                    muted
                    playsInline
                    preload="metadata"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : mediaSrc && !lowBandwidth ? (
                  <img
                    src={mediaSrc}
                    alt={story.authorName}
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                ) : (
                  <div className={`absolute inset-0 bg-gradient-to-br ${STORY_BG[story.accentTheme || 'blue']}`} />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-slate-950/30" />
                <div className="relative z-10 h-full p-2.5 flex flex-col justify-between">
                  <div className="relative w-9 h-9 rounded-full p-[2px] story-ring-gradient">
                    <div className="w-full h-full rounded-full overflow-hidden bg-[#07152E] text-white text-[10px] font-bold flex items-center justify-center border border-slate-900">
                      {authorAvatar ? (
                        <SafeImage src={authorAvatar} alt={story.authorName} className="w-full h-full object-cover" />
                      ) : (
                        getInitials(story.authorName)
                      )}
                    </div>
                    <span
                      role="status"
                      title={presenceMap[story.authorId]?.label || 'Status unavailable'}
                      data-presence-status={presenceMap[story.authorId]?.status || 'hidden'}
                      className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-slate-900 ${
                        PRESENCE_DOT_COLORS[presenceMap[story.authorId]?.status || 'hidden']
                      }`}
                    />
                  </div>
                  <div className="space-y-0.5">
                    {!mediaSrc && (
                      <p className="text-[11px] text-white/90 leading-snug line-clamp-3 mb-1">
                        {story.caption}
                      </p>
                    )}
                    <p className="text-[12px] font-semibold text-white leading-tight truncate">
                      {story.authorName.split(' ')[0]}
                    </p>
                  </div>
                </div>
              </button>
            );
          })}

          {visibleStories.length === 0 && (
            <div className="flex-1 min-w-[200px] h-[196px] rounded-2xl border border-dashed border-slate-300 dark:border-slate-700/80 bg-white/60 dark:bg-[#141C2B]/60 px-5 flex flex-col items-center justify-center text-center gap-2">
              <Sparkles className="w-5 h-5 text-[#1877F2]" />
              <p className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">
                Share a 24h campus moment
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[210px]">
                No live stories on {activeUniversity.shortName} right now. Yours will appear here instantly.
              </p>
            </div>
          )}
        </div>
      </section>

      {/* Scope & Category Filter Bar */}
      <div className="fb-card rounded-2xl px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex p-0.5 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638]">
            <button
              type="button"
              onClick={() => onScopeChange('campus')}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                scope === 'campus'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{activeUniversity.shortName}</span>
            </button>
            <button
              type="button"
              onClick={() => onScopeChange('global')}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                scope === 'global'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>All Universities</span>
            </button>
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums px-1">
            {filteredPosts.length} {filteredPosts.length === 1 ? 'post' : 'posts'}
          </span>
        </div>

        <div className="flex items-center gap-0.5 sm:gap-1 overflow-x-auto no-scrollbar border-t border-slate-100 dark:border-slate-800/80 pt-2 pr-1">
          {CATEGORY_TABS.map((tab) => {
            const active = categoryFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`h-7 px-2 sm:px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#1877F2]/10 text-[#1877F2] font-semibold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
          {hashtagFilter && (
            <button
              type="button"
              onClick={() => setHashtagFilter(null)}
              className="ml-auto h-7 px-2.5 rounded-lg bg-[#1877F2] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <span>{hashtagFilter}</span>
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {isRefreshing && filteredPosts.length > 0 && (
        <div className="flex items-center justify-center py-0.5">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#1877F2] dark:text-blue-400">
            <Loader2 className="w-3 h-3 animate-spin" />
            <span>Updating feed…</span>
          </span>
        </div>
      )}

      {/* Live Posts Feed, Skeleton Loading, or Honest Empty State */}
      {feedLoading && filteredPosts.length === 0 ? (
        <FeedSkeleton count={3} />
      ) : filteredPosts.length === 0 ? (
        <div className="fb-card rounded-2xl p-8 sm:p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-[#1877F2]/10 text-[#1877F2] mx-auto flex items-center justify-center">
            <Sparkles className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {hashtagFilter || categoryFilter !== 'all'
                ? 'No matching posts in this filter'
                : `No posts yet on ${scope === 'global' ? 'FACEPOI Campus' : activeUniversity.shortName}`}
            </h3>
            <p className="text-sm text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
              {hashtagFilter || categoryFilter !== 'all'
                ? 'Clear the filter to see all live posts from your campus community.'
                : 'Start the first live conversation with notes, photos, polls, or campus news.'}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1">
            {(hashtagFilter || categoryFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setHashtagFilter(null);
                }}
                className="h-9 px-4 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-200 dark:hover:bg-[#253249] transition-colors"
              >
                Reset filters
              </button>
            )}
            <button
              type="button"
              onClick={() => (authUid ? onOpenFullComposer('campus', null) : onOpenVerify())}
              className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold transition-colors"
            >
              {authUid ? 'Open Full Post Studio' : 'Sign in to post'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPosts.map((post) => {
            const isLiked = authUid ? post.likedBy.includes(authUid) : false;
            const isReposted = authUid ? post.repostedBy.includes(authUid) : false;
            const isBookmarked = authUid ? post.bookmarkedBy.includes(authUid) : false;
            const canEditOrDelete = Boolean(authUid && (post.authorId === authUid || isAdmin));
            const expanded = activePostCommentsId === post.id;
            const comments = commentsByPost[post.id] || [];
            const activeReaction = isLiked ? localReactions[post.id] || 'like' : null;
            const reactionMeta = activeReaction ? REACTION_META[activeReaction] : null;
            const hasEngagement =
              post.likesCount > 0 || post.commentsCount > 0 || post.repostsCount > 0;

            const authorAvatar = resolveAuthorAvatar(post.authorId, post.authorAvatar);
            const mediaList: PostMediaItem[] =
              post.mediaItems && post.mediaItems.length > 0
                ? post.mediaItems
                : post.mediaDataUrl
                  ? [{ url: post.mediaDataUrl, type: post.mediaType === 'video' ? 'video' : 'image' }]
                  : [];

            const pollResults = post.poll ? getPollResults(post.poll) : null;

            return (
              <article key={post.id} className="fb-card rounded-2xl overflow-hidden">
                {/* Post Header */}
                <div className="px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PresenceAvatar
                      src={authorAvatar}
                      name={post.authorName}
                      sizeClass="w-10 h-10"
                      dotSizeClass="w-3 h-3"
                      ringClass="ring-2 ring-white dark:ring-[#141C2B]"
                      status={presenceMap[post.authorId]?.status || 'hidden'}
                      lastSeenAt={presenceMap[post.authorId]?.lastSeenAt}
                      labelOverride={presenceMap[post.authorId]?.label}
                      onClick={() =>
                        authorAvatar && setLightboxImage({ src: authorAvatar, alt: post.authorName })
                      }
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap leading-tight">
                        <span className="font-bold text-[14px] text-slate-900 dark:text-white truncate">
                          {post.authorName}
                        </span>
                        {(isFounderOwnerAccount(post) ||
                          isFounderOwnerAccount(publicProfiles.find((p) => p.ownerId === post.authorId))) && (
                          <FounderBadge size="xs" />
                        )}
                        {post.authorVerified && (
                          <BadgeCheck
                            className="w-4 h-4 text-[#1877F2] shrink-0"
                            aria-label="Verified student"
                          />
                        )}
                        {(post.feeling || post.activity) && (
                          <span className="text-xs text-slate-500 dark:text-slate-400 font-normal">
                            is {post.feeling ? `feeling ${post.feeling}` : ''}
                            {post.feeling && post.activity ? ' · ' : ''}
                            {post.activity || ''}
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 flex items-center gap-1 flex-wrap mt-0.5 leading-tight">
                        <span>{formatRelativeTime(post.createdAt)}</span>
                        {post.isEdited && <span className="italic">(edited)</span>}
                        <span>·</span>
                        <span className="capitalize">{post.category}</span>
                        {post.department || post.authorFaculty ? (
                          <>
                            <span>·</span>
                            <span className="truncate max-w-[160px]">
                              {post.department || post.authorFaculty}
                            </span>
                          </>
                        ) : null}
                        {post.location && (
                          <>
                            <span>·</span>
                            <span className="inline-flex items-center gap-0.5">
                              <MapPin className="w-3 h-3 text-rose-500" />
                              {post.location}
                            </span>
                          </>
                        )}
                        <span>·</span>
                        {post.visibility === 'campus_only' ? (
                          <Lock className="w-3 h-3 inline shrink-0" aria-label="Campus only post" />
                        ) : (
                          <Globe className="w-3 h-3 inline shrink-0" aria-label="Public post" />
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    {onToggleFollowAuthor && post.authorId !== authUid && (
                      <button
                        type="button"
                        onClick={() =>
                          authUid ? onToggleFollowAuthor(post.authorId, post.authorName) : onOpenVerify()
                        }
                        className={`px-2.5 h-7 rounded-lg text-[11px] font-semibold mr-1 transition-colors whitespace-nowrap shrink-0 ${
                          followedUserIds.includes(post.authorId)
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                            : 'bg-[#1877F2]/10 text-[#1877F2] hover:bg-[#1877F2]/20'
                        }`}
                      >
                        {followedUserIds.includes(post.authorId) ? 'Following' : 'Follow'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => (authUid ? onToggleBookmark(post) : onOpenVerify())}
                      title={isBookmarked ? 'Remove bookmark' : 'Save post'}
                      aria-label={isBookmarked ? 'Remove bookmark' : 'Save post'}
                      className={`w-8 h-8 rounded-full flex items-center justify-center hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] transition-colors ${
                        isBookmarked ? 'text-[#1877F2]' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      <Bookmark className={`w-4 h-4 ${isBookmarked ? 'fill-[#1877F2]' : ''}`} />
                    </button>
                    {canEditOrDelete && (
                      <button
                        type="button"
                        onClick={() => onOpenFullComposer(post.category, post)}
                        title="Edit post"
                        aria-label="Edit post"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-[#1877F2] hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                    {canEditOrDelete && (
                      <button
                        type="button"
                        onClick={() => onDeletePost(post.id)}
                        title="Delete post"
                        aria-label="Delete post"
                        className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setReportingPost(post)}
                      title="Report post"
                      aria-label="Report post"
                      className="w-8 h-8 rounded-full flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/30 transition-colors"
                    >
                      <Flag className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Post Body & Hashtags */}
                <div className="px-4 pb-3 space-y-2">
                  <p className="text-[15px] text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {post.body}
                  </p>
                  {((post.hashtags?.length || 0) > 0 || (post.tags?.length || 0) > 0) && (
                    <div className="flex flex-wrap gap-2">
                      {Array.from(new Set([...(post.hashtags || []), ...(post.tags || [])])).map((tag) => {
                        const formatted = tag.startsWith('#') ? tag : `#${tag}`;
                        return (
                          <button
                            key={tag}
                            type="button"
                            onClick={() =>
                              setHashtagFilter((curr) => (curr === formatted ? null : formatted))
                            }
                            className="text-[13px] font-medium text-[#1877F2] dark:text-[#60A5FA] hover:underline"
                          >
                            {formatted}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Interactive Poll Card */}
                {post.poll && pollResults && (
                  <div className="mx-4 mb-3 p-3.5 rounded-2xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200/80 dark:border-slate-800 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <BarChart2 className="w-4 h-4 text-[#1877F2]" />
                        <span>{post.poll.question}</span>
                      </p>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {pollResults.totalVotes} {pollResults.totalVotes === 1 ? 'vote' : 'votes'}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {pollResults.options.map((opt) => {
                        const rawOpt = post.poll?.options.find((o) => o.id === opt.id);
                        const isSelected = Boolean(authUid && rawOpt?.voterIds.includes(authUid));
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => (authUid ? onVotePoll(post, opt.id) : onOpenVerify())}
                            className={`relative w-full h-9 px-3 rounded-xl border text-left overflow-hidden flex items-center justify-between text-xs font-semibold transition-colors ${
                              isSelected
                                ? 'border-[#1877F2] text-[#1877F2] dark:text-white'
                                : 'border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-[#1877F2]/60'
                            }`}
                          >
                            <div
                              className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                                isSelected ? 'bg-[#1877F2]/20' : 'bg-slate-200/70 dark:bg-slate-800/70'
                              }`}
                              style={{ width: `${opt.percentage}%` }}
                            />
                            <span className="relative z-10 truncate pr-2 flex items-center gap-1.5">
                              {isSelected && <Check className="w-3.5 h-3.5 text-[#1877F2]" />}
                              {opt.text}
                            </span>
                            <span className="relative z-10 text-[11px] tabular-nums">{opt.percentage}%</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* GIF Attachment */}
                {post.gifUrl && !lowBandwidth && (
                  <div className="bg-slate-100 dark:bg-slate-950 flex justify-center">
                    <img
                      src={post.gifUrl}
                      alt="GIF attachment"
                      loading="lazy"
                      decoding="async"
                      className="max-h-[420px] object-contain"
                    />
                  </div>
                )}

                {/* Multi-Media Photos & Videos */}
                {mediaList.length > 0 && (
                  <div
                    className={`bg-slate-100 dark:bg-slate-950 grid gap-1 ${
                      mediaList.length === 1
                        ? 'grid-cols-1'
                        : 'grid-cols-2'
                    }`}
                  >
                    {mediaList.map((m, idx) => (
                      <div key={`${m.url}-${idx}`} className="overflow-hidden">
                        {m.type === 'video' ? (
                          <video
                            src={m.url}
                            controls
                            playsInline
                            preload="metadata"
                            className="w-full max-h-[460px] object-cover bg-black"
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => setLightboxImage({ src: m.url, alt: post.authorName })}
                            className="w-full block focus:outline-none"
                          >
                            <SafeImage
                              src={m.url}
                              alt={m.name || `Attachment by ${post.authorName}`}
                              lowBandwidth={lowBandwidth}
                              className="w-full max-h-[480px] object-cover"
                            />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* Engagement Summary Row */}
                {hasEngagement && (
                  <div className="px-4 py-2 flex items-center justify-between text-[12px] text-slate-500 dark:text-slate-400 tabular-nums">
                    <span className="inline-flex items-center gap-1.5">
                      {post.likesCount > 0 && (
                        <>
                          <span className="w-[18px] h-[18px] rounded-full bg-[#1877F2] text-white inline-flex items-center justify-center">
                            <ThumbsUp className="w-2.5 h-2.5 fill-white" />
                          </span>
                          <span>{post.likesCount}</span>
                        </>
                      )}
                    </span>
                    <div className="flex items-center gap-3">
                      {post.commentsCount > 0 && (
                        <button
                          type="button"
                          onClick={() => onExpandComments(expanded ? null : post.id)}
                          className="hover:underline"
                        >
                          {post.commentsCount} {post.commentsCount === 1 ? 'comment' : 'comments'}
                        </button>
                      )}
                      {post.repostsCount > 0 && (
                        <span>
                          {post.repostsCount} {post.repostsCount === 1 ? 'repost' : 'reposts'}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Action Bar */}
                <div className="mx-3 py-1 border-t border-slate-100 dark:border-slate-800/80 grid grid-cols-4 gap-0.5 relative">
                  <div
                    className="relative"
                    onMouseEnter={() => setReactionPickerPostId(post.id)}
                    onMouseLeave={() =>
                      setReactionPickerPostId((curr) => (curr === post.id ? null : curr))
                    }
                  >
                    {reactionPickerPostId === post.id && (
                      <div className="absolute bottom-full left-0 mb-1.5 z-20 flex items-center gap-1 px-2 py-1.5 rounded-full bg-white dark:bg-[#1C2638] border border-slate-200 dark:border-slate-700 shadow-lg">
                        {(Object.keys(REACTION_META) as ReactionKey[]).map((key) => (
                          <button
                            key={key}
                            type="button"
                            title={REACTION_META[key].label}
                            aria-label={`React ${REACTION_META[key].label}`}
                            onClick={() => handleReactionSelect(post, key)}
                            className="w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-700/70 hover:scale-125 transition-transform flex items-center justify-center text-base"
                          >
                            {REACTION_META[key].badge}
                          </button>
                        ))}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => (authUid ? onToggleLike(post) : onOpenVerify())}
                      className={`w-full h-9 rounded-lg hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors ${
                        reactionMeta
                          ? reactionMeta.colorClass
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {reactionMeta && activeReaction !== 'like' ? (
                        <span className="text-sm leading-none">{reactionMeta.badge}</span>
                      ) : (
                        <ThumbsUp className={`w-4 h-4 ${isLiked ? 'fill-[#1877F2]' : ''}`} />
                      )}
                      <span>{reactionMeta ? reactionMeta.label : 'Like'}</span>
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onExpandComments(expanded ? null : post.id)}
                    className={`h-9 rounded-lg hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors ${
                      expanded ? 'text-[#1877F2]' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Comment</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => (authUid ? onToggleRepost(post) : onOpenVerify())}
                    className={`h-9 rounded-lg hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold transition-colors ${
                      isReposted ? 'text-emerald-600' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Repeat2 className="w-4 h-4" />
                    <span>Repost</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleShare(post)}
                    className="h-9 rounded-lg hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-1.5 text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    {copiedId === post.id ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-600">Copied</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="w-4 h-4" />
                        <span>Share</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Threaded Comments Drawer */}
                {expanded && (
                  <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800/80 space-y-3 bg-slate-50/70 dark:bg-[#0F1624]">
                    {comments.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No comments yet. Be the first to reply.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {comments.map((c) => {
                          const cAvatar = resolveAuthorAvatar(c.authorId, c.authorAvatar);
                          return (
                            <div key={c.id} className="flex items-start gap-2">
                              <PresenceAvatar
                                src={cAvatar}
                                name={c.authorName}
                                sizeClass="w-8 h-8"
                                dotSizeClass="w-2.5 h-2.5"
                                ringClass="ring-2 ring-slate-50 dark:ring-[#0F1624]"
                                status={presenceMap[c.authorId]?.status || 'hidden'}
                                lastSeenAt={presenceMap[c.authorId]?.lastSeenAt}
                                labelOverride={presenceMap[c.authorId]?.label}
                                className="mt-0.5"
                              />
                              <div className="min-w-0">
                                <div className="inline-block rounded-2xl bg-[#F0F2F5] dark:bg-[#1C2638] px-3 py-2 text-[13px] max-w-full">
                                  <div className="flex items-center gap-1.5 flex-wrap font-bold text-slate-900 dark:text-white text-[12px]">
                                    <span>{c.authorName}</span>
                                    {(isFounderOwnerAccount(c) ||
                                      isFounderOwnerAccount(publicProfiles.find((p) => p.ownerId === c.authorId))) && (
                                      <FounderBadge size="xs" />
                                    )}
                                    {c.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" aria-label="Verified student" />}
                                  </div>
                                  <p className="text-slate-800 dark:text-slate-200 mt-0.5 whitespace-pre-wrap break-words">
                                    {c.body}
                                  </p>
                                </div>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 px-2 mt-0.5">
                                  {c.universityShortName} · {formatRelativeTime(c.createdAt)}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (!authUid) {
                          onOpenVerify();
                          return;
                        }
                        if (!commentDraft.trim() || commentSubmitting) return;
                        setCommentSubmitting(true);
                        try {
                          await onAddComment(post, commentDraft.trim());
                          setCommentDraft('');
                        } finally {
                          setCommentSubmitting(false);
                        }
                      }}
                      className="flex items-center gap-2"
                    >
                      <div className="w-8 h-8 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                        {profileAvatar ? (
                          <SafeImage src={profileAvatar} alt="You" className="w-full h-full object-cover" />
                        ) : (
                          getInitials(profile?.fullName)
                        )}
                      </div>
                      <input
                        type="text"
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        placeholder={authUid ? 'Write a comment…' : 'Sign in to reply…'}
                        className="flex-1 h-9 px-3.5 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
                      />
                      <button
                        type="submit"
                        disabled={commentSubmitting || !commentDraft.trim()}
                        aria-label="Send comment"
                        className="w-9 h-9 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white flex items-center justify-center shrink-0 disabled:opacity-40 transition-colors"
                      >
                        <Send className="w-4 h-4" />
                      </button>
                    </form>
                  </div>
                )}
              </article>
            );
          })}
          {hasMorePosts && onLoadMorePosts && (
            <div ref={loadMoreRef} className="py-3 flex justify-center">
              <button
                type="button"
                disabled={loadingMorePosts}
                onClick={onLoadMorePosts}
                className="h-9 px-5 rounded-xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 hover:border-[#1877F2] text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 transition-colors disabled:opacity-60"
              >
                {loadingMorePosts && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1877F2]" />}
                <span>{loadingMorePosts ? 'Loading more posts…' : 'Load more posts'}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Story Creator & Viewer Modals */}
      <StoryCreatorModal
        open={storyCreatorOpen}
        onClose={() => setStoryCreatorOpen(false)}
        activeUniversity={activeUniversity}
        authUid={authUid}
        onOpenVerify={onOpenVerify}
        onCreateStory={onCreateStory}
      />

      <StoryViewerModal
        stories={visibleStories}
        initialStoryId={viewingStoryId}
        authUid={authUid}
        isAdmin={isAdmin}
        publicProfiles={publicProfiles}
        onClose={() => setViewingStoryId(null)}
        onViewStory={onViewStory}
        onReactStory={onReactStory}
        onReplyStory={onReplyStory}
        onDeleteStory={onDeleteStory}
      />

      {/* Full-Size Photo Lightbox */}
      <ImageLightbox
        src={lightboxImage?.src || null}
        alt={lightboxImage?.alt}
        onClose={() => setLightboxImage(null)}
      />

      {/* Report Post Modal */}
      {reportingPost && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
          onClick={() => setReportingPost(null)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!authUid) {
                onOpenVerify();
                return;
              }
              if (reportReason.trim().length < 5) return;
              await onReportPost(reportingPost, reportReason.trim());
              setReportReason('');
              setReportingPost(null);
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md fb-card rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <h3 className="font-bold text-slate-900 dark:text-white text-sm">Report Post</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Flag spam, misinformation, harassment, or policy violations for moderation review.
            </p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              placeholder="Explain why this post should be reviewed…"
              className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F0F2F5] dark:bg-[#1C2638] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500/40"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportingPost(null)}
                className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
              >
                Submit Report
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
