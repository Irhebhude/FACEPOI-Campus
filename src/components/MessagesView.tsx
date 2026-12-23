import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Copy,
  Edit3,
  FileText,
  Flag,
  Forward,
  Info,
  MessageSquare,
  Mic,
  Paperclip,
  Pin,
  Plus,
  Reply,
  Search,
  Send,
  ShieldAlert,
  Smile,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  ChatMessage,
  ChatThread,
  MessageReplyPreview,
  PublicProfileCard,
  UniversityRecord,
} from '../lib/types';
import {
  canDeleteMessageForEveryone,
  getThreadUnreadCount,
  validateUploadFile,
} from '../lib/socialUtils';
import { formatRelativeTime, uploadMediaFile } from '../lib/mediaUtils';
import { FounderBadge } from './FounderBadge';
import { formatPublicIdentitySubtitle, isFounderOwnerAccount } from '../lib/founderUtils';
import { SafeImage } from './SafeImage';
import { ImageLightbox } from './ImageLightbox';
import { PresenceAvatar } from './PresenceAvatar';
import {
  PRESENCE_TEXT_COLORS,
  type ResolvedPresenceView,
} from '../lib/presenceUtils';

interface MessagesViewProps {
  activeUniversity: UniversityRecord;
  threads: ChatThread[];
  activeThreadId: string | null;
  onSelectThread: (threadId: string | null) => void;
  authUid: string | null;
  publicProfiles: PublicProfileCard[];
  onlineUserIds?: string[];
  presenceMap?: Record<string, ResolvedPresenceView>;
  typingByThread?: Record<string, { userId: string; senderName: string; ts: number }[]>;
  onTypingChange?: (thread: ChatThread, isTyping: boolean) => void;
  onOpenVerify: () => void;
  onCreateThread: (title: string, isGroup: boolean, participantIds?: string[]) => Promise<void>;
  onStartDirectChat: (targetUser: PublicProfileCard) => Promise<string>;
  onSendMessage: (
    threadId: string,
    body: string,
    options?: {
      mediaDataUrl?: string;
      mediaUrl?: string;
      mediaType?: 'image' | 'video' | 'audio' | 'document';
      fileName?: string;
      mimeType?: string;
      durationSec?: number;
      replyTo?: MessageReplyPreview;
      forwardedFrom?: string;
    }
  ) => Promise<void>;
  onEditMessage: (threadId: string, messageId: string, nextBody: string) => Promise<void>;
  onDeleteMessage: (
    threadId: string,
    messageId: string,
    scope: 'me' | 'everyone'
  ) => Promise<{ ok: boolean; error?: string }>;
  onReactMessage: (threadId: string, messageId: string, emoji: string) => Promise<void>;
  onPinMessage: (threadId: string, messageId: string) => Promise<void>;
  onUpdateThreadMeta: (
    threadId: string,
    patch: { archive?: boolean; mute?: boolean; block?: boolean }
  ) => Promise<void>;
  onReportThread?: (thread: ChatThread, reason: string) => Promise<void>;
  mutedThreadIds?: string[];
  onToggleMuteThread?: (threadId: string) => void;
  hasOlderMessages?: boolean;
  loadingOlderMessages?: boolean;
  onLoadOlderMessages?: (threadId: string) => void;
}

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '🔥', '🙏'];
const QUICK_CHAT_EMOJIS = ['😊', '👍', '❤️', '🔥', '👏', '🎓', '📚', '✅'];

