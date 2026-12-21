import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Building2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Type,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  CampusStory,
  PublicProfileCard,
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { formatRelativeTime, uploadMediaFile } from '../lib/mediaUtils';
import { filterVisibleStories, validateUploadFile } from '../lib/socialUtils';
import { MEDIA_ASSETS } from '../data/seedData';
import { SafeImage } from './SafeImage';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';
import { PRESENCE_DOT_COLORS, type ResolvedPresenceView } from '../lib/presenceUtils';

export const STORY_BG: Record<CampusStory['accentTheme'], string> = {
  navy: 'from-[#07152E] via-[#0F2752] to-[#1E3A8A]',
  blue: 'from-[#1877F2] via-[#1D4ED8] to-[#0284C7]',
  cyan: 'from-[#0369A1] via-[#0284C7] to-[#06B6D4]',
  violet: 'from-[#6D28D9] via-[#7C3AED] to-[#1877F2]',
};

const STORY_REACTIONS = ['❤️', '😂', '🔥', '👏', '😮'];

function getInitials(name?: string | null): string {
  if (!name) return 'FC';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

function getHoursLeftLabel(expiresAt: string): string {
  const diffMs = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Expiring';
  const hours = Math.ceil(diffMs / 3_600_000);
  if (hours >= 24) return '24h left';
  return `${hours}h left`;
}

export interface CreateStoryPayload {
  caption: string;
  accentTheme: CampusStory['accentTheme'];
  mediaDataUrl?: string;
  mediaUrl?: string;
  mediaType: 'text' | 'image' | 'video';
  visibility: 'public' | 'campus_only';
}

interface StoryCreatorModalProps {
  open: boolean;
  onClose: () => void;
  activeUniversity: UniversityRecord;
  authUid: string | null;
  onOpenVerify: () => void;
  onCreateStory: (payload: CreateStoryPayload) => Promise<void>;
}

export function StoryCreatorModal({
  open,
  onClose,
  activeUniversity,
  authUid,
  onOpenVerify,
  onCreateStory,
}: StoryCreatorModalProps) {
  const [storyMode, setStoryMode] = useState<'text' | 'image' | 'video'>('text');
  const [caption, setCaption] = useState('');
  const [accentTheme, setAccentTheme] = useState<CampusStory['accentTheme']>('blue');
  const [visibility, setVisibility] = useState<'public' | 'campus_only'>('public');
  const [mediaUrl, setMediaUrl] = useState<string | undefined>();
  const [mediaType, setMediaType] = useState<'text' | 'image' | 'video'>('text');
  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleFilePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const check = validateUploadFile(
      { name: file.name, size: file.size, type: file.type },
      18 * 1024 * 1024
    );
    if (!check.ok || (check.kind !== 'image' && check.kind !== 'video')) {
      setError(!check.ok ? check.error : 'Only photo or video story files are supported.');
      return;
    }

    setUploading(true);
    setUploadPct(10);
    try {
      const res = await uploadMediaFile({
        file,
        fileName: file.name,
        mimeType: file.type || (check.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        folder: 'stories',
        ownerId: authUid || 'guest',
        onProgress: (p: number) => setUploadPct(p),
      });
      setMediaUrl(res.url);
      const isVid = file.type.startsWith('video/');
      setMediaType(isVid ? 'video' : 'image');
      setStoryMode(isVid ? 'video' : 'image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Story upload failed.');
    } finally {
      setUploading(false);
      setUploadPct(0);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (!caption.trim() && !mediaUrl) {
      setError('Add text, photo, or video to your story.');
      return;
    }
    setSubmitting(true);
    try {
      await onCreateStory({
        caption: caption.trim() || (mediaType === 'video' ? 'Campus video story' : 'Campus photo story'),
        accentTheme,
        mediaUrl,
        mediaDataUrl: mediaType === 'image' ? mediaUrl : undefined,
        mediaType: mediaUrl ? mediaType : 'text',
        visibility,
      });
      setCaption('');
      setMediaUrl(undefined);
      setMediaType('text');
      setStoryMode('text');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish story.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md fb-card rounded-2xl overflow-hidden shadow-2xl animate-panel-in max-h-[92vh] flex flex-col"
      >
        <div className="relative h-12 px-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
          <h3 className="text-[15px] font-bold text-slate-900 dark:text-white">Create Campus Story</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close story creator"
            className="absolute right-3 w-8 h-8 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-600 dark:text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 overflow-y-auto">
          {/* Story Type Selector */}
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638]">
            <button
              type="button"
              onClick={() => {
                setStoryMode('text');
                setMediaUrl(undefined);
                setMediaType('text');
              }}
              className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                storyMode === 'text'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              <span>Text</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStoryMode('image');
                fileInputRef.current?.setAttribute('accept', 'image/jpeg,image/png,image/webp,image/gif');
                fileInputRef.current?.click();
              }}
              className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                storyMode === 'image'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>Photo</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setStoryMode('video');
                fileInputRef.current?.setAttribute('accept', 'video/mp4,video/webm,video/quicktime');
                fileInputRef.current?.click();
              }}
              className={`h-8 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                storyMode === 'video'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Video</span>
            </button>
          </div>

          {/* Portrait Live Preview */}
          <div
            className={`relative mx-auto w-48 h-72 rounded-2xl overflow-hidden bg-gradient-to-br ${STORY_BG[accentTheme]} text-white shadow-md flex items-center justify-center p-4 text-center`}
          >
            {mediaUrl && mediaType === 'video' && (
              <video
                src={mediaUrl}
                muted
                autoPlay
                loop
                playsInline
                className="absolute inset-0 w-full h-full object-cover"
              />
            )}
            {mediaUrl && mediaType === 'image' && (
              <img src={mediaUrl} alt="Story preview" className="absolute inset-0 w-full h-full object-cover" />
            )}
            {mediaUrl && <div className="absolute inset-0 bg-slate-950/35" />}
            <p className="relative z-10 text-sm font-semibold leading-snug line-clamp-5 drop-shadow">
              {caption.trim() || (mediaUrl ? '' : 'Your 24-hour story preview')}
            </p>
            {mediaUrl && (
              <button
                type="button"
                onClick={() => {
                  setMediaUrl(undefined);
                  setMediaType('text');
                  setStoryMode('text');
                }}
                aria-label="Remove story media"
                className="absolute top-2 right-2 z-20 w-7 h-7 rounded-full bg-black/60 text-white flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {uploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-semibold text-[#1877F2]">
                <span>Uploading story media…</span>
                <span>{uploadPct}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div className="h-full bg-[#1877F2]" style={{ width: `${uploadPct}%` }} />
              </div>
            </div>
          )}

          <textarea
            rows={2}
            maxLength={280}
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Write a caption for your 24h campus story…"
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-[#F0F2F5] dark:bg-[#1C2638] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
          />

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {(['navy', 'blue', 'cyan', 'violet'] as const).map((theme) => (
                <button
                  key={theme}
                  type="button"
                  onClick={() => setAccentTheme(theme)}
                  aria-label={`Select ${theme} gradient`}
                  className={`w-7 h-7 rounded-full bg-gradient-to-br ${STORY_BG[theme]} ${
                    accentTheme === theme ? 'ring-2 ring-offset-2 ring-[#1877F2]' : ''
                  }`}
                />
              ))}
            </div>

            <select
              aria-label="Story audience privacy"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as 'public' | 'campus_only')}
              className="h-8 px-2.5 rounded-lg bg-[#F0F2F5] dark:bg-[#1C2638] text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <option value="public">Public</option>
              <option value="campus_only">{activeUniversity.shortName} Only</option>
            </select>
          </div>

          {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={submitting || uploading || (!caption.trim() && !mediaUrl)}
            className="w-full h-10 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white font-semibold text-sm disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? 'Sharing Story…' : 'Share to Story (24h)'}</span>
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm"
          className="hidden"
          onChange={handleFilePick}
        />
      </form>
    </div>
  );
}

interface StoryViewerModalProps {
  stories: CampusStory[];
  initialStoryId: string | null;
  authUid: string | null;
  isAdmin: boolean;
  publicProfiles: PublicProfileCard[];
  onClose: () => void;
  onViewStory: (storyId: string) => void;
  onReactStory: (story: CampusStory, emoji: string) => Promise<void>;
  onReplyStory: (story: CampusStory, replyText: string) => Promise<void>;
  onDeleteStory: (storyId: string) => Promise<void>;
}

export function StoryViewerModal({
  stories,
  initialStoryId,
  authUid,
  isAdmin,
  publicProfiles,
  onClose,
  onViewStory,
  onReactStory,
  onReplyStory,
  onDeleteStory,
}: StoryViewerModalProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [replyText, setReplyText] = useState('');
  const [replySending, setReplySending] = useState(false);
  const [replySentNote, setReplySentNote] = useState(false);
  const [showViewersDrawer, setShowViewersDrawer] = useState(false);

  const viewedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!initialStoryId) return;
    const found = stories.findIndex((s) => s.id === initialStoryId);
    setIndex(found >= 0 ? found : 0);
    setProgress(0);
    setPaused(false);
    setShowViewersDrawer(false);
  }, [initialStoryId, stories.length]);

  const current = initialStoryId ? stories[index] : undefined;

  useEffect(() => {
    if (!current || !authUid) return;
    if (!viewedIdsRef.current.has(current.id)) {
      viewedIdsRef.current.add(current.id);
      onViewStory(current.id);
    }
  }, [current?.id, authUid, onViewStory]);

  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') {
        if (index < stories.length - 1) {
          setIndex((i) => i + 1);
          setProgress(0);
        } else {
          onClose();
        }
      } else if (e.key === 'ArrowLeft') {
        if (index > 0) {
          setIndex((i) => i - 1);
          setProgress(0);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, index, stories.length, onClose]);

  useEffect(() => {
    if (!current || paused || showViewersDrawer) return;
    const isVideo = current.mediaType === 'video' && Boolean(current.mediaUrl);
    if (isVideo) return; // video element handles progression via onTimeUpdate / onEnded
    const interval = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          if (index < stories.length - 1) {
            setIndex((i) => i + 1);
            return 0;
          }
          onClose();
          return 100;
        }
        return prev + 2;
      });
    }, 120);
    return () => clearInterval(interval);
  }, [current, paused, showViewersDrawer, index, stories.length, onClose]);

  if (!initialStoryId || !current) return null;

  const mediaSrc = current.mediaUrl || current.mediaDataUrl;
  const isVideo = current.mediaType === 'video' && Boolean(mediaSrc);
  const canDelete = Boolean(authUid && (current.authorId === authUid || isAdmin));
  const viewerProfiles = (current.viewerIds || []).map((vid) => {
    const p = publicProfiles.find((card) => card.ownerId === vid);
    return {
      id: vid,
      name: p?.displayName || 'Campus Student',
      avatar: p?.avatarUrl || p?.avatarDataUrl,
    };
  });

  const goNext = () => {
    if (index < stories.length - 1) {
      setIndex((i) => i + 1);
      setProgress(0);
    } else {
      onClose();
    }
  };

  const goPrev = () => {
    if (index > 0) {
      setIndex((i) => i - 1);
      setProgress(0);
    }
  };

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || replySending) return;
    setReplySending(true);
    try {
      await onReplyStory(current, replyText.trim());
      setReplyText('');
      setReplySentNote(true);
      setTimeout(() => setReplySentNote(false), 2500);
    } finally {
      setReplySending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/95 p-2 sm:p-4"
      onClick={onClose}
    >
      {/* Prev Arrow (Desktop) */}
      {index > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            goPrev();
          }}
          aria-label="Previous story"
          className="hidden sm:flex mr-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center"
        >
          <ChevronLeft className="w-6 h-6" />
        </button>
      )}

      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-[400px] h-[640px] max-h-[90vh] rounded-3xl overflow-hidden bg-gradient-to-br ${STORY_BG[current.accentTheme || 'blue']} text-white shadow-2xl flex flex-col justify-between`}
      >
        {/* Background Media */}
        {mediaSrc && isVideo && (
          <video
            key={current.id}
            src={mediaSrc}
            autoPlay={!paused}
            muted={muted}
            playsInline
            onTimeUpdate={(e) => {
              const v = e.currentTarget;
              if (v.duration > 0) setProgress((v.currentTime / v.duration) * 100);
            }}
            onEnded={goNext}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        {mediaSrc && !isVideo && (
          <img
            src={mediaSrc}
            alt={current.caption}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-transparent to-slate-950/85 pointer-events-none" />

        {/* Header + Segmented Progress Bars */}
        <div className="relative z-20 p-4 space-y-3">
          <div className="flex items-center gap-1">
            {stories.map((st, idx) => (
              <div key={st.id} className="flex-1 h-1 rounded-full bg-white/30 overflow-hidden">
                <div
                  className="h-full bg-white transition-all duration-100"
                  style={{
                    width: idx < index ? '100%' : idx === index ? `${progress}%` : '0%',
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-full overflow-hidden bg-[#1877F2] border border-white/60 text-white text-xs font-bold flex items-center justify-center shrink-0">
                {current.authorAvatar ? (
                  <SafeImage src={current.authorAvatar} alt={current.authorName} className="w-full h-full object-cover" />
                ) : (
                  getInitials(current.authorName)
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <p className="font-bold text-sm truncate">{current.authorName}</p>
                  {(isFounderOwnerAccount(current) ||
                    isFounderOwnerAccount(publicProfiles.find((p) => p.ownerId === current.authorId))) && (
                    <FounderBadge size="xs" />
                  )}
                </div>
                <p className="text-[11px] text-white/80 flex items-center gap-1.5">
                  <span>{formatRelativeTime(current.createdAt)}</span>
                  <span>·</span>
                  <span>{getHoursLeftLabel(current.expiresAt)}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {isVideo && (
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute story video' : 'Mute story video'}
                  className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/55 flex items-center justify-center"
                >
                  {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPaused((p) => !p)}
                aria-label={paused ? 'Resume story' : 'Pause story'}
                className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/55 flex items-center justify-center"
              >
                {paused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>
              {canDelete && (
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteStory(current.id);
                    onClose();
                  }}
                  aria-label="Delete story"
                  className="w-8 h-8 rounded-full bg-black/35 hover:bg-rose-600 flex items-center justify-center"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close story viewer"
                className="w-8 h-8 rounded-full bg-black/35 hover:bg-black/55 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Left / Right Invisible Tap Zones */}
        <button
          type="button"
          onClick={goPrev}
          aria-label="Tap previous story"
          className="absolute inset-y-20 left-0 w-1/4 z-10 focus:outline-none"
        />
        <button
          type="button"
          onClick={goNext}
          aria-label="Tap next story"
          className="absolute inset-y-20 right-0 w-1/4 z-10 focus:outline-none"
        />

        {/* Caption, Viewers Count, Reactions & Reply */}
        <div className="relative z-20 p-4 space-y-3">
          {current.caption && (
            <p className="text-[15px] font-medium leading-relaxed drop-shadow-sm">{current.caption}</p>
          )}

          {/* Viewers & Reactions Summary */}
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setShowViewersDrawer((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/45 hover:bg-black/65 text-xs font-semibold"
            >
              <Eye className="w-3.5 h-3.5" />
              <span>{current.viewsCount || current.viewerIds?.length || 0} views</span>
            </button>

            <div className="flex items-center gap-1">
              {STORY_REACTIONS.map((emoji) => {
                const count = (current.reactions?.[emoji] || []).length;
                const reacted = authUid ? (current.reactions?.[emoji] || []).includes(authUid) : false;
                return (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => onReactStory(current, emoji)}
                    className={`h-8 px-2 rounded-full text-sm inline-flex items-center gap-1 transition-transform hover:scale-110 ${
                      reacted ? 'bg-[#1877F2] ring-1 ring-white' : 'bg-black/40 hover:bg-black/60'
                    }`}
                  >
                    <span>{emoji}</span>
                    {count > 0 && <span className="text-[10px] font-bold">{count}</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {showViewersDrawer && (
            <div className="p-3 rounded-2xl bg-slate-950/90 border border-white/15 max-h-36 overflow-y-auto space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Viewers ({viewerProfiles.length})</span>
                <button type="button" onClick={() => setShowViewersDrawer(false)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {viewerProfiles.length === 0 ? (
                <p className="text-[11px] text-white/60">No recorded viewers yet.</p>
              ) : (
                viewerProfiles.map((vp) => (
                  <div key={vp.id} className="flex items-center gap-2 text-xs">
                    <div className="w-6 h-6 rounded-full bg-[#1877F2] text-[10px] font-bold flex items-center justify-center">
                      {getInitials(vp.name)}
                    </div>
                    <span className="truncate">{vp.name}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {authUid && current.authorId !== authUid && (
            <form onSubmit={handleSendReply} className="flex items-center gap-2">
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={replySentNote ? 'Reply delivered to author!' : `Reply to ${current.authorName.split(' ')[0]}…`}
                className="flex-1 h-9 px-3.5 rounded-full bg-white/15 border border-white/25 text-xs text-white placeholder:text-white/70 focus:outline-none focus:ring-2 focus:ring-white/40"
              />
              <button
                type="submit"
                disabled={replySending || !replyText.trim()}
                aria-label="Send story reply"
                className="w-9 h-9 rounded-full bg-[#1877F2] text-white flex items-center justify-center disabled:opacity-40"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Next Arrow (Desktop) */}
      {index < stories.length - 1 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            goNext();
          }}
          aria-label="Next story"
          className="hidden sm:flex ml-4 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white items-center justify-center"
        >
          <ChevronRight className="w-6 h-6" />
        </button>
      )}
    </div>
  );
}

interface StoriesDashboardViewProps {
  activeUniversity: UniversityRecord;
  stories: CampusStory[];
  lowBandwidth: boolean;
  authUid: string | null;
  profile: StudentProfile | null;
  isAdmin: boolean;
  publicProfiles: PublicProfileCard[];
  presenceMap?: Record<string, ResolvedPresenceView>;
  onOpenVerify: () => void;
  onCreateStory: (payload: CreateStoryPayload) => Promise<void>;
  onViewStory: (storyId: string) => void;
  onReactStory: (story: CampusStory, emoji: string) => Promise<void>;
  onReplyStory: (story: CampusStory, replyText: string) => Promise<void>;
  onDeleteStory: (storyId: string) => Promise<void>;
}

export function StoriesDashboardView({
  activeUniversity,
  stories,
  lowBandwidth,
  authUid,
  profile,
  isAdmin,
  publicProfiles,
  presenceMap = {},
  onOpenVerify,
  onCreateStory,
  onViewStory,
  onReactStory,
  onReplyStory,
  onDeleteStory,
}: StoriesDashboardViewProps) {
  const [scope, setScope] = useState<'campus' | 'global'>('campus');
  const [creatorOpen, setCreatorOpen] = useState(false);
  const [viewingStoryId, setViewingStoryId] = useState<string | null>(null);

  const visibleStories = useMemo(
    () =>
      filterVisibleStories(stories, {
        activeUniversityId: activeUniversity.id,
        scope,
        viewerUid: authUid,
      }),
    [stories, activeUniversity.id, scope, authUid]
  );

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="fb-card rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-[#1877F2]" />
            <span>Campus Stories Dashboard</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live 24-hour photo, video, and text stories from {scope === 'campus' ? activeUniversity.name : 'all campuses'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex p-0.5 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638]">
            <button
              type="button"
              onClick={() => setScope('campus')}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                scope === 'campus'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              <span>{activeUniversity.shortName}</span>
            </button>
            <button
              type="button"
              onClick={() => setScope('global')}
              className={`h-8 px-3 rounded-[10px] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap ${
                scope === 'global'
                  ? 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>All Campuses</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => (authUid ? setCreatorOpen(true) : onOpenVerify())}
            className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Story</span>
          </button>
        </div>
      </div>

      {/* Stories Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
        {/* Create Story Card */}
        <button
          type="button"
          onClick={() => (authUid ? setCreatorOpen(true) : onOpenVerify())}
          className="group relative h-[280px] rounded-2xl overflow-hidden fb-card flex flex-col text-left focus:outline-none focus:ring-2 focus:ring-[#1877F2]"
        >
          <div className="relative h-[200px] w-full gradient-campus-hero overflow-hidden">
            {!lowBandwidth && (
              <img
                src={profile?.avatarUrl || profile?.avatarDataUrl || MEDIA_ASSETS.heroCampus}
                alt="Create story"
                className="w-full h-full object-cover opacity-75 group-hover:scale-105 transition-transform duration-300"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#07152E]/65 to-transparent" />
          </div>
          <div className="relative flex-1 bg-white dark:bg-[#141C2B] flex items-end justify-center pb-4 px-3">
            <span className="absolute -top-5 left-1/2 -translate-x-1/2 w-10 h-10 rounded-full bg-[#1877F2] text-white border-4 border-white dark:border-[#141C2B] flex items-center justify-center shadow-md">
              <Plus className="w-5 h-5" />
            </span>
            <span className="text-xs font-bold text-slate-900 dark:text-white">Share 24h Story</span>
          </div>
        </button>

        {visibleStories.map((story) => {
          const mediaSrc = story.mediaUrl || story.mediaDataUrl;
          const isVideo = story.mediaType === 'video' && Boolean(mediaSrc);
          const totalReacts = Object.values(story.reactions || {}).reduce(
            (sum, list) => sum + list.length,
            0
          );
          const canDelete = Boolean(authUid && (story.authorId === authUid || isAdmin));

          return (
            <div
              key={story.id}
              onClick={() => setViewingStoryId(story.id)}
              className="group relative h-[280px] rounded-2xl overflow-hidden bg-slate-900 border border-slate-200/70 dark:border-slate-800 shadow-sm cursor-pointer flex flex-col justify-between"
            >
              {mediaSrc && isVideo && !lowBandwidth ? (
                <video
                  src={mediaSrc}
                  muted
                  playsInline
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              ) : mediaSrc && !lowBandwidth ? (
                <img
                  src={mediaSrc}
                  alt={story.authorName}
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                />
              ) : (
                <div className={`absolute inset-0 bg-gradient-to-br ${STORY_BG[story.accentTheme || 'blue']}`} />
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-slate-950/40" />

              <div className="relative z-10 p-3 flex items-start justify-between">
                <div className="relative w-9 h-9 rounded-full p-[2px] story-ring-gradient shrink-0">
                  <div className="w-full h-full rounded-full overflow-hidden bg-[#07152E] text-white text-[11px] font-bold flex items-center justify-center">
                    {story.authorAvatar ? (
                      <SafeImage src={story.authorAvatar} alt={story.authorName} className="w-full h-full object-cover" />
                    ) : (
                      getInitials(story.authorName)
                    )}
                  </div>
                  <span
                    role="status"
                    title={presenceMap[story.authorId]?.label || 'Status unavailable'}
                    className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-slate-900 ${
                      PRESENCE_DOT_COLORS[presenceMap[story.authorId]?.status || 'hidden']
                    }`}
                  />
                </div>
                <div className="flex items-center gap-1">
                  {story.visibility === 'campus_only' && (
                    <span title="Campus Only" className="w-6 h-6 rounded-full bg-black/50 text-white flex items-center justify-center">
                      <Lock className="w-3 h-3" />
                    </span>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteStory(story.id);
                      }}
                      aria-label="Delete story"
                      className="w-6 h-6 rounded-full bg-black/50 hover:bg-rose-600 text-white flex items-center justify-center"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="relative z-10 p-3 space-y-1.5 text-white">
                {!mediaSrc && (
                  <p className="text-xs text-white/95 line-clamp-4 leading-snug">{story.caption}</p>
                )}
                {mediaSrc && story.caption && (
                  <p className="text-xs text-white/90 line-clamp-2">{story.caption}</p>
                )}
                <div className="flex items-center justify-between gap-1 text-[11px] text-white/80 pt-1 border-t border-white/15">
                  <span className="font-bold truncate inline-flex items-center gap-1 min-w-0">
                    <span className="truncate">{story.authorName}</span>
                    {(isFounderOwnerAccount(story) ||
                      isFounderOwnerAccount(publicProfiles.find((p) => p.ownerId === story.authorId))) && (
                      <FounderBadge size="xs" />
                    )}
                  </span>
                  <span className="inline-flex items-center gap-1 shrink-0">
                    <Clock className="w-3 h-3" />
                    {getHoursLeftLabel(story.expiresAt)}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[10px] text-white/75">
                  <span className="inline-flex items-center gap-1">
                    <Eye className="w-3 h-3" /> {story.viewsCount || story.viewerIds?.length || 0}
                  </span>
                  {totalReacts > 0 && <span>❤️ {totalReacts}</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {visibleStories.length === 0 && (
        <div className="fb-card rounded-2xl p-8 text-center space-y-2">
          <Users className="w-8 h-8 text-[#1877F2] mx-auto" />
          <p className="text-sm font-bold text-slate-900 dark:text-white">
            No active 24-hour stories in this view yet
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Publish a photo, video, or text story above — it appears here and at the top of the Home Feed immediately.
          </p>
        </div>
      )}

      <StoryCreatorModal
        open={creatorOpen}
        onClose={() => setCreatorOpen(false)}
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
    </div>
  );
}
