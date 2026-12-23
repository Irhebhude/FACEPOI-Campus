import type { CampusStory, ChatMessage, ChatThread, PostPoll } from './types';

export const ALLOWED_MEDIA_MIME_PREFIXES = ['image/', 'video/', 'audio/'] as const;
export const ALLOWED_DOCUMENT_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

export function validateUploadFile(
  file: { name: string; type: string; size: number },
  maxBytes = 20 * 1024 * 1024
): { ok: true; kind: 'image' | 'video' | 'audio' | 'document' } | { ok: false; error: string } {
  if (file.size <= 0) {
    return { ok: false, error: 'Selected file is empty.' };
  }
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return { ok: false, error: `File "${file.name}" exceeds the ${mb} MB upload limit.` };
  }
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return { ok: true, kind: 'image' };
  if (mime.startsWith('video/')) return { ok: true, kind: 'video' };
  if (mime.startsWith('audio/')) return { ok: true, kind: 'audio' };
  if (ALLOWED_DOCUMENT_MIMES.has(mime)) return { ok: true, kind: 'document' };

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) return { ok: true, kind: 'image' };
  if (['mp4', 'webm', 'mov'].includes(ext)) return { ok: true, kind: 'video' };
  if (['mp3', 'wav', 'ogg', 'webm', 'm4a'].includes(ext)) return { ok: true, kind: 'audio' };
  if (['pdf', 'txt', 'doc', 'docx', 'ppt', 'pptx'].includes(ext)) return { ok: true, kind: 'document' };

  return { ok: false, error: `Unsupported file format for "${file.name}".` };
}

/**
 * Checks whether a CampusStory is currently active (not past its 24h expiresAt timestamp).
 */
export function isStoryActive(story: Pick<CampusStory, 'expiresAt' | 'createdAt'>, nowMs = Date.now()): boolean {
  const expMs = story.expiresAt ? new Date(story.expiresAt).getTime() : NaN;
  if (Number.isFinite(expMs)) {
    return expMs > nowMs;
  }
  const createdMs = story.createdAt ? new Date(story.createdAt).getTime() : NaN;
  if (Number.isFinite(createdMs)) {
    return createdMs + 24 * 60 * 60 * 1000 > nowMs;
  }
  return false;
}

/**
 * Filters stories by expiration (24h window), university scope, and visibility privacy.
 */