export function MessagesView({
  activeUniversity,
  threads,
  activeThreadId,
  onSelectThread,
  authUid,
  publicProfiles,
  onlineUserIds = [],
  presenceMap = {},
  typingByThread = {},
  onTypingChange,
  onOpenVerify,
  onCreateThread,
  onStartDirectChat,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onReactMessage,
  onPinMessage,
  onUpdateThreadMeta,
  onReportThread,
  mutedThreadIds = [],
  onToggleMuteThread,
  hasOlderMessages = false,
  loadingOlderMessages = false,
  onLoadOlderMessages,
}: MessagesViewProps) {
  const [sidebarSearch, setSidebarSearch] = useState('');
  const [studentSearch, setStudentSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [mobileShowThread, setMobileShowThread] = useState(Boolean(activeThreadId));
  const [infoOpen, setInfoOpen] = useState(false);
  const [inChatSearchOpen, setInChatSearchOpen] = useState(false);
  const [inChatSearch, setInChatSearch] = useState('');

  // Composer & attachments
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [pendingUpload, setPendingUpload] = useState<{
    url: string;
    dataUrl?: string;
    mediaType: 'image' | 'video' | 'audio' | 'document';
    fileName: string;
    mimeType: string;
    durationSec?: number;
  } | null>(null);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [replyTo, setReplyTo] = useState<MessageReplyPreview | null>(null);
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);

  // Voice recording
  const [recording, setRecording] = useState(false);
  const [recordSec, setRecordSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  // Message actions
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [reactPickerMsgId, setReactPickerMsgId] = useState<string | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<ChatMessage | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [deleteConfirmMsg, setDeleteConfirmMsg] = useState<{
    threadId: string;
    messageId: string;
    canDelEveryone: boolean;
    isMine: boolean;
    messageBodySnippet: string;
  } | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [lastDeleteScope, setLastDeleteScope] = useState<'me' | 'everyone' | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [reportingOpen, setReportingOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');

  // New Room modal
  const [showNewRoom, setShowNewRoom] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [isGroup, setIsGroup] = useState(true);
  const [selectedPeers, setSelectedPeers] = useState<string[]>([]);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const attachInputRef = useRef<HTMLInputElement | null>(null);

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) || threads[0] || null,
    [threads, activeThreadId]
  );

  useEffect(() => {
    if (activeThreadId) setMobileShowThread(true);
  }, [activeThreadId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeThread?.id, activeThread?.messages.length]);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  if (!authUid) {
    return (
      <div className="bg-white dark:bg-[#141C2B] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 sm:p-14 text-center space-y-4 max-w-xl mx-auto mt-6">
        <MessageSquare className="w-12 h-12 text-[#1877F2] mx-auto" />
        <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
          FACEPOI Campus Messaging
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Sign in to search classmates by name or matriculation number, send photos, videos, voice notes, and chat in real time across {activeUniversity.shortName}.
        </p>
        <button
          type="button"
          onClick={onOpenVerify}
          className="h-10 px-6 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold whitespace-nowrap shrink-0"
        >
          Sign In / Verify ID
        </button>
      </div>
    );
  }

  const onlineSet = new Set(onlineUserIds);

  const visibleThreads = threads.filter((t) => {
    const isArchived = Boolean(t.archivedBy?.includes(authUid));
    if (showArchived ? !isArchived : isArchived) return false;
    if (!sidebarSearch.trim()) return true;
    const q = sidebarSearch.trim().toLowerCase();
    return (
      t.title.toLowerCase().includes(q) ||
      (t.lastMessage || '').toLowerCase().includes(q) ||
      (t.subtitle || '').toLowerCase().includes(q)
    );
  });

  const matchingStudents = studentSearch.trim()
    ? publicProfiles
        .filter((p) => {
          if (p.ownerId === authUid) return false;
          const q = studentSearch.trim().toLowerCase();
          return (
            p.displayName.toLowerCase().includes(q) ||
            p.handle.toLowerCase().includes(q) ||
            (!isFounderOwnerAccount(p) && (p.matricNumber || '').toLowerCase().includes(q)) ||
            (isFounderOwnerAccount(p) && ('founder owner facepoi campus'.includes(q))) ||
            (p.department || '').toLowerCase().includes(q)
          );
        })
        .slice(0, 12)
    : [];

  const isBlockedByMe = Boolean(activeThread?.blockedBy?.includes(authUid));
  const isArchivedByMe = Boolean(activeThread?.archivedBy?.includes(authUid));
  const isMutedByMe = Boolean(
    activeThread && (activeThread.mutedBy?.includes(authUid) || mutedThreadIds.includes(activeThread.id))
  );

  const threadMessages = (activeThread?.messages || []).filter((m) => {
    if (m.deletedFor?.includes(authUid)) return false;
    if (activeThread?.deletedMessageIds?.includes(m.id)) return false;
    if (!inChatSearch.trim()) return true;
    if (m.deletedForEveryone) return false;
    return m.body.toLowerCase().includes(inChatSearch.trim().toLowerCase());
  });

  const pinnedMessages = (activeThread?.messages || []).filter(
    (m) => activeThread?.pinnedMessageIds?.includes(m.id) && !m.deletedFor?.includes(authUid) && !m.deletedForEveryone
  );

  const activeTypers = activeThread
    ? (typingByThread[activeThread.id] || []).filter((t) => t.userId !== authUid && Date.now() - t.ts < 5500)
    : [];

  const getUserPresence = (uid: string): ResolvedPresenceView => {
    const mapped = presenceMap[uid];
    if (mapped) return mapped;
    const isOnline = onlineSet.has(uid);
    return {
      userId: uid,
      status: isOnline ? 'online' : 'offline',
      lastSeenAt: null,
      label: isOnline ? 'Online now' : 'Offline',
      dotColorClass: isOnline ? 'bg-emerald-500' : 'bg-rose-500',
      textColorClass: isOnline ? PRESENCE_TEXT_COLORS.online : PRESENCE_TEXT_COLORS.offline,
    };
  };

  const getThreadPresence = (thread: ChatThread): ResolvedPresenceView => {
    const others = thread.participantIds.filter((id) => id !== authUid);
    if (others.length === 0) {
      return {
        userId: authUid || '',
        status: 'hidden',
        lastSeenAt: null,
        label: 'Status unavailable',
        dotColorClass: 'bg-slate-400',
        textColorClass: PRESENCE_TEXT_COLORS.hidden,
      };
    }
    if (others.length === 1) {
      return getUserPresence(others[0]);
    }
    const views = others.map((id) => getUserPresence(id));
    const onlineCount = views.filter((v) => v.status === 'online').length;
    if (onlineCount > 0) {
      return {
        userId: others[0],
        status: 'online',
        lastSeenAt: null,
        label: `${onlineCount} online`,
        dotColorClass: 'bg-emerald-500',
        textColorClass: PRESENCE_TEXT_COLORS.online,
      };
    }
    const anyOffline = views.some((v) => v.status === 'offline');
    return {
      userId: others[0],
      status: anyOffline ? 'offline' : 'hidden',
      lastSeenAt: null,
      label: anyOffline ? 'All offline' : 'Status unavailable',
      dotColorClass: anyOffline ? 'bg-rose-500' : 'bg-slate-400',
      textColorClass: anyOffline ? PRESENCE_TEXT_COLORS.offline : PRESENCE_TEXT_COLORS.hidden,
    };
  };

  const getThreadOnlineStatus = (thread: ChatThread) => getThreadPresence(thread).status === 'online';

  const getThreadAvatar = (thread: ChatThread) => {
    const otherId = thread.participantIds.find((id) => id !== authUid);
    const card = otherId ? publicProfiles.find((p) => p.ownerId === otherId) : undefined;
    return card?.avatarUrl || card?.avatarDataUrl;
  };

  const handleAttachFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadError('');
    const check = validateUploadFile(file, 18 * 1024 * 1024);
    if (!check.ok) {
      setUploadError(check.error);
      return;
    }
    setUploadPct(12);
    try {
      const uploaded = await uploadMediaFile({
        file,
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        folder: 'messages',
        ownerId: authUid,
        onProgress: (p) => setUploadPct(p),
      });
      setPendingUpload({
        url: uploaded.url,
        mediaType: check.kind,
        fileName: file.name,
        mimeType: uploaded.mimeType,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadPct(0);
    }
  };

  const startVoiceRecording = async () => {
    setUploadError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setUploadError('Voice recording is not supported in this browser.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (recordTimerRef.current) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        const dur = recordSec;
        setRecording(false);
        setRecordSec(0);
        if (blob.size < 300) return;
        setUploadPct(20);
        try {
          const uploaded = await uploadMediaFile({
            file: blob,
            fileName: `voice_${Date.now()}.webm`,
            mimeType: blob.type || 'audio/webm',
            folder: 'messages',
            ownerId: authUid,
            onProgress: (p) => setUploadPct(p),
          });
          if (activeThread) {
            await onSendMessage(activeThread.id, `Voice message (${dur}s)`, {
              mediaUrl: uploaded.url,
              mediaType: 'audio',
              fileName: `voice_${Date.now()}.webm`,
              mimeType: uploaded.mimeType,
              durationSec: dur,
              replyTo: replyTo || undefined,
            });
            setReplyTo(null);
          }
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : 'Could not send voice note.');
        } finally {
          setUploadPct(0);
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordSec(1);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSec((s) => s + 1);
      }, 1000);
    } catch {
      setUploadError('Microphone permission denied or no microphone found.');
    }
  };

  const stopVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeThread || isBlockedByMe || sending) return;
    const trimmed = draft.trim();
    if (!trimmed && !pendingUpload) return;

    setSending(true);
    try {
      await onSendMessage(
        activeThread.id,
        trimmed || (pendingUpload?.fileName ? `Shared ${pendingUpload.mediaType}: ${pendingUpload.fileName}` : 'Shared media'),
        pendingUpload
          ? {
              mediaUrl: pendingUpload.url,
              mediaDataUrl: pendingUpload.dataUrl,
              mediaType: pendingUpload.mediaType,
              fileName: pendingUpload.fileName,
              mimeType: pendingUpload.mimeType,
              durationSec: pendingUpload.durationSec,
              replyTo: replyTo || undefined,
            }
          : replyTo
            ? { replyTo }
            : undefined
      );
      setDraft('');
      setPendingUpload(null);
      setReplyTo(null);
      setEmojiMenuOpen(false);
      onTypingChange?.(activeThread, false);
    } finally {
      setSending(false);
    }
  };

  const handleCreateRoomSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    await onCreateThread(newTitle.trim(), isGroup, selectedPeers);
    setNewTitle('');
    setSelectedPeers([]);
    setShowNewRoom(false);
    setMobileShowThread(true);
  };

  const handleSelectThread = (id: string) => {
    onSelectThread(id);
    setMobileShowThread(true);
  };

  const handleCopyMessage = (msg: ChatMessage) => {
    navigator.clipboard?.writeText(msg.body).catch(() => {});
    setCopiedMsgId(msg.id);
    setTimeout(() => setCopiedMsgId(null), 1600);
  };

  const handleSaveEdit = async () => {
    if (!activeThread || !editingMsg || !editDraft.trim()) return;
    await onEditMessage(activeThread.id, editingMsg.id, editDraft.trim());
    setEditingMsg(null);
    setEditDraft('');
  };

  const handleForwardToThread = async (targetThreadId: string) => {
    if (!forwardingMsg) return;
    await onSendMessage(targetThreadId, forwardingMsg.body, {
      mediaUrl: forwardingMsg.mediaUrl,
      mediaDataUrl: forwardingMsg.mediaDataUrl,
      mediaType: forwardingMsg.mediaType,
      fileName: forwardingMsg.fileName,
      mimeType: forwardingMsg.mimeType,
      forwardedFrom: forwardingMsg.senderName,
    });
    setForwardingMsg(null);
    onSelectThread(targetThreadId);
    setMobileShowThread(true);
  };

  return (
    <div className="h-[calc(100vh-5.25rem)] lg:h-[calc(100vh-4.75rem)] flex bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
      {/* LEFT SIDEBAR: Conversations & Student Search */}
      <aside
        className={`${
          mobileShowThread ? 'hidden md:flex' : 'flex'
        } w-full md:w-[320px] lg:w-[340px] shrink-0 border-r border-slate-200 dark:border-slate-800 flex-col bg-white dark:bg-[#141C2B]`}
      >
        <div className="p-3.5 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-base font-extrabold text-slate-900 dark:text-white tracking-tight">
              Messages
            </h1>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                title={showArchived ? 'View active chats' : 'View archived chats'}
                className={`h-8 px-2.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 border whitespace-nowrap shrink-0 transition-colors ${
                  showArchived
                    ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-700 dark:text-amber-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{showArchived ? 'Archived' : 'Inbox'}</span>
              </button>
              <button
                type="button"
                onClick={() => setShowNewRoom((v) => !v)}
                className="h-8 px-2.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Chat</span>
              </button>
            </div>
          </div>

          {/* Search students by name or matric number */}
          <div className="relative">
            <UserPlus className="w-3.5 h-3.5 text-[#1877F2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={studentSearch}
              onChange={(e) => setStudentSearch(e.target.value)}
              placeholder="Find classmate by name or matric no…"
              className="w-full h-9 pl-8 pr-7 rounded-xl bg-blue-50/60 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/70 text-xs text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
            />
            {studentSearch && (
              <button
                type="button"
                onClick={() => setStudentSearch('')}
                aria-label="Clear student search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {matchingStudents.length > 0 && (
            <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 shadow-lg">
              {matchingStudents.map((s) => {
                const avatar = s.avatarUrl || s.avatarDataUrl;
                const pres = getUserPresence(s.ownerId);
                return (
                  <button
                    key={s.ownerId}
                    type="button"
                    onClick={async () => {
                      const tid = await onStartDirectChat(s);
                      handleSelectThread(tid);
                      setStudentSearch('');
                    }}
                    className="w-full text-left p-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <PresenceAvatar
                        src={avatar}
                        name={s.displayName}
                        sizeClass="w-8 h-8"
                        dotSizeClass="w-2.5 h-2.5"
                        ringClass="ring-2 ring-white dark:ring-slate-900"
                        status={pres.status}
                        lastSeenAt={pres.lastSeenAt}
                        labelOverride={pres.label}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="text-xs font-bold text-slate-900 dark:text-white truncate">{s.displayName}</p>
                          {isFounderOwnerAccount(s) && <FounderBadge size="xs" />}
                        </div>
                        <p className={`text-[11px] truncate ${isFounderOwnerAccount(s) ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-500 font-mono'}`}>
                          {formatPublicIdentitySubtitle(s)}
                        </p>
                      </div>
                    </div>
                    <span className="h-7 px-2.5 rounded-lg bg-[#1877F2] text-white text-[11px] font-semibold inline-flex items-center whitespace-nowrap shrink-0">
                      Message
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter conversations */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={sidebarSearch}
              onChange={(e) => setSidebarSearch(e.target.value)}
              placeholder="Search conversations…"
              className="w-full h-8 pl-8 pr-3 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] text-xs text-slate-900 dark:text-white focus:outline-none"
            />
          </div>
        </div>

        {/* New Group/Room Drawer */}
        {showNewRoom && (
          <form
            onSubmit={handleCreateRoomSubmit}
            className="p-3 bg-slate-50 dark:bg-slate-900/90 border-b border-slate-200 dark:border-slate-800 space-y-2.5"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900 dark:text-white">Create Conversation Room</span>
              <button
                type="button"
                onClick={() => setShowNewRoom(false)}
                aria-label="Close new room form"
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={`e.g. ${activeUniversity.shortName} Study Group`}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} />
              <span>Group conversation</span>
            </label>
            {publicProfiles.filter((p) => p.ownerId !== authUid).length > 0 && (
              <div className="max-h-24 overflow-y-auto space-y-1 border border-slate-200 dark:border-slate-700 rounded-lg p-1.5 bg-white dark:bg-slate-950">
                {publicProfiles
                  .filter((p) => p.ownerId !== authUid)
                  .slice(0, 12)
                  .map((p) => {
                    const checked = selectedPeers.includes(p.ownerId);
                    return (
                      <label key={p.ownerId} className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer py-0.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedPeers((prev) =>
                              checked ? prev.filter((id) => id !== p.ownerId) : [...prev, p.ownerId]
                            )
                          }
                        />
                        <span className="truncate">{p.displayName}</span>
                        {isFounderOwnerAccount(p) && <FounderBadge size="xs" />}
                      </label>
                    );
                  })}
              </div>
            )}
            <button
              type="submit"
              className="w-full h-8 rounded-lg bg-[#1877F2] text-white text-xs font-semibold"
            >
              Start Conversation
            </button>
          </form>
        )}

        {/* Thread List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {visibleThreads.length === 0 ? (
            <div className="p-6 text-center space-y-2 text-slate-500">
              <MessageSquare className="w-7 h-7 mx-auto opacity-40" />
              <p className="text-xs">
                {showArchived
                  ? 'No archived conversations.'
                  : 'No active chats yet. Search for a classmate by name or matric number above.'}
              </p>
            </div>
          ) : (
            visibleThreads.map((t) => {
              const selected = activeThread?.id === t.id;
              const unread = getThreadUnreadCount(t, authUid);
              const tPres = getThreadPresence(t);
              const avatar = getThreadAvatar(t);
              const muted = t.mutedBy?.includes(authUid) || mutedThreadIds.includes(t.id);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectThread(t.id)}
                  className={`w-full text-left p-2.5 rounded-xl flex items-center gap-3 transition-colors ${
                    selected
                      ? 'bg-[#1877F2]/10 border border-[#1877F2]/30'
                      : 'hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638]'
                  }`}
                >
                  <PresenceAvatar
                    src={avatar}
                    name={t.title}
                    sizeClass="w-11 h-11"
                    dotSizeClass="w-3 h-3"
                    ringClass="ring-2 ring-white dark:ring-[#141C2B]"
                    textClass="text-sm"
                    status={tPres.status}
                    lastSeenAt={tPres.lastSeenAt}
                    labelOverride={tPres.label}
                    fallbackIcon={t.isGroup ? <Users className="w-5 h-5" /> : undefined}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[13px] font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5 min-w-0">
                        <span className="truncate">{t.title}</span>
                        {!t.isGroup &&
                          isFounderOwnerAccount(
                            publicProfiles.find(
                              (p) => p.ownerId === t.participantIds.find((id) => id !== authUid)
                            )
                          ) && <FounderBadge size="xs" />}
                        {muted && <BellOff className="w-3 h-3 text-slate-400 shrink-0" />}
                      </span>
                      <span className="text-[10px] text-slate-400 shrink-0">
                        {formatRelativeTime(t.updatedAt)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 mt-0.5">
                      <p
                        className={`text-xs truncate ${
                          unread > 0
                            ? 'font-semibold text-slate-900 dark:text-white'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {t.lastMessage || 'No messages yet'}
                      </p>
                      {unread > 0 && (
                        <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#1877F2] text-white text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                          {unread}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER CONVERSATION PANEL */}
      <section
        className={`${
          mobileShowThread ? 'flex' : 'hidden md:flex'
        } flex-1 min-w-0 flex-col bg-[#F8FAFC] dark:bg-[#0B101B]`}
      >
        {!activeThread ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <MessageSquare className="w-12 h-12 text-[#1877F2] opacity-70" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Select a conversation or start a new chat
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
              Search any student at {activeUniversity.shortName} by full name or matriculation number to begin messaging instantly.
            </p>
          </div>
        ) : (
          <>
            {/* Thread Header */}
            <header className="h-14 px-3 sm:px-4 bg-white dark:bg-[#141C2B] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileShowThread(false)}
                  aria-label="Back to conversations"
                  className="md:hidden w-8 h-8 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <PresenceAvatar
                  src={getThreadAvatar(activeThread)}
                  name={activeThread.title}
                  sizeClass="w-9 h-9"
                  dotSizeClass="w-2.5 h-2.5"
                  ringClass="ring-2 ring-white dark:ring-[#141C2B]"
                  status={getThreadPresence(activeThread).status}
                  lastSeenAt={getThreadPresence(activeThread).lastSeenAt}
                  labelOverride={getThreadPresence(activeThread).label}
                  fallbackIcon={activeThread.isGroup ? <Users className="w-4 h-4" /> : undefined}
                />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                    <span className="truncate">{activeThread.title}</span>
                    {!activeThread.isGroup &&
                      isFounderOwnerAccount(
                        publicProfiles.find(
                          (p) => p.ownerId === activeThread.participantIds.find((id) => id !== authUid)
                        )
                      ) && <FounderBadge size="xs" />}
                  </h2>
                  <p className={`text-[11px] truncate ${
                    activeTypers.length > 0
                      ? 'text-[#1877F2] font-semibold'
                      : getThreadPresence(activeThread).textColorClass
                  }`}>
                    {activeTypers.length > 0
                      ? `${activeTypers.map((t) => t.senderName).join(', ')} is typing…`
                      : getThreadPresence(activeThread).label}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setInChatSearchOpen((v) => !v)}
                  title="Search in conversation"
                  aria-label="Search in conversation"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    inChatSearchOpen
                      ? 'bg-[#1877F2]/15 text-[#1877F2]'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setInfoOpen((v) => !v)}
                  title="Conversation information"
                  aria-label="Conversation information"
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    infoOpen
                      ? 'bg-[#1877F2]/15 text-[#1877F2]'
                      : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Info className="w-4 h-4" />
                </button>
              </div>
            </header>

            {/* In-conversation Search Bar */}
            {inChatSearchOpen && (
              <div className="px-4 py-2 bg-white dark:bg-[#141C2B] border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  autoFocus
                  value={inChatSearch}
                  onChange={(e) => setInChatSearch(e.target.value)}
                  placeholder="Search messages in this chat…"
                  className="flex-1 bg-transparent text-xs text-slate-900 dark:text-white focus:outline-none"
                />
                {inChatSearch && (
                  <button
                    type="button"
                    onClick={() => setInChatSearch('')}
                    className="text-xs text-slate-400 hover:text-slate-600"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {/* Pinned Message Banner */}
            {pinnedMessages.length > 0 && (
              <div className="px-4 py-2 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-900/50 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Pin className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="truncate text-amber-900 dark:text-amber-200">
                    <strong>Pinned:</strong> {pinnedMessages[pinnedMessages.length - 1].body}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setInfoOpen(true)}
                  className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 shrink-0 hover:underline"
                >
                  {pinnedMessages.length} pinned
                </button>
              </div>
            )}

            {/* Message History */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-5 space-y-3">
              {hasOlderMessages && onLoadOlderMessages && activeThread && (
                <div className="flex justify-center pb-1">
                  <button
                    type="button"
                    disabled={loadingOlderMessages}
                    onClick={() => onLoadOlderMessages(activeThread.id)}
                    className="h-8 px-3.5 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-600 dark:text-slate-300 transition-colors disabled:opacity-60"
                  >
                    {loadingOlderMessages ? 'Loading earlier messages…' : 'Load earlier messages'}
                  </button>
                </div>
              )}
              {threadMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center text-slate-400 py-16">
                  <MessageSquare className="w-8 h-8 mb-2 opacity-40" />
                  <p className="text-xs font-medium">
                    {inChatSearch.trim() ? 'No matching messages found.' : 'Send a message to start the conversation.'}
                  </p>
                </div>
              ) : (
                threadMessages.map((m) => {
                  const mine = m.senderId === authUid;
                  const canDelEveryone = canDeleteMessageForEveryone(m, authUid);
                  const reactionEntries = Object.entries(m.reactions || {});
                  const isReadByOther = (m.readBy || []).some((id) => id !== authUid);
                  const isDelivered = (m.deliveredTo || []).length > 0;
                  const mediaSrc = m.mediaUrl || m.mediaDataUrl;

                  return (
                    <div
                      key={m.id}
                      className={`group flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                    >
                      <span className="text-[10px] text-slate-400 mb-0.5 px-1 inline-flex items-center gap-1.5 flex-wrap">
                        <span>{mine ? 'You' : m.senderName}</span>
                        {!mine &&
                          (isFounderOwnerAccount(m) ||
                            isFounderOwnerAccount(publicProfiles.find((p) => p.ownerId === m.senderId))) && (
                            <FounderBadge size="xs" />
                          )}
                        <span>· {formatRelativeTime(m.createdAt)}{m.isEdited && !m.deletedForEveryone ? ' · (edited)' : ''}</span>
                      </span>

                      <div className={`flex items-end gap-1.5 max-w-[85%] sm:max-w-[75%] ${mine ? 'flex-row-reverse' : 'flex-row'}`}>
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 text-[13px] space-y-1.5 shadow-xs ${
                            m.deletedForEveryone
                              ? 'bg-slate-200/70 dark:bg-slate-800/70 text-slate-500 italic'
                              : mine
                                ? 'bg-[#1877F2] text-white'
                                : 'bg-white dark:bg-[#1C2638] text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {m.forwardedFrom && !m.deletedForEveryone && (
                            <p className={`text-[10px] flex items-center gap-1 opacity-80`}>
                              <Forward className="w-3 h-3" />
                              Forwarded from {m.forwardedFrom}
                            </p>
                          )}
                          {m.replyTo && !m.deletedForEveryone && (
                            <div
                              className={`px-2.5 py-1.5 rounded-xl text-[11px] border-l-2 ${
                                mine
                                  ? 'bg-white/15 border-white/70 text-white/95'
                                  : 'bg-slate-100 dark:bg-slate-900 border-[#1877F2] text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <p className="font-bold truncate">{m.replyTo.senderName}</p>
                              <p className="truncate opacity-85">{m.replyTo.snippet}</p>
                            </div>
                          )}

                          {/* Media rendering */}
                          {mediaSrc && !m.deletedForEveryone && m.mediaType === 'video' && (
                            <video src={mediaSrc} controls className="rounded-xl max-h-60 w-full bg-black" />
                          )}
                          {mediaSrc && !m.deletedForEveryone && m.mediaType === 'audio' && (
                            <audio src={mediaSrc} controls className="max-w-[240px] h-9" />
                          )}
                          {mediaSrc && !m.deletedForEveryone && m.mediaType === 'document' && (
                            <a
                              href={mediaSrc}
                              target="_blank"
                              rel="noopener noreferrer"
                              download={m.fileName || 'document'}
                              className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold ${
                                mine ? 'bg-white/15 text-white' : 'bg-slate-100 dark:bg-slate-900 text-[#1877F2]'
                              }`}
                            >
                              <FileText className="w-4 h-4 shrink-0" />
                              <span className="truncate max-w-[180px]">{m.fileName || 'Download Document'}</span>
                            </a>
                          )}
                          {mediaSrc &&
                            !m.deletedForEveryone &&
                            (!m.mediaType || m.mediaType === 'image') && (
                              <button
                                type="button"
                                onClick={() => setLightboxSrc(mediaSrc)}
                                className="block rounded-xl overflow-hidden focus:outline-none"
                              >
                                <img
                                  src={mediaSrc}
                                  alt="Attachment"
                                  className="rounded-xl max-h-64 object-cover"
                                />
                              </button>
                            )}

                          {editingMsg?.id === m.id ? (
                            <div className="space-y-1.5 min-w-[200px]">
                              <input
                                type="text"
                                value={editDraft}
                                onChange={(e) => setEditDraft(e.target.value)}
                                className="w-full px-2.5 py-1 rounded-lg bg-white text-slate-900 text-xs"
                              />
                              <div className="flex justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setEditingMsg(null)}
                                  className="px-2 py-0.5 rounded bg-black/20 text-[11px]"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  onClick={handleSaveEdit}
                                  className="px-2 py-0.5 rounded bg-white text-[#1877F2] font-bold text-[11px]"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          ) : (
                            <p className="whitespace-pre-wrap leading-relaxed break-words">{m.body}</p>
                          )}

                          {mine && !m.deletedForEveryone && (
                            <div className="flex items-center justify-end gap-1 text-[10px] opacity-80">
                              {isReadByOther ? (
                                <CheckCheck className="w-3.5 h-3.5" aria-label="Read" />
                              ) : isDelivered ? (
                                <Check className="w-3.5 h-3.5" aria-label="Delivered" />
                              ) : null}
                            </div>
                          )}
                        </div>

                        {/* Quick Hover Message Actions */}
                        {!m.deletedForEveryone && (
                          <div className="relative flex items-center gap-0.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity shrink-0">
                            <button
                              type="button"
                              onClick={() => setReactPickerMsgId((curr) => (curr === m.id ? null : m.id))}
                              title="React"
                              aria-label="React to message"
                              className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                            >
                              <Smile className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setReplyTo({
                                  messageId: m.id,
                                  senderId: m.senderId,
                                  senderName: m.senderName,
                                  snippet: m.body.slice(0, 90),
                                })
                              }
                              title="Reply"
                              aria-label="Reply to message"
                              className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                            >
                              <Reply className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setForwardingMsg(m)}
                              title="Forward"
                              aria-label="Forward message"
                              className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                            >
                              <Forward className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopyMessage(m)}
                              title="Copy"
                              aria-label="Copy message"
                              className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                            >
                              {copiedMsgId === m.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => onPinMessage(activeThread.id, m.id)}
                              title="Pin / Unpin"
                              aria-label="Pin message"
                              className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                            >
                              <Pin className="w-3.5 h-3.5" />
                            </button>
                            {mine && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsg(m);
                                  setEditDraft(m.body);
                                }}
                                title="Edit message"
                                aria-label="Edit message"
                                className="w-7 h-7 rounded-full hover:bg-slate-200 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteError(null);
                                setLastDeleteScope(null);
                                setDeleteConfirmMsg({
                                  threadId: activeThread.id,
                                  messageId: m.id,
                                  canDelEveryone,
                                  isMine: mine,
                                  messageBodySnippet: m.body.slice(0, 80),
                                });
                              }}
                              title={canDelEveryone ? 'Delete message (everyone or me)' : 'Delete for me'}
                              aria-label={canDelEveryone ? 'Delete message' : 'Delete for me'}
                              className="w-7 h-7 rounded-full hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center justify-center text-slate-500 hover:text-red-600 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>

                            {reactPickerMsgId === m.id && (
                              <div className="absolute bottom-full mb-1 right-0 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg">
                                {REACTION_EMOJIS.map((em) => (
                                  <button
                                    key={em}
                                    type="button"
                                    onClick={() => {
                                      onReactMessage(activeThread.id, m.id, em);
                                      setReactPickerMsgId(null);
                                    }}
                                    className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-sm"
                                  >
                                    {em}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Reactions Chips */}
                      {reactionEntries.length > 0 && !m.deletedForEveryone && (
                        <div className="flex flex-wrap gap-1 mt-1 px-1">
                          {reactionEntries.map(([emoji, users]) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => onReactMessage(activeThread.id, m.id, emoji)}
                              className={`h-6 px-2 rounded-full text-[11px] font-medium border flex items-center gap-1 ${
                                users.includes(authUid)
                                  ? 'bg-[#1877F2]/10 border-[#1877F2]/40 text-[#1877F2]'
                                  : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <span>{emoji}</span>
                              <span>{users.length}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Blocked Banner or Composer */}
            {isBlockedByMe ? (
              <div className="p-3 bg-amber-50 dark:bg-amber-950/40 border-t border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2 text-xs">
                <span className="text-amber-900 dark:text-amber-200 font-medium">
                  You blocked messages in this conversation.
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateThreadMeta(activeThread.id, { block: false })}
                  className="px-3 py-1 rounded-lg bg-amber-600 text-white font-semibold"
                >
                  Unblock
                </button>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#141C2B] border-t border-slate-200 dark:border-slate-800 p-2.5 sm:p-3 space-y-2 shrink-0">
                {replyTo && (
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/30 border-l-2 border-[#1877F2] text-xs">
                    <div className="min-w-0">
                      <p className="font-bold text-[#1877F2]">Replying to {replyTo.senderName}</p>
                      <p className="text-slate-600 dark:text-slate-300 truncate">{replyTo.snippet}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      aria-label="Cancel reply"
                      className="text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {pendingUpload && (
                  <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs">
                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                      Ready to send ({pendingUpload.mediaType}): {pendingUpload.fileName}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPendingUpload(null)}
                      aria-label="Remove attachment"
                      className="text-slate-500 hover:text-red-500"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {uploadPct > 0 && (
                  <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div className="h-full bg-[#1877F2] transition-all" style={{ width: `${uploadPct}%` }} />
                  </div>
                )}

                {uploadError && <p className="text-xs text-red-600 dark:text-red-400">{uploadError}</p>}

                {emojiMenuOpen && (
                  <div className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 w-fit">
                    {QUICK_CHAT_EMOJIS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setDraft((d) => `${d}${em}`)}
                        className="w-7 h-7 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800 text-base flex items-center justify-center"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                <form onSubmit={handleSend} className="flex items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    onClick={() => attachInputRef.current?.click()}
                    title="Attach photo, video, or document"
                    aria-label="Attach media or document"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-[#1877F2] flex items-center justify-center shrink-0"
                  >
                    <Paperclip className="w-4 h-4" />
                  </button>
                  <input
                    ref={attachInputRef}
                    type="file"
                    accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.ppt,.pptx,.txt"
                    className="hidden"
                    onChange={handleAttachFile}
                  />

                  <button
                    type="button"
                    onClick={() => setEmojiMenuOpen((v) => !v)}
                    title="Insert emoji"
                    aria-label="Insert emoji"
                    className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-amber-500 flex items-center justify-center shrink-0"
                  >
                    <Smile className="w-4 h-4" />
                  </button>

                  {recording ? (
                    <button
                      type="button"
                      onClick={stopVoiceRecording}
                      className="h-9 px-3 rounded-full bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5 fill-white" />
                      <span>Stop ({recordSec}s)</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={startVoiceRecording}
                      title="Record voice note"
                      aria-label="Record voice note"
                      className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-rose-500 flex items-center justify-center shrink-0"
                    >
                      <Mic className="w-4 h-4" />
                    </button>
                  )}

                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      onTypingChange?.(activeThread, e.target.value.trim().length > 0);
                    }}
                    placeholder={pendingUpload ? 'Add a caption…' : 'Message classmate…'}
                    className="flex-1 min-w-0 h-10 px-4 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
                  />

                  <button
                    type="submit"
                    disabled={sending || (!draft.trim() && !pendingUpload)}
                    aria-label="Send message"
                    className="h-10 px-4 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45 whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Send</span>
                  </button>
                </form>
              </div>
            )}
          </>
        )}
      </section>

      {/* RIGHT CONVERSATION INFORMATION PANEL */}
      {activeThread && infoOpen && (
        <aside className="fixed inset-y-0 right-0 z-40 w-80 lg:static lg:w-[290px] bg-white dark:bg-[#141C2B] border-l border-slate-200 dark:border-slate-800 flex flex-col overflow-y-auto shadow-2xl lg:shadow-none">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Conversation Details</h3>
            <button
              type="button"
              onClick={() => setInfoOpen(false)}
              aria-label="Close details panel"
              className="w-7 h-7 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-4 space-y-5 text-xs">
            <div className="text-center space-y-1.5">
              <div className="w-16 h-16 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-xl font-extrabold mx-auto flex items-center justify-center overflow-hidden">
                {getThreadAvatar(activeThread) ? (
                  <SafeImage
                    src={getThreadAvatar(activeThread)}
                    alt={activeThread.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  activeThread.title.charAt(0).toUpperCase()
                )}
              </div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">{activeThread.title}</p>
              <p className="text-[11px] text-slate-500">
                {activeThread.isGroup ? 'Group Conversation' : 'Direct Conversation'} ·{' '}
                {activeThread.participantIds.length} member(s)
              </p>
            </div>

            {/* Thread Actions */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Controls</p>
              <button
                type="button"
                onClick={() => {
                  onUpdateThreadMeta(activeThread.id, { mute: !isMutedByMe });
                  onToggleMuteThread?.(activeThread.id);
                }}
                className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-700 dark:text-slate-200 font-medium"
              >
                {isMutedByMe ? <Bell className="w-4 h-4 text-[#1877F2]" /> : <BellOff className="w-4 h-4" />}
                <span>{isMutedByMe ? 'Unmute Notifications' : 'Mute Notifications'}</span>
              </button>

              <button
                type="button"
                onClick={() => onUpdateThreadMeta(activeThread.id, { archive: !isArchivedByMe })}
                className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-slate-700 dark:text-slate-200 font-medium"
              >
                {isArchivedByMe ? (
                  <ArchiveRestore className="w-4 h-4 text-[#1877F2]" />
                ) : (
                  <Archive className="w-4 h-4" />
                )}
                <span>{isArchivedByMe ? 'Unarchive Chat' : 'Archive Chat'}</span>
              </button>

              <button
                type="button"
                onClick={() => onUpdateThreadMeta(activeThread.id, { block: !isBlockedByMe })}
                className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-amber-600 dark:text-amber-400 font-medium"
              >
                <Ban className="w-4 h-4" />
                <span>{isBlockedByMe ? 'Unblock Conversation' : 'Block Conversation'}</span>
              </button>

              {onReportThread && (
                <button
                  type="button"
                  onClick={() => setReportingOpen((v) => !v)}
                  className="w-full h-9 px-3 rounded-xl bg-slate-50 dark:bg-slate-900 hover:bg-red-50 dark:hover:bg-red-950/30 flex items-center gap-2.5 text-red-600 dark:text-red-400 font-medium"
                >
                  <Flag className="w-4 h-4" />
                  <span>Report Conversation</span>
                </button>
              )}

              {reportingOpen && (
                <div className="p-2.5 rounded-xl bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900 space-y-2">
                  <input
                    type="text"
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Reason for reporting…"
                    className="w-full h-8 px-2.5 rounded-lg border border-red-200 dark:border-red-800 bg-white dark:bg-slate-950 text-xs"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      if (!reportReason.trim() || !onReportThread) return;
                      await onReportThread(activeThread, reportReason.trim());
                      setReportReason('');
                      setReportingOpen(false);
                    }}
                    className="w-full h-7 rounded-lg bg-red-600 text-white font-semibold text-xs"
                  >
                    Submit Report
                  </button>
                </div>
              )}
            </div>

            {/* Pinned Messages */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Pinned Messages ({pinnedMessages.length})
              </p>
              {pinnedMessages.length === 0 ? (
                <p className="text-slate-400 text-[11px]">No pinned messages yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {pinnedMessages.map((pm) => (
                    <div
                      key={pm.id}
                      className="p-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2"
                    >
                      <p className="text-[11px] text-slate-700 dark:text-slate-300 line-clamp-2">{pm.body}</p>
                      <button
                        type="button"
                        onClick={() => onPinMessage(activeThread.id, pm.id)}
                        className="text-[10px] text-[#1877F2] shrink-0"
                      >
                        Unpin
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Participants */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Participants ({activeThread.participantIds.length})
              </p>
              <div className="space-y-1.5">
                {activeThread.participantIds.map((pid) => {
                  const card = publicProfiles.find((p) => p.ownerId === pid);
                  const pres = getUserPresence(pid);
                  return (
                    <div key={pid} className="flex items-center justify-between gap-2 py-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <PresenceAvatar
                          src={card?.avatarUrl || card?.avatarDataUrl}
                          name={pid === authUid ? 'You' : card?.displayName || 'Campus Student'}
                          sizeClass="w-7 h-7"
                          dotSizeClass="w-2.5 h-2.5"
                          ringClass="ring-2 ring-white dark:ring-[#141C2B]"
                          status={pres.status}
                          lastSeenAt={pres.lastSeenAt}
                          labelOverride={pres.label}
                        />
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{pid === authUid ? 'You' : card?.displayName || 'Campus Student'}</span>
                          {isFounderOwnerAccount(card) && <FounderBadge size="xs" />}
                        </span>
                      </div>
                      <span className={`text-[10px] font-semibold shrink-0 ${pres.textColorClass}`}>
                        {pres.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Forward Message Modal */}
      {forwardingMsg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4"
          onClick={() => setForwardingMsg(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Forward Message</h3>
              <button
                type="button"
                onClick={() => setForwardingMsg(null)}
                aria-label="Close forward modal"
                className="text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 truncate">
              &ldquo;{forwardingMsg.body}&rdquo;
            </p>
            <div className="max-h-56 overflow-y-auto space-y-1">
              {threads.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleForwardToThread(t.id)}
                  className="w-full text-left px-3 py-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between text-xs font-semibold text-slate-800 dark:text-white"
                >
                  <span className="truncate">{t.title}</span>
                  <span className="text-[#1877F2]">Send</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Delete Message Confirmation Dialog */}
      {deleteConfirmMsg && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 flex items-center justify-center p-4 backdrop-blur-xs"
          onClick={() => {
            if (!isDeleting) {
              setDeleteConfirmMsg(null);
              setDeleteError(null);
              setLastDeleteScope(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-message-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-2xl animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                <Trash2 className="w-4 h-4 shrink-0" />
                <h3 id="delete-message-dialog-title" className="text-sm font-bold text-slate-900 dark:text-white">
                  Delete Message?
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!isDeleting) {
                    setDeleteConfirmMsg(null);
                    setDeleteError(null);
                    setLastDeleteScope(null);
                  }
                }}
                aria-label="Close delete dialog"
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {deleteConfirmMsg.canDelEveryone
                ? 'Delete for Everyone removes this message, its attachments, reactions, and notification previews for all participants anytime. Delete for Me permanently removes it from your view only.'
                : deleteConfirmMsg.isMine
                  ? 'Delete for Me permanently removes this message from your view only.'
                  : 'This message will be permanently removed from your view. Other participants will keep their copy.'}
            </p>

            {deleteConfirmMsg.messageBodySnippet && (
              <p className="text-xs text-slate-500 italic p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800/80 truncate">
                &ldquo;{deleteConfirmMsg.messageBodySnippet}&rdquo;
              </p>
            )}

            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 space-y-2"
              >
                <p className="font-medium leading-snug">{deleteError}</p>
                {lastDeleteScope && (
                  <button
                    type="button"
                    disabled={isDeleting}
                    onClick={async () => {
                      setIsDeleting(true);
                      setDeleteError(null);
                      try {
                        const result = await onDeleteMessage(
                          deleteConfirmMsg.threadId,
                          deleteConfirmMsg.messageId,
                          lastDeleteScope
                        );
                        if (result.ok) {
                          setDeleteConfirmMsg(null);
                          setLastDeleteScope(null);
                        } else {
                          setDeleteError(result.error || 'Could not delete message. Please retry.');
                        }
                      } finally {
                        setIsDeleting(false);
                      }
                    }}
                    className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold text-[11px] transition-colors disabled:opacity-50"
                  >
                    {isDeleting ? 'Retrying...' : 'Retry'}
                  </button>
                )}
              </div>
            )}

            <div className="space-y-2 pt-1">
              {deleteConfirmMsg.canDelEveryone && (
                <button
                  type="button"
                  disabled={isDeleting}
                  onClick={async () => {
                    setIsDeleting(true);
                    setDeleteError(null);
                    setLastDeleteScope('everyone');
                    try {
                      const result = await onDeleteMessage(
                        deleteConfirmMsg.threadId,
                        deleteConfirmMsg.messageId,
                        'everyone'
                      );
                      if (result.ok) {
                        setDeleteConfirmMsg(null);
                        setLastDeleteScope(null);
                      } else {
                        setDeleteError(result.error || 'Could not delete message for everyone.');
                      }
                    } finally {
                      setIsDeleting(false);
                    }
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-xs transition-colors flex items-center justify-center gap-2 disabled:opacity-50 shadow-sm"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isDeleting && lastDeleteScope === 'everyone' ? 'Deleting...' : 'Delete for Everyone'}</span>
                </button>
              )}

              <button
                type="button"
                disabled={isDeleting}
                onClick={async () => {
                  setIsDeleting(true);
                  setDeleteError(null);
                  setLastDeleteScope('me');
                  try {
                    const result = await onDeleteMessage(
                      deleteConfirmMsg.threadId,
                      deleteConfirmMsg.messageId,
                      'me'
                    );
                    if (result.ok) {
                      setDeleteConfirmMsg(null);
                      setLastDeleteScope(null);
                    } else {
                      setDeleteError(result.error || 'Could not delete message for you.');
                    }
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className={`w-full py-2.5 px-4 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50 ${
                  deleteConfirmMsg.canDelEveryone
                    ? 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200'
                    : 'bg-red-600 hover:bg-red-700 text-white shadow-sm'
                }`}
              >
                <span>{isDeleting && lastDeleteScope === 'me' ? 'Deleting...' : 'Delete for Me'}</span>
              </button>

              <button
                type="button"
                disabled={isDeleting}
                onClick={() => {
                  setDeleteConfirmMsg(null);
                  setDeleteError(null);
                  setLastDeleteScope(null);
                }}
                className="w-full py-2 px-4 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-500 dark:text-slate-400 font-medium text-xs transition-colors"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <ImageLightbox src={lightboxSrc} onClose={() => setLightboxSrc(null)} />
    </div>
  );
}
