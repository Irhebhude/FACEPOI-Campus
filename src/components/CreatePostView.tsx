import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowLeft,
  AtSign,
  BadgeCheck,
  BarChart2,
  Building2,
  Check,
  FileEdit,
  Globe,
  Hash,
  Image as ImageIcon,
  Loader2,
  Lock,
  MapPin,
  Plus,
  Send,
  Smile,
  Sparkles,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import type {
  CampusPost,
  PostDraft,
  PostMediaItem,
  PostPoll,
  PublicProfileCard,
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { uploadMediaFile } from '../lib/mediaUtils';
import { extractTagsAndMentions, validateUploadFile } from '../lib/socialUtils';
import { SafeImage } from './SafeImage';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';

export interface CreatePostSubmitPayload {
  body: string;
  category: CampusPost['category'];
  visibility: 'public' | 'campus_only';
  universityId: string;
  department?: string;
  location?: string;
  feeling?: string;
  activity?: string;
  gifUrl?: string;
  tags: string[];
  mentions: string[];
  poll?: PostPoll;
  mediaItems: PostMediaItem[];
  mediaDataUrl?: string;
  mediaType?: 'image' | 'video';
  mediaChecksum?: string;
}

interface CreatePostViewProps {
  activeUniversity: UniversityRecord;
  universities: UniversityRecord[];
  authUid: string | null;
  profile: StudentProfile | null;
  isAdmin: boolean;
  publicProfiles: PublicProfileCard[];
  editingPost?: CampusPost | null;
  presetCategory?: CampusPost['category'];
  drafts: PostDraft[];
  onOpenVerify: () => void;
  onCancel: () => void;
  onPublishPost: (payload: CreatePostSubmitPayload) => Promise<void>;
  onUpdatePost: (postId: string, payload: CreatePostSubmitPayload) => Promise<void>;
  onSaveDraft: (draft: Omit<PostDraft, 'updatedAt'>) => Promise<void>;
  onDeleteDraft: (draftId: string) => Promise<void>;
}

const EMOJI_PRESETS = ['🎓', '📚', '🔥', '👏', '💡', '🎉', '❤️', '🙌', '📝', '🚀', '✨', '🤝'];

const FEELINGS = [
  'Studious 📚',
  'Excited 🎉',
  'Focused 💡',
  'Grateful 🙌',
  'Inspired ✨',
  'Tired 😴',
  'Ready for Exams 📝',
];

const ACTIVITIES = [
  'Attending Lecture 🏫',
  'Studying at Library 📖',
  'Group Project 👥',
  'Campus Event 🎤',
  'Research Work 🔬',
  'Coding 💻',
];

function getInitials(name?: string | null): string {
  if (!name) return 'FC';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase();
}

export function CreatePostView({
  activeUniversity,
  universities,
  authUid,
  profile,
  isAdmin,
  publicProfiles,
  editingPost,
  presetCategory,
  drafts,
  onOpenVerify,
  onCancel,
  onPublishPost,
  onUpdatePost,
  onSaveDraft,
  onDeleteDraft,
}: CreatePostViewProps) {
  const [universityId, setUniversityId] = useState(editingPost?.universityId || activeUniversity.id);
  const [department, setDepartment] = useState(editingPost?.department || profile?.department || '');
  const [category, setCategory] = useState<CampusPost['category']>(
    editingPost?.category || presetCategory || 'campus'
  );
  const [visibility, setVisibility] = useState<'public' | 'campus_only'>(
    editingPost?.visibility || 'public'
  );
  const [body, setBody] = useState(editingPost?.body || '');
  const [location, setLocation] = useState(editingPost?.location || '');
  const [feeling, setFeeling] = useState(editingPost?.feeling || '');
  const [activity, setActivity] = useState(editingPost?.activity || '');
  const [gifUrl, setGifUrl] = useState(editingPost?.gifUrl || '');
  const [showGifInput, setShowGifInput] = useState(Boolean(editingPost?.gifUrl));
  const [customTagInput, setCustomTagInput] = useState('');
  const [manualTags, setManualTags] = useState<string[]>(editingPost?.tags || editingPost?.hashtags || []);

  // Multi-media uploads
  const [mediaItems, setMediaItems] = useState<PostMediaItem[]>(() => {
    if (editingPost?.mediaItems && editingPost.mediaItems.length > 0) return editingPost.mediaItems;
    if (editingPost?.mediaDataUrl) {
      return [
        {
          url: editingPost.mediaDataUrl,
          type: editingPost.mediaType === 'video' ? 'video' : 'image',
          checksum: editingPost.mediaChecksum,
        },
      ];
    }
    return [];
  });
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  // Poll builder
  const [pollEnabled, setPollEnabled] = useState(Boolean(editingPost?.poll));
  const [pollQuestion, setPollQuestion] = useState(editingPost?.poll?.question || '');
  const [pollOptions, setPollOptions] = useState<string[]>(
    editingPost?.poll?.options.map((o) => o.text) || ['', '']
  );

  // Interactive pickers
  const [showEmojiBar, setShowEmojiBar] = useState(false);
  const [showMentionPicker, setShowMentionPicker] = useState(false);
  const [mentionSearch, setMentionSearch] = useState('');
  const [showMoodPicker, setShowMoodPicker] = useState(false);
  const [showDraftsPanel, setShowDraftsPanel] = useState(false);

  const [activeDraftId, setActiveDraftId] = useState<string | undefined>(undefined);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftSavedBadge, setDraftSavedBadge] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editingPost) {
      setUniversityId(editingPost.universityId);
      setDepartment(editingPost.department || '');
      setCategory(editingPost.category);
      setVisibility(editingPost.visibility);
      setBody(editingPost.body);
      setLocation(editingPost.location || '');
      setFeeling(editingPost.feeling || '');
      setActivity(editingPost.activity || '');
      setGifUrl(editingPost.gifUrl || '');
      setShowGifInput(Boolean(editingPost.gifUrl));
      setManualTags(editingPost.tags || editingPost.hashtags || []);
      if (editingPost.mediaItems?.length) {
        setMediaItems(editingPost.mediaItems);
      } else if (editingPost.mediaDataUrl) {
        setMediaItems([
          {
            url: editingPost.mediaDataUrl,
            type: editingPost.mediaType === 'video' ? 'video' : 'image',
            checksum: editingPost.mediaChecksum,
          },
        ]);
      } else {
        setMediaItems([]);
      }
      if (editingPost.poll) {
        setPollEnabled(true);
        setPollQuestion(editingPost.poll.question);
        setPollOptions(editingPost.poll.options.map((o) => o.text));
      }
    }
  }, [editingPost]);

  const selectedUniversity = useMemo(
    () => universities.find((u) => u.id === universityId) || activeUniversity,
    [universities, universityId, activeUniversity]
  );

  const departmentSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const fd of selectedUniversity.facultyDepartments || []) {
      for (const d of fd.departments || []) set.add(d);
    }
    return Array.from(set).sort();
  }, [selectedUniversity]);

  const extracted = useMemo(() => extractTagsAndMentions(body), [body]);
  const combinedTags = useMemo(
    () => Array.from(new Set([...manualTags, ...extracted.hashtags])).slice(0, 12),
    [manualTags, extracted.hashtags]
  );

  const mentionCandidates = useMemo(() => {
    const q = mentionSearch.trim().toLowerCase();
    return publicProfiles
      .filter((p) => p.ownerId !== authUid)
      .filter(
        (p) =>
          !q ||
          p.displayName.toLowerCase().includes(q) ||
          p.handle.toLowerCase().includes(q) ||
          (!isFounderOwnerAccount(p) && (p.matricNumber || '').toLowerCase().includes(q))
      )
      .slice(0, 10);
  }, [publicProfiles, authUid, mentionSearch]);

  const handleFilesSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError('');
    for (const file of files.slice(0, 6)) {
      const validation = validateUploadFile(
        { name: file.name, size: file.size, type: file.type },
        18 * 1024 * 1024
      );
      if (!validation.ok || (validation.kind !== 'image' && validation.kind !== 'video')) {
        setError(!validation.ok ? validation.error : 'Only image or video attachments are supported here.');
        continue;
      }

      setUploadingCount((c) => c + 1);
      setUploadProgress(5);
      try {
        const uploaded = await uploadMediaFile({
          file,
          fileName: file.name,
          mimeType: file.type || (validation.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
          folder: 'posts',
          ownerId: authUid || 'guest',
          onProgress: (pct: number) => setUploadProgress(pct),
        });
        setMediaItems((prev) => [
          ...prev,
          {
            url: uploaded.url,
            type: file.type.startsWith('video/') ? 'video' : 'image',
            name: file.name,
            mimeType: uploaded.mimeType,
            sizeBytes: uploaded.sizeBytes,
            checksum: uploaded.checksumSha256,
          },
        ]);
      } catch (err) {
        const base = err instanceof Error ? err.message : `Could not upload ${file.name}.`;
        setError(`${base} Your post draft is safely preserved — you can retry the upload or click Save Draft.`);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
        setUploadProgress(0);
      }
    }
  };

  const buildPoll = (): PostPoll | undefined => {
    if (!pollEnabled) return undefined;
    const cleanOptions = pollOptions.map((o) => o.trim()).filter(Boolean);
    if (!pollQuestion.trim() || cleanOptions.length < 2) return undefined;
    return {
      question: pollQuestion.trim(),
      options: cleanOptions.map((text, idx) => ({
        id: editingPost?.poll?.options[idx]?.id || `opt_${idx}_${Date.now().toString(36)}`,
        text,
        voterIds: editingPost?.poll?.options[idx]?.voterIds || [],
      })),
    };
  };

  const handleSaveDraftClick = async () => {
    if (!authUid) {
      onOpenVerify();
      return;
    }
    setSavingDraft(true);
    try {
      const id = activeDraftId || `draft_${Date.now()}`;
      await onSaveDraft({
        id,
        ownerId: authUid,
        universityId,
        category,
        department: department.trim() || undefined,
        body,
        tags: combinedTags,
        mentions: extracted.mentions,
        feeling: feeling || undefined,
        activity: activity || undefined,
        location: location.trim() || undefined,
        gifUrl: gifUrl.trim() || undefined,
        visibility,
        poll: buildPoll(),
        mediaItems,
      });
      setActiveDraftId(id);
      setDraftSavedBadge(true);
      setTimeout(() => setDraftSavedBadge(false), 3000);
    } finally {
      setSavingDraft(false);
    }
  };

  const handleResumeDraft = (d: PostDraft) => {
    setActiveDraftId(d.id);
    setUniversityId(d.universityId || activeUniversity.id);
    setCategory(d.category || 'campus');
    setDepartment(d.department || '');
    setBody(d.body || '');
    setManualTags(d.tags || []);
    setFeeling(d.feeling || '');
    setActivity(d.activity || '');
    setLocation(d.location || '');
    setGifUrl(d.gifUrl || '');
    setShowGifInput(Boolean(d.gifUrl));
    setVisibility(d.visibility || 'public');
    setMediaItems(d.mediaItems || []);
    if (d.poll) {
      setPollEnabled(true);
      setPollQuestion(d.poll.question);
      setPollOptions(d.poll.options.map((o) => o.text));
    } else {
      setPollEnabled(false);
    }
    setShowDraftsPanel(false);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }

    const builtPoll = buildPoll();
    if (pollEnabled && !builtPoll) {
      setError('Please enter a poll question and at least 2 options.');
      return;
    }
    if (body.trim().length < 2 && mediaItems.length === 0 && !gifUrl.trim() && !builtPoll) {
      setError('Write something, attach media, or create a poll before publishing.');
      return;
    }
    if (uploadingCount > 0) {
      setError('Please wait for your media upload to finish.');
      return;
    }

    const cleanGif = gifUrl.trim() && /^https?:\/\/|^\/api\/media\//i.test(gifUrl.trim())
      ? gifUrl.trim()
      : undefined;

    const firstMedia = mediaItems[0];
    const payload: CreatePostSubmitPayload = {
      body: body.trim() || (builtPoll ? builtPoll.question : 'Shared media'),
      category,
      visibility,
      universityId,
      department: department.trim() || undefined,
      location: location.trim() || undefined,
      feeling: feeling || undefined,
      activity: activity || undefined,
      gifUrl: cleanGif,
      tags: combinedTags,
      mentions: extracted.mentions,
      poll: builtPoll,
      mediaItems,
      mediaDataUrl: firstMedia?.url,
      mediaType: firstMedia?.type,
      mediaChecksum: firstMedia?.checksum,
    };

    setSubmitting(true);
    try {
      if (editingPost) {
        await onUpdatePost(editingPost.id, payload);
      } else {
        await onPublishPost(payload);
        if (activeDraftId) {
          await onDeleteDraft(activeDraftId).catch(() => {});
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save post right now.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!authUid) {
    return (
      <div className="max-w-2xl mx-auto fb-card rounded-2xl p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-[#1877F2]/10 text-[#1877F2] mx-auto flex items-center justify-center">
          <Sparkles className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
          Sign in to Create a Campus Post
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Share multi-photo updates, lecture videos, polls, feelings, and study discussions across {activeUniversity.name}.
        </p>
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold whitespace-nowrap shrink-0"
          >
            Back to Feed
          </button>
          <button
            type="button"
            onClick={onOpenVerify}
            className="h-10 px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            Sign In / Verify ID
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pb-8">
      <form onSubmit={handleSubmit} className="fb-card rounded-2xl overflow-hidden shadow-sm">
        {/* Top Action Bar */}
        <div className="px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#141C2B]">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onCancel}
              aria-label="Cancel and return"
              className="w-9 h-9 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white leading-tight">
                {editingPost ? 'Edit Campus Post' : 'Create Campus Post'}
              </h1>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Full-screen studio · Photos, Videos, Polls, Mentions &amp; Drafts
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!editingPost && (
              <button
                type="button"
                onClick={() => setShowDraftsPanel((v) => !v)}
                className="h-9 px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <FileEdit className="w-3.5 h-3.5 text-[#1877F2]" />
                <span>Drafts ({drafts.length})</span>
              </button>
            )}
            {!editingPost && (
              <button
                type="button"
                disabled={savingDraft}
                onClick={handleSaveDraftClick}
                className="h-9 px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {draftSavedBadge ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-600">Saved</span>
                  </>
                ) : (
                  <span>{savingDraft ? 'Saving…' : 'Save Draft'}</span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onCancel}
              className="h-9 px-3 rounded-xl text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || uploadingCount > 0}
              className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0 transition-colors"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              <span>{editingPost ? 'Save Changes' : 'Publish Post'}</span>
            </button>
          </div>
        </div>

        {/* Saved Drafts Drawer */}
        {showDraftsPanel && (
          <div className="px-4 sm:px-6 py-3 bg-slate-50 dark:bg-[#0F1624] border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Saved Post Drafts</p>
              <button
                type="button"
                onClick={() => setShowDraftsPanel(false)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                Close
              </button>
            </div>
            {drafts.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">No saved drafts yet. Click &ldquo;Save Draft&rdquo; anytime.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {drafts.map((d) => (
                  <div
                    key={d.id}
                    className="p-2.5 rounded-xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => handleResumeDraft(d)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {d.body || d.poll?.question || 'Untitled draft'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {d.category} · {new Date(d.updatedAt).toLocaleString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteDraft(d.id)}
                      aria-label="Delete draft"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-500"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="p-4 sm:p-6 space-y-5">
          {/* Author + Context Selectors */}
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white font-bold text-sm flex items-center justify-center shrink-0">
                {profile?.avatarDataUrl || profile?.avatarUrl ? (
                  <SafeImage
                    src={profile.avatarUrl || profile.avatarDataUrl || ''}
                    alt={profile.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  getInitials(profile?.fullName)
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-bold text-sm text-slate-900 dark:text-white">
                    {profile?.fullName || 'Student'}
                  </span>
                  {isFounderOwnerAccount(profile) && <FounderBadge size="xs" />}
                  {profile?.verificationStatus === 'verified' && (
                    <BadgeCheck className="w-4 h-4 text-[#1877F2]" aria-label="Verified student" />
                  )}
                  {(feeling || activity) && (
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      — {feeling ? `feeling ${feeling}` : ''} {feeling && activity ? '· ' : ''}
                      {activity || ''}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 mt-1.5">
                  <label className="inline-flex items-center gap-1 px-2.5 h-7 rounded-lg bg-[#F0F2F5] dark:bg-[#1C2638] text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {visibility === 'public' ? (
                      <Globe className="w-3.5 h-3.5 text-[#1877F2]" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 text-amber-600" />
                    )}
                    <select
                      aria-label="Audience privacy"
                      value={visibility}
                      onChange={(e) => setVisibility(e.target.value as 'public' | 'campus_only')}
                      className="bg-transparent focus:outline-none text-xs"
                    >
                      <option value="public">Public (All Universities)</option>
                      <option value="campus_only">{selectedUniversity.shortName} Campus Only</option>
                    </select>
                  </label>

                  <select
                    aria-label="Post category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CampusPost['category'])}
                    className="h-7 px-2.5 rounded-lg bg-[#F0F2F5] dark:bg-[#1C2638] text-xs font-semibold text-slate-700 dark:text-slate-200 focus:outline-none"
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

            {/* University, Department & Location */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full lg:w-auto">
              <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                <Building2 className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                <select
                  aria-label="University"
                  value={universityId}
                  onChange={(e) => setUniversityId(e.target.value)}
                  className="bg-transparent text-xs text-slate-800 dark:text-slate-200 focus:outline-none w-full"
                >
                  {universities.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.shortName}
                    </option>
                  ))}
                </select>
              </div>
              <div className="h-9">
                <input
                  type="text"
                  list="create-post-depts"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="Department (optional)"
                  aria-label="Department"
                  className="w-full h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                <datalist id="create-post-depts">
                  {departmentSuggestions.map((d) => (
                    <option key={d} value={d} />
                  ))}
                </datalist>
              </div>
              <div className="flex items-center gap-1.5 h-9 px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950">
                <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="Location (e.g. Main Library)"
                  aria-label="Location"
                  className="bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none w-full"
                />
              </div>
            </div>
          </div>

          {/* Main Composer Textarea */}
          <div className="space-y-2">
            <textarea
              rows={6}
              autoFocus
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={`What's happening on ${selectedUniversity.shortName}, ${profile?.fullName?.split(' ')[0] || 'Student'}? Use #hashtags or @mentions to notify peers…`}
              className="w-full p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0F1624] text-[15px] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/35 leading-relaxed resize-y"
            />

            {/* Quick Hashtags / Extracted Tags Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-[#F0F2F5] dark:bg-[#1C2638] rounded-xl px-2.5 h-8">
                <Hash className="w-3.5 h-3.5 text-[#1877F2]" />
                <input
                  type="text"
                  value={customTagInput}
                  onChange={(e) => setCustomTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const clean = customTagInput.trim().replace(/^#+/, '');
                      if (clean) {
                        setManualTags((prev) => Array.from(new Set([...prev, `#${clean}`])));
                        setCustomTagInput('');
                      }
                    }
                  }}
                  placeholder="Add tag + Enter"
                  className="bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none w-28"
                />
              </div>
              {combinedTags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1877F2]/10 text-[#1877F2] text-xs font-semibold"
                >
                  {tag}
                  <button
                    type="button"
                    onClick={() => setManualTags((prev) => prev.filter((t) => t !== tag))}
                    aria-label={`Remove ${tag}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          </div>

          {/* Emoji Picker Drawer */}
          {showEmojiBar && (
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 flex flex-wrap gap-1.5">
              {EMOJI_PRESETS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setBody((b) => `${b}${em}`)}
                  className="w-9 h-9 rounded-lg hover:bg-white dark:hover:bg-[#1C2638] text-lg flex items-center justify-center transition-colors"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          {/* @Mention Peer Picker */}
          {showMentionPicker && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <input
                  type="text"
                  value={mentionSearch}
                  onChange={(e) => setMentionSearch(e.target.value)}
                  placeholder="Search peer by name, handle, or matric number to @mention…"
                  className="flex-1 h-8 px-3 rounded-lg bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowMentionPicker(false)}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white px-2"
                >
                  Close
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                {mentionCandidates.map((p) => (
                  <button
                    key={p.ownerId}
                    type="button"
                    onClick={() => {
                      setBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}@${p.handle} `);
                      setShowMentionPicker(false);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 hover:border-[#1877F2] text-xs"
                  >
                    <span className="font-semibold text-slate-900 dark:text-white">{p.displayName}</span>
                    {isFounderOwnerAccount(p) && <FounderBadge size="xs" />}
                    <span className="text-slate-500">@{p.handle}</span>
                  </button>
                ))}
                {mentionCandidates.length === 0 && (
                  <p className="text-xs text-slate-500">No matching students found.</p>
                )}
              </div>
            </div>
          )}

          {/* Feeling & Activity Picker */}
          {showMoodPicker && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Feeling</p>
                <div className="flex flex-wrap gap-1.5">
                  {FEELINGS.map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFeeling((curr) => (curr === f ? '' : f))}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        feeling === f
                          ? 'bg-[#1877F2] border-[#1877F2] text-white'
                          : 'bg-white dark:bg-[#141C2B] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">Activity</p>
                <div className="flex flex-wrap gap-1.5">
                  {ACTIVITIES.map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setActivity((curr) => (curr === a ? '' : a))}
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        activity === a
                          ? 'bg-[#1877F2] border-[#1877F2] text-white'
                          : 'bg-white dark:bg-[#141C2B] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Optional GIF Attachment */}
          {showGifInput && (
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="url"
                  value={gifUrl}
                  onChange={(e) => setGifUrl(e.target.value)}
                  placeholder="Paste an animated GIF URL (https://…/image.gif)…"
                  className="flex-1 h-9 px-3 rounded-lg bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    setGifUrl('');
                    setShowGifInput(false);
                  }}
                  className="h-9 px-3 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  Remove
                </button>
              </div>
              {gifUrl.trim() && /^https?:\/\//i.test(gifUrl.trim()) && (
                <img src={gifUrl.trim()} alt="GIF preview" className="max-h-48 rounded-xl object-contain" />
              )}
            </div>
          )}

          {/* Interactive Poll Builder */}
          {pollEnabled && (
            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-[#0F1624] border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <BarChart2 className="w-4 h-4 text-[#1877F2]" />
                  Interactive Campus Poll
                </p>
                <button
                  type="button"
                  onClick={() => setPollEnabled(false)}
                  className="text-xs font-semibold text-rose-600 hover:underline"
                >
                  Remove Poll
                </button>
              </div>
              <input
                type="text"
                value={pollQuestion}
                onChange={(e) => setPollQuestion(e.target.value)}
                placeholder="Ask a campus poll question…"
                className="w-full h-9 px-3 rounded-xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <div className="space-y-2">
                {pollOptions.map((opt, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) =>
                        setPollOptions((prev) => prev.map((v, i) => (i === idx ? e.target.value : v)))
                      }
                      placeholder={`Option ${idx + 1}`}
                      className="flex-1 h-9 px-3 rounded-xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
                    />
                    {pollOptions.length > 2 && (
                      <button
                        type="button"
                        onClick={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                        aria-label="Remove poll option"
                        className="p-2 text-slate-400 hover:text-rose-500"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
                {pollOptions.length < 5 && (
                  <button
                    type="button"
                    onClick={() => setPollOptions((prev) => [...prev, ''])}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1877F2] hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Option
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Upload Progress */}
          {uploadingCount > 0 && (
            <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#1877F2]">
                <span>Uploading media ({uploadingCount} remaining)…</span>
                <span className="tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-blue-200 dark:bg-blue-900 overflow-hidden">
                <div
                  className="h-full bg-[#1877F2] transition-all duration-200"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          {/* Multi-Media Preview Grid */}
          {mediaItems.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {mediaItems.map((item, idx) => (
                <div
                  key={`${item.url}-${idx}`}
                  className="relative rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-950 h-48"
                >
                  {item.type === 'video' ? (
                    <video src={item.url} controls className="w-full h-full object-cover" />
                  ) : (
                    <SafeImage src={item.url} alt={item.name || 'Post media'} className="w-full h-full object-cover" />
                  )}
                  <button
                    type="button"
                    onClick={() => setMediaItems((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove media attachment"
                    className="absolute top-2 right-2 w-7 h-7 rounded-full bg-slate-950/80 text-white flex items-center justify-center hover:bg-rose-600 transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          {/* Bottom Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#141C2B]">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-200 px-1">
              Add to your post
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 whitespace-nowrap shrink-0"
              >
                <ImageIcon className="w-4 h-4" />
                <span>Photo / Video</span>
              </button>
              <button
                type="button"
                onClick={() => setShowEmojiBar((v) => !v)}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-amber-500 whitespace-nowrap shrink-0"
              >
                <Smile className="w-4 h-4" />
                <span>Emoji</span>
              </button>
              <button
                type="button"
                onClick={() => setShowMentionPicker((v) => !v)}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-[#1877F2] whitespace-nowrap shrink-0"
              >
                <AtSign className="w-4 h-4" />
                <span>Tag Peer</span>
              </button>
              <button
                type="button"
                onClick={() => setPollEnabled((v) => !v)}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-400 whitespace-nowrap shrink-0"
              >
                <BarChart2 className="w-4 h-4" />
                <span>Poll</span>
              </button>
              <button
                type="button"
                onClick={() => setShowMoodPicker((v) => !v)}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-rose-500 whitespace-nowrap shrink-0"
              >
                <Smile className="w-4 h-4" />
                <span>Feeling / Activity</span>
              </button>
              <button
                type="button"
                onClick={() => setShowGifInput((v) => !v)}
                className="h-9 px-3 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] inline-flex items-center gap-1.5 text-xs font-semibold text-cyan-600 dark:text-cyan-400 whitespace-nowrap shrink-0"
              >
                <Video className="w-4 h-4" />
                <span>GIF</span>
              </button>
            </div>
          </div>
        </div>
      </form>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={handleFilesSelected}
      />
    </div>
  );
}
