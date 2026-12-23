import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BookOpen,
  Briefcase,
  Check,
  Compass,
  Copy,
  FileText,
  GraduationCap,
  HelpCircle,
  Image as ImageIcon,
  Lightbulb,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  RotateCcw,
  Search,
  Send,
  Square,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  formatSaveErrorMessage,
  mergeNewerRecords,
  normalizeTimestampToIso,
  sanitizeAiTurnsForFirestore,
  sanitizeDocId,
} from '../lib/persistenceHelpers';
import type { StudentProfile, UniversityRecord } from '../lib/types';
import { readFileAsDataUrl } from '../lib/mediaUtils';

interface FacepoiAiViewProps {
  activeUniversity: UniversityRecord;
  profile: StudentProfile | null;
  authUid?: string | null;
  onAiTaskCompleted?: (mode: string, summary: string) => void;
}

type AiMode =
  | 'tutor'
  | 'study'
  | 'past_questions'
  | 'plan'
  | 'summarize'
  | 'campus'
  | 'opportunities'
  | 'business'
  | 'community'
  | 'research';

interface AiTurn {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  imagePreviewUrl?: string;
  attachmentName?: string;
  createdAt: string;
  error?: boolean;
}

interface AiConversation {
  id: string;
  ownerId: string;
  title: string;
  mode: AiMode;
  updatedAt: string;
  turns: AiTurn[];
}

const STORAGE_KEY = 'facepoi-campus-ai-history-v2';

const WELCOME_MESSAGE =
  "Hello! I'm FACEPOI Campus AI, your intelligent university assistant. Ask a question, upload a lecture diagram or photo, or attach study notes to get started.";

const CAPABILITIES: { id: AiMode; label: string; promptHint: string; icon: typeof BookOpen }[] = [
  { id: 'tutor', label: 'Academic Tutoring', promptHint: 'Tutor me step-by-step on a difficult topic from my course.', icon: GraduationCap },
  { id: 'study', label: 'Lecture Explanations', promptHint: 'Explain this lecture topic clearly with everyday examples.', icon: BookOpen },
  { id: 'past_questions', label: 'Past Questions', promptHint: 'Help me solve and understand a past examination question.', icon: HelpCircle },
  { id: 'plan', label: 'Study Planning', promptHint: 'Create a realistic 7-day exam revision timetable for my courses.', icon: Lightbulb },
  { id: 'summarize', label: 'Document Summarization', promptHint: 'Summarize these lecture notes into key definitions and exam points.', icon: FileText },
  { id: 'campus', label: 'Campus Information', promptHint: 'Give me practical guidance on navigating university life and studying effectively.', icon: Compass },
  { id: 'opportunities', label: 'Scholarship Discovery', promptHint: 'How can I find legitimate scholarships and internships for my field?', icon: Search },
  { id: 'business', label: 'Student Business', promptHint: 'Help me plan and price a small student business on campus.', icon: Briefcase },
  { id: 'community', label: 'Community Discovery', promptHint: 'Suggest study groups, clubs, and collaborations to join at my university.', icon: Users },
  { id: 'research', label: 'Research Assistance', promptHint: 'Help me structure a literature review and research methodology outline.', icon: BookOpen },
];

function CampusAiMark({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="fp-ai-grad" x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#07152E" />
          <stop offset="45%" stopColor="#2563EB" />
          <stop offset="78%" stopColor="#00C2FF" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="14" fill="url(#fp-ai-grad)" />
      <path
        d="M24 9L27.9 19.6L38.5 23.5L27.9 27.4L24 38L20.1 27.4L9.5 23.5L20.1 19.6L24 9Z"
        fill="white"
        fillOpacity="0.96"
      />
      <circle cx="35.5" cy="12.5" r="2.6" fill="#00C2FF" />
    </svg>
  );
}

function createWelcomeConversation(ownerId: string, mode: AiMode = 'tutor'): AiConversation {
  const now = new Date().toISOString();
  return {
    id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ownerId,
    title: 'New Conversation',
    mode,
    updatedAt: now,
    turns: [
      {
        id: `welcome_${Date.now()}`,
        role: 'assistant',
        text: WELCOME_MESSAGE,
        createdAt: now,
      },
    ],
  };
}