export function filterVisibleStories(
  stories: CampusStory[],
  options: {
    activeUniversityId: string;
    scope: 'campus' | 'global';
    viewerUniversityId?: string | null;
    viewerUid?: string | null;
    nowMs?: number;
  }
): CampusStory[] {
  const nowMs = options.nowMs ?? Date.now();
  return stories
    .filter((story) => {
      if (!isStoryActive(story, nowMs)) return false;
      if (options.scope === 'campus' && story.universityId !== options.activeUniversityId) {
        return false;
      }
      if (story.visibility === 'campus_only') {
        const sameCampus =
          options.viewerUniversityId === story.universityId ||
          options.activeUniversityId === story.universityId;
        if (!options.viewerUid && !sameCampus) return false;
        if (options.viewerUniversityId && options.viewerUniversityId !== story.universityId && story.authorId !== options.viewerUid) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export const DELETED_MESSAGE_PLACEHOLDER = 'This message was deleted';

/**
 * Checks whether the current user is eligible to delete a message for everyone.
 * Original senders can delete their own messages for everyone at any time (no time limit).
 */
export function canDeleteMessageForEveryone(
  message: Pick<ChatMessage, 'senderId' | 'deletedForEveryone'> & { createdAt?: string },
  viewerUid: string | null
): boolean {
  if (!viewerUid || message.senderId !== viewerUid || message.deletedForEveryone) return false;
  return true;
}

/**
 * Produces a redacted copy of a message deleted for everyone so no content,
 * attachment, reply preview, forward attribution, reaction, or pin metadata leaks.
 */
export function redactDeletedMessage(message: ChatMessage, deletedAt?: string, deletedBy?: string): ChatMessage {
  const {
    mediaDataUrl: _mdu,
    mediaUrl: _mu,
    mediaType: _mt,
    fileName: _fn,
    mimeType: _mime,
    durationSec: _dur,
    replyTo: _rep,
    forwardedFrom: _fwd,
    reactions: _rx,
    pinnedBy: _pb,
    editedAt: _ea,
    ...rest
  } = message;
  return {
    ...rest,
    body: DELETED_MESSAGE_PLACEHOLDER,
    isEdited: false,
    deletedForEveryone: true,
    ...(deletedAt || message.deletedAt ? { deletedAt: deletedAt || message.deletedAt } : {}),
    ...(deletedBy || message.deletedBy ? { deletedBy: deletedBy || message.deletedBy } : {}),
  };
}

export function isMessageDeletedForUser(
  message: Pick<ChatMessage, 'id' | 'deletedFor'>,
  uid: string | null | undefined,
  tombstones?: Iterable<string>
): boolean {
  if (!uid) return false;
  if ((message.deletedFor || []).includes(uid)) return true;
  if (tombstones) {
    if (tombstones instanceof Set) return tombstones.has(message.id);
    for (const tid of tombstones) {
      if (tid === message.id) return true;
    }
  }
  return false;
}

/**
 * Merges incoming messages with existing messages while guaranteeing that
 * per-user tombstones and delete-for-everyone redactions never revert.
 */
export function mergeThreadMessagesWithTombstones(
  existing: ChatMessage[],
  incoming: ChatMessage[],
  uid: string | null | undefined,
  tombstones?: Iterable<string>
): ChatMessage[] {
  const tombstoneSet = new Set<string>(tombstones ? Array.from(tombstones) : []);
  const map = new Map<string, ChatMessage>();

  for (const m of existing || []) {
    if (isMessageDeletedForUser(m, uid, tombstoneSet)) {
      tombstoneSet.add(m.id);
      continue;
    }
    map.set(m.id, m.deletedForEveryone ? redactDeletedMessage(m) : m);
  }

  for (const m of incoming || []) {
    const prev = map.get(m.id);
    const mergedDeletedFor = Array.from(
      new Set([...(prev?.deletedFor || []), ...(m.deletedFor || [])])
    );
    if (
      (uid && mergedDeletedFor.includes(uid)) ||
      tombstoneSet.has(m.id)
    ) {
      tombstoneSet.add(m.id);
      map.delete(m.id);
      continue;
    }
    const isDelEveryone = Boolean(prev?.deletedForEveryone || m.deletedForEveryone);
    const combined: ChatMessage = {
      ...(prev || {}),
      ...m,
      deletedFor: mergedDeletedFor,
      deletedForEveryone: isDelEveryone,
      deletedAt: m.deletedAt || prev?.deletedAt,
      deletedBy: m.deletedBy || prev?.deletedBy,
    };
    map.set(m.id, isDelEveryone ? redactDeletedMessage(combined) : combined);
  }

  return Array.from(map.values())
    .filter((m) => !isMessageDeletedForUser(m, uid, tombstoneSet))
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
}

/**
 * Applies an exclusive poll vote update cleanly (or toggles off if already selected).
 */
export function voteOnPoll(poll: PostPoll, optionId: string, voterUid: string): PostPoll {
  const currentOption = poll.options.find((o) => o.id === optionId);
  const alreadyVotedThisOption = Boolean(currentOption?.voterIds.includes(voterUid));
  return {
    ...poll,
    options: poll.options.map((opt) => {
      const cleaned = opt.voterIds.filter((id) => id !== voterUid);
      if (opt.id === optionId && !alreadyVotedThisOption) {
        return { ...opt, voterIds: [...cleaned, voterUid] };
      }
      return { ...opt, voterIds: cleaned };
    }),
  };
}

export function getPollResults(poll: PostPoll): {
  totalVotes: number;
  options: { id: string; text: string; votes: number; percentage: number }[];
} {
  const uniqueVoters = new Set<string>();
  for (const opt of poll.options) {
    for (const v of opt.voterIds) uniqueVoters.add(v);
  }
  const totalVotes = uniqueVoters.size;
  return {
    totalVotes,
    options: poll.options.map((opt) => {
      const votes = opt.voterIds.length;
      return {
        id: opt.id,
        text: opt.text,
        votes,
        percentage: totalVotes > 0 ? Math.round((votes / totalVotes) * 100) : 0,
      };
    }),
  };
}

/**
 * Computes unread message count for a user on a given thread, falling back cleanly
 * when unreadCounts map is omitted.
 */
export function getThreadUnreadCount(thread: Pick<ChatThread, 'unreadCounts' | 'lastMessageSenderId' | 'messages'>, uid: string | null): number {
  if (!uid) return 0;
  if (thread.unreadCounts && typeof thread.unreadCounts[uid] === 'number') {
    return Math.max(0, thread.unreadCounts[uid]);
  }
  let unread = 0;
  for (const m of thread.messages || []) {
    if (m.senderId !== uid && !(m.readBy || []).includes(uid) && !(m.deletedFor || []).includes(uid)) {
      unread += 1;
    }
  }
  return unread;
}

/**
 * Toggles an emoji reaction for a user in a reaction map ({ '❤️': ['uid1', ...] }).
 */
export function toggleEmojiReaction(
  reactions: Record<string, string[]> | undefined,
  emoji: string,
  uid: string
): Record<string, string[]> {
  const next: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(reactions || {})) {
    next[k] = Array.isArray(list) ? [...list] : [];
  }
  const existing = next[emoji] || [];
  if (existing.includes(uid)) {
    const filtered = existing.filter((id) => id !== uid);
    if (filtered.length > 0) next[emoji] = filtered;
    else delete next[emoji];
  } else {
    next[emoji] = [...existing, uid];
  }
  return next;
}

/**
 * Computes clamped source crop rectangle from image natural dimensions, aspect ratio, zoom, and normalized offsets.
 */
export function computeCropRect(params: {
  naturalWidth: number;
  naturalHeight: number;
  aspectRatio: number; // e.g., 1 for avatar, 16/9 for cover
  zoom: number; // >= 1
  offsetX: number; // -1..1
  offsetY: number; // -1..1
}): { sx: number; sy: number; sWidth: number; sHeight: number } {
  const nw = Math.max(1, params.naturalWidth);
  const nh = Math.max(1, params.naturalHeight);
  const zoom = Math.max(1, Math.min(4, params.zoom));
  const natRatio = nw / nh;

  let baseW: number;
  let baseH: number;
  if (natRatio > params.aspectRatio) {
    baseH = nh;
    baseW = nh * params.aspectRatio;
  } else {
    baseW = nw;
    baseH = nw / params.aspectRatio;
  }

  const sWidth = Math.max(1, Math.round(baseW / zoom));
  const sHeight = Math.max(1, Math.round(baseH / zoom));
  const maxOffsetX = Math.max(0, (nw - sWidth) / 2);
  const maxOffsetY = Math.max(0, (nh - sHeight) / 2);

  const clampedX = Math.max(-1, Math.min(1, params.offsetX));
  const clampedY = Math.max(-1, Math.min(1, params.offsetY));

  const sx = Math.max(0, Math.min(nw - sWidth, Math.round((nw - sWidth) / 2 - clampedX * maxOffsetX)));
  const sy = Math.max(0, Math.min(nh - sHeight, Math.round((nh - sHeight) / 2 - clampedY * maxOffsetY)));

  return { sx, sy, sWidth, sHeight };
}

export function extractTagsAndMentions(body: string, extraTags: string[] = []): {
  hashtags: string[];
  mentions: string[];
} {
  const fromBodyTags = Array.from(new Set((body.match(/#[a-zA-Z0-9_]+/g) || []).map((t) => t.toLowerCase())));
  const normalizedExtra = extraTags
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => (t.startsWith('#') ? t.toLowerCase() : `#${t.toLowerCase().replace(/[^a-z0-9_]/g, '')}`))
    .filter((t) => t.length > 1);
  const hashtags = Array.from(new Set([...fromBodyTags, ...normalizedExtra])).slice(0, 15);
  const mentions = Array.from(
    new Set((body.match(/@([a-zA-Z0-9_.]+)/g) || []).map((m) => m.slice(1).toLowerCase()))
  ).slice(0, 15);
  return { hashtags, mentions };
}
