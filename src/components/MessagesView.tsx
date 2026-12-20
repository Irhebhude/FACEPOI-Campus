import { useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Image as ImageIcon,
  MessageSquare,
  Plus,
  Search,
  Send,
  Users,
} from 'lucide-react';
import type { ChatThread, UniversityRecord } from '../lib/types';
import { compressImageToDataUrl, formatRelativeTime } from '../lib/mediaUtils';

interface MessagesViewProps {
  activeUniversity: UniversityRecord;
  threads: ChatThread[];
  activeThreadId: string | null;
  onSelectThread: (threadId: string) => void;
  authUid: string | null;
  onOpenVerify: () => void;
  onCreateThread: (title: string, isGroup: boolean) => Promise<void>;
  onSendMessage: (
    threadId: string,
    body: string,
    mediaDataUrl?: string,
    mediaType?: 'image'
  ) => Promise<void>;
}

export function MessagesView({
  activeUniversity,
  threads,
  activeThreadId,
  onSelectThread,
  authUid,
  onOpenVerify,
  onCreateThread,
  onSendMessage,
}: MessagesViewProps) {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [mediaDataUrl, setMediaDataUrl] = useState<string | undefined>();
  const [showNew, setShowNew] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [isGroup, setIsGroup] = useState(true);
  const [sending, setSending] = useState(false);

  const activeThread = threads.find((t) => t.id === activeThreadId) || threads[0] || null;
  const filteredThreads = threads.filter((t) =>
    t.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  const handleAttach = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const c = await compressImageToDataUrl(file, 720, 180_000);
    setMediaDataUrl(c.dataUrl);
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeThread || !authUid || (!draft.trim() && !mediaDataUrl)) return;
    setSending(true);
    try {
      await onSendMessage(
        activeThread.id,
        draft.trim() || 'Shared an image',
        mediaDataUrl,
        mediaDataUrl ? 'image' : undefined
      );
      setDraft('');
      setMediaDataUrl(undefined);
    } finally {
      setSending(false);
    }
  };

  const handleNewThread = async (e: FormEvent) => {
    e.preventDefault();
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (!newTitle.trim()) return;
    await onCreateThread(newTitle.trim(), isGroup);
    setNewTitle('');
    setShowNew(false);
  };

  if (!authUid) {
    return (
      <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-3">
        <MessageSquare className="w-8 h-8 text-[#2563EB] mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Real-Time Campus Messaging
        </h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Sign in to access private, participant-isolated Firestore conversations and study groups.
        </p>
        <button
          type="button"
          onClick={onOpenVerify}
          className="px-5 py-2.5 rounded-xl bg-[#2563EB] text-white text-sm font-semibold"
        >
          Sign In / Verify
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 min-h-[520px]">
      <aside className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-3 flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Messages</h2>
          <button
            type="button"
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            New
          </button>
        </div>

        {showNew && (
          <form onSubmit={handleNewThread} className="space-y-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={`e.g. ${activeUniversity.shortName} Study Room`}
              className="w-full min-h-[36px] px-2.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
            <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
              <input type="checkbox" checked={isGroup} onChange={(e) => setIsGroup(e.target.checked)} />
              Group conversation
            </label>
            <button type="submit" className="w-full py-1.5 rounded-lg bg-[#07152E] dark:bg-[#2563EB] text-white text-xs font-semibold">
              Create Thread
            </button>
          </form>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search conversations…"
            className="w-full min-h-[36px] pl-8 pr-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
          />
        </div>

        <div className="flex-1 overflow-y-auto space-y-1.5">
          {filteredThreads.length === 0 ? (
            <p className="text-xs text-slate-500 text-center py-6">
              No live conversations yet. Create a study room or message a seller in Marketplace.
            </p>
          ) : (
            filteredThreads.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectThread(t.id)}
                className={`w-full text-left p-2.5 rounded-xl transition-colors ${
                  activeThread?.id === t.id
                    ? 'bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-white truncate">
                  {t.isGroup && <Users className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />}
                  <span className="truncate">{t.title}</span>
                </div>
                <p className="text-[11px] text-slate-500 truncate mt-0.5">
                  {t.lastMessage || 'No messages yet'}
                </p>
              </button>
            ))
          )}
        </div>
      </aside>

      <section className="md:col-span-2 bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl flex flex-col overflow-hidden">
        {!activeThread ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-slate-500">
            <MessageSquare className="w-8 h-8 mb-2 opacity-50" />
            <p className="text-sm font-medium">Select or start a conversation</p>
          </div>
        ) : (
          <>
            <header className="px-4 py-3 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{activeThread.title}</h3>
              <p className="text-[11px] text-slate-500">
                {activeThread.subtitle || `${activeThread.participantIds.length} participant(s) · Realtime Firestore sync`}
              </p>
            </header>

            <div className="flex-1 overflow-y-auto p-4 space-y-3 max-h-[380px]">
              {activeThread.messages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-8">Say hello to start this conversation.</p>
              ) : (
                activeThread.messages.map((m) => {
                  const mine = m.senderId === authUid;
                  return (
                    <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                      <span className="text-[10px] text-slate-400 mb-0.5 px-1">
                        {mine ? 'You' : m.senderName} · {formatRelativeTime(m.createdAt)}
                      </span>
                      <div
                        className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-xs space-y-1.5 ${
                          mine
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-white'
                        }`}
                      >
                        {m.mediaDataUrl && (
                          <img src={m.mediaDataUrl} alt="Attachment" className="rounded-xl max-h-48 object-cover" />
                        )}
                        <p className="whitespace-pre-wrap">{m.body}</p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <form onSubmit={handleSend} className="p-3 border-t border-slate-100 dark:border-slate-800 flex items-center gap-2">
              <label className="cursor-pointer p-2 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500">
                <ImageIcon className="w-4 h-4" />
                <input type="file" accept="image/*" className="hidden" onChange={handleAttach} />
              </label>
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={mediaDataUrl ? 'Add a caption…' : 'Write a message…'}
                className="flex-1 min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={sending}
                className="min-h-[40px] px-4 rounded-xl bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Send className="w-3.5 h-3.5" />
                Send
              </button>
            </form>
          </>
        )}
      </section>
    </div>
  );
}