function loadSavedConversations(ownerId: string): AiConversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createWelcomeConversation(ownerId)];
    const parsed = JSON.parse(raw) as AiConversation[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [createWelcomeConversation(ownerId)];
    return parsed.slice(0, 25).map((c) => ({ ...c, ownerId: c.ownerId || ownerId }));
  } catch {
    return [createWelcomeConversation(ownerId)];
  }
}

export function FacepoiAiView({
  activeUniversity,
  profile,
  authUid,
  onAiTaskCompleted,
}: FacepoiAiViewProps) {
  const ownerKey = authUid || profile?.ownerId || 'guest';
  const [conversations, setConversations] = useState<AiConversation[]>(() =>
    loadSavedConversations(ownerKey)
  );
  const [activeId, setActiveId] = useState<string>(() => conversations[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [copiedTurnId, setCopiedTurnId] = useState<string | null>(null);

  // Multimodal attachments
  const [attachedImage, setAttachedImage] = useState<{
    dataUrl: string;
    mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
    name: string;
  } | null>(null);
  const [attachedDoc, setAttachedDoc] = useState<{ name: string; text: string } | null>(null);
  const [pasteDocOpen, setPasteDocOpen] = useState(false);
  const [pasteDocDraft, setPasteDocDraft] = useState('');
  const [attachError, setAttachError] = useState('');
  const [aiStatusNotice, setAiStatusNotice] = useState<{
    status: 'operational' | 'degraded' | 'busy' | 'unavailable';
    message: string;
  } | null>(null);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    let active = true;
    fetch('/api/ai/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !d || !d.status) return;
        if (d.status !== 'operational') {
          setAiStatusNotice({ status: d.status, message: String(d.message || '') });
        } else {
          setAiStatusNotice(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || conversations[0],
    [conversations, activeId]
  );

  // Sync saved conversations authoritatively from Firestore (stale-cache safe) + optional server fallback
  useEffect(() => {
    if (!authUid) return;
    let active = true;
    const unsub = onSnapshot(
      query(
        collection(db, 'aiConversations'),
        where('ownerId', '==', authUid),
        limit(25)
      ),
      (snap) => {
        if (!active) return;
        const remote: AiConversation[] = snap.docs.map((d) => {
          const data = d.data();
          const turnsRaw = Array.isArray(data.turns) ? data.turns : [];
          return {
            id: d.id,
            ownerId: String(data.ownerId || authUid),
            title: String(data.title || 'New Conversation').slice(0, 140),
            mode: (data.mode || 'tutor') as AiMode,
            updatedAt: normalizeTimestampToIso(data.updatedAt),
            turns: turnsRaw.map((t: Record<string, unknown>, idx: number) => ({
              id: String(t.id || `t_${idx}`),
              role: t.role === 'user' ? 'user' : 'assistant',
              text: String(t.text || ''),
              ...(typeof t.imagePreviewUrl === 'string' ? { imagePreviewUrl: t.imagePreviewUrl } : {}),
              ...(typeof t.attachmentName === 'string' ? { attachmentName: t.attachmentName } : {}),
              createdAt: normalizeTimestampToIso(t.createdAt),
              ...(typeof t.error === 'boolean' ? { error: t.error } : {}),
            })),
          };
        });
        if (remote.length > 0) {
          setConversations((prev) => mergeNewerRecords(prev, remote, 25));
        }
      },
      () => {
        fetch(`/api/ai/conversations/${encodeURIComponent(authUid)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (!active || !Array.isArray(d?.conversations) || d.conversations.length === 0) return;
            setConversations((prev) =>
              mergeNewerRecords(prev, d.conversations as AiConversation[], 25)
            );
          })
          .catch(() => {});
      }
    );

    fetch(`/api/ai/conversations/${encodeURIComponent(authUid)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!active || !Array.isArray(d?.conversations) || d.conversations.length === 0) return;
        setConversations((prev) =>
          mergeNewerRecords(prev, d.conversations as AiConversation[], 25)
        );
      })
      .catch(() => {});

    return () => {
      active = false;
      unsub();
    };
  }, [authUid]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 25)));
    } catch {
      // ignore storage quota
    }
  }, [conversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConversation?.turns.length, streaming]);

  const persistConversationToServer = async (conv: AiConversation) => {
    if (!authUid) return;
    const safeId = sanitizeDocId(conv.id);
    const cleanTurns = sanitizeAiTurnsForFirestore(conv.turns);
    try {
      setSaveError('');
      await setDoc(doc(db, 'aiConversations', safeId), {
        ownerId: authUid,
        title: (conv.title || 'New Conversation').trim().slice(0, 140) || 'New Conversation',
        mode: String(conv.mode || 'tutor').slice(0, 40),
        turns: cleanTurns,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setSaveError(
        formatSaveErrorMessage(err, 'Could not sync conversation to cloud storage.')
      );
    }
    void fetch('/api/ai/conversations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...conv, id: safeId, ownerId: authUid }),
    }).catch(() => {});
  };

  const handleNewChat = (mode: AiMode = 'tutor') => {
    if (streaming) abortRef.current?.abort();
    const conv = createWelcomeConversation(ownerKey, mode);
    setConversations((prev) => [conv, ...prev].slice(0, 25));
    setActiveId(conv.id);
    setPrompt('');
    setAttachedImage(null);
    setAttachedDoc(null);
    setSaveError('');
  };

  const handleDeleteChat = (id: string) => {
    const safeId = sanitizeDocId(id);
    if (authUid) {
      void deleteDoc(doc(db, 'aiConversations', safeId)).catch((err) => {
        setSaveError(formatSaveErrorMessage(err, 'Could not delete conversation from cloud.'));
      });
      void fetch(`/api/ai/conversations/${encodeURIComponent(id)}?ownerId=${encodeURIComponent(authUid)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (next.length === 0) {
        const fresh = createWelcomeConversation(ownerKey);
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) setActiveId(next[0].id);
      return next;
    });
  };

  const handleCommitRename = (id: string) => {
    const clean = renameText.trim().slice(0, 64);
    setRenamingId(null);
    if (!clean) return;
    let updatedConv: AiConversation | undefined;
    setConversations((prev) =>
      prev.map((c) => {
        if (c.id === id) {
          updatedConv = { ...c, title: clean, updatedAt: new Date().toISOString() };
          return updatedConv;
        }
        return c;
      })
    );
    if (updatedConv) void persistConversationToServer(updatedConv);
  };

  const handleSelectMode = (mode: AiMode) => {
    if (!activeConversation) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversation.id ? { ...c, mode } : c))
    );
  };

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachError('');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAttachError('Supported image formats: JPG, PNG, or WEBP.');
      return;
    }
    if (file.size > 6 * 1024 * 1024) {
      setAttachError('Image must be under 6 MB.');
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setAttachedImage({
        dataUrl,
        mimeType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        name: file.name,
      });
    } catch {
      setAttachError('Could not read image.');
    }
  };

  const handleDocPick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAttachError('');
    if (file.size > 2 * 1024 * 1024) {
      setAttachError('Document text file must be under 2 MB.');
      return;
    }
    try {
      const text = await file.text();
      if (!text.trim()) {
        setAttachError('The selected file contains no readable text. You can paste your notes instead.');
        return;
      }
      setAttachedDoc({ name: file.name, text: text.slice(0, 22_000) });
    } catch {
      setAttachError('Could not extract text from file. Paste your study text instead.');
    }
  };

  const sendMessage = async (
    textToSend: string,
    modeOverride?: AiMode,
    options?: { skipUserTurn?: boolean; retryImage?: typeof attachedImage; retryDoc?: typeof attachedDoc }
  ) => {
    const q = textToSend.trim() || (attachedImage ? 'Please analyze this image for my studies.' : attachedDoc ? 'Please summarize and explain this document.' : '');
    if (q.length < 1 || streaming || !activeConversation) return;

    const usedMode = modeOverride || activeConversation.mode;
    const convId = activeConversation.id;
    const now = new Date().toISOString();
    const imgPayload = options?.retryImage !== undefined ? options.retryImage : attachedImage;
    const docPayload = options?.retryDoc !== undefined ? options.retryDoc : attachedDoc;

    const priorHistory = activeConversation.turns
      .filter((t) => !t.error)
      .slice(-10)
      .map((t) => ({ role: t.role, text: t.text.slice(0, 1400) }));

    const assistantTurnId = `a_${Date.now()}`;
    const userTurn: AiTurn = {
      id: `u_${Date.now()}`,
      role: 'user',
      text: q,
      ...(imgPayload ? { imagePreviewUrl: imgPayload.dataUrl } : {}),
      ...(docPayload ? { attachmentName: docPayload.name } : {}),
      createdAt: now,
    };

    const placeholderTurn: AiTurn = {
      id: assistantTurnId,
      role: 'assistant',
      text: '',
      createdAt: now,
    };

    if (!options?.skipUserTurn) {
      setPrompt('');
      setAttachedImage(null);
      setAttachedDoc(null);
    }

    setConversations((prev) =>
      prev.map((c) => {
        if (c.id !== convId) return c;
        const baseTurns = options?.skipUserTurn
          ? c.turns.filter((t) => !t.error)
          : [...c.turns, userTurn];
        return {
          ...c,
          mode: usedMode,
          title: c.title === 'New Conversation' ? q.slice(0, 44) : c.title,
          updatedAt: now,
          turns: [...baseTurns, placeholderTurn],
        };
      })
    );

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    let assembledReply = '';
    try {
      const res = await fetch('/api/ai/assist/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: q,
          mode: usedMode,
          history: priorHistory,
          universityName: activeUniversity.name,
          faculty: profile?.faculty || 'General Studies',
          ...(imgPayload
            ? { imageBase64: imgPayload.dataUrl, imageMimeType: imgPayload.mimeType }
            : {}),
          ...(docPayload ? { docText: docPayload.text } : {}),
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error('STREAM_UNAVAILABLE');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let currentEvent = 'message';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trimEnd();
          if (line.startsWith('event:')) {
            currentEvent = line.slice(6).trim();
          } else if (line.startsWith('data:')) {
            const rawJson = line.slice(5).trim();
            if (!rawJson) continue;
            try {
              const payload = JSON.parse(rawJson) as {
                token?: string;
                reply?: string;
                error?: string;
              };
              if (currentEvent === 'delta' && payload.token) {
                assembledReply += payload.token;
                const snapshot = assembledReply;
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === convId
                      ? {
                          ...c,
                          turns: c.turns.map((t) =>
                            t.id === assistantTurnId ? { ...t, text: snapshot } : t
                          ),
                        }
                      : c
                  )
                );
              } else if (currentEvent === 'done' && payload.reply) {
                assembledReply = payload.reply;
                setConversations((prev) =>
                  prev.map((c) =>
                    c.id === convId
                      ? {
                          ...c,
                          updatedAt: new Date().toISOString(),
                          turns: c.turns.map((t) =>
                            t.id === assistantTurnId ? { ...t, text: payload.reply! } : t
                          ),
                        }
                      : c
                  )
                );
              } else if (currentEvent === 'error') {
                throw new Error(payload.error || 'STREAM_FAILED');
              }
            } catch (parseErr) {
              if (parseErr instanceof Error && parseErr.message !== 'Unexpected end of JSON input') {
                if (currentEvent === 'error') throw parseErr;
              }
            }
          }
        }
      }

      if (assembledReply && onAiTaskCompleted) {
        onAiTaskCompleted(usedMode, assembledReply.slice(0, 140));
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  turns: c.turns.map((t) =>
                    t.id === assistantTurnId
                      ? { ...t, text: assembledReply || 'Response stopped by student.' }
                      : t
                  ),
                }
              : c
          )
        );
      } else {
        setConversations((prev) =>
          prev.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  turns: c.turns.map((t) =>
                    t.id === assistantTurnId
                      ? {
                          ...t,
                          text: 'FACEPOI Campus AI is temporarily unavailable. Your conversation history is preserved — tap Retry to try again.',
                          error: true,
                        }
                      : t
                  ),
                }
              : c
          )
        );
      }
    } finally {
      setStreaming(false);
      abortRef.current = null;
      setConversations((curr) => {
        const saved = curr.find((c) => c.id === convId);
        if (saved) void persistConversationToServer(saved);
        return curr;
      });
    }
  };

  const handleRetryLast = () => {
    if (!activeConversation || streaming) return;
    const lastUserTurn = [...activeConversation.turns].reverse().find((t) => t.role === 'user');
    if (!lastUserTurn) return;
    void sendMessage(lastUserTurn.text, activeConversation.mode, {
      skipUserTurn: true,
      retryImage: null,
      retryDoc: null,
    });
  };

  const handleCopyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedTurnId(id);
    setTimeout(() => setCopiedTurnId((c) => (c === id ? null : c)), 1800);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendMessage(prompt);
  };

  const renderInline = (segment: string, keyPrefix: string) =>
    segment.split(/(\*[^*\n]+\*)/g).map((sub, i) =>
      sub.startsWith('*') && sub.endsWith('*') && sub.length > 2 ? (
        <em key={`${keyPrefix}-${i}`} className="italic">
          {sub.slice(1, -1)}
        </em>
      ) : (
        <span key={`${keyPrefix}-${i}`}>{sub}</span>
      )
    );

  const renderFormattedText = (text: string) => {
    if (!text) return <span className="text-slate-400">Thinking…</span>;
    const lines = text.split('\n');
    return lines.map((line, lineIdx) => {
      const normalized = line.replace(/^\s*\*\s+/, '• ');
      const tokens = normalized.split(/(\*\*[^\n]+?\*\*)/g);
      return (
        <span key={lineIdx} className="block min-h-[0.75rem]">
          {tokens.map((tok, idx) => {
            if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
              return (
                <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
                  {renderInline(tok.slice(2, -2), `${lineIdx}-${idx}`)}
                </strong>
              );
            }
            return <span key={idx}>{renderInline(tok, `${lineIdx}-${idx}`)}</span>;
          })}
        </span>
      );
    });
  };

  return (
    <div className="space-y-4 max-w-7xl mx-auto">
      {/* Branded Hero Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#07152E] via-[#2563EB] to-[#7C3AED] p-4 sm:p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CampusAiMark className="w-11 h-11 shrink-0 drop-shadow-md" />
            <div>
              <h1 className="text-lg sm:text-xl font-extrabold tracking-tight">
                FACEPOI Campus AI
              </h1>
              <p className="text-xs sm:text-sm text-[#CFFAFE] font-medium">
                Your intelligent university assistant · Streaming answers, visual study help &amp; notes summarization
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleNewChat(activeConversation?.mode || 'tutor')}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <MessageSquarePlus className="w-4 h-4" />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {saveError && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span>{saveError}</span>
          {activeConversation && (
            <button
              type="button"
              onClick={() => void persistConversationToServer(activeConversation)}
              className="font-semibold underline whitespace-nowrap shrink-0"
            >
              Retry save
            </button>
          )}
        </div>
      )}

      {aiStatusNotice && (
        <div
          role="status"
          className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2"
        >
          <span>{aiStatusNotice.message}</span>
          <button
            type="button"
            onClick={() => {
              fetch('/api/ai/status')
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => {
                  if (d?.status === 'operational') setAiStatusNotice(null);
                  else if (d?.message) setAiStatusNotice({ status: d.status, message: String(d.message) });
                })
                .catch(() => {});
            }}
            className="font-semibold underline whitespace-nowrap shrink-0"
          >
            Check again
          </button>
        </div>
      )}

      {/* Capability Strip (10 Requested Student Capabilities) */}
      <div className="flex items-center gap-2 overflow-x-auto md:flex-wrap md:overflow-visible pb-1 no-scrollbar">
        {CAPABILITIES.map((cap) => {
          const Icon = cap.icon;
          const active = activeConversation?.mode === cap.id;
          return (
            <button
              key={cap.id}
              type="button"
              onClick={() => handleSelectMode(cap.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#07152E] dark:bg-[#2563EB] border-[#07152E] dark:border-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#00C2FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{cap.label}</span>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Conversation History */}
        <aside className="lg:col-span-1 fb-card rounded-2xl p-3 space-y-2 max-h-[600px] overflow-y-auto">
          <p className="px-2 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Conversation History ({conversations.length})
          </p>
          <div className="space-y-1">
            {conversations.map((conv) => {
              const selected = conv.id === activeConversation?.id;
              const isRenaming = renamingId === conv.id;
              return (
                <div
                  key={conv.id}
                  onClick={() => !isRenaming && setActiveId(conv.id)}
                  className={`group flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-xl text-xs cursor-pointer transition-colors ${
                    selected
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-[#07152E] dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                >
                  {isRenaming ? (
                    <input
                      type="text"
                      autoFocus
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => handleCommitRename(conv.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitRename(conv.id);
                        else if (e.key === 'Escape') setRenamingId(null);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="flex-1 h-6 px-1.5 rounded bg-white dark:bg-slate-900 border border-[#2563EB] text-xs focus:outline-none"
                    />
                  ) : (
                    <span className="truncate flex-1">{conv.title}</span>
                  )}

                  {!isRenaming && (
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        aria-label="Rename conversation"
                        onClick={(e) => {
                          e.stopPropagation();
                          setRenamingId(conv.id);
                          setRenameText(conv.title);
                        }}
                        className="opacity-60 hover:opacity-100 p-1 text-slate-400 hover:text-[#2563EB]"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete conversation"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteChat(conv.id);
                        }}
                        className="opacity-60 hover:opacity-100 p-1 text-slate-400 hover:text-red-500"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Full-Height Active Chat Workspace */}
        <div className="lg:col-span-3 flex flex-col gap-3">
          <div className="fb-card rounded-2xl p-4 h-[calc(100vh-24rem)] min-h-[400px] max-h-[620px] overflow-y-auto space-y-4">
            {activeConversation?.turns.map((t, turnIdx) => {
              const isLastTurn = turnIdx === activeConversation.turns.length - 1;
              return (
                <div
                  key={t.id}
                  className={`flex items-start gap-2.5 ${t.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  {t.role === 'assistant' && <CampusAiMark className="w-7 h-7 shrink-0 mt-0.5" />}
                  <div className="max-w-[85%] space-y-1.5">
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                        t.role === 'user'
                          ? 'bg-[#2563EB] text-white'
                          : t.error
                            ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                            : 'bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                      }`}
                    >
                      {t.imagePreviewUrl && (
                        <img
                          src={t.imagePreviewUrl}
                          alt="Attached study visual"
                          className="max-h-48 rounded-xl mb-2 object-contain"
                        />
                      )}
                      {t.attachmentName && (
                        <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-black/15 text-[11px] font-semibold mb-2">
                          <FileText className="w-3.5 h-3.5" />
                          <span>{t.attachmentName}</span>
                        </div>
                      )}
                      {t.role === 'assistant' ? renderFormattedText(t.text) : t.text}
                    </div>

                    {t.role === 'assistant' && (t.text || t.error) && (
                      <div className="flex items-center gap-2 px-1">
                        {t.text && !t.error && (
                          <button
                            type="button"
                            onClick={() => handleCopyText(t.id, t.text)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#2563EB]"
                          >
                            {copiedTurnId === t.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span className="text-emerald-600">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                        {isLastTurn && !streaming && turnIdx > 0 && (
                          <button
                            type="button"
                            onClick={handleRetryLast}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-[#2563EB]"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {activeConversation && activeConversation.turns.length === 1 && !streaming && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                {CAPABILITIES.slice(0, 4).map((cap) => (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => sendMessage(cap.promptHint, cap.id)}
                    className="text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-[#2563EB] bg-slate-50/70 dark:bg-slate-900/60 text-xs transition-colors"
                  >
                    <p className="font-semibold text-slate-900 dark:text-white">{cap.label}</p>
                    <p className="text-slate-500 mt-0.5">{cap.promptHint}</p>
                  </button>
                ))}
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          {/* Pending Attachments & Paste Document Drawer */}
          {pasteDocOpen && (
            <div className="p-3 rounded-2xl fb-card space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Paste Lecture Notes or Document Excerpt for FACEPOI Campus AI
                </p>
                <button
                  type="button"
                  onClick={() => setPasteDocOpen(false)}
                  className="text-xs text-slate-500"
                >
                  Close
                </button>
              </div>
              <textarea
                rows={4}
                value={pasteDocDraft}
                onChange={(e) => setPasteDocDraft(e.target.value)}
                placeholder="Paste paragraphs from your PDF, lecture slide, or study notes…"
                className="w-full p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={!pasteDocDraft.trim()}
                  onClick={() => {
                    setAttachedDoc({ name: 'Pasted Lecture Notes.txt', text: pasteDocDraft.trim().slice(0, 22_000) });
                    setPasteDocDraft('');
                    setPasteDocOpen(false);
                  }}
                  className="h-8 px-3 rounded-lg bg-[#2563EB] text-white text-xs font-semibold disabled:opacity-40"
                >
                  Attach Notes
                </button>
              </div>
            </div>
          )}

          {(attachedImage || attachedDoc || attachError) && (
            <div className="flex flex-wrap items-center gap-2 px-1">
              {attachedImage && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-xs">
                  <img src={attachedImage.dataUrl} alt="Preview" className="w-7 h-7 rounded object-cover" />
                  <span className="max-w-[140px] truncate font-medium text-slate-800 dark:text-slate-200">
                    {attachedImage.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachedImage(null)}
                    aria-label="Remove image"
                    className="text-slate-500 hover:text-rose-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {attachedDoc && (
                <div className="inline-flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 text-xs">
                  <FileText className="w-4 h-4 text-violet-600" />
                  <span className="max-w-[160px] truncate font-medium text-slate-800 dark:text-slate-200">
                    {attachedDoc.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachedDoc(null)}
                    aria-label="Remove document"
                    className="text-slate-500 hover:text-rose-600"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {attachError && <p className="text-xs text-rose-600 dark:text-rose-400">{attachError}</p>}
            </div>
          )}

          <form onSubmit={handleSubmit} className="flex flex-wrap sm:flex-nowrap items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => imageInputRef.current?.click()}
                title="Upload image / diagram for FACEPOI Campus AI"
                aria-label="Upload image"
                className="w-10 h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-slate-600 dark:text-slate-300 hover:text-[#2563EB] flex items-center justify-center shrink-0"
              >
                <ImageIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => docInputRef.current?.click()}
                title="Upload .txt / .md study notes"
                aria-label="Upload study document"
                className="w-10 h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-slate-600 dark:text-slate-300 hover:text-[#2563EB] flex items-center justify-center shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setPasteDocOpen((v) => !v)}
                title="Paste document text"
                aria-label="Paste document notes"
                className="w-10 h-11 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-slate-600 dark:text-slate-300 hover:text-[#2563EB] flex items-center justify-center shrink-0"
              >
                <FileText className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Ask FACEPOI Campus AI anything for ${activeUniversity.shortName}…`}
              className="flex-1 min-w-[200px] min-h-[44px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            />

            {streaming ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="min-h-[44px] px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-white" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!prompt.trim() && !attachedImage && !attachedDoc}
                className="min-h-[44px] px-5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] hover:opacity-95 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-opacity whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Send</span>
              </button>
            )}
          </form>

          <input
            ref={imageInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={handleImagePick}
          />
          <input
            ref={docInputRef}
            type="file"
            accept=".txt,.md,.csv,.json,text/plain"
            className="hidden"
            onChange={handleDocPick}
          />
        </div>
      </div>
    </div>
  );
}
