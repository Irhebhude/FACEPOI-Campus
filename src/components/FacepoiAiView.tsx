import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BookOpen,
  Briefcase,
  Compass,
  FileText,
  GraduationCap,
  HelpCircle,
  Lightbulb,
  MessageSquarePlus,
  Search,
  Send,
  Trash2,
  Users,
} from 'lucide-react';
import type { StudentProfile, UniversityRecord } from '../lib/types';

interface FacepoiAiViewProps {
  activeUniversity: UniversityRecord;
  profile: StudentProfile | null;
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
  createdAt: string;
  error?: boolean;
}

interface AiConversation {
  id: string;
  title: string;
  mode: AiMode;
  updatedAt: string;
  turns: AiTurn[];
}

const STORAGE_KEY = 'facepoi-campus-ai-history-v1';

const WELCOME_MESSAGE =
  "Hello! I'm FACEPOI Campus AI, your intelligent campus assistant. How can I help you today?";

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

function createWelcomeConversation(mode: AiMode = 'tutor'): AiConversation {
  const now = new Date().toISOString();
  return {
    id: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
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

function loadSavedConversations(): AiConversation[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createWelcomeConversation()];
    const parsed = JSON.parse(raw) as AiConversation[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [createWelcomeConversation()];
    return parsed.slice(0, 20);
  } catch {
    return [createWelcomeConversation()];
  }
}

export function FacepoiAiView({ activeUniversity, profile }: FacepoiAiViewProps) {
  const [conversations, setConversations] = useState<AiConversation[]>(() => loadSavedConversations());
  const [activeId, setActiveId] = useState<string>(() => conversations[0]?.id || '');
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeId) || conversations[0],
    [conversations, activeId]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations.slice(0, 20)));
    } catch {
      // ignore storage quota limits
    }
  }, [conversations]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeConversation?.turns.length, loading]);

  const handleNewChat = (mode: AiMode = 'tutor') => {
    const conv = createWelcomeConversation(mode);
    setConversations((prev) => [conv, ...prev].slice(0, 20));
    setActiveId(conv.id);
    setPrompt('');
  };

  const handleDeleteChat = (id: string) => {
    setConversations((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (next.length === 0) {
        const fresh = createWelcomeConversation();
        setActiveId(fresh.id);
        return [fresh];
      }
      if (activeId === id) setActiveId(next[0].id);
      return next;
    });
  };

  const handleSelectMode = (mode: AiMode) => {
    if (!activeConversation) return;
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversation.id ? { ...c, mode } : c))
    );
  };

  const sendMessage = async (textToSend: string, modeOverride?: AiMode) => {
    const q = textToSend.trim();
    if (q.length < 2 || loading || !activeConversation) return;

    const usedMode = modeOverride || activeConversation.mode;
    const convId = activeConversation.id;
    const now = new Date().toISOString();
    const userTurn: AiTurn = { id: `u_${Date.now()}`, role: 'user', text: q, createdAt: now };
    const priorHistory = activeConversation.turns
      .filter((t) => !t.error)
      .slice(-10)
      .map((t) => ({ role: t.role, text: t.text.slice(0, 1400) }));

    setPrompt('');
    setConversations((prev) =>
      prev.map((c) =>
        c.id === convId
          ? {
              ...c,
              mode: usedMode,
              title: c.title === 'New Conversation' ? q.slice(0, 42) : c.title,
              updatedAt: now,
              turns: [...c.turns, userTurn],
            }
          : c
      )
    );

    setLoading(true);
    try {
      const res = await fetch('/api/ai/assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: q,
          mode: usedMode,
          history: priorHistory,
          universityName: activeUniversity.name,
          faculty: profile?.faculty || 'General Studies',
        }),
      });
      const data = (await res.json()) as { reply?: string; error?: string };
      const replyTurn: AiTurn = !res.ok || !data.reply
        ? {
            id: `e_${Date.now()}`,
            role: 'assistant',
            text: 'FACEPOI Campus AI is temporarily unavailable. Please try again shortly.',
            createdAt: new Date().toISOString(),
            error: true,
          }
        : {
            id: `a_${Date.now()}`,
            role: 'assistant',
            text: data.reply,
            createdAt: new Date().toISOString(),
          };

      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId ? { ...c, updatedAt: new Date().toISOString(), turns: [...c.turns, replyTurn] } : c
        )
      );
    } catch {
      const errTurn: AiTurn = {
        id: `e_${Date.now()}`,
        role: 'assistant',
        text: 'FACEPOI Campus AI is temporarily unavailable. Please try again shortly.',
        createdAt: new Date().toISOString(),
        error: true,
      };
      setConversations((prev) =>
        prev.map((c) =>
          c.id === convId ? { ...c, updatedAt: new Date().toISOString(), turns: [...c.turns, errTurn] } : c
        )
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    sendMessage(prompt);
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
    <div className="space-y-4">
      {/* Branded Hero Header */}
      <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#07152E] via-[#2563EB] to-[#7C3AED] p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <CampusAiMark className="w-12 h-12 shrink-0 drop-shadow-md" />
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
                FACEPOI Campus AI
              </h1>
              <p className="text-xs sm:text-sm text-[#CFFAFE] font-medium">
                Your intelligent university assistant.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => handleNewChat(activeConversation?.mode || 'tutor')}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-xs font-semibold transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4" />
            New Chat
          </button>
        </div>
      </div>

      {/* Capability Strip (10 Requested Student Capabilities) */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {CAPABILITIES.map((cap) => {
          const Icon = cap.icon;
          const active = activeConversation?.mode === cap.id;
          return (
            <button
              key={cap.id}
              type="button"
              onClick={() => handleSelectMode(cap.id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                active
                  ? 'bg-[#07152E] dark:bg-[#2563EB] border-[#07152E] dark:border-[#2563EB] text-white'
                  : 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#00C2FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {cap.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        {/* Conversation History */}
        <aside className="lg:col-span-1 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 space-y-2 max-h-[480px] overflow-y-auto">
          <p className="px-2 pt-1 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Conversation History
          </p>
          <div className="space-y-1">
            {conversations.map((conv) => {
              const selected = conv.id === activeConversation?.id;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-xs cursor-pointer transition-colors ${
                    selected
                      ? 'bg-blue-50 dark:bg-blue-950/50 text-[#07152E] dark:text-white font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-900'
                  }`}
                  onClick={() => setActiveId(conv.id)}
                >
                  <span className="truncate">{conv.title}</span>
                  <button
                    type="button"
                    aria-label="Delete conversation"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteChat(conv.id);
                    }}
                    className="opacity-60 hover:opacity-100 text-slate-400 hover:text-red-500 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Active Chat Panel */}
        <div className="lg:col-span-3 flex flex-col gap-3">
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 min-h-[360px] max-h-[500px] overflow-y-auto space-y-4">
            {activeConversation?.turns.map((t) => (
              <div
                key={t.id}
                className={`flex items-start gap-2.5 ${t.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {t.role === 'assistant' && <CampusAiMark className="w-7 h-7 shrink-0 mt-0.5" />}
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    t.role === 'user'
                      ? 'bg-[#2563EB] text-white'
                      : t.error
                        ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                        : 'bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {t.role === 'assistant' ? renderFormattedText(t.text) : t.text}
                </div>
              </div>
            ))}

            {activeConversation && activeConversation.turns.length === 1 && !loading && (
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

            {loading && (
              <div className="flex items-center gap-2.5">
                <CampusAiMark className="w-7 h-7 shrink-0" />
                <div className="px-4 py-3 rounded-2xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-bounce [animation-delay:-0.25s]" />
                  <span className="w-2 h-2 rounded-full bg-[#00C2FF] animate-bounce [animation-delay:-0.12s]" />
                  <span className="w-2 h-2 rounded-full bg-[#7C3AED] animate-bounce" />
                  <span className="ml-2 text-xs font-medium text-slate-500">
                    FACEPOI Campus AI is thinking…
                  </span>
                </div>
              </div>
            )}
            <div ref={bottomRef} />
          </div>

          <form onSubmit={handleSubmit} className="flex gap-2">
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={`Ask FACEPOI Campus AI anything for ${activeUniversity.shortName}…`}
              className="flex-1 min-h-[46px] px-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#2563EB]/40"
            />
            <button
              type="submit"
              disabled={loading || prompt.trim().length < 2}
              className="min-h-[46px] px-5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#7C3AED] hover:opacity-95 text-white text-sm font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 transition-opacity"
            >
              <Send className="w-4 h-4" />
              Send
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
