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
  DELETED_MESSAGE_PLACEHOLDER,
  isMessageDeletedForUser,
  isStoryActive,
  redactDeletedMessage,
  toggleEmojiReaction,
  voteOnPoll,
} from '../src/lib/socialUtils.ts';

export type DeleteMessageResult =
  | {
      ok: true;
      message: ChatMessage;
      participantIds: string[];
      mediaKeyToDelete?: string;
      alreadyDeleted: boolean;
    }
  | {
      ok: false;
      code: 'not_found' | 'not_participant' | 'unauthorized' | 'expired';
      error: string;
    };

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
  deletedMessagesByUser: Record<string, Record<string, string[]>>;
  aiConversations: Record<string, StoredAiConversation>;
}

function normalizeMediaKey(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('data:')) return '';
  const withoutQuery = trimmed.split('?')[0];
  return withoutQuery.replace(/^\/+api\/media\/+/, '').replace(/^\/+/, '');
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
    deletedMessagesByUser: {},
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
          deletedMessagesByUser: raw.deletedMessagesByUser || {},
          aiConversations: raw.aiConversations || {},
        };
        const repair = this.repairOrphanedThreads();
        if (repair.repairedThreadIds.length > 0) {
          console.log(
            `[SocialStore] Safely recovered ${repair.repairedThreadIds.length} orphaned thread(s) (${repair.repairedMessages} message(s)).`
          );
        }
        if (repair.skippedThreadIds.length > 0) {
          console.warn(
            `[SocialStore] Skipped ${repair.skippedThreadIds.length} ambiguous orphaned thread(s) to avoid incorrect participant assignment:`,
            repair.skippedThreadIds
          );
        }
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
  private getUserTombstones(uid: string, threadId: string): Set<string> {
    const list = this.data.deletedMessagesByUser?.[uid]?.[threadId] || [];
    return new Set(list);
  }

  private recordUserTombstone(uid: string, threadId: string, messageId: string): boolean {
    if (!this.data.deletedMessagesByUser[uid]) {
      this.data.deletedMessagesByUser[uid] = {};
    }
    const existing = new Set(this.data.deletedMessagesByUser[uid][threadId] || []);
    if (existing.has(messageId)) return false;
    existing.add(messageId);
    this.data.deletedMessagesByUser[uid][threadId] = Array.from(existing);
    return true;
  }

  private sanitizeThreadForUser(
    t: Omit<ChatThread, 'messages'>,
    rawMsgs: ChatMessage[],
    uid: string
  ): ChatThread {
    const tombstones = this.getUserTombstones(uid, t.id);
    const visibleMsgs: ChatMessage[] = [];
    const deletedEverywhereIds = new Set<string>();

    for (const m of rawMsgs) {
      if (m.deletedForEveryone) deletedEverywhereIds.add(m.id);
      if (isMessageDeletedForUser(m, uid, tombstones)) {
        tombstones.add(m.id);
        continue;
      }
      visibleMsgs.push(m.deletedForEveryone ? redactDeletedMessage(m) : m);
    }

    const pinnedMessageIds = (t.pinnedMessageIds || []).filter(
      (pid) => !tombstones.has(pid) && !deletedEverywhereIds.has(pid)
    );
    const lastVisible = visibleMsgs[visibleMsgs.length - 1];
    const lastMessage = lastVisible
      ? lastVisible.deletedForEveryone
        ? DELETED_MESSAGE_PLACEHOLDER
        : lastVisible.body.slice(0, 140)
      : rawMsgs.length > 0
        ? 'No messages yet'
        : t.lastMessage;
    const lastMessageSenderId = lastVisible ? lastVisible.senderId : undefined;

    const visibleUnreadCount = visibleMsgs.filter(
      (m) => m.senderId !== uid && !m.deletedForEveryone && !(m.readBy || []).includes(uid)
    ).length;
    const unreadCounts: Record<string, number> = { ...(t.unreadCounts || {}) };
    if (typeof unreadCounts[uid] === 'number') {
      unreadCounts[uid] = Math.min(Math.max(0, unreadCounts[uid]), visibleUnreadCount);
    } else if (visibleUnreadCount > 0) {
      unreadCounts[uid] = visibleUnreadCount;
    }

    return {
      ...t,
      lastMessage,
      lastMessageSenderId,
      pinnedMessageIds,
      unreadCounts,
      deletedMessageIds: Array.from(tombstones),
      messages: visibleMsgs,
    };
  }

  public getThreadParticipants(threadId: string): string[] {
    return this.data.threads[threadId]?.participantIds || [];
  }

  public getThreadForUser(threadId: string, uid: string): ChatThread | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    return this.sanitizeThreadForUser(t, this.data.messagesByThread[threadId] || [], uid);
  }

  public listThreadsForUser(uid: string): ChatThread[] {
    return Object.values(this.data.threads)
      .filter((t) => t.participantIds.includes(uid))
      .map((t) => this.sanitizeThreadForUser(t, this.data.messagesByThread[t.id] || [], uid))
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }

  /**
   * Safely recovers orphaned conversation threads where messages exist in
   * `messagesByThread` without a matching entry in `threads`, ONLY when
   * participantIds can be unambiguously verified (never deletes accounts/messages
   * and never guesses recipients for ambiguous threads).
   */
  public repairOrphanedThreads(): {
    repairedThreadIds: string[];
    skippedThreadIds: string[];
    repairedMessages: number;
  } {
    const repairedThreadIds: string[] = [];
    const skippedThreadIds: string[] = [];
    let repairedMessages = 0;

    for (const [threadId, msgs] of Object.entries(this.data.messagesByThread)) {
      if (this.data.threads[threadId]) continue;
      if (!Array.isArray(msgs) || msgs.length === 0) continue;

      const uniqueSenders = Array.from(
        new Set(
          msgs
            .map((m) => String(m?.senderId || '').trim())
            .filter(Boolean)
        )
      );

      let recoveredParticipants: string[] | null = null;
      if (threadId.startsWith('dm_')) {
        if (uniqueSenders.length === 2) {
          const expected = `dm_${[...uniqueSenders].sort().join('_')}`;
          if (threadId === expected) {
            recoveredParticipants = [...uniqueSenders].sort();
          }
        } else if (uniqueSenders.length === 1) {
          const onlySender = uniqueSenders[0];
          const prefix = `dm_${onlySender}_`;
          const suffix = `_${onlySender}`;
          if (threadId.startsWith(prefix)) {
            const peer = threadId.slice(prefix.length).trim();
            if (peer && `dm_${[onlySender, peer].sort().join('_')}` === threadId) {
              recoveredParticipants = [onlySender, peer].sort();
            }
          } else if (threadId.endsWith(suffix)) {
            const peer = threadId.slice(3, threadId.length - suffix.length).trim();
            if (peer && `dm_${[onlySender, peer].sort().join('_')}` === threadId) {
              recoveredParticipants = [onlySender, peer].sort();
            }
          }
        }
      }

      if (!recoveredParticipants || recoveredParticipants.length < 2) {
        skippedThreadIds.push(threadId);
        continue;
      }

      const sortedMsgs = [...msgs].sort(
        (a, b) => new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime()
      );
      const lastMsg = sortedMsgs[sortedMsgs.length - 1];
      const latestTs = lastMsg?.createdAt || new Date().toISOString();

      this.data.threads[threadId] = {
        id: threadId,
        participantIds: recoveredParticipants,
        title: 'Direct Conversation',
        universityId: 'recovered',
        isGroup: false,
        lastMessage: lastMsg?.deletedForEveryone
          ? DELETED_MESSAGE_PLACEHOLDER
          : String(lastMsg?.body || '').slice(0, 140),
        ...(lastMsg?.senderId ? { lastMessageSenderId: lastMsg.senderId } : {}),
        updatedAt: latestTs,
      };
      repairedThreadIds.push(threadId);
      repairedMessages += msgs.length;
    }

    if (repairedThreadIds.length > 0) {
      this.save();
    }

    return { repairedThreadIds, skippedThreadIds, repairedMessages };
  }

  public upsertThread(thread: Omit<ChatThread, 'messages'>, viewerUid?: string): ChatThread {
    const existing = this.data.threads[thread.id];
    const existingMsgs = this.data.messagesByThread[thread.id] || [];
    const mergedParticipants =
      thread.participantIds && thread.participantIds.length > 0
        ? Array.from(new Set([...(existing?.participantIds || []), ...thread.participantIds]))
        : existing?.participantIds || [];

    const merged: Omit<ChatThread, 'messages'> = {
      ...(existing || {}),
      ...thread,
      participantIds: mergedParticipants,
      pinnedMessageIds: thread.pinnedMessageIds ?? existing?.pinnedMessageIds,
      archivedBy: thread.archivedBy ?? existing?.archivedBy,
      mutedBy: thread.mutedBy ?? existing?.mutedBy,
      blockedBy: thread.blockedBy ?? existing?.blockedBy,
      unreadCounts: thread.unreadCounts ?? existing?.unreadCounts,
      lastMessage:
        existing && existingMsgs.length > 0 && (!thread.lastMessage || thread.lastMessage === 'Direct conversation started')
          ? existing.lastMessage
          : thread.lastMessage,
    };

    this.data.threads[thread.id] = merged;
    if (!this.data.messagesByThread[thread.id]) {
      this.data.messagesByThread[thread.id] = [];
    }
    this.save();
    const rawMsgs = this.data.messagesByThread[thread.id];
    const uid = viewerUid && merged.participantIds.includes(viewerUid) ? viewerUid : merged.participantIds[0];
    return uid ? this.sanitizeThreadForUser(merged, rawMsgs, uid) : { ...merged, messages: [] };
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
    return this.sanitizeThreadForUser(next, this.data.messagesByThread[threadId] || [], uid);
  }

  public sendMessage(threadId: string, msg: ChatMessage): { thread: ChatThread; message: ChatMessage } | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(msg.senderId)) return null;
    const existingMsgs = this.data.messagesByThread[threadId] || [];
    const existingSame = existingMsgs.find((m) => m.id === msg.id);
    // Protect against out-of-order replay resurrecting a deleted message
    if (existingSame?.deletedForEveryone) {
      const redacted = redactDeletedMessage(existingSame);
      return {
        thread: this.sanitizeThreadForUser(t, existingMsgs, msg.senderId),
        message: redacted,
      };
    }

    const dedup = existingMsgs.filter((m) => m.id !== msg.id);
    const enriched: ChatMessage = {
      ...msg,
      deletedFor: Array.from(new Set([...(existingSame?.deletedFor || []), ...(msg.deletedFor || [])])),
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
      thread: this.sanitizeThreadForUser(updatedThread, nextMsgs, msg.senderId),
      message: enriched,
    };
  }

  public editMessage(threadId: string, messageId: string, uid: string, nextBody: string): ChatMessage | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1 || msgs[idx].senderId !== uid || msgs[idx].deletedForEveryone) return null;
    if (isMessageDeletedForUser(msgs[idx], uid, this.getUserTombstones(uid, threadId))) return null;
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
    const targetKey = normalizeMediaKey(urlOrKey);
    if (!targetKey) return false;

    for (const msgs of Object.values(this.data.messagesByThread)) {
      for (const m of msgs) {
        if (m.id === excludeMsgId || m.deletedForEveryone) continue;
        if (normalizeMediaKey(m.mediaUrl) === targetKey) return true;
        if (normalizeMediaKey(m.mediaDataUrl) === targetKey) return true;
      }
    }
    for (const p of Object.values(this.data.posts)) {
      if (normalizeMediaKey(p.mediaDataUrl) === targetKey) return true;
      if (normalizeMediaKey(p.gifUrl) === targetKey) return true;
      if (Array.isArray(p.mediaItems)) {
        for (const item of p.mediaItems) {
          if (normalizeMediaKey(item?.url) === targetKey) return true;
        }
      }
    }
    for (const s of Object.values(this.data.stories)) {
      if (normalizeMediaKey(s.mediaUrl) === targetKey) return true;
      if (normalizeMediaKey(s.mediaDataUrl) === targetKey) return true;
    }
    return false;
  }

  public deleteMessage(
    threadId: string,
    messageId: string,
    uid: string,
    scope: 'me' | 'everyone'
  ): DeleteMessageResult {
    const t = this.data.threads[threadId];
    if (!t) {
      return { ok: false, code: 'not_found', error: 'Conversation thread not found.' };
    }
    if (!t.participantIds.includes(uid)) {
      return { ok: false, code: 'not_participant', error: 'You are not a participant in this conversation.' };
    }
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1) {
      return { ok: false, code: 'not_found', error: 'Message not found.' };
    }
    const target = msgs[idx];

    if (scope === 'everyone') {
      if (target.senderId !== uid) {
        return {
          ok: false,
          code: 'unauthorized',
          error: 'Only the original sender can delete this message for everyone.',
        };
      }
      if (target.deletedForEveryone) {
        const redacted = redactDeletedMessage(target);
        return {
          ok: true,
          message: redacted,
          participantIds: t.participantIds,
          alreadyDeleted: true,
        };
      }

      const rawMediaCandidate =
        normalizeMediaKey(target.mediaUrl)
          ? target.mediaUrl
          : normalizeMediaKey(target.mediaDataUrl)
            ? target.mediaDataUrl
            : undefined;
      const nowIso = new Date().toISOString();
      const updated = redactDeletedMessage(target, nowIso, uid);
      msgs[idx] = updated;
      this.data.messagesByThread[threadId] = msgs;

      const nextPins = (t.pinnedMessageIds || []).filter((pid) => pid !== messageId);
      const isLast = msgs[msgs.length - 1]?.id === messageId;
      this.data.threads[threadId] = {
        ...t,
        pinnedMessageIds: nextPins,
        ...(isLast ? { lastMessage: DELETED_MESSAGE_PLACEHOLDER } : {}),
      };
      this.save();
      return {
        ok: true,
        message: updated,
        participantIds: t.participantIds,
        mediaKeyToDelete: rawMediaCandidate,
        alreadyDeleted: false,
      };
    }

    const delList = new Set(target.deletedFor || []);
    const wasInDeletedFor = delList.has(uid);
    delList.add(uid);
    const addedTombstone = this.recordUserTombstone(uid, threadId, messageId);
    const alreadyDeleted = wasInDeletedFor && !addedTombstone;

    const updated: ChatMessage = { ...target, deletedFor: Array.from(delList) };
    msgs[idx] = updated;
    this.data.messagesByThread[threadId] = msgs;
    if (!alreadyDeleted) {
      this.save();
    }
    return {
      ok: true,
      message: updated,
      participantIds: t.participantIds,
      alreadyDeleted,
    };
  }

  public reactToMessage(threadId: string, messageId: string, uid: string, emoji: string): ChatMessage | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const idx = msgs.findIndex((m) => m.id === messageId);
    if (idx === -1 || msgs[idx].deletedForEveryone) return null;
    if (isMessageDeletedForUser(msgs[idx], uid, this.getUserTombstones(uid, threadId))) return null;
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
    if (idx === -1 || msgs[idx].deletedForEveryone) return null;
    if (isMessageDeletedForUser(msgs[idx], uid, this.getUserTombstones(uid, threadId))) return null;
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
      thread: this.sanitizeThreadForUser(nextThread, msgs, uid),
      message: msgs[idx],
    };
  }

  public markThreadRead(threadId: string, uid: string): ChatThread | null {
    const t = this.data.threads[threadId];
    if (!t || !t.participantIds.includes(uid)) return null;
    const msgs = this.data.messagesByThread[threadId] || [];
    const tombstones = this.getUserTombstones(uid, threadId);
    let modified = false;
    const updatedMsgs = msgs.map((m) => {
      if (isMessageDeletedForUser(m, uid, tombstones)) return m;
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
    return this.sanitizeThreadForUser(nextThread, updatedMsgs, uid);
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
