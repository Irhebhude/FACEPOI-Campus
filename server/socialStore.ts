import fs from 'node:fs';
import path from 'node:path';
import type {
  CampusPost,
  CampusStory,
  ChatMessage,
  ChatThread,
  PostComment,
  PostDraft,
} from '../src/lib/types.ts';
import {
  canDeleteMessageForEveryone,
  isStoryActive,
  toggleEmojiReaction,
  voteOnPoll,
} from '../src/lib/socialUtils.ts';

export interface StoredAiConversation {
  id: string;
  ownerId: string;
  title: string;
  mode: string;
  updatedAt: string;
  turns: {
    id: string;
    role: 'user' | 'assistant';
    text: string;
    imagePreviewUrl?: string;
    attachmentName?: string;
    createdAt: string;
    error?: boolean;
  }[];
}

interface SocialStoreData {
  stories: Record<string, CampusStory>;
  posts: Record<string, CampusPost>;
  commentsByPost: Record<string, PostComment[]>;
  drafts: Record<string, PostDraft>;
  threads: Record<string, Omit<ChatThread, 'messages'>>;
  messagesByThread: Record<string, ChatMessage[]>;
  aiConversations: Record<string, StoredAiConversation>;
}

export class ServerSocialStore {
  private filePath: string;
  private data: SocialStoreData = {
    stories: {},
    posts: {},
    commentsByPost: {},
    drafts: {},
    threads: {},
    messagesByThread: {},
    aiConversations: {},
  };

