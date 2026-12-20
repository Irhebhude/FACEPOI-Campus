import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BadgeCheck,
  Bookmark,
  BookOpen,
  Building2,
  Check,
  Flag,
  Globe,
  Image as ImageIcon,
  Lightbulb,
  MessageCircle,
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
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { compressImageToDataUrl, formatRelativeTime } from '../lib/mediaUtils';
import { SafeImage } from './SafeImage';
import { MEDIA_ASSETS } from '../data/seedData';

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
  onOpenVerify: () => void;
  onCreatePost: (payload: {
    body: string;
    category: CampusPost['category'];
    visibility: 'public' | 'campus_only';
    mediaDataUrl?: string;
    mediaType?: 'image';
    mediaChecksum?: string;
  }) => Promise<void>;
  onDeletePost: (postId: string) => Promise<void>;
  onToggleLike: (post: CampusPost) => Promise<void>;
  onToggleRepost: (post: CampusPost) => Promise<void>;
  onToggleBookmark: (post: CampusPost) => Promise<void>;
  onAddComment: (post: CampusPost, body: string) => Promise<void>;
  onCreateStory: (payload: {
    caption: string;
    accentTheme: CampusStory['accentTheme'];
    mediaDataUrl?: string;
  }) => Promise<void>;
  onReportPost: (post: CampusPost, reason: string) => Promise<void>;
  openComposerSignal?: number;
  onComposerSignalHandled?: () => void;
}

type ReactionKey = 'like' | 'love' | 'insightful' | 'celebrate';