  constructor(filePath?: string) {
    this.filePath = filePath || path.resolve(process.cwd(), '.facepoi-data/social-store.json');
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<SocialStoreData>;
        this.data = {
          stories: raw.stories || {},
          posts: raw.posts || {},
          commentsByPost: raw.commentsByPost || {},
          drafts: raw.drafts || {},
          threads: raw.threads || {},
          messagesByThread: raw.messagesByThread || {},
          aiConversations: raw.aiConversations || {},
        };
      }
    } catch (err) {
      console.warn('Could not load social-store:', err);
    }
  }

  private save(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch (err) {
      console.error('Failed saving social-store:', err);
    }
  }

  // ==================== STORIES ====================
  public listActiveStories(universityId?: string): CampusStory[] {
    const nowMs = Date.now();
    let changed = false;
    for (const [id, st] of Object.entries(this.data.stories)) {
      if (!isStoryActive(st, nowMs)) {
        delete this.data.stories[id];
        changed = true;
      }
    }
    if (changed) this.save();

    return Object.values(this.data.stories)
      .filter((s) => !universityId || s.universityId === universityId || s.visibility !== 'campus_only')
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public upsertStory(story: CampusStory): CampusStory {
    this.data.stories[story.id] = story;
    this.save();
    return story;
  }

  public recordStoryView(storyId: string, viewerUid: string): CampusStory | null {
    const st = this.data.stories[storyId];
    if (!st) return null;
    const viewers = new Set(st.viewerIds || []);
    viewers.add(viewerUid);
    const updated: CampusStory = {
      ...st,
      viewerIds: Array.from(viewers),
      viewsCount: viewers.size,
    };
    this.data.stories[storyId] = updated;
    this.save();
    return updated;
  }

  public reactToStory(storyId: string, emoji: string, uid: string): CampusStory | null {
    const st = this.data.stories[storyId];
    if (!st) return null;
    const updated: CampusStory = {
      ...st,
      reactions: toggleEmojiReaction(st.reactions, emoji, uid),
    };
    this.data.stories[storyId] = updated;
    this.save();
    return updated;
  }

  public incrementStoryReplies(storyId: string): CampusStory | null {
    const st = this.data.stories[storyId];
    if (!st) return null;
    const updated: CampusStory = {
      ...st,
      repliesCount: (st.repliesCount || 0) + 1,
    };
    this.data.stories[storyId] = updated;
    this.save();
    return updated;
  }

  public deleteStory(storyId: string, requesterUid: string, isAdmin = false): boolean {
    const st = this.data.stories[storyId];
    if (!st) return false;
    if (st.authorId !== requesterUid && !isAdmin) return false;
    delete this.data.stories[storyId];
    this.save();
    return true;
  }

  // ==================== POSTS & DRAFTS ====================
  public listPosts(): CampusPost[] {
    return Object.values(this.data.posts).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public upsertPost(post: CampusPost): CampusPost {
    this.data.posts[post.id] = post;
    this.save();
    return post;
  }

  public updatePost(postId: string, requesterUid: string, patch: Partial<CampusPost>, isAdmin = false): CampusPost | null {
    const existing = this.data.posts[postId];
    if (!existing) return null;
    if (existing.authorId !== requesterUid && !isAdmin) return null;
    const updated: CampusPost = {
      ...existing,
      ...patch,
      isEdited: true,
      editedAt: new Date().toISOString(),
    };
    this.data.posts[postId] = updated;
    this.save();
    return updated;
  }

  public votePostPoll(postId: string, optionId: string, voterUid: string): CampusPost | null {
    const existing = this.data.posts[postId];
    if (!existing?.poll) return null;
    const updated: CampusPost = {
      ...existing,
      poll: voteOnPoll(existing.poll, optionId, voterUid),
    };
    this.data.posts[postId] = updated;
    this.save();
    return updated;
  }

  public togglePostAction(postId: string, uid: string, action: 'like' | 'repost' | 'bookmark'): CampusPost | null {
    const existing = this.data.posts[postId];
    if (!existing) return null;
    const next = { ...existing };
    if (action === 'like') {
      const has = next.likedBy.includes(uid);
      next.likedBy = has ? next.likedBy.filter((i) => i !== uid) : [...next.likedBy, uid];
      next.likesCount = next.likedBy.length;
    } else if (action === 'repost') {
      const has = next.repostedBy.includes(uid);
      next.repostedBy = has ? next.repostedBy.filter((i) => i !== uid) : [...next.repostedBy, uid];
      next.repostsCount = next.repostedBy.length;
    } else {
      const has = next.bookmarkedBy.includes(uid);
      next.bookmarkedBy = has ? next.bookmarkedBy.filter((i) => i !== uid) : [...next.bookmarkedBy, uid];
    }
    this.data.posts[postId] = next;
    this.save();
    return next;
  }

  public addPostComment(postId: string, comment: PostComment): PostComment[] {
    const list = this.data.commentsByPost[postId] || [];
    const next = [...list, comment];
    this.data.commentsByPost[postId] = next;
    if (this.data.posts[postId]) {
      this.data.posts[postId] = {
        ...this.data.posts[postId],
        commentsCount: next.length,
      };
    }
    this.save();
    return next;
  }

  public getPostComments(postId: string): PostComment[] {
    return this.data.commentsByPost[postId] || [];
  }

  public deletePost(postId: string, requesterUid: string, isAdmin = false): boolean {
    const existing = this.data.posts[postId];
    if (!existing) return false;
    if (existing.authorId !== requesterUid && !isAdmin) return false;
    delete this.data.posts[postId];
    delete this.data.commentsByPost[postId];
    this.save();
    return true;
  }

  public listDrafts(ownerId: string): PostDraft[] {
    return Object.values(this.data.drafts)
      .filter((d) => d.ownerId === ownerId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  public saveDraft(draft: PostDraft): PostDraft {
    this.data.drafts[draft.id] = draft;
    this.save();
    return draft;
  }

  public deleteDraft(draftId: string, ownerId: string): boolean {
    const existing = this.data.drafts[draftId];
    if (!existing || existing.ownerId !== ownerId) return false;
    delete this.data.drafts[draftId];
    this.save();
    return true;
  }

  // ==================== MESSAGING ====================
  public listThreadsForUser(uid: string): ChatThread[] {
    return Object.values(this.data.threads)
      .filter((t) => t.participantIds.includes(uid))
      .map((t) => {
        const msgs = (this.data.messagesByThread[t.id] || [])
          .filter((m) => !(m.deletedFor || []).includes(uid))
          .map((m) => {
            if (m.deletedForEveryone) {
              return {
                ...m,
                body: 'This message was deleted',
                mediaDataUrl: undefined,
                mediaUrl: undefined,
                fileName: undefined,
                mimeType: undefined,
                durationSec: undefined,
              };
            }
            return m;
          });
        return {
          ...t,
          messages: msgs,
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  public upsertThread(thread: Omit<ChatThread, 'messages'>): ChatThread {
    this.data.threads[thread.id] = thread;
    if (!this.data.messagesByThread[thread.id]) {
      this.data.messagesByThread[thread.id] = [];
    }
    this.save();
    return { ...thread, messages: this.data.messagesByThread[thread.id] };
  }

  public updateThreadMeta(
    threadId: string,
    uid: string,
    updater: (t: Omit<ChatThread, 'messages'>) => Omit<ChatThread, 'messages'>
  ): ChatThread | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const next = updater(t);
    this.data.threads[threadId] = next;
    this.save();
    return { ...next, messages: this.data.messagesByThread[threadId] || [] };
  }

  public sendMessage(threadId: string, msg: ChatMessage): { thread: ChatThread; message: ChatMessage } | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(msg.senderId)) return null;
    const existingMsgs = this.data.messagesByThread[threadId] || [];
    const dedup = existingMsgs.filter((m) => m.id !== msg.id);
    const enriched: ChatMessage = {
      ...msg,
      deliveredTo: Array.from(new Set([msg.senderId, ...(msg.deliveredTo || [])])),
      readBy: Array.from(new Set([msg.senderId, ...(msg.readBy || [])])),
    };
    const nextMsgs = [...dedup, enriched];
    this.data.messagesByThread[threadId] = nextMsgs;

    const unreadCounts: Record<string, number> = { ...(t.unreadCounts || {}) };
    for (const pid of t.participantIds) {
      if (pid === msg.senderId) unreadCounts[pid] = 0;
      else unreadCounts[pid] = (unreadCounts[pid] || 0) + 1;
    }

    const updatedThread: Omit<ChatThread, 'messages'> = {
      ...t,
      lastMessage: msg.body.slice(0, 140),
      lastMessageSenderId: msg.senderId,
      unreadCounts,
      updatedAt: msg.createdAt,
    };
    this.data.threads[threadId] = updatedThread;
    this.save();
    return {
      thread: { ...updatedThread, messages: nextMsgs },
      message: enriched,
    };
  }

  public editMessage(threadId: string, messageId: string, uid: string, nextBody: string): ChatMessage | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1 || msgs[idx].senderId !== uid || msgs[idx].deletedForEveryone) return null;
    const updated: ChatMessage = {
      ...msgs[idx],
      body: nextBody,
      isEdited: true,
      editedAt: new Date().toISOString(),
    };
    msgs[idx] = updated;
    this.data.messagesByThread[threadId] = msgs;
    if (msgs[msgs.length - 1]?.id === messageId) {
      this.data.threads[threadId] = { ...t, lastMessage: nextBody.slice(0, 140) };
    }
    this.save();
    return updated;
  }

  public isAttachmentReferencedElsewhere(urlOrKey: string, excludeMsgId: string): boolean {
    if (!urlOrKey) return false;
    for (const [_tId, msgs] of Object.entries(this.data.messagesByThread)) {
      for (const m of msgs) {
        if (m.id === excludeMsgId || m.deletedForEveryone) continue;
        if (m.mediaUrl === urlOrKey || m.mediaDataUrl === urlOrKey) return true;
        if (m.mediaUrl && m.mediaUrl.endsWith(urlOrKey)) return true;
      }
    }
    for (const p of Object.values(this.data.posts)) {
      if (p.mediaUrls?.includes(urlOrKey) || p.coverUrl === urlOrKey) return true;
    }
    for (const s of Object.values(this.data.stories)) {
      if (s.mediaUrl === urlOrKey) return true;
    }
    return false;
  }

  public deleteMessage(
    threadId: string,
    messageId: string,
    uid: string,
    scope: 'me' | 'everyone'
  ): { message: ChatMessage; mediaKeyToDelete?: string } | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    const target = msgs[idx];
    if (scope === 'everyone') {
      if (!canDeleteMessageForEveryone(target, uid)) return null;
      const mediaKeyToDelete = target.mediaUrl || target.mediaDataUrl;
      const updated: ChatMessage = {
        ...target,
        body: 'This message was deleted',
        mediaDataUrl: undefined,
        mediaUrl: undefined,
        fileName: undefined,
        mimeType: undefined,
        durationSec: undefined,
        deletedForEveryone: true,
      };
      msgs[idx] = updated;
      if (msgs[msgs.length - 1]?.id === messageId) {
        this.data.threads[threadId] = { ...t, lastMessage: 'This message was deleted' };
      }
      this.save();
      return { message: updated, mediaKeyToDelete };
    }
    const delList = new Set(target.deletedFor || []);
    delList.add(uid);
    const updated: ChatMessage = { ...target, deletedFor: Array.from(delList) };
    msgs[idx] = updated;
    this.save();
    return { message: updated };
  }

  public reactToMessage(threadId: string, messageId: string, uid: string, emoji: string): ChatMessage | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    const updated: ChatMessage = {
      ...msgs[idx],
      reactions: toggleEmojiReaction(msgs[idx].reactions, emoji, uid),
    };
    msgs[idx] = updated;
    this.save();
    return updated;
  }

  public togglePinMessage(threadId: string, messageId: string, uid: string): {
    thread: ChatThread;
    message: ChatMessage;
  } | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1) return null;
    const currentPins = new Set(t.pinnedMessageIds || []);
    const msgPins = new Set(msgs[idx].pinnedBy || []);
    if (currentPins.has(messageId)) {
      currentPins.delete(messageId);
      msgPins.delete(uid);
    } else {
      currentPins.add(messageId);
      msgPins.add(uid);
    }
    msgs[idx] = { ...msgs[idx], pinnedBy: Array.from(msgPins) };
    const nextThread = { ...t, pinnedMessageIds: Array.from(currentPins) };
    this.data.threads[threadId] = nextThread;
    this.save();
    return {
      thread: { ...nextThread, messages: msgs },
      message: msgs[idx],
    };
  }

  public markThreadRead(threadId: string, uid: string): ChatThread | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    let modified = false;
    const updatedMsgs = msgs.map((m) => {
      const readSet = new Set(m.readBy || []);
      const delSet = new Set(m.deliveredTo || []);
      if (!readSet.has(uid) || !delSet.has(uid)) {
        readSet.add(uid);
        delSet.add(uid);
        modified = true;
        return { ...m, deliveredTo: Array.from(delSet), readBy: Array.from(readSet) };
      }
      return m;
    });
    if (modified) this.data.messagesByThread[threadId] = updatedMsgs;
    const unreadCounts = { ...(t.unreadCounts || {}), [uid]: 0 };
    const nextThread = { ...t, unreadCounts };
    this.data.threads[threadId] = nextThread;
    this.save();
    return { ...nextThread, messages: updatedMsgs };
  }

  // ==================== AI CONVERSATIONS ====================
  public listAiConversations(ownerId: string): StoredAiConversation[] {
    return Object.values(this.data.aiConversations)
      .filter((c) => c.ownerId === ownerId)
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
      .slice(0, 30);
  }

  public upsertAiConversation(conv: StoredAiConversation): StoredAiConversation {
    this.data.aiConversations[conv.id] = conv;
    this.save();
    return conv;
  }

  public deleteAiConversation(convId: string, ownerId: string): boolean {
    const existing = this.data.aiConversations[convId];
    if (!existing || existing.ownerId !== ownerId) return false;
    delete this.data.aiConversations[convId];
    this.save();
    return true;
  }
}