const STORY_BG: Record<CampusStory['accentTheme'], string> = {
  navy: 'from-[#07152E] via-[#0F2752] to-[#1E3A8A]',
  blue: 'from-[#1877F2] via-[#1D4ED8] to-[#0284C7]',
  cyan: 'from-[#0369A1] via-[#0284C7] to-[#06B6D4]',
  violet: 'from-[#6D28D9] via-[#7C3AED] to-[#1877F2]',
};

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
  onOpenVerify,
  onCreatePost,
  onDeletePost,
  onToggleLike,
  onToggleRepost,
  onToggleBookmark,
  onAddComment,
  onCreateStory,
  onReportPost,
  openComposerSignal = 0,
  onComposerSignalHandled,
}: FeedViewProps) {
  const [composerOpen, setComposerOpen] = useState(false);
  const [composerBody, setComposerBody] = useState('');
  const [category, setCategory] = useState<CampusPost['category']>('campus');
  const [mediaDataUrl, setMediaDataUrl] = useState<string | undefined>();
  const [mediaChecksum, setMediaChecksum] = useState<string | undefined>();
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState('');

  const [categoryFilter, setCategoryFilter] = useState<'all' | CampusPost['category']>('all');
  const [hashtagFilter, setHashtagFilter] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState('');
  const [commentSubmitting, setCommentSubmitting] = useState(false);

  const [storyModalOpen, setStoryModalOpen] = useState(false);
  const [storyCaption, setStoryCaption] = useState('');
  const [storyTheme, setStoryTheme] = useState<CampusStory['accentTheme']>('blue');
  const [storyImage, setStoryImage] = useState<string | undefined>();
  const [storyPosting, setStoryPosting] = useState(false);
  const [viewingStory, setViewingStory] = useState<CampusStory | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [reportingPost, setReportingPost] = useState<CampusPost | null>(null);
  const [reportReason, setReportReason] = useState('');
  const [reactionPickerPostId, setReactionPickerPostId] = useState<string | null>(null);
  const [localReactions, setLocalReactions] = useState<Record<string, ReactionKey>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingPhotoPickRef = useRef(false);

  const firstName = (profile?.fullName || '').trim().split(/\s+/)[0] || '';

  // Allow mobile bottom tab "Create" to open the composer directly
  useEffect(() => {
    if (openComposerSignal > 0) {
      if (authUid) {
        setComposerOpen(true);
      } else {
        onOpenVerify();
      }
      onComposerSignalHandled?.();
    }
  }, [openComposerSignal, authUid, onOpenVerify, onComposerSignalHandled]);

  // Close overlays with Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setComposerOpen(false);
        setStoryModalOpen(false);
        setViewingStory(null);
        setReportingPost(null);
        setReactionPickerPostId(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Trigger file picker when opening composer via Photo shortcut
  useEffect(() => {
    if (composerOpen && pendingPhotoPickRef.current) {
      pendingPhotoPickRef.current = false;
      setTimeout(() => fileInputRef.current?.click(), 80);
    }
  }, [composerOpen]);

  const scopedPosts =
    scope === 'global'
      ? posts
      : posts.filter((p) => p.universityId === activeUniversity.id);

  const filteredPosts = scopedPosts.filter((p) => {
    if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
    if (hashtagFilter) {
      const normalized = hashtagFilter.toLowerCase();
      const hasTag = (p.hashtags || []).some((t) =>
        (t.startsWith('#') ? t : `#${t}`).toLowerCase() === normalized
      );
      if (!hasTag) return false;
    }
    return true;
  });

  const visibleStories =
    scope === 'global'
      ? stories
      : stories.filter((s) => s.universityId === activeUniversity.id);

  const openComposerWithPreset = (presetCategory: CampusPost['category'], pickPhoto = false) => {
    if (!authUid) {
      onOpenVerify();
      return;
    }
    setCategory(presetCategory);
    setPostError('');
    pendingPhotoPickRef.current = pickPhoto;
    setComposerOpen(true);
  };

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>, target: 'post' | 'story') => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPostError('');
    try {
      const compressed = await compressImageToDataUrl(file, 960, 220_000);
      if (target === 'post') {
        setMediaDataUrl(compressed.dataUrl);
        setMediaChecksum(compressed.checksum);
      } else {
        setStoryImage(compressed.dataUrl);
      }
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Image compression failed.');
    }
  };

  const handleSubmitPost = async (e: FormEvent) => {
    e.preventDefault();
    setPostError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (composerBody.trim().length < 2) {
      setPostError('Write something to share with your campus.');
      return;
    }
    setPosting(true);
    try {
      await onCreatePost({
        body: composerBody.trim(),
        category,
        visibility: scope === 'campus' ? 'campus_only' : 'public',
        mediaDataUrl,
        mediaType: mediaDataUrl ? 'image' : undefined,
        mediaChecksum,
      });
      setComposerBody('');
      setMediaDataUrl(undefined);
      setMediaChecksum(undefined);
      setComposerOpen(false);
    } catch (err) {
      setPostError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setPosting(false);
    }
  };

  const handleSubmitStory = async (e: FormEvent) => {
    e.preventDefault();
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (!storyCaption.trim()) return;
    setStoryPosting(true);
    try {
      await onCreateStory({
        caption: storyCaption.trim(),
        accentTheme: storyTheme,
        mediaDataUrl: storyImage,
      });
      setStoryCaption('');
      setStoryImage(undefined);
      setStoryModalOpen(false);
    } finally {
      setStoryPosting(false);
    }
  };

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
  };

  return (
    <div className="space-y-4">
      {/* Facebook-style Composer Entry Card */}
      <section className="fb-card rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white flex items-center justify-center font-bold text-xs shrink-0 select-none">
            {getInitials(profile?.fullName)}
          </div>
          <button
            type="button"
            onClick={() => openComposerWithPreset('campus', false)}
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
            onClick={() => openComposerWithPreset('campus', true)}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <ImageIcon className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Photo</span>
          </button>
          <button
            type="button"
            onClick={() => openComposerWithPreset('academic', false)}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <BookOpen className="w-4 h-4 text-[#1877F2] shrink-0" />
            <span className="truncate">Study Note</span>
          </button>
          <button
            type="button"
            onClick={() => (authUid ? setStoryModalOpen(true) : onOpenVerify())}
            className="h-9 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center justify-center gap-2 text-xs sm:text-[13px] font-semibold text-slate-600 dark:text-slate-300 transition-colors"
          >
            <Sparkles className="w-4 h-4 text-amber-500 shrink-0" />
            <span>Story</span>
          </button>
        </div>
      </section>

      {/* Portrait Stories Tray (Facebook / Reels Proportions) */}
      <section aria-label="Campus stories" className="flex items-stretch gap-2.5 overflow-x-auto no-scrollbar pb-0.5">
        {/* Create Story Card */}
        <button
          type="button"
          onClick={() => (authUid ? setStoryModalOpen(true) : onOpenVerify())}
          className="group relative shrink-0 w-[112px] h-[196px] rounded-2xl overflow-hidden fb-card flex flex-col text-left focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
        >
          <div className="relative h-[142px] w-full gradient-campus-hero overflow-hidden">
            {!lowBandwidth && (
              <img
                src={MEDIA_ASSETS.heroCampus}
                alt={activeUniversity.shortName}
                className="w-full h-full object-cover opacity-70 group-hover:scale-105 transition-transform duration-300"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07152E]/60 to-transparent" />
            <div className="absolute top-2.5 left-2.5 w-8 h-8 rounded-full bg-[#1877F2] ring-2 ring-white text-white text-[11px] font-bold flex items-center justify-center">
              {getInitials(profile?.fullName)}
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
        {visibleStories.map((story) => (
          <button
            key={story.id}
            type="button"
            onClick={() => setViewingStory(story)}
            className="group relative shrink-0 w-[112px] h-[196px] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200/70 dark:border-slate-800 shadow-sm text-left focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
          >
            {story.mediaDataUrl && !lowBandwidth ? (
              <img
                src={story.mediaDataUrl}
                alt={story.authorName}
                className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
              />
            ) : (
              <div className={`absolute inset-0 bg-gradient-to-br ${STORY_BG[story.accentTheme]}`} />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-slate-950/20 to-slate-950/30" />
            <div className="relative z-10 h-full p-2.5 flex flex-col justify-between">
              <div className="w-9 h-9 rounded-full p-[2px] story-ring-gradient">
                <div className="w-full h-full rounded-full bg-[#07152E] text-white text-[10px] font-bold flex items-center justify-center border border-slate-900">
                  {getInitials(story.authorName)}
                </div>
              </div>
              <div className="space-y-0.5">
                {!story.mediaDataUrl && (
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
        ))}

        {/* Honest Empty Invite Card when no live stories exist */}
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

      {/* Live Posts Feed or Honest Empty State */}
      {filteredPosts.length === 0 ? (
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
                : 'Start the first live conversation with notes, photos, or campus news.'}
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
              onClick={() => openComposerWithPreset('campus', false)}
              className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold transition-colors"
            >
              {authUid ? 'Write a post' : 'Sign in to post'}
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredPosts.map((post) => {
            const isLiked = authUid ? post.likedBy.includes(authUid) : false;
            const isReposted = authUid ? post.repostedBy.includes(authUid) : false;
            const isBookmarked = authUid ? post.bookmarkedBy.includes(authUid) : false;
            const canDelete = Boolean(authUid && (post.authorId === authUid || isAdmin));
            const expanded = activePostCommentsId === post.id;
            const comments = commentsByPost[post.id] || [];
            const activeReaction = isLiked ? localReactions[post.id] || 'like' : null;
            const reactionMeta = activeReaction ? REACTION_META[activeReaction] : null;
            const hasEngagement =
              post.likesCount > 0 || post.commentsCount > 0 || post.repostsCount > 0;

            return (
              <article key={post.id} className="fb-card rounded-2xl overflow-hidden">
                {/* Post Header */}
                <div className="px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white flex items-center justify-center font-bold text-xs shrink-0 select-none">
                      {getInitials(post.authorName)}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap leading-tight">
                        <span className="font-bold text-[14px] text-slate-900 dark:text-white truncate">
                          {post.authorName}
                        </span>
                        {post.authorVerified && (
                          <BadgeCheck
                            className="w-4 h-4 text-[#1877F2] shrink-0"
                            aria-label="Verified student"
                          />
                        )}
                      </div>
                      <p className="text-[12px] text-slate-500 dark:text-slate-400 flex items-center gap-1 flex-wrap mt-0.5 leading-tight">
                        <span>{formatRelativeTime(post.createdAt)}</span>
                        <span>·</span>
                        <span className="capitalize">{post.category}</span>
                        {post.authorFaculty ? (
                          <>
                            <span>·</span>
                            <span className="truncate max-w-[160px]">{post.authorFaculty}</span>
                          </>
                        ) : null}
                        <span>·</span>
                        <Globe className="w-3 h-3 inline shrink-0" aria-label="Public post" />
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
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
                    {canDelete && (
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

                {/* Post Body */}
                <div className="px-4 pb-3 space-y-2">
                  <p className="text-[15px] text-slate-900 dark:text-slate-100 whitespace-pre-wrap leading-relaxed">
                    {post.body}
                  </p>
                  {post.hashtags?.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {post.hashtags.map((tag) => {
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

                {/* Edge-to-Edge Media */}
                {post.mediaDataUrl && (
                  <div className="bg-slate-100 dark:bg-slate-950">
                    <SafeImage
                      src={post.mediaDataUrl}
                      alt={`Attachment by ${post.authorName}`}
                      lowBandwidth={lowBandwidth}
                      className="w-full max-h-[480px] object-cover"
                    />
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
                  {/* Like + Reaction Popover */}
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
                        {comments.map((c) => (
                          <div key={c.id} className="flex items-start gap-2">
                            <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-100 text-[10px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                              {getInitials(c.authorName)}
                            </div>
                            <div className="min-w-0">
                              <div className="inline-block rounded-2xl bg-[#F0F2F5] dark:bg-[#1C2638] px-3 py-2 text-[13px] max-w-full">
                                <div className="flex items-center gap-1 font-bold text-slate-900 dark:text-white text-[12px]">
                                  <span>{c.authorName}</span>
                                  {c.verified && <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2]" />}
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
                        ))}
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
                      <div className="w-8 h-8 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                        {getInitials(profile?.fullName)}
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
        </div>
      )}

      {/* Hidden reusable file input for Post photo attachments */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => handleImagePick(e, 'post')}
      />

      {/* Elevated Create Post Modal */}
      {composerOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
          onClick={() => setComposerOpen(false)}
        >
          <form
            onSubmit={handleSubmitPost}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg fb-card rounded-2xl overflow-hidden shadow-2xl animate-panel-in"
          >
            <div className="relative h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-center">
              <h2 className="text-[16px] font-bold text-slate-900 dark:text-white">Create post</h2>
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                aria-label="Close composer"
                className="absolute right-3 w-8 h-8 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white flex items-center justify-center font-bold text-xs shrink-0">
                  {getInitials(profile?.fullName)}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {profile?.fullName || 'Student'}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Post audience"
                      value={scope}
                      onChange={(e) => onScopeChange(e.target.value as 'campus' | 'global')}
                      className="h-6 px-2 rounded-md bg-[#F0F2F5] dark:bg-[#1C2638] text-[11px] font-semibold text-slate-700 dark:text-slate-200 focus:outline-none"
                    >
                      <option value="campus">{activeUniversity.shortName} Campus</option>
                      <option value="global">All Universities</option>
                    </select>
                    <select
                      aria-label="Post category"
                      value={category}
                      onChange={(e) => setCategory(e.target.value as CampusPost['category'])}
                      className="h-6 px-2 rounded-md bg-[#F0F2F5] dark:bg-[#1C2638] text-[11px] font-semibold text-slate-700 dark:text-slate-200 focus:outline-none"
                    >
                      <option value="campus">Campus Life</option>
                      <option value="academic">Academic Note</option>
                      <option value="discussion">Discussion</option>
                      <option value="journalism">Student Journalism</option>
                      {isAdmin && <option value="announcement">Official Announcement</option>}
                    </select>
                  </div>
                </div>
              </div>

              <textarea
                rows={4}
                autoFocus
                value={composerBody}
                onChange={(e) => setComposerBody(e.target.value)}
                placeholder={`What's on your mind${firstName ? `, ${firstName}` : ''}? Add #hashtags to organize discussions.`}
                className="w-full resize-none bg-transparent text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none leading-relaxed"
              />

              {mediaDataUrl && (
                <div className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 max-h-60">
                  <img src={mediaDataUrl} alt="Upload preview" className="w-full max-h-60 object-cover" />
                  <button
                    type="button"
                    onClick={() => {
                      setMediaDataUrl(undefined);
                      setMediaChecksum(undefined);
                    }}
                    aria-label="Remove image"
                    className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-950/75 text-white flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}

              {postError && <p className="text-xs text-red-600 dark:text-red-400">{postError}</p>}

              <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700/80">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Add to your post
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach photo"
                    aria-label="Attach photo"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] flex items-center justify-center text-emerald-600"
                  >
                    <ImageIcon className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setCategory('academic')}
                    title="Mark as Academic Note"
                    aria-label="Mark as Academic Note"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] flex items-center justify-center text-[#1877F2]"
                  >
                    <Lightbulb className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={posting || composerBody.trim().length < 2}
                className="w-full h-10 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold transition-colors disabled:opacity-45"
              >
                {posting ? 'Publishing…' : 'Post'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Story Modal */}
      {storyModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
          onClick={() => setStoryModalOpen(false)}
        >
          <form
            onSubmit={handleSubmitStory}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md fb-card rounded-2xl overflow-hidden shadow-2xl animate-panel-in"
          >
            <div className="relative h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-center">
              <h3 className="text-[15px] font-bold text-slate-900 dark:text-white">Create campus story</h3>
              <button
                type="button"
                onClick={() => setStoryModalOpen(false)}
                aria-label="Close story composer"
                className="absolute right-3 w-8 h-8 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-600 dark:text-slate-300 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {/* Live portrait preview */}
              <div
                className={`relative mx-auto w-44 h-64 rounded-2xl overflow-hidden bg-gradient-to-br ${STORY_BG[storyTheme]} text-white shadow-md flex items-center justify-center p-4 text-center`}
              >
                {storyImage && (
                  <img
                    src={storyImage}
                    alt="Story preview"
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )}
                {storyImage && <div className="absolute inset-0 bg-slate-950/40" />}
                <p className="relative z-10 text-sm font-semibold leading-snug line-clamp-5">
                  {storyCaption.trim() || 'Your 24-hour story preview'}
                </p>
              </div>

              <textarea
                rows={2}
                required
                maxLength={240}
                value={storyCaption}
                onChange={(e) => setStoryCaption(e.target.value)}
                placeholder="What is happening on campus right now?"
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F0F2F5] dark:bg-[#1C2638] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
              />

              <div className="flex items-center gap-2">
                {(['navy', 'blue', 'cyan', 'violet'] as const).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() => setStoryTheme(theme)}
                    className={`w-7 h-7 rounded-full bg-gradient-to-br ${STORY_BG[theme]} ${
                      storyTheme === theme ? 'ring-2 ring-offset-2 ring-[#1877F2]' : ''
                    }`}
                    aria-label={`Select ${theme} theme`}
                  />
                ))}
                <label className="ml-auto cursor-pointer text-xs font-semibold text-[#1877F2] inline-flex items-center gap-1.5 hover:underline">
                  <ImageIcon className="w-4 h-4" />
                  <span>{storyImage ? 'Photo attached' : 'Add photo'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImagePick(e, 'story')}
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={storyPosting || !storyCaption.trim()}
                className="w-full h-10 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white font-semibold text-sm disabled:opacity-50"
              >
                {storyPosting ? 'Sharing…' : 'Share to Story (24h)'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Portrait Story Viewer */}
      {viewingStory && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4"
          onClick={() => setViewingStory(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`relative w-full max-w-[360px] h-[580px] max-h-[85vh] rounded-3xl overflow-hidden bg-gradient-to-br ${STORY_BG[viewingStory.accentTheme]} text-white shadow-2xl flex flex-col justify-between`}
          >
            {viewingStory.mediaDataUrl && (
              <img
                src={viewingStory.mediaDataUrl}
                alt={viewingStory.caption}
                className="absolute inset-0 w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-b from-slate-950/60 via-transparent to-slate-950/80" />

            <div className="relative z-10 p-4 space-y-3">
              <div className="h-1 w-full rounded-full bg-white/30 overflow-hidden">
                <div className="h-full bg-white animate-story-bar" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-full bg-[#1877F2] border border-white/60 text-white text-xs font-bold flex items-center justify-center shrink-0">
                    {getInitials(viewingStory.authorName)}
                  </div>
                  <div className="min-w-0">
                    <p className="font-bold text-sm truncate">{viewingStory.authorName}</p>
                    <p className="text-[11px] text-white/75">{formatRelativeTime(viewingStory.createdAt)}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingStory(null)}
                  aria-label="Close story viewer"
                  className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/50 flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative z-10 p-5">
              <p className="text-[16px] font-medium leading-relaxed">{viewingStory.caption}</p>
            </div>
          </div>
        </div>
      )}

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
