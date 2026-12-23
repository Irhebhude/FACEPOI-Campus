import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  getRedirectResult,
  linkWithCredential,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  Timestamp,
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  BadgeCheck,
  Bell,
  BookOpen,
  Briefcase,
  Calendar,
  Camera,
  Compass,
  Cpu,
  FileText,
  Home,
  Image as ImageIcon,
  LifeBuoy,
  LogOut,
  MessageSquare,
  Moon,
  PlusSquare,
  Search,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Sun,
  User as UserIcon,
  UserCog,
  WifiOff,
  X,
} from 'lucide-react';
import {
  PRIMARY_ADMIN_EMAIL,
  applyAuthPersistence,
  auth,
  db,
  googleProvider,
  isAuthorizedAdminEmail,
  oAuthClientId,
  testConnection,
  waitForFirestoreWrites,
} from './lib/firebase';
import {
  MISSING_PRODUCTION_ORIGIN_ERROR,
  buildEmailActionHandlerUrl,
  buildEmailVerifyContinueUrl,
  buildInitialUserDocPayloads,
  buildPasswordResetContinueUrl,
  formatEmailAuthError,
  formatSaveErrorMessage,
  parseFirebaseActionLinkParams,
  resolveProductionAppOrigin,
  type FirebaseActionLinkParams,
} from './lib/persistenceHelpers';
import {
  dedupedFetchJson,
  readPublicCache,
  warmSafeStaticAssetCache,
  writePublicCache,
} from './lib/clientCache';
import {
  consumePendingDirectGoogleRedirect,
  isDirectGoogleOAuthAvailable,
  requestDirectGoogleIdTokenPopup,
  startDirectGoogleOAuthRedirect,
} from './lib/googleOAuthDirect';
import { FounderBadge } from './components/FounderBadge';
import {
  FOUNDER_OWNER_ROLE,
  formatPublicIdentitySubtitle,
  isFounderOwnerAccount,
  mergePublicProfileWithAuthority,
} from './lib/founderUtils';
import type {
  AcademicResource,
  AdminAuditLogRecord,
  CampusEventItem,
  CampusPost,
  CampusStory,
  ChatMessage,
  ChatThread,
  DepartmentRuleRecord,
  DeviceTokenRegistration,
  FacultyDirectoryRecord,
  MarketplaceListing,
  MessageReplyPreview,
  NavSection,
  NotificationEventType,
  NotificationItem,
  NotificationPreferences,
  PostComment,
  PostDraft,
  PublicProfileCard,
  ReportRecord,
  StudentProfile,
  SupportRequest,
  UniversityRecord,
  VerificationStatus,
  VerificationSubmission,
} from './lib/types';
import {
  INITIAL_AAU_DEPARTMENT_RULES,
  INITIAL_AAU_FACULTIES,
  INITIAL_UNIVERSITIES,
} from './data/universities';
import { mergeDirectoryRulesById } from './lib/verificationEngine';
import {
  DEFAULT_PRESENCE_PRIVACY,
  type PresencePrivacySettings,
  type ResolvedPresenceView,
} from './lib/presenceUtils';
import { MEDIA_ASSETS } from './data/seedData';
import { formatTimestampIso } from './lib/mediaUtils';
import {
  DELETED_MESSAGE_PLACEHOLDER,
  isMessageDeletedForUser,
  isStoryActive,
  mergeThreadMessagesWithTombstones,
  redactDeletedMessage,
  toggleEmojiReaction,
  voteOnPoll,
} from './lib/socialUtils';
import { apiFetch } from './lib/apiClient';
import {
  formatGoogleAuthError,
  isRunningInIframe,
  shouldAutoFallbackToRedirect,
  type FormattedGoogleAuthError,
} from './lib/authUtils';
import {
  getOrCreateClientDeviceToken,
  isWithinQuietHours,
  playNotificationChime,
  registerPushServiceWorker,
  requestAndRegisterPushToken,
  triggerDeviceVibration,
} from './lib/pushManager';
import { FacepoiLogo } from './components/Logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedView } from './components/FeedView';
import { RightRail } from './components/RightRail';
import { NotificationToastContainer } from './components/NotificationToastContainer';
import { SafeImage } from './components/SafeImage';
import { MessagesSkeleton, TabViewSkeleton } from './components/ViewSkeletons';
import type { CreatePostSubmitPayload } from './components/CreatePostView';
import type { CreateStoryPayload } from './components/StoriesView';

const loadAuthVerifyModal = () => import('./components/AuthVerifyModal').then((m) => ({ default: m.AuthVerifyModal }));
const loadResetPasswordPage = () => import('./components/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage }));
const loadCreatePostView = () => import('./components/CreatePostView').then((m) => ({ default: m.CreatePostView }));
const loadStoriesDashboardView = () => import('./components/StoriesView').then((m) => ({ default: m.StoriesDashboardView }));
const loadAcademicHubView = () => import('./components/AcademicHubView').then((m) => ({ default: m.AcademicHubView }));
const loadMarketplaceView = () => import('./components/MarketplaceView').then((m) => ({ default: m.MarketplaceView }));
const loadEventsView = () => import('./components/EventsView').then((m) => ({ default: m.EventsView }));
const loadMessagesView = () => import('./components/MessagesView').then((m) => ({ default: m.MessagesView }));
const loadFacepoiAiView = () => import('./components/FacepoiAiView').then((m) => ({ default: m.FacepoiAiView }));
const loadResourceManagerView = () => import('./components/ResourceManagerView').then((m) => ({ default: m.ResourceManagerView }));
const loadAdminDashboardView = () => import('./components/AdminDashboardView').then((m) => ({ default: m.AdminDashboardView }));
const loadMonetisationHubView = () => import('./components/MonetisationHubView');
const loadPrivacyPolicyView = () => import('./components/PrivacyPolicyView').then((m) => ({ default: m.PrivacyPolicyView }));
const loadSupportView = () => import('./components/SupportView').then((m) => ({ default: m.SupportView }));
const loadSettingsView = () => import('./components/SettingsView').then((m) => ({ default: m.SettingsView }));
const loadNotificationCenterView = () => import('./components/NotificationCenterView').then((m) => ({ default: m.NotificationCenterView }));
const loadImageCropperModal = () => import('./components/ImageCropperModal').then((m) => ({ default: m.ImageCropperModal }));
const loadImageLightbox = () => import('./components/ImageLightbox').then((m) => ({ default: m.ImageLightbox }));

const AuthVerifyModal = lazy(loadAuthVerifyModal);
const ResetPasswordPage = lazy(loadResetPasswordPage);
const CreatePostView = lazy(loadCreatePostView);
const StoriesDashboardView = lazy(loadStoriesDashboardView);
const AcademicHubView = lazy(loadAcademicHubView);
const MarketplaceView = lazy(loadMarketplaceView);
const EventsView = lazy(loadEventsView);
const MessagesView = lazy(loadMessagesView);
const FacepoiAiView = lazy(loadFacepoiAiView);
const ResourceManagerView = lazy(loadResourceManagerView);
const AdminDashboardView = lazy(loadAdminDashboardView);
const MonetisationHubView = lazy(loadMonetisationHubView);
const PrivacyPolicyView = lazy(loadPrivacyPolicyView);
const SupportView = lazy(loadSupportView);
const SettingsView = lazy(loadSettingsView);
const NotificationCenterView = lazy(loadNotificationCenterView);
const ImageCropperModal = lazy(loadImageCropperModal);
const ImageLightbox = lazy(loadImageLightbox);

function preloadNavSection(section: NavSection): void {
  switch (section) {
    case 'create': void loadCreatePostView(); break;
    case 'stories': void loadStoriesDashboardView(); break;
    case 'academics': void loadAcademicHubView(); break;
    case 'marketplace': void loadMarketplaceView(); break;
    case 'events': void loadEventsView(); break;
    case 'messages': void loadMessagesView(); break;
    case 'ai': void loadFacepoiAiView(); break;
    case 'resources': void loadResourceManagerView(); break;
    case 'admin': void loadAdminDashboardView(); break;
    case 'monetisation': void loadMonetisationHubView(); break;
    case 'settings': void loadSettingsView(); break;
    case 'notifications': void loadNotificationCenterView(); break;
    case 'privacy': void loadPrivacyPolicyView(); break;
    case 'support': void loadSupportView(); break;
    default: break;
  }
}

function getNavFromPathname(): NavSection {
  if (typeof window === 'undefined') return 'home';
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (path === '/privacy-policy' || path === '/privacy') return 'privacy';
  if (path === '/support' || path === '/help') return 'support';
  return 'home';
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('facepoi-theme') === 'dark';
    } catch {
      return false;
    }
  });
  const [lowBandwidth, setLowBandwidth] = useState<boolean>(() => {
    try {
      return localStorage.getItem('facepoi-lowbw') === '1';
    } catch {
      return false;
    }
  });

  const [activeNav, setActiveNav] = useState<NavSection>(() => getNavFromPathname());
  const [activeUniversityId, setActiveUniversityId] = useState<string>('aau-ekpoma');
  const [feedScope, setFeedScope] = useState<'campus' | 'global'>('campus');
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [authModalPreset, setAuthModalPreset] = useState<{
    tab?: 'google' | 'email';
    emailMode?: 'signup' | 'signin' | 'forgot';
    email?: string;
  }>({});
  const [authAction, setAuthAction] = useState<FirebaseActionLinkParams | null>(() => {
    if (typeof window === 'undefined') return null;
    const parsed = parseFirebaseActionLinkParams(
      window.location.pathname,
      window.location.search,
      window.location.hash
    );
    return parsed.isActionRoute || parsed.mode !== null ? parsed : null;
  });
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedRefreshing, setFeedRefreshing] = useState(false);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [loadingMorePosts, setLoadingMorePosts] = useState(false);
  const lastPostDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasOlderMessagesByThread, setHasOlderMessagesByThread] = useState<Record<string, boolean>>({});
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const oldestMsgDocByThreadRef = useRef<Record<string, QueryDocumentSnapshot<DocumentData> | null>>({});
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const [secondaryReady, setSecondaryReady] = useState(false);

  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<StudentProfile | null>(null);
  const [firestoreUniversities, setFirestoreUniversities] = useState<UniversityRecord[]>([]);
  const [watchedUniversityId, setWatchedUniversityId] = useState<string>('aau-ekpoma');
  const [firestoreDeptRulesByUni, setFirestoreDeptRulesByUni] = useState<
    Record<string, DepartmentRuleRecord[]>
  >({});
  const [firestoreFacultiesByUni, setFirestoreFacultiesByUni] = useState<
    Record<string, FacultyDirectoryRecord[]>
  >({});
  const [auditLogs, setAuditLogs] = useState<AdminAuditLogRecord[]>([]);
  const [posts, setPosts] = useState<CampusPost[]>([]);
  const [stories, setStories] = useState<CampusStory[]>([]);
  const [commentsByPost, setCommentsByPost] = useState<Record<string, PostComment[]>>({});
  const [activePostCommentsId, setActivePostCommentsId] = useState<string | null>(null);
  const [resources, setResources] = useState<AcademicResource[]>([]);
  const [listings, setListings] = useState<MarketplaceListing[]>([]);
  const [events, setEvents] = useState<CampusEventItem[]>([]);
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [publicProfiles, setPublicProfiles] = useState<PublicProfileCard[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [firestoreNotifications, setFirestoreNotifications] = useState<NotificationItem[]>([]);
  const [serverNotifications, setServerNotifications] = useState<NotificationItem[]>([]);
  const [floatingToasts, setFloatingToasts] = useState<NotificationItem[]>([]);
  const [notificationPreferences, setNotificationPreferences] = useState<NotificationPreferences | undefined>(
    undefined
  );
  const [deviceTokens, setDeviceTokens] = useState<DeviceTokenRegistration[]>([]);
  const [pushPermissionStatus, setPushPermissionStatus] = useState<NotificationPermission | 'unsupported'>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });
  const [settingsInitialTab, setSettingsInitialTab] = useState<'profile' | 'notifications'>('profile');
  const [followedUserIds, setFollowedUserIds] = useState<string[]>([]);
  const [verificationQueue, setVerificationQueue] = useState<VerificationSubmission[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [supportRequests, setSupportRequests] = useState<SupportRequest[]>([]);
  const [adminUsers, setAdminUsers] = useState<
    { ownerId: string; verificationStatus: string; createdAt: string; updatedAt: string }[]
  >([]);
  const [usersTotalCount, setUsersTotalCount] = useState<number | null>(null);
  const [postsTotalCount, setPostsTotalCount] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [editingPost, setEditingPost] = useState<CampusPost | null>(null);
  const [createPostPresetCategory, setCreatePostPresetCategory] = useState<CampusPost['category'] | undefined>(
    undefined
  );
  const [postDrafts, setPostDrafts] = useState<PostDraft[]>([]);
  const [onlineUserIds, setOnlineUserIds] = useState<string[]>([]);
  const [presenceMap, setPresenceMap] = useState<Record<string, ResolvedPresenceView>>({});
  const [presencePrivacy, setPresencePrivacy] = useState<PresencePrivacySettings>(DEFAULT_PRESENCE_PRIVACY);
  const [typingByThread, setTypingByThread] = useState<
    Record<string, { userId: string; senderName: string; ts: number }[]>
  >({});
  const presenceSessionIdRef = useRef<string>(
    (() => {
      if (typeof window === 'undefined') return 'srv_session';
      try {
        const existing = window.sessionStorage.getItem('facepoi_presence_sid');
        if (existing) return existing;
        const created = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        window.sessionStorage.setItem('facepoi_presence_sid', created);
        return created;
      } catch {
        return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      }
    })()
  );
  const [profileCropMode, setProfileCropMode] = useState<'avatar' | 'cover' | null>(null);
  const [profileLightbox, setProfileLightbox] = useState<{ src: string; alt: string } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const deletedMsgTombstonesRef = useRef<Record<string, Set<string>>>({});
  const redirectCheckedRef = useRef(false);
  const [googleAuthExternalError, setGoogleAuthExternalError] = useState<FormattedGoogleAuthError | null>(null);
  const prefsRef = useRef<NotificationPreferences | undefined>(undefined);
  useEffect(() => {
    prefsRef.current = notificationPreferences;
  }, [notificationPreferences]);

  const getTombstoneStorageKey = (uid: string) => `facepoi_deleted_msgs_${uid}`;

  const hydrateTombstonesForUser = useCallback((uid: string) => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(getTombstoneStorageKey(uid));
      if (!raw) {
        deletedMsgTombstonesRef.current = {};
        return;
      }
      const parsed = JSON.parse(raw) as Record<string, string[]>;
      const next: Record<string, Set<string>> = {};
      for (const [tid, ids] of Object.entries(parsed || {})) {
        if (Array.isArray(ids)) next[tid] = new Set(ids.filter(Boolean));
      }
      deletedMsgTombstonesRef.current = next;
    } catch {
      deletedMsgTombstonesRef.current = {};
    }
  }, []);

  const persistTombstones = useCallback((uid: string) => {
    if (typeof window === 'undefined') return;
    try {
      const serialized: Record<string, string[]> = {};
      for (const [tid, set] of Object.entries(deletedMsgTombstonesRef.current)) {
        if (set.size > 0) serialized[tid] = Array.from(set);
      }
      window.localStorage.setItem(getTombstoneStorageKey(uid), JSON.stringify(serialized));
    } catch {
      // localStorage quota or private browsing
    }
  }, []);

  const recordDeletedTombstones = useCallback(
    (uid: string, threadId: string, messageIds: string[]) => {
      if (!messageIds.length) return;
      if (!deletedMsgTombstonesRef.current[threadId]) {
        deletedMsgTombstonesRef.current[threadId] = new Set();
      }
      let changed = false;
      for (const mid of messageIds) {
        if (mid && !deletedMsgTombstonesRef.current[threadId].has(mid)) {
          deletedMsgTombstonesRef.current[threadId].add(mid);
          changed = true;
        }
      }
      if (changed) persistTombstones(uid);
    },
    [persistTombstones]
  );

  const applyThreadTombstones = useCallback(
    (thread: ChatThread, uid: string, existingMsgs: ChatMessage[] = []): ChatThread => {
      if (Array.isArray(thread.deletedMessageIds) && thread.deletedMessageIds.length > 0) {
        recordDeletedTombstones(uid, thread.id, thread.deletedMessageIds);
      }
      const tombstones = deletedMsgTombstonesRef.current[thread.id];
      const mergedMsgs = mergeThreadMessagesWithTombstones(
        existingMsgs,
        thread.messages || [],
        uid,
        tombstones
      );
      const pinnedMessageIds = (thread.pinnedMessageIds || []).filter((pid) => {
        if (tombstones?.has(pid)) return false;
        const found = mergedMsgs.find((m) => m.id === pid);
        return !found?.deletedForEveryone;
      });
      const lastVisible = mergedMsgs[mergedMsgs.length - 1];
      const lastMessage = lastVisible
        ? lastVisible.deletedForEveryone
          ? DELETED_MESSAGE_PLACEHOLDER
          : lastVisible.body.slice(0, 140)
        : (thread.messages?.length || existingMsgs.length) > 0
          ? 'No messages yet'
          : thread.lastMessage;
      return {
        ...thread,
        messages: mergedMsgs,
        pinnedMessageIds,
        lastMessage,
        lastMessageSenderId: lastVisible ? lastVisible.senderId : undefined,
        deletedMessageIds: tombstones ? Array.from(tombstones) : thread.deletedMessageIds,
      };
    },
    [recordDeletedTombstones]
  );

  useEffect(() => {
    if (user?.uid) {
      hydrateTombstonesForUser(user.uid);
    } else {
      deletedMsgTombstonesRef.current = {};
    }
  }, [user?.uid, hydrateTombstonesForUser]);

  const navigateTo = (section: NavSection) => {
    if (typeof window !== 'undefined') {
      scrollPositionsRef.current[activeNav] = window.scrollY;
    }
    preloadNavSection(section);
    setActiveNav(section);
    if (section === 'academics' || section === 'marketplace' || section === 'events') {
      setSecondaryReady(true);
    }
    if (typeof window !== 'undefined') {
      const targetPath =
        section === 'privacy'
          ? '/privacy-policy'
          : section === 'support'
            ? '/support'
            : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ section }, '', targetPath);
      }
      const savedY = scrollPositionsRef.current[section] ?? 0;
      requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
    }
  };

  useEffect(() => {
    const onPopState = () => {
      setActiveNav(getNavFromPathname());
      const parsed = parseFirebaseActionLinkParams(
        window.location.pathname,
        window.location.search,
        window.location.hash
      );
      setAuthAction(parsed.isActionRoute || parsed.mode !== null ? parsed : null);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Safe static asset Cache API warm + idle preload for popular tabs
  useEffect(() => {
    const runIdleWarm = () => {
      setSecondaryReady(true);
      void warmSafeStaticAssetCache([
        '/favicon.svg',
        '/facepoi-campus-logo-120.png',
        '/facepoi-campus-logo.png',
      ]);
      void loadMessagesView();
      void loadAcademicHubView();
      void loadMarketplaceView();
      void loadAuthVerifyModal();
    };
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
    const cancelRic = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
    if (typeof ric === 'function') {
      const id = ric(runIdleWarm, { timeout: 1200 });
      return () => cancelRic?.(id);
    }
    const timer = window.setTimeout(runIdleWarm, 350);
    return () => window.clearTimeout(timer);
  }, []);

  const clearResetLinkParams = useCallback((returnHome = false) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.delete('mode');
    url.searchParams.delete('oobCode');
    url.searchParams.delete('apiKey');
    url.searchParams.delete('lang');
    url.searchParams.delete('continueUrl');
    const cleanHash = url.hash.includes('oobCode=') || url.hash.includes('mode=') ? '' : url.hash;
    const targetPath = returnHome ? '/' : url.pathname;
    const next = `${targetPath}${url.search}${cleanHash}`;
    window.history.replaceState({}, '', next);
  }, []);

  // Immediately scrub sensitive oobCode / mode / apiKey params from the address bar once captured in state
  useEffect(() => {
    if (!authAction || typeof window === 'undefined') return;
    const hasQueryAction =
      window.location.search.includes('oobCode=') ||
      window.location.search.includes('mode=') ||
      window.location.search.includes('apiKey=');
    const hasHashAction =
      window.location.hash.includes('oobCode=') || window.location.hash.includes('mode=');
    if (hasQueryAction || hasHashAction) {
      clearResetLinkParams(false);
    }
  }, [authAction, clearResetLinkParams]);

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 3500);
  };

  const isAdmin = Boolean(user?.emailVerified && isAuthorizedAdminEmail(user?.email));

  const getAdminToken = useCallback(async () => {
    if (!user) return null;
    return user.getIdToken();
  }, [user]);

  const liveStorageBytes = useMemo(() => {
    let total = 0;
    for (const p of posts) if (p.mediaDataUrl) total += p.mediaDataUrl.length;
    for (const s of stories) if (s.mediaDataUrl) total += s.mediaDataUrl.length;
    for (const l of listings) if (l.imageDataUrl) total += l.imageDataUrl.length;
    for (const r of resources) if (r.fileSizeBytes) total += r.fileSizeBytes;
    return total;
  }, [posts, stories, listings, resources]);

  // Merge verified static launch registry with any admin-added Firestore universities
  const universities = useMemo(() => {
    const map = new Map<string, UniversityRecord>();
    for (const u of INITIAL_UNIVERSITIES) map.set(u.id, u);
    for (const u of firestoreUniversities) {
      const existing = map.get(u.id);
      map.set(u.id, existing ? { ...existing, ...u, facultyDepartments: existing.facultyDepartments } : u);
    }
    return Array.from(map.values()).filter((u) => u.active);
  }, [firestoreUniversities]);

  const activeUniversity = useMemo(
    () => universities.find((u) => u.id === activeUniversityId) || universities[0] || INITIAL_UNIVERSITIES[0],
    [universities, activeUniversityId]
  );

  // Merge static baseline with Firestore overrides BY ID so partial edits never wipe out other departments
  const departmentRulesByUniversity = useMemo(() => {
    const merged: Record<string, DepartmentRuleRecord[]> = {};
    for (const [uniId, list] of Object.entries(firestoreDeptRulesByUni)) {
      merged[uniId] = list.filter((r) => r.universityId === uniId);
    }
    merged['aau-ekpoma'] = mergeDirectoryRulesById(
      INITIAL_AAU_DEPARTMENT_RULES,
      (firestoreDeptRulesByUni['aau-ekpoma'] || []).filter((r) => r.universityId === 'aau-ekpoma')
    );
    return merged;
  }, [firestoreDeptRulesByUni]);

  const facultiesByUniversity = useMemo(() => {
    const merged: Record<string, FacultyDirectoryRecord[]> = { ...firestoreFacultiesByUni };
    const map = new Map<string, FacultyDirectoryRecord>();
    for (const f of INITIAL_AAU_FACULTIES) map.set(f.id, f);
    for (const f of firestoreFacultiesByUni['aau-ekpoma'] || []) {
      if (f.universityId === 'aau-ekpoma') map.set(f.id, f);
    }
    merged['aau-ekpoma'] = Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
    return merged;
  }, [firestoreFacultiesByUni]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('facepoi-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  useEffect(() => {
    try {
      localStorage.setItem('facepoi-lowbw', lowBandwidth ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  }, [lowBandwidth]);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (!u) {
        setProfile(null);
        setThreads([]);
        setFirestoreNotifications([]);
        setServerNotifications([]);
        setFloatingToasts([]);
        setNotificationPreferences(undefined);
        setDeviceTokens([]);
        setFollowedUserIds([]);
        setVerificationQueue([]);
        setReports([]);
        setSupportRequests([]);
        setAdminUsers([]);
        setUsersTotalCount(null);
        setPostsTotalCount(null);
      }
    });
    return () => unsub();
  }, []);

  // Validate initial Firestore connectivity and flush queued writes whenever connectivity returns
  useEffect(() => {
    void testConnection();
    const handleOnline = () => {
      void waitForFirestoreWrites();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, []);

  // Load user's private profile (Firestore authoritative; auto-seeds missing profile doc safely)
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    let seedAttempted = false;
    const fetchAuthedProfile = async () => {
      const token = await user.getIdToken().catch(() => null);
      const headers: HeadersInit = token ? { Authorization: `Bearer ${token}` } : {};
      const r = await fetch(`/api/student/profile/${encodeURIComponent(user.uid)}`, { headers });
      if (!r.ok) return null;
      return r.json();
    };
    const ensureFirestoreUserDoc = async (seedSource?: StudentProfile | null) => {
      if (seedAttempted || !user.email) return;
      seedAttempted = true;
      const targetUniId = seedSource?.universityId || activeUniversity.id || 'uniben';
      const uni = universities.find((u) => u.id === targetUniId) || activeUniversity;
      const initialStatus =
        seedSource?.verificationStatus === 'pending' ||
        seedSource?.verificationStatus === 'manual_review' ||
        seedSource?.verificationStatus === 'source_unavailable'
          ? seedSource.verificationStatus
          : 'unverified';
      const { privateDoc, publicDoc } = buildInitialUserDocPayloads(
        {
          ownerId: user.uid,
          email: user.email,
          fullName:
            seedSource?.fullName ||
            user.displayName ||
            user.email.split('@')[0] ||
            'Student',
          universityId: targetUniId,
          universityShortName: uni.shortName,
          faculty: seedSource?.faculty,
          department: seedSource?.department,
          level: seedSource?.level || '100L',
          studentCategory: seedSource?.studentCategory,
          admissionYear: seedSource?.admissionYear,
          matricNumber: seedSource?.matricNumber,
          identityKey: seedSource?.identityKey,
          verificationStatus: initialStatus,
          bio: seedSource?.bio || '',
          avatarUrl: seedSource?.avatarUrl || user.photoURL || undefined,
          avatarDataUrl: seedSource?.avatarDataUrl,
          coverUrl: seedSource?.coverUrl,
          coverDataUrl: seedSource?.coverDataUrl,
          age: seedSource?.age,
          birthYear: seedSource?.birthYear,
          birthDate: seedSource?.birthDate,
        },
        serverTimestamp()
      );
      try {
        await setDoc(doc(db, 'users', user.uid), privateDoc, { merge: false });
        const pubSnap = await getDoc(doc(db, 'publicProfiles', user.uid)).catch(() => null);
        if (!pubSnap || !pubSnap.exists()) {
          await setDoc(doc(db, 'publicProfiles', user.uid), publicDoc, { merge: false });
        }
      } catch (err) {
        console.warn('Could not auto-create initial Firestore profile doc:', err);
      }
    };
    const hydrateFromServer = () => {
      fetchAuthedProfile()
        .then((d) => {
          if (cancelled) return;
          if (d?.profile) {
            setProfile(d.profile);
            void ensureFirestoreUserDoc(d.profile as StudentProfile);
          } else {
            void ensureFirestoreUserDoc(null);
          }
        })
        .catch(() => {
          if (!cancelled) void ensureFirestoreUserDoc(null);
        });
    };

    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (!snap.exists()) {
          hydrateFromServer();
          return;
        }
        const d = snap.data();
        fetchAuthedProfile()
          .then((srv) => {
            if (cancelled) return;
            const sp = srv?.profile as StudentProfile | null;
            const resolvedFounder =
              sp?.role === FOUNDER_OWNER_ROLE ||
              sp?.isFounderOwner === true ||
              d.role === FOUNDER_OWNER_ROLE ||
              d.isFounderOwner === true;
            setProfile({
              ownerId: d.ownerId || user.uid,
              fullName: sp?.fullName || d.fullName || user.displayName || 'Student',
              handle: sp?.handle || (d.email || 'student').split('@')[0].replace(/[^a-zA-Z0-9_.]/g, ''),
              email: d.email || user.email || '',
              universityId: sp?.universityId || d.universityId || 'aau-ekpoma',
              faculty: sp?.faculty || d.faculty || '',
              department: sp?.department || d.department || '',
              level: sp?.level || d.level || '100L',
              studentCategory: sp?.studentCategory || d.studentCategory,
              admissionYear:
                typeof sp?.admissionYear === 'number'
                  ? sp.admissionYear
                  : typeof d.admissionYear === 'number'
                    ? d.admissionYear
                    : undefined,
              matricNumber: sp?.matricNumber || d.matricNumber,
              identityKey: sp?.identityKey || d.identityKey,
              verificationStatus: sp?.verificationStatus || d.verificationStatus || 'unverified',
              role: resolvedFounder ? FOUNDER_OWNER_ROLE : (sp?.role || d.role || 'student'),
              isFounderOwner: resolvedFounder,
              founderBadgeLabel: resolvedFounder ? 'FOUNDER & OWNER' : undefined,
              platformPosition: resolvedFounder
                ? sp?.platformPosition || 'Founder, Owner and Developer'
                : undefined,
              platformName: resolvedFounder ? sp?.platformName || 'FACEPOI CAMPUS' : undefined,
              bio: sp?.bio !== undefined ? sp.bio : d.bio || '',
              avatarDataUrl: sp?.avatarDataUrl !== undefined ? sp.avatarDataUrl : d.avatarDataUrl,
              avatarUrl: sp?.avatarUrl !== undefined ? sp.avatarUrl : d.avatarUrl,
              coverDataUrl: sp?.coverDataUrl !== undefined ? sp.coverDataUrl : d.coverDataUrl,
              coverUrl: sp?.coverUrl !== undefined ? sp.coverUrl : d.coverUrl,
              age: typeof sp?.age === 'number' ? sp.age : typeof d.age === 'number' ? d.age : undefined,
              birthYear:
                typeof sp?.birthYear === 'number'
                  ? sp.birthYear
                  : typeof d.birthYear === 'number'
                    ? d.birthYear
                    : undefined,
              birthDate: sp?.birthDate || d.birthDate,
              joinedDate: formatTimestampIso(d.createdAt),
            });
          })
          .catch(() => {
            const resolvedFounder = d.role === FOUNDER_OWNER_ROLE || d.isFounderOwner === true;
            setProfile({
              ownerId: d.ownerId || user.uid,
              fullName: d.fullName || user.displayName || 'Student',
              handle: (d.email || 'student').split('@')[0].replace(/[^a-zA-Z0-9_.]/g, ''),
              email: d.email || user.email || '',
              universityId: d.universityId || 'aau-ekpoma',
              faculty: d.faculty || '',
              department: d.department || '',
              level: d.level || '100L',
              studentCategory: d.studentCategory,
              admissionYear: typeof d.admissionYear === 'number' ? d.admissionYear : undefined,
              matricNumber: d.matricNumber,
              identityKey: d.identityKey,
              verificationStatus: d.verificationStatus || 'unverified',
              role: resolvedFounder ? FOUNDER_OWNER_ROLE : (d.role || 'student'),
              isFounderOwner: resolvedFounder,
              founderBadgeLabel: resolvedFounder ? 'FOUNDER & OWNER' : undefined,
              platformPosition: resolvedFounder ? 'Founder, Owner and Developer' : undefined,
              platformName: resolvedFounder ? 'FACEPOI CAMPUS' : undefined,
              bio: d.bio || '',
              avatarDataUrl: d.avatarDataUrl,
              avatarUrl: d.avatarUrl,
              coverDataUrl: d.coverDataUrl,
              coverUrl: d.coverUrl,
              age: typeof d.age === 'number' ? d.age : undefined,
              birthYear: typeof d.birthYear === 'number' ? d.birthYear : undefined,
              birthDate: d.birthDate,
              joinedDate: formatTimestampIso(d.createdAt),
            });
          });
      },
      () => {
        hydrateFromServer();
      }
    );
    return () => {
      cancelled = true;
      unsub();
    };
  }, [user, activeUniversity.id]);

  // Live Firestore department matriculation rules per selected university (scalable to 100+ campuses)
  useEffect(() => {
    const targetIds = Array.from(
      new Set([activeUniversityId, watchedUniversityId].filter((id) => /^[a-z0-9-]+$/.test(id)))
    );
    if (targetIds.length === 0) return;

    const unsubs = targetIds.map((uniId) =>
      onSnapshot(
        query(collection(db, 'universities', uniId, 'departments'), limit(250)),
        (snap) => {
          const rows: DepartmentRuleRecord[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              universityId: String(data.universityId || uniId),
              facultyName: String(data.facultyName || ''),
              facultyPrefix: String(data.facultyPrefix || ''),
              departmentName: String(data.departmentName || ''),
              deptCode: String(data.deptCode || ''),
              codeStatus: data.codeStatus || 'unconfirmed',
              hasIndependentCode: typeof data.hasIndependentCode === 'boolean' ? data.hasIndependentCode : undefined,
              applicableYears: data.applicableYears ? String(data.applicableYears) : undefined,
              pattern: data.pattern ? String(data.pattern) : undefined,
              example: data.example ? String(data.example) : undefined,
              historicalPatterns: Array.isArray(data.historicalPatterns)
                ? data.historicalPatterns
                : undefined,
              yearFormats: data.yearFormats || 'both',
              serialDigits: Number.isFinite(Number(data.serialDigits))
                ? Math.max(0, Math.min(12, Math.trunc(Number(data.serialDigits))))
                : 5,
              sourceNote: data.sourceNote ? String(data.sourceNote) : undefined,
              verificationSourceUrl: data.verificationSourceUrl ? String(data.verificationSourceUrl) : undefined,
              verifiedAt: data.verifiedAt ? String(data.verifiedAt) : undefined,
              verifiedBy: data.verifiedBy ? String(data.verifiedBy) : undefined,
              active: data.active !== false,
              updatedAt: data.updatedAt ? formatTimestampIso(data.updatedAt) : undefined,
            };
          });
          setFirestoreDeptRulesByUni((prev) => ({ ...prev, [uniId]: rows }));
        },
        (err) => {
          console.warn(`Department rules listener note (${uniId}):`, err.message);
        }
      )
    );

    const facUnsubs = targetIds.map((uniId) =>
      onSnapshot(
        query(collection(db, 'universities', uniId, 'faculties'), limit(100)),
        (snap) => {
          const rows: FacultyDirectoryRecord[] = snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              universityId: String(data.universityId || uniId),
              name: String(data.name || ''),
              officialPrefix: String(data.officialPrefix || ''),
              prefixStatus:
                data.prefixStatus === 'confirmed'
                  ? 'confirmed'
                  : data.prefixStatus === 'documented_historical'
                    ? 'documented_historical'
                    : 'unconfirmed',
              sourceNote: data.sourceNote ? String(data.sourceNote) : undefined,
              verificationSourceUrl: data.verificationSourceUrl ? String(data.verificationSourceUrl) : undefined,
              verifiedAt: data.verifiedAt ? String(data.verifiedAt) : undefined,
              verifiedBy: data.verifiedBy ? String(data.verifiedBy) : undefined,
              active: data.active !== false,
              updatedAt: data.updatedAt ? formatTimestampIso(data.updatedAt) : undefined,
            };
          });
          setFirestoreFacultiesByUni((prev) => ({ ...prev, [uniId]: rows }));
        },
        () => {}
      )
    );

    return () => {
      for (const unsub of unsubs) unsub();
      for (const unsub of facUnsubs) unsub();
    };
  }, [activeUniversityId, watchedUniversityId]);

  // Instant safe IndexedDB hydration for public non-sensitive campus data (never private messages/auth)
  useEffect(() => {
    let active = true;
    void Promise.allSettled([
      readPublicCache<CampusPost[]>('posts_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setPosts((prev) => (prev.length === 0 ? hit.data : prev));
          setFeedLoading(false);
          setFeedRefreshing(true);
        }
      }),
      readPublicCache<CampusStory[]>('stories_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setStories((prev) => (prev.length === 0 ? hit.data.filter((s) => isStoryActive(s)) : prev));
        }
      }),
      readPublicCache<UniversityRecord[]>('universities_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setFirestoreUniversities((prev) => (prev.length === 0 ? hit.data : prev));
        }
      }),
      readPublicCache<AcademicResource[]>('resources_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setResources((prev) => (prev.length === 0 ? hit.data : prev));
        }
      }),
      readPublicCache<MarketplaceListing[]>('marketplace_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setListings((prev) => (prev.length === 0 ? hit.data : prev));
        }
      }),
      readPublicCache<CampusEventItem[]>('events_public', true).then((hit) => {
        if (active && hit?.data?.length) {
          setEvents((prev) => (prev.length === 0 ? hit.data : prev));
        }
      }),
      readPublicCache<PublicProfileCard[]>('public_profiles', true).then((hit) => {
        if (active && hit?.data?.length) {
          setPublicProfiles((prev) => (prev.length === 0 ? hit.data : prev));
        }
      }),
    ]);
    return () => {
      active = false;
    };
  }, []);

  const mapPostDoc = useCallback((d: QueryDocumentSnapshot<DocumentData>): CampusPost => {
    const data = d.data();
    return {
      id: d.id,
      authorId: data.authorId,
      authorName: data.authorName,
      authorHandle: data.authorHandle || 'student',
      authorAvatar: data.authorAvatar,
      authorFaculty: data.authorFaculty || '',
      authorVerified: Boolean(data.authorVerified),
      universityId: data.universityId,
      department: data.department,
      category: data.category,
      body: data.body,
      hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
      tags: Array.isArray(data.tags) ? data.tags : undefined,
      mentions: Array.isArray(data.mentions) ? data.mentions : undefined,
      feeling: data.feeling,
      activity: data.activity,
      location: data.location,
      gifUrl: data.gifUrl,
      poll: data.poll,
      mediaDataUrl: data.mediaDataUrl,
      mediaType: data.mediaType,
      mediaChecksum: data.mediaChecksum,
      mediaItems: Array.isArray(data.mediaItems) ? data.mediaItems : undefined,
      isOfficial: Boolean(data.isOfficial),
      visibility: data.visibility || 'public',
      isEdited: Boolean(data.isEdited),
      editedAt: data.editedAt ? formatTimestampIso(data.editedAt) : undefined,
      likedBy: Array.isArray(data.likedBy) ? data.likedBy : [],
      repostedBy: Array.isArray(data.repostedBy) ? data.repostedBy : [],
      bookmarkedBy: Array.isArray(data.bookmarkedBy) ? data.bookmarkedBy : [],
      likesCount: Number(data.likesCount || 0),
      commentsCount: Number(data.commentsCount || 0),
      repostsCount: Number(data.repostsCount || 0),
      createdAt: formatTimestampIso(data.createdAt),
    };
  }, []);

  const loadMorePosts = useCallback(async () => {
    const cursor = lastPostDocRef.current;
    if (!cursor || loadingMorePosts) return;
    setLoadingMorePosts(true);
    try {
      const snap = await getDocs(
        query(
          collection(db, 'posts'),
          where('visibility', '==', 'public'),
          orderBy('createdAt', 'desc'),
          startAfter(cursor),
          limit(15)
        )
      );
      if (snap.docs.length > 0) {
        lastPostDocRef.current = snap.docs[snap.docs.length - 1];
        const olderPosts = snap.docs.map(mapPostDoc);
        setPosts((prev) => {
          const map = new Map<string, CampusPost>();
          for (const p of prev) map.set(p.id, p);
          for (const p of olderPosts) if (!map.has(p.id)) map.set(p.id, p);
          return Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
        });
      }
      setHasMorePosts(snap.docs.length === 15);
    } catch {
      // keep existing posts intact on transient failure
    } finally {
      setLoadingMorePosts(false);
    }
  }, [loadingMorePosts, mapPostDoc]);

  // Essential home collections loaded immediately in parallel (Firestore + deduplicated server sync)
  useEffect(() => {
    const mergeServerPosts = (fsList: CampusPost[]) => {
      dedupedFetchJson<{ posts?: CampusPost[] }>('/api/social/posts', { ttlMs: 15_000 })
        .then((d) => {
          const srvList: CampusPost[] = Array.isArray(d?.posts) ? d.posts : [];
          const map = new Map<string, CampusPost>();
          for (const p of fsList) map.set(p.id, p);
          for (const p of srvList) {
            const existing = map.get(p.id);
            map.set(p.id, existing ? { ...existing, ...p } : p);
          }
          const merged = Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          if (merged.length > 0 || fsList.length === 0) {
            setPosts((prev) => {
              // Preserve paginated older posts when the live top page refreshes
              const combined = new Map<string, CampusPost>();
              for (const p of prev) combined.set(p.id, p);
              for (const p of merged) combined.set(p.id, p);
              return Array.from(combined.values()).sort(
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
              );
            });
            if (merged.length > 0) {
              void writePublicCache('posts_public', merged.slice(0, 20));
            }
          }
        })
        .catch(() => {
          if (fsList.length > 0) {
            setPosts((prev) => {
              const combined = new Map<string, CampusPost>();
              for (const p of prev) combined.set(p.id, p);
              for (const p of fsList) combined.set(p.id, p);
              return Array.from(combined.values()).sort(
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
              );
            });
            void writePublicCache('posts_public', fsList.slice(0, 20));
          }
        })
        .finally(() => {
          setFeedLoading(false);
          setFeedRefreshing(false);
        });
    };

    const mergeServerStories = (fsStories: CampusStory[]) => {
      dedupedFetchJson<{ stories?: CampusStory[] }>('/api/social/stories', { ttlMs: 15_000 })
        .then((d) => {
          const srvStories: CampusStory[] = Array.isArray(d?.stories) ? d.stories : [];
          const map = new Map<string, CampusStory>();
          for (const s of fsStories) {
            if (isStoryActive(s)) map.set(s.id, s);
          }
          for (const s of srvStories) {
            if (isStoryActive(s)) {
              const existing = map.get(s.id);
              map.set(s.id, existing ? { ...existing, ...s } : s);
            }
          }
          const merged = Array.from(map.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          setStories(merged);
          if (merged.length > 0) {
            void writePublicCache('stories_public', merged.slice(0, 25));
          }
        })
        .catch(() => {
          const active = fsStories.filter((s) => isStoryActive(s));
          setStories(active);
          if (active.length > 0) {
            void writePublicCache('stories_public', active.slice(0, 25));
          }
        });
    };

    mergeServerPosts([]);
    mergeServerStories([]);

    const unsubUnis = onSnapshot(
      query(collection(db, 'universities'), where('active', '==', true), limit(50)),
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as UniversityRecord));
        setFirestoreUniversities(list);
        if (list.length > 0) void writePublicCache('universities_public', list);
      },
      () => {}
    );

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), where('visibility', '==', 'public'), orderBy('createdAt', 'desc'), limit(15)),
      (snap) => {
        if (snap.docs.length > 0) {
          lastPostDocRef.current = snap.docs[snap.docs.length - 1];
        }
        setHasMorePosts(snap.docs.length === 15);
        const fsList = snap.docs.map(mapPostDoc);
        mergeServerPosts(fsList);
      },
      () => {
        setFeedLoading(false);
        setFeedRefreshing(false);
      }
    );

    const unsubStories = onSnapshot(
      query(collection(db, 'stories'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => {
        const fsStories: CampusStory[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: data.authorId,
            authorName: data.authorName,
            authorHandle: data.authorHandle,
            authorAvatar: data.authorAvatar,
            universityId: data.universityId,
            caption: data.caption,
            mediaDataUrl: data.mediaDataUrl,
            mediaUrl: data.mediaUrl,
            mediaType: data.mediaType,
            accentTheme: data.accentTheme || 'blue',
            visibility: data.visibility || 'public',
            viewerIds: Array.isArray(data.viewerIds) ? data.viewerIds : [],
            viewsCount: Number(data.viewsCount || 0),
            reactions: data.reactions || {},
            repliesCount: Number(data.repliesCount || 0),
            createdAt: formatTimestampIso(data.createdAt),
            expiresAt: formatTimestampIso(data.expiresAt),
          };
        });
        mergeServerStories(fsStories);
      },
      () => {}
    );

    return () => {
      unsubUnis();
      unsubPosts();
      unsubStories();
    };
  }, [mapPostDoc]);

  // Secondary collections start right after initial paint (or immediately on tab click)
  useEffect(() => {
    if (!secondaryReady) return;
    const unsubRes = onSnapshot(
      query(collection(db, 'academicResources'), orderBy('createdAt', 'desc'), limit(30)),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            contributorId: data.contributorId,
            contributorName: data.contributorName,
            universityId: data.universityId,
            faculty: data.faculty,
            department: data.department,
            courseCode: data.courseCode,
            title: data.title,
            description: data.description,
            resourceType: data.resourceType,
            level: data.level,
            resourceUrl: data.resourceUrl,
            fileName: data.fileName,
            fileSizeBytes: data.fileSizeBytes,
            fileChecksum: data.fileChecksum,
            verified: Boolean(data.verified),
            downloads: Number(data.downloads || 0),
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setResources(list);
        if (list.length > 0) void writePublicCache('resources_public', list);
      },
      () => {}
    );

    const unsubMkt = onSnapshot(
      query(
        collection(db, 'marketplace'),
        where('status', 'in', ['active', 'reserved', 'sold']),
        orderBy('createdAt', 'desc'),
        limit(25)
      ),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            sellerId: data.sellerId,
            sellerName: data.sellerName,
            sellerVerified: Boolean(data.sellerVerified),
            universityId: data.universityId,
            listingType: data.listingType,
            title: data.title,
            description: data.description,
            priceNgn: Number(data.priceNgn || 0),
            priceUnit: data.priceUnit,
            location: data.location,
            facilities: Array.isArray(data.facilities) ? data.facilities : undefined,
            imageDataUrl: data.imageDataUrl,
            status: data.status,
            verifiedListing: Boolean(data.verifiedListing),
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setListings(list);
        if (list.length > 0) void writePublicCache('marketplace_public', list);
      },
      () => {}
    );

    const unsubEvents = onSnapshot(
      query(collection(db, 'events'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => {
        const list = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: data.authorId,
            organizer: data.organizer,
            universityId: data.universityId,
            kind: data.kind,
            title: data.title,
            summary: data.summary,
            dateLabel: data.dateLabel,
            venue: data.venue,
            externalUrl: data.externalUrl,
            deadlineLabel: data.deadlineLabel,
            isOfficialAnnouncement: Boolean(data.isOfficialAnnouncement),
            attendeeIds: Array.isArray(data.attendeeIds) ? data.attendeeIds : [],
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setEvents(list);
        if (list.length > 0) void writePublicCache('events_public', list);
      },
      () => {}
    );

    return () => {
      unsubRes();
      unsubMkt();
      unsubEvents();
    };
  }, [secondaryReady]);

  // Load threaded comments when a post is expanded (Firestore + server store)
  useEffect(() => {
    if (!activePostCommentsId) return;
    fetch(`/api/social/posts/${encodeURIComponent(activePostCommentsId)}/comments`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.comments) && d.comments.length > 0) {
          setCommentsByPost((prev) => ({ ...prev, [activePostCommentsId]: d.comments }));
        }
      })
      .catch(() => {});

    const unsub = onSnapshot(
      query(collection(db, 'posts', activePostCommentsId, 'comments'), orderBy('createdAt', 'asc'), limit(50)),
      (snap) => {
        const fsList: PostComment[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: data.authorId,
            authorName: data.authorName,
            authorHandle: data.authorHandle,
            authorAvatar: data.authorAvatar,
            universityShortName: data.universityShortName,
            body: data.body,
            verified: Boolean(data.verified),
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setCommentsByPost((prev) => {
          const existing = prev[activePostCommentsId] || [];
          const map = new Map<string, PostComment>();
          for (const c of existing) map.set(c.id, c);
          for (const c of fsList) map.set(c.id, c);
          return { ...prev, [activePostCommentsId]: Array.from(map.values()) };
        });
      },
      () => {}
    );
    return () => unsub();
  }, [activePostCommentsId]);

  // Authenticated private collections (threads, drafts, notifications, follows)
  useEffect(() => {
    if (!user) return;
    const mergeServerThreads = (fsThreads: ChatThread[]) => {
      fetch(`/api/social/threads/${encodeURIComponent(user.uid)}`)
        .then((r) => r.json())
        .then((d) => {
          const srvList: ChatThread[] = Array.isArray(d?.threads) ? d.threads : [];
          setThreads((prev) => {
            const map = new Map<string, ChatThread>();
            for (const ft of fsThreads) {
              const prevMsgs = prev.find((p) => p.id === ft.id)?.messages || [];
              map.set(ft.id, applyThreadTombstones(ft, user.uid, prevMsgs));
            }
            for (const st of srvList) {
              const existing = map.get(st.id);
              const existingMsgs = existing?.messages || [];
              map.set(st.id, applyThreadTombstones({ ...(existing || {}), ...st }, user.uid, existingMsgs));
            }
            return Array.from(map.values()).sort(
              (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
            );
          });
        })
        .catch(() => {
          if (fsThreads.length > 0) {
            setThreads((prev) =>
              fsThreads.map((ft) =>
                applyThreadTombstones(ft, user.uid, prev.find((p) => p.id === ft.id)?.messages || [])
              )
            );
          }
        });
    };

    mergeServerThreads([]);

    fetch(`/api/social/drafts/${encodeURIComponent(user.uid)}`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.drafts)) setPostDrafts(d.drafts);
      })
      .catch(() => {});

    const unsubThreads = onSnapshot(
      query(
        collection(db, 'threads'),
        where('participantIds', 'array-contains', user.uid),
        limit(30)
      ),
      (snap) => {
        const fsThreads: ChatThread[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            participantIds: Array.isArray(data.participantIds) ? data.participantIds : [],
            title: data.title,
            subtitle: data.subtitle,
            universityId: data.universityId,
            isGroup: Boolean(data.isGroup),
            lastMessage: data.lastMessage,
            updatedAt: formatTimestampIso(data.updatedAt),
            messages: [],
          };
        });
        mergeServerThreads(fsThreads);
      },
      () => {}
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(50)),
      (snap) => {
        setFirestoreNotifications(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              recipientId: data.recipientId,
              title: data.title,
              body: data.body,
              channel: data.channel || 'in_app',
              deliveryStatus: data.deliveryStatus || 'delivered',
              read: Boolean(data.read),
              category: data.category,
              eventType: data.eventType,
              senderId: data.senderId,
              senderName: data.senderName,
              senderAvatar: data.senderAvatar,
              targetType: data.targetType,
              targetId: data.targetId,
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      () => {}
    );

    const unsubFollows = onSnapshot(
      query(collection(db, 'follows'), where('followerId', '==', user.uid), limit(200)),
      (snap) => {
        setFollowedUserIds(
          snap.docs.map((d) => String(d.data().targetUserId || '')).filter(Boolean)
        );
      },
      () => {}
    );

    return () => {
      unsubThreads();
      unsubNotifs();
      unsubFollows();
    };
  }, [user]);

  // Load user's presence privacy settings (Firestore authoritative + optional server fallback)
  useEffect(() => {
    if (!user?.uid) {
      setPresencePrivacy(DEFAULT_PRESENCE_PRIVACY);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'presencePrivacy', user.uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setPresencePrivacy({
            activeStatusEnabled: d.activeStatusEnabled !== false,
            onlineVisibility: d.onlineVisibility || DEFAULT_PRESENCE_PRIVACY.onlineVisibility,
            lastActiveVisibility: d.lastActiveVisibility || DEFAULT_PRESENCE_PRIVACY.lastActiveVisibility,
            blockedUserIds: Array.isArray(d.blockedUserIds) ? (d.blockedUserIds as string[]) : [],
          });
          return;
        }
        fetch(`/api/presence/privacy/${encodeURIComponent(user.uid)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.ok && d?.privacy) setPresencePrivacy(d.privacy as PresencePrivacySettings);
          })
          .catch(() => {});
      },
      () => {
        fetch(`/api/presence/privacy/${encodeURIComponent(user.uid)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (d?.ok && d?.privacy) setPresencePrivacy(d.privacy as PresencePrivacySettings);
          })
          .catch(() => {});
      }
    );
    return () => unsub();
  }, [user?.uid]);

  // Real-time WebSocket Gateway for Multi-Device Presence, Typing, Messages, Stories, Posts & Profiles
  useEffect(() => {
    const sid = presenceSessionIdRef.current;
    fetch(`/api/realtime/presence${user?.uid ? `?viewerId=${encodeURIComponent(user.uid)}` : ''}`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d?.onlineUserIds)) setOnlineUserIds(d.onlineUserIds);
      })
      .catch(() => {});

    if (typeof window === 'undefined' || !user?.uid) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/realtime?userId=${encodeURIComponent(
      user.uid
    )}&sessionId=${encodeURIComponent(sid)}&universityId=${encodeURIComponent(activeUniversityId)}`;

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;

    const connectWs = () => {
      if (closed) return;
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        retryAttempt = 0;
        if (ws?.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'presence_heartbeat', userId: user.uid, sessionId: sid }));
        }
      };

      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as Record<string, any>;
          if (data.type === 'connected' && Array.isArray(data.onlineUserIds)) {
            setOnlineUserIds(data.onlineUserIds);
          } else if (data.type === 'presence_snapshot' && data.presenceMap) {
            setPresenceMap((prev) => ({ ...prev, ...(data.presenceMap as Record<string, ResolvedPresenceView>) }));
          } else if (data.type === 'presence_delta' && data.userId && data.presence) {
            const pView = data.presence as ResolvedPresenceView;
            setPresenceMap((prev) => ({ ...prev, [String(data.userId)]: pView }));
            setOnlineUserIds((prev) => {
              const s = new Set(prev);
              if (pView.status === 'online') s.add(String(data.userId));
              else s.delete(String(data.userId));
              return Array.from(s);
            });
          } else if (data.type === 'presence_update' && Array.isArray(data.onlineUserIds)) {
            setOnlineUserIds(data.onlineUserIds);
          } else if (data.type === 'chat_typing' && data.threadId && data.userId) {
            const tid = String(data.threadId);
            setTypingByThread((prev) => {
              const curr = (prev[tid] || []).filter(
                (item) => item.userId !== data.userId && Date.now() - item.ts < 5000
              );
              if (data.isTyping) {
                curr.push({
                  userId: String(data.userId),
                  senderName: String(data.senderName || 'Student'),
                  ts: Date.now(),
                });
              }
              return { ...prev, [tid]: curr };
            });
        } else if (data.type === 'story_update') {
          if (data.action === 'delete' && data.storyId) {
            setStories((prev) => prev.filter((s) => s.id !== data.storyId));
          } else if (data.story) {
            const st = data.story as CampusStory;
            setStories((prev) => {
              const filtered = prev.filter((x) => x.id !== st.id && isStoryActive(x));
              return [st, ...filtered].sort(
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
              );
            });
          }
        } else if (data.type === 'post_update') {
          if (data.action === 'delete' && data.postId) {
            setPosts((prev) => prev.filter((p) => p.id !== data.postId));
          } else if (data.post) {
            const p = data.post as CampusPost;
            setPosts((prev) => {
              const exists = prev.some((x) => x.id === p.id);
              return exists
                ? prev.map((x) => (x.id === p.id ? p : x))
                : [p, ...prev];
            });
          }
        } else if (data.type === 'post_comment' && data.postId && data.comment) {
          const postId = String(data.postId);
          const comment = data.comment as PostComment;
          setCommentsByPost((prev) => {
            const list = prev[postId] || [];
            if (list.some((c) => c.id === comment.id)) return prev;
            return { ...prev, [postId]: [...list, comment] };
          });
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? { ...p, commentsCount: Number(data.commentsCount || p.commentsCount + 1) }
                : p
            )
          );
        } else if (data.type === 'thread_update' && data.thread) {
          const thr = data.thread as ChatThread;
          setThreads((prev) => {
            const existing = prev.find((t) => t.id === thr.id);
            const cleanThr = applyThreadTombstones(thr, user.uid, existing?.messages || []);
            const next = existing
              ? prev.map((t) => (t.id === cleanThr.id ? cleanThr : t))
              : [cleanThr, ...prev];
            return next.sort(
              (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
            );
          });
        } else if (
          (data.type === 'chat_message' ||
            data.type === 'chat_message_update' ||
            data.type === 'chat_message_delete') &&
          data.thread
        ) {
          const thr = data.thread as ChatThread;
          if (
            data.type === 'chat_message_delete' &&
            data.scope === 'me' &&
            data.deletedBy === user.uid &&
            data.messageId
          ) {
            recordDeletedTombstones(user.uid, thr.id, [String(data.messageId)]);
          }
          setThreads((prev) => {
            const existing = prev.find((t) => t.id === thr.id);
            // For delete events, trust server's authoritative visible list while preserving local tombstones
            const baseExisting =
              data.type === 'chat_message_delete'
                ? []
                : existing?.messages || [];
            const cleanThr = applyThreadTombstones(thr, user.uid, baseExisting);
            const next = existing
              ? prev.map((t) => (t.id === cleanThr.id ? cleanThr : t))
              : [cleanThr, ...prev];
            return next.sort(
              (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
            );
          });
        } else if (data.type === 'profile_update' && data.ownerId) {
          if (data.ownerId === user?.uid && (data.verificationStatus || data.role)) {
            setProfile((prev) =>
              prev
                ? {
                    ...prev,
                    verificationStatus: data.verificationStatus || prev.verificationStatus,
                    ...(data.faculty ? { faculty: data.faculty } : {}),
                    ...(data.department ? { department: data.department } : {}),
                    ...(data.role === FOUNDER_OWNER_ROLE || data.isFounderOwner === true
                      ? { role: FOUNDER_OWNER_ROLE, isFounderOwner: true, founderBadgeLabel: 'FOUNDER & OWNER' as const }
                      : {}),
                  }
                : prev
            );
          }
          setPublicProfiles((prev) =>
            prev.map((p) => {
              if (p.ownerId !== data.ownerId) return p;
              const isFounder =
                isFounderOwnerAccount(p) ||
                data.role === FOUNDER_OWNER_ROLE ||
                data.isFounderOwner === true;
              const next: PublicProfileCard = {
                ...p,
                displayName: data.fullName || p.displayName,
                verificationStatus: data.verificationStatus || p.verificationStatus,
                avatarDataUrl:
                  data.avatarDataUrl !== undefined ? data.avatarDataUrl : p.avatarDataUrl,
                avatarUrl: data.avatarUrl !== undefined ? data.avatarUrl : p.avatarUrl,
                coverDataUrl:
                  data.coverDataUrl !== undefined ? data.coverDataUrl : p.coverDataUrl,
                coverUrl: data.coverUrl !== undefined ? data.coverUrl : p.coverUrl,
                ...(isFounder
                  ? {
                      role: FOUNDER_OWNER_ROLE,
                      isFounderOwner: true,
                      founderBadgeLabel: 'FOUNDER & OWNER' as const,
                    }
                  : {}),
              };
              if (isFounder) delete next.matricNumber;
              return next;
            })
          );
        }
      } catch {
        // ignore invalid WS frame
      }
      };

      ws.onclose = () => {
        if (closed) return;
        retryAttempt += 1;
        const delayMs = Math.min(15_000, 1000 * 2 ** Math.min(retryAttempt, 4));
        reconnectTimer = setTimeout(connectWs, delayMs);
      };
    };

    connectWs();

    const heartbeatTimer = setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'presence_heartbeat', userId: user.uid, sessionId: sid }));
      } else {
        void fetch('/api/presence/heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ userId: user.uid, sessionId: sid }),
        }).catch(() => {});
      }
    }, 20_000);

    const handleBeforeUnload = () => {
      try {
        const blob = new Blob([JSON.stringify({ sessionId: sid })], { type: 'application/json' });
        navigator.sendBeacon?.('/api/presence/disconnect', blob);
      } catch {
        // ignore
      }
    };
    const handleOnlineAgain = () => {
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) connectWs();
      else if (wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'presence_heartbeat', userId: user.uid, sessionId: sid }));
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('online', handleOnlineAgain);

    const typingCleanup = setInterval(() => {
      setTypingByThread((prev) => {
        const next: Record<string, { userId: string; senderName: string; ts: number }[]> = {};
        let changed = false;
        const now = Date.now();
        for (const [tid, list] of Object.entries(prev)) {
          const fresh = list.filter((i) => now - i.ts < 4500);
          if (fresh.length !== list.length) changed = true;
          if (fresh.length > 0) next[tid] = fresh;
        }
        return changed ? next : prev;
      });
    }, 2500);

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(heartbeatTimer);
      clearInterval(typingCleanup);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('online', handleOnlineAgain);
      if (wsRef.current === ws) wsRef.current = null;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        ws.close();
      }
    };
  }, [user?.uid, activeUniversityId]);

  // Scoped presence subscription: subscribe ONLY to visible/relevant users instead of global broadcast
  useEffect(() => {
    if (!user?.uid) return;
    const ids = new Set<string>([user.uid]);
    for (const p of publicProfiles.slice(0, 80)) ids.add(p.ownerId);
    for (const po of posts.slice(0, 40)) ids.add(po.authorId);
    for (const st of stories.slice(0, 40)) ids.add(st.authorId);
    for (const thr of threads.slice(0, 40)) {
      for (const pid of thr.participantIds) ids.add(pid);
    }
    for (const n of serverNotifications.slice(0, 40)) {
      if (n.senderId) ids.add(n.senderId);
    }
    const targetUserIds = Array.from(ids).slice(0, 200);

    // Sync follow/contact edges cheaply for followers/contacts privacy scopes
    const contactSet = new Set<string>();
    for (const thr of threads) {
      if (!thr.isGroup) {
        for (const pid of thr.participantIds) {
          if (pid !== user.uid) contactSet.add(pid);
        }
      }
    }
    void fetch('/api/presence/edges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user.uid,
        followingIds: followedUserIds,
        contactIds: Array.from(contactSet),
      }),
    }).catch(() => {});

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: 'presence_subscribe', userId: user.uid, targetUserIds })
      );
    } else {
      void fetch('/api/presence/query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerUserId: user.uid, targetUserIds }),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d?.ok && d?.presenceMap) {
            setPresenceMap((prev) => ({ ...prev, ...(d.presenceMap as Record<string, ResolvedPresenceView>) }));
          }
        })
        .catch(() => {});
    }
  }, [user?.uid, publicProfiles, posts, stories, threads, followedUserIds, serverNotifications]);

  // Real-time Server Notification Sync (SSE + Preferences + Device Tokens + Offline Reconnect)
  useEffect(() => {
    if (!user?.uid) return;
    const uid = user.uid;
    let active = true;

    const refreshNotificationsFromServer = async () => {
      try {
        const res = await fetch(`/api/notifications?recipientId=${encodeURIComponent(uid)}&limit=100`);
        const data = await res.json();
        if (active && data?.ok && Array.isArray(data.items)) {
          setServerNotifications(data.items);
        }
      } catch {
        // Offline or network hiccup — handled on reconnect
      }
    };

    refreshNotificationsFromServer();

    const unsubNotifPrefs = onSnapshot(
      doc(db, 'notificationPreferences', uid),
      (snap) => {
        if (!active) return;
        if (snap.exists()) {
          const data = snap.data() as { prefs?: NotificationPreferences };
          if (data?.prefs && typeof data.prefs === 'object') {
            setNotificationPreferences(data.prefs);
            return;
          }
        }
        fetch(`/api/notifications/preferences/${encodeURIComponent(uid)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (active && d?.preferences) setNotificationPreferences(d.preferences);
          })
          .catch(() => {});
      },
      () => {
        fetch(`/api/notifications/preferences/${encodeURIComponent(uid)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (active && d?.preferences) setNotificationPreferences(d.preferences);
          })
          .catch(() => {});
      }
    );

    fetch(`/api/notifications/devices/${encodeURIComponent(uid)}`)
      .then((r) => r.json())
      .then((d) => {
        if (active && Array.isArray(d?.devices)) setDeviceTokens(d.devices);
      })
      .catch(() => {});

    // Register push service worker silently
    registerPushServiceWorker().then((reg) => {
      if (reg && 'Notification' in window && Notification.permission === 'granted') {
        const token = getOrCreateClientDeviceToken();
        const platform = /android/i.test(navigator.userAgent)
          ? 'android'
          : /iphone|ipad|ipod/i.test(navigator.userAgent)
            ? 'ios'
            : 'web';
        fetch('/api/notifications/device-token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token,
            userId: uid,
            platform,
            deviceName: `${platform.toUpperCase()} Browser`,
            userAgent: navigator.userAgent,
          }),
        })
          .then(() => fetch(`/api/notifications/devices/${encodeURIComponent(uid)}`))
          .then((r) => r.json())
          .then((d) => {
            if (active && Array.isArray(d?.devices)) setDeviceTokens(d.devices);
          })
          .catch(() => {});
      }
    });

    const es = new EventSource(`/api/notifications/stream?recipientId=${encodeURIComponent(uid)}`);
    es.addEventListener('notification', (ev: MessageEvent) => {
      try {
        const incoming = JSON.parse(ev.data) as NotificationItem;
        if (!incoming?.id) return;

        setServerNotifications((prev) => {
          if (prev.some((n) => n.id === incoming.id)) return prev;
          return [incoming, ...prev];
        });

        const currentPrefs = prefsRef.current;
        if (currentPrefs?.inAppPopups !== false) {
          setFloatingToasts((prev) => {
            if (prev.some((t) => t.id === incoming.id)) return prev;
            return [incoming, ...prev].slice(0, 6);
          });
        }

        const quiet = isWithinQuietHours(currentPrefs);
        if (!quiet || incoming.category === 'security') {
          if (currentPrefs?.soundEnabled !== false) playNotificationChime();
          if (currentPrefs?.vibrationEnabled !== false) triggerDeviceVibration();
        }
      } catch {
        // ignore parse errors
      }
    });

    const onVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible') {
        refreshNotificationsFromServer();
      }
    };
    window.addEventListener('online', refreshNotificationsFromServer);
    document.addEventListener('visibilitychange', onVisibilityOrOnline);

    return () => {
      active = false;
      unsubNotifPrefs();
      es.close();
      window.removeEventListener('online', refreshNotificationsFromServer);
      document.removeEventListener('visibilitychange', onVisibilityOrOnline);
    };
  }, [user?.uid]);

  // Subscribe to messages for the active thread and mark read cleanly
  const resolvedThreadId = activeThreadId || threads[0]?.id || null;
  useEffect(() => {
    if (!user || !resolvedThreadId) return;
    fetch(`/api/social/threads/${encodeURIComponent(resolvedThreadId)}/read`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.thread) {
          setThreads((prev) =>
            prev.map((t) =>
              t.id === resolvedThreadId
                ? applyThreadTombstones(d.thread as ChatThread, user.uid, t.messages || [])
                : t
            )
          );
        }
      })
      .catch(() => {});

    const unsub = onSnapshot(
      query(collection(db, 'threads', resolvedThreadId, 'messages'), orderBy('createdAt', 'desc'), limit(35)),
      (snap) => {
        if (snap.docs.length > 0) {
          oldestMsgDocByThreadRef.current[resolvedThreadId] = snap.docs[snap.docs.length - 1];
        }
        setHasOlderMessagesByThread((prev) => ({
          ...prev,
          [resolvedThreadId]: snap.docs.length === 35,
        }));
        const fsMsgs: ChatMessage[] = snap.docs
          .slice()
          .reverse()
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              senderId: data.senderId,
              senderName: data.senderName,
              senderAvatar: data.senderAvatar,
              body: data.body,
              mediaDataUrl: data.mediaDataUrl,
              mediaUrl: data.mediaUrl,
              mediaType: data.mediaType,
              fileName: data.fileName,
              mimeType: data.mimeType,
              durationSec: data.durationSec,
              replyTo: data.replyTo,
              forwardedFrom: data.forwardedFrom,
              reactions: data.reactions,
              pinnedBy: Array.isArray(data.pinnedBy) ? data.pinnedBy : undefined,
              isEdited: Boolean(data.isEdited),
              editedAt: data.editedAt ? formatTimestampIso(data.editedAt) : undefined,
              deletedFor: Array.isArray(data.deletedFor) ? data.deletedFor : [],
              deletedForEveryone: Boolean(data.deletedForEveryone),
              deletedAt: data.deletedAt ? formatTimestampIso(data.deletedAt) : undefined,
              deletedBy: data.deletedBy,
              createdAt: formatTimestampIso(data.createdAt),
            };
          });
        setThreads((prev) =>
          prev.map((t) => {
            if (t.id !== resolvedThreadId) return t;
            const tombstones = deletedMsgTombstonesRef.current[resolvedThreadId];
            const merged = mergeThreadMessagesWithTombstones(t.messages || [], fsMsgs, user.uid, tombstones);
            const lastVisible = merged[merged.length - 1];
            return {
              ...t,
              messages: merged,
              pinnedMessageIds: (t.pinnedMessageIds || []).filter((pid) => {
                if (tombstones?.has(pid)) return false;
                const found = merged.find((m) => m.id === pid);
                return !found?.deletedForEveryone;
              }),
              lastMessage: lastVisible
                ? lastVisible.deletedForEveryone
                  ? DELETED_MESSAGE_PLACEHOLDER
                  : lastVisible.body.slice(0, 140)
                : merged.length === 0 && (t.messages?.length || fsMsgs.length) > 0
                  ? 'No messages yet'
                  : t.lastMessage,
            };
          })
        );
      },
      () => {}
    );
    return () => unsub();
  }, [user, resolvedThreadId, applyThreadTombstones]);

  const handleLoadOlderMessages = useCallback(
    async (threadId: string) => {
      if (!user || loadingOlderMessages) return;
      const oldestDoc = oldestMsgDocByThreadRef.current[threadId];
      if (!oldestDoc) return;
      setLoadingOlderMessages(true);
      try {
        const snap = await getDocs(
          query(
            collection(db, 'threads', threadId, 'messages'),
            orderBy('createdAt', 'desc'),
            startAfter(oldestDoc),
            limit(35)
          )
        );
        if (snap.docs.length > 0) {
          oldestMsgDocByThreadRef.current[threadId] = snap.docs[snap.docs.length - 1];
          const olderMsgs: ChatMessage[] = snap.docs
            .slice()
            .reverse()
            .map((d) => {
              const data = d.data();
              return {
                id: d.id,
                senderId: data.senderId,
                senderName: data.senderName,
                senderAvatar: data.senderAvatar,
                body: data.body,
                mediaDataUrl: data.mediaDataUrl,
                mediaUrl: data.mediaUrl,
                mediaType: data.mediaType,
                fileName: data.fileName,
                mimeType: data.mimeType,
                durationSec: data.durationSec,
                replyTo: data.replyTo,
                forwardedFrom: data.forwardedFrom,
                reactions: data.reactions,
                pinnedBy: Array.isArray(data.pinnedBy) ? data.pinnedBy : undefined,
                isEdited: Boolean(data.isEdited),
                editedAt: data.editedAt ? formatTimestampIso(data.editedAt) : undefined,
                deletedFor: Array.isArray(data.deletedFor) ? data.deletedFor : [],
                deletedForEveryone: Boolean(data.deletedForEveryone),
                deletedAt: data.deletedAt ? formatTimestampIso(data.deletedAt) : undefined,
                deletedBy: data.deletedBy,
                createdAt: formatTimestampIso(data.createdAt),
              };
            });
          setThreads((prev) =>
            prev.map((t) => {
              if (t.id !== threadId) return t;
              const tombstones = deletedMsgTombstonesRef.current[threadId];
              const merged = mergeThreadMessagesWithTombstones(t.messages || [], olderMsgs, user.uid, tombstones);
              return { ...t, messages: merged };
            })
          );
        }
        setHasOlderMessagesByThread((prev) => ({
          ...prev,
          [threadId]: snap.docs.length === 35,
        }));
      } catch {
        // keep loaded messages intact
      } finally {
        setLoadingOlderMessages(false);
      }
    },
    [user, loadingOlderMessages]
  );

  // Public profiles directory subscription with server-store merge
  useEffect(() => {
    const mergeServerProfiles = (firestoreProfiles: PublicProfileCard[]) => {
      dedupedFetchJson<{ profiles?: PublicProfileCard[] }>('/api/student/public-profiles', { ttlMs: 30_000 })
        .then((d) => {
          const serverList: PublicProfileCard[] = Array.isArray(d?.profiles) ? d.profiles : [];
          const serverMap = new Map<string, PublicProfileCard>();
          const mergedMap = new Map<string, PublicProfileCard>();
          for (const sp of serverList) {
            serverMap.set(sp.ownerId, sp);
            mergedMap.set(sp.ownerId, sp);
          }
          for (const fp of firestoreProfiles) {
            mergedMap.set(fp.ownerId, mergePublicProfileWithAuthority(fp, serverMap.get(fp.ownerId)));
          }
          const list = Array.from(mergedMap.values());
          setPublicProfiles(list);
          if (list.length > 0) void writePublicCache('public_profiles', list.slice(0, 100));
        })
        .catch(() => {
          setPublicProfiles(firestoreProfiles);
          if (firestoreProfiles.length > 0) {
            void writePublicCache('public_profiles', firestoreProfiles.slice(0, 100));
          }
        });
    };

    const unsub = onSnapshot(
      query(collection(db, 'publicProfiles'), limit(120)),
      (snap) => {
        const firestoreProfiles: PublicProfileCard[] = snap.docs.map((d) => {
          const data = d.data();
          const isFounder = data.role === FOUNDER_OWNER_ROLE || data.isFounderOwner === true;
          const card: PublicProfileCard = {
            ownerId: data.ownerId || d.id,
            displayName: data.displayName || 'Student',
            handle: data.handle || 'student',
            universityId: data.universityId || activeUniversity.id,
            universityShortName: data.universityShortName,
            faculty: data.faculty,
            department: data.department,
            level: data.level,
            studentCategory: data.studentCategory,
            admissionYear: typeof data.admissionYear === 'number' ? data.admissionYear : undefined,
            ...(isFounder ? {} : { matricNumber: data.matricNumber }),
            verificationStatus: data.verificationStatus || 'unverified',
            role: isFounder ? FOUNDER_OWNER_ROLE : (data.role || 'student'),
            isFounderOwner: isFounder,
            ...(isFounder ? { founderBadgeLabel: 'FOUNDER & OWNER' as const } : {}),
            platformPosition: isFounder ? data.platformPosition : undefined,
            platformName: isFounder ? data.platformName : undefined,
            bio: data.bio,
            avatarDataUrl: data.avatarDataUrl,
            avatarUrl: data.avatarUrl,
            coverDataUrl: data.coverDataUrl,
            coverUrl: data.coverUrl,
            age: typeof data.age === 'number' ? data.age : undefined,
            birthYear: typeof data.birthYear === 'number' ? data.birthYear : undefined,
            birthDate: data.birthDate,
          };
          return card;
        });
        mergeServerProfiles(firestoreProfiles);
      },
      () => {
        mergeServerProfiles([]);
      }
    );
    return () => unsub();
  }, [activeUniversity.id]);

  // Admin queues & bounded real stats
  useEffect(() => {
    if (!isAdmin) return;
    const mergeServerRequests = async (firestoreRequests: VerificationSubmission[]) => {
      try {
        const token = user ? await user.getIdToken().catch(() => null) : null;
        const r = await fetch('/api/student/verification-requests', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!r.ok) {
          setVerificationQueue(firestoreRequests);
          return;
        }
        const d = await r.json();
        const serverList: VerificationSubmission[] = Array.isArray(d?.requests) ? d.requests : [];
        const mergedMap = new Map<string, VerificationSubmission>();
        for (const sr of serverList) mergedMap.set(sr.id, sr);
        for (const fr of firestoreRequests) mergedMap.set(fr.id, fr);
        setVerificationQueue(Array.from(mergedMap.values()));
      } catch {
        setVerificationQueue(firestoreRequests);
      }
    };

    const unsubQueue = onSnapshot(
      query(collection(db, 'verificationRequests'), limit(50)),
      (snap) => {
        const firestoreRequests = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: data.ownerId,
            fullName: data.fullName,
            email: data.email,
            universityId: data.universityId,
            country: data.country,
            faculty: data.faculty,
            department: data.department,
            level: data.level,
            studentCategory: data.studentCategory,
            admissionYear: typeof data.admissionYear === 'number' ? data.admissionYear : undefined,
            matricNumber: data.matricNumber,
            evidenceMethod: data.evidenceMethod,
            institutionalEmail: data.institutionalEmail,
            aiAdvisoryNote: data.aiAdvisoryNote,
            status: data.status,
            reviewNote: data.reviewNote,
            formatValidationStatus: data.formatValidationStatus,
            matchedRuleLabel: data.matchedRuleLabel,
            identityKey: data.identityKey,
            submittedAt: formatTimestampIso(data.createdAt),
          };
        });
        mergeServerRequests(firestoreRequests);
      },
      () => {
        mergeServerRequests([]);
      }
    );

    const unsubReports = onSnapshot(
      query(collection(db, 'reports'), limit(50)),
      (snap) => {
        setReports(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              reporterId: data.reporterId,
              targetType: data.targetType,
              targetId: data.targetId,
              targetTitle: data.targetTitle,
              reason: data.reason,
              status: data.status,
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      () => {}
    );

    const unsubSupport = onSnapshot(
      query(collection(db, 'supportRequests'), limit(50)),
      (snap) => {
        setSupportRequests(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              ownerId: data.ownerId,
              contactEmail: data.contactEmail,
              topic: data.topic,
              subject: data.subject,
              message: data.message,
              status: data.status,
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      () => {}
    );

    // Bounded real user metrics + aggregate counts (quota-conscious)
    getDocs(query(collection(db, 'users'), limit(200)))
      .then((snap) => {
        setAdminUsers(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              ownerId: d.id,
              verificationStatus: String(data.verificationStatus || 'unverified'),
              createdAt: formatTimestampIso(data.createdAt),
              updatedAt: formatTimestampIso(data.updatedAt),
            };
          })
        );
      })
      .catch(() => {});

    getCountFromServer(collection(db, 'users'))
      .then((snap) => setUsersTotalCount(snap.data().count))
      .catch(() => {});

    getCountFromServer(query(collection(db, 'posts'), where('visibility', '==', 'public')))
      .then((snap) => setPostsTotalCount(snap.data().count))
      .catch(() => {});

    const unsubAudit = onSnapshot(
      query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(60)),
      (snap) => {
        setAuditLogs(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              actorUid: String(data.actorUid || ''),
              actorEmail: String(data.actorEmail || ''),
              action: String(data.action || ''),
              entityType: data.entityType || 'department_rule',
              entityId: String(data.entityId || ''),
              universityId: String(data.universityId || ''),
              summary: String(data.summary || ''),
              beforeSummary: data.beforeSummary ? String(data.beforeSummary) : undefined,
              afterSummary: data.afterSummary ? String(data.afterSummary) : undefined,
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      () => {}
    );

    return () => {
      unsubQueue();
      unsubReports();
      unsubSupport();
      unsubAudit();
    };
  }, [isAdmin]);

  const dispatchServerNotification = useCallback(
    async (payload: {
      recipientId: string;
      eventType: NotificationEventType;
      title: string;
      body: string;
      senderId?: string;
      senderName?: string;
      senderAvatar?: string;
      senderHandle?: string;
      targetType?: NotificationItem['targetType'];
      targetId?: string;
      targetUniversityId?: string;
      priority?: 'low' | 'normal' | 'high' | 'urgent';
      idempotencyKey?: string;
    }) => {
      try {
        await fetch('/api/notifications/dispatch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch {
        // Non-blocking best-effort dispatch
      }
    },
    []
  );

  // Complete Google Sign-In redirect flow (direct OAuth2 or Firebase redirect)
  useEffect(() => {
    if (redirectCheckedRef.current) return;
    redirectCheckedRef.current = true;
    const handleSignedIn = (userObj: User) => {
      setGoogleAuthExternalError(null);
      notify('Signed in with Google.');
      const hourBucket = new Date().toISOString().slice(0, 13);
      void dispatchServerNotification({
        recipientId: userObj.uid,
        eventType: 'security_new_signin',
        title: 'New account sign-in detected',
        body: `Signed in via Google (${userObj.email || 'campus account'}).`,
        targetType: 'settings',
        priority: 'urgent',
        idempotencyKey: `signin_${userObj.uid}_${hourBucket}`,
      });
    };

    const handleRedirectErr = (err: unknown) => {
      const formatted = formatGoogleAuthError(
        err,
        typeof window !== 'undefined' ? window.location.hostname : '',
        isRunningInIframe()
      );
      setGoogleAuthExternalError(formatted);
      setVerifyModalOpen(true);
    };

    consumePendingDirectGoogleRedirect()
      .then((idToken) => {
        if (!idToken) return false;
        return signInWithCredential(auth, GoogleAuthProvider.credential(idToken)).then((cred) => {
          handleSignedIn(cred.user);
          return true;
        });
      })
      .then((handled) => {
        if (handled) return;
        return getRedirectResult(auth).then((cred) => {
          if (cred?.user) handleSignedIn(cred.user);
        });
      })
      .catch(handleRedirectErr);
  }, [dispatchServerNotification]);

  // Auth handlers
  const handleGoogleSignIn = async (preferredMode: 'popup' | 'redirect' = 'popup') => {
    setGoogleAuthExternalError(null);
    const inIframe = isRunningInIframe();
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    let allowDirect = isDirectGoogleOAuthAvailable({
      hostname,
      proxyAuthEnabled: import.meta.env.VITE_FIREBASE_PROXY_AUTH as string | undefined,
      oAuthClientId,
    });
    if (allowDirect && typeof window !== 'undefined') {
      try {
        if (window.sessionStorage.getItem('facepoi_use_proxy_auth') === 'false') {
          allowDirect = false;
        }
      } catch {
        // ignore storage failures
      }
    }

    if (allowDirect) {
      if (preferredMode === 'redirect' && !inIframe) {
        startDirectGoogleOAuthRedirect(oAuthClientId);
        return;
      }
      let idToken: string;
      try {
        idToken = await requestDirectGoogleIdTokenPopup(oAuthClientId);
      } catch (err) {
        if (shouldAutoFallbackToRedirect(err, inIframe)) {
          startDirectGoogleOAuthRedirect(oAuthClientId);
          return;
        }
        throw err;
      }
      const cred = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
      notify('Signed in with Google.');
      const hourBucket = new Date().toISOString().slice(0, 13);
      void dispatchServerNotification({
        recipientId: cred.user.uid,
        eventType: 'security_new_signin',
        title: 'New account sign-in detected',
        body: `Signed in via Google (${cred.user.email || 'campus account'}).`,
        targetType: 'settings',
        priority: 'urgent',
        idempotencyKey: `signin_${cred.user.uid}_${hourBucket}`,
      });
      return;
    }

    if (preferredMode === 'redirect' && !inIframe) {
      await signInWithRedirect(auth, googleProvider);
      return;
    }

    let cred;
    try {
      cred = await signInWithPopup(auth, googleProvider);
    } catch (err) {
      if (shouldAutoFallbackToRedirect(err, inIframe)) {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      throw err;
    }

    notify('Signed in with Google.');
    const hourBucket = new Date().toISOString().slice(0, 13);
    void dispatchServerNotification({
      recipientId: cred.user.uid,
      eventType: 'security_new_signin',
      title: 'New account sign-in detected',
      body: `Signed in via Google (${cred.user.email || 'campus account'}).`,
      targetType: 'settings',
      priority: 'urgent',
      idempotencyKey: `signin_${cred.user.uid}_${hourBucket}`,
    });
  };

  const handleEmailAuth = async (
    mode: 'signin' | 'signup',
    email: string,
    password: string,
    fullName?: string,
    options?: {
      rememberMe?: boolean;
      universityId?: string;
      faculty?: string;
      department?: string;
      level?: string;
      matricNumber?: string;
    }
  ) => {
    const cleanEmail = email.trim();
    const rememberMe = options?.rememberMe ?? true;
    await applyAuthPersistence(rememberMe);

    if (mode === 'signup') {
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
      const displayName = (fullName || cleanEmail.split('@')[0] || 'Student').trim();
      await updateProfile(cred.user, { displayName }).catch(() => {});

      const uniId = options?.universityId || activeUniversity.id || 'uniben';
      const uni = universities.find((u) => u.id === uniId) || activeUniversity;
      const { privateDoc, publicDoc } = buildInitialUserDocPayloads(
        {
          ownerId: cred.user.uid,
          email: cleanEmail,
          fullName: displayName,
          universityId: uniId,
          universityShortName: uni.shortName,
          faculty: options?.faculty,
          department: options?.department,
          level: options?.level || '100L',
          matricNumber: options?.matricNumber,
          verificationStatus: 'unverified',
        },
        serverTimestamp()
      );
      await setDoc(doc(db, 'users', cred.user.uid), privateDoc, { merge: false });
      await setDoc(doc(db, 'publicProfiles', cred.user.uid), publicDoc, { merge: false });

      try {
        await handleSendVerificationEmail(cred.user);
        notify('Account created! Check your inbox to verify your email address.');
      } catch (verifyErr) {
        notify(
          verifyErr instanceof Error && verifyErr.message.includes('VITE_PUBLIC_APP_ORIGIN')
            ? 'Account created! Verification email paused until VITE_PUBLIC_APP_ORIGIN is configured.'
            : 'Account created! Use Resend link to send your verification email.'
        );
      }

      void dispatchServerNotification({
        recipientId: cred.user.uid,
        eventType: 'account_activity',
        title: 'Welcome to FACEPOI CAMPUS',
        body: 'Verify your email address and submit student details for identity verification.',
        targetType: 'profile',
        idempotencyKey: `welcome_${cred.user.uid}`,
      });
    } else {
      const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
      notify('Signed in successfully.');
      const hourBucket = new Date().toISOString().slice(0, 13);
      void dispatchServerNotification({
        recipientId: cred.user.uid,
        eventType: 'security_new_signin',
        title: 'New account sign-in detected',
        body: `Email sign-in to FACEPOI CAMPUS (${cred.user.email || cleanEmail}).`,
        targetType: 'settings',
        priority: 'urgent',
        idempotencyKey: `signin_${cred.user.uid}_${hourBucket}`,
      });
    }
  };

  const handleSendVerificationEmail = async (targetUser: User): Promise<void> => {
    const envOrigin = import.meta.env.VITE_PUBLIC_APP_ORIGIN as string | undefined;
    const continueUrl = buildEmailVerifyContinueUrl(envOrigin);
    const prodOrigin = resolveProductionAppOrigin(envOrigin);
    const handlerUrl = buildEmailActionHandlerUrl(envOrigin);
    if (!continueUrl || !prodOrigin || !handlerUrl) {
      throw new Error(MISSING_PRODUCTION_ORIGIN_ERROR);
    }
    try {
      await sendEmailVerification(targetUser, {
        url: continueUrl,
        handleCodeInApp: false,
      });
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      if (
        formatted.code === 'auth/unauthorized-continue-uri' ||
        formatted.code === 'auth/invalid-continue-uri' ||
        formatted.code === 'auth/missing-continue-uri'
      ) {
        const host = new URL(prodOrigin).hostname;
        throw new Error(
          `Cannot send verification email because "${host}" is not authorized in Firebase Console → Authentication → Settings → Authorized domains. Add "${host}" and set the Email Verification template Action URL to ${handlerUrl}.`
        );
      }
      throw err;
    }
  };

  const handlePasswordReset = async (email: string): Promise<void> => {
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error('Enter a valid registered email address first.');
    }
    const envOrigin = import.meta.env.VITE_PUBLIC_APP_ORIGIN as string | undefined;
    const continueUrl = buildPasswordResetContinueUrl(envOrigin);
    const productionOrigin = resolveProductionAppOrigin(envOrigin);
    const handlerUrl = buildEmailActionHandlerUrl(envOrigin);
    if (!continueUrl || !productionOrigin || !handlerUrl) {
      throw new Error(MISSING_PRODUCTION_ORIGIN_ERROR);
    }
    try {
      // continueUrl is the return destination after reset; the clickable handler
      // URL (<VITE_PUBLIC_APP_ORIGIN>/auth/action) must be set in Firebase Console Templates.
      await sendPasswordResetEmail(auth, cleanEmail, {
        url: continueUrl,
        handleCodeInApp: false,
      });
      notify(`If an account exists for ${cleanEmail}, a password reset link has been sent.`);
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      if (
        formatted.code === 'auth/unauthorized-continue-uri' ||
        formatted.code === 'auth/invalid-continue-uri' ||
        formatted.code === 'auth/missing-continue-uri'
      ) {
        const host = new URL(productionOrigin).hostname;
        throw new Error(
          `Cannot send password reset email because "${host}" is not authorized in Firebase Console → Authentication → Settings → Authorized domains. Add "${host}" and set the Password Reset template Action URL to ${handlerUrl}.`
        );
      }
      throw err;
    }
  };

  const handleLinkEmailPassword = async (password: string, emailOverride?: string) => {
    const current = auth.currentUser;
    if (!current) throw new Error('Sign in first to link an email password.');
    const targetEmail = (emailOverride || current.email || '').trim();
    if (!targetEmail) throw new Error('No email address found for your account.');
    if (password.length < 6) throw new Error('Password must be at least 6 characters long.');
    const cred = EmailAuthProvider.credential(targetEmail, password);
    await linkWithCredential(current, cred);
    await current.reload().catch(() => {});
    notify('Email & Password login linked to your account.');
  };

  const handleSignOut = async () => {
    const sid = presenceSessionIdRef.current;
    await fetch('/api/presence/disconnect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: sid }),
    }).catch(() => {});
    if (user?.uid) {
      const token = getOrCreateClientDeviceToken();
      await fetch('/api/notifications/device-token', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, userId: user.uid }),
      }).catch(() => {});
    }
    await signOut(auth);
  };

  const handleCheckDuplicateIdentity = async (identityKey: string): Promise<boolean> => {
    try {
      const snap = await getDoc(doc(db, 'identityIndex', identityKey));
      if (!snap.exists()) return false;
      return snap.data().ownerId !== user?.uid;
    } catch {
      try {
        const res = await fetch('/api/student/check-duplicate-identity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identityKey, ownerId: user?.uid }),
        });
        const data = await res.json();
        return Boolean(data?.hasDuplicate);
      } catch {
        return false;
      }
    }
  };

  const handleSubmitVerification = async (
    sub: Omit<VerificationSubmission, 'id' | 'submittedAt'>
  ) => {
    if (!user) throw new Error('Sign in required.');

    let firestoreSucceeded = false;

    // 1. Attempt Firestore write first
    try {
      const indexRef = doc(db, 'identityIndex', sub.identityKey);
      const indexSnap = await getDoc(indexRef);
      if (!indexSnap.exists()) {
        await setDoc(indexRef, {
          ownerId: user.uid,
          universityId: sub.universityId,
          createdAt: serverTimestamp(),
        });
      } else if (indexSnap.data().ownerId !== user.uid) {
        throw new Error('That university matriculation ID is already claimed by another account.');
      }

      const userRef = doc(db, 'users', user.uid);
      const userSnap = await getDoc(userRef);
      if (!userSnap.exists()) {
        await setDoc(userRef, {
          ownerId: user.uid,
          fullName: sub.fullName,
          email: sub.email,
          universityId: sub.universityId,
          faculty: sub.faculty,
          department: sub.department,
          level: sub.level,
          ...(sub.studentCategory ? { studentCategory: sub.studentCategory } : {}),
          ...(typeof sub.admissionYear === 'number' ? { admissionYear: sub.admissionYear } : {}),
          matricNumber: sub.matricNumber,
          identityKey: sub.identityKey,
          verificationStatus: sub.status,
          role: 'student',
          bio: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(userRef, {
          fullName: sub.fullName,
          universityId: sub.universityId,
          faculty: sub.faculty,
          department: sub.department,
          level: sub.level,
          ...(sub.studentCategory ? { studentCategory: sub.studentCategory } : {}),
          ...(typeof sub.admissionYear === 'number' ? { admissionYear: sub.admissionYear } : {}),
          matricNumber: sub.matricNumber,
          identityKey: sub.identityKey,
          verificationStatus: sub.status,
          updatedAt: serverTimestamp(),
        });
      }

      const handle = (sub.email.split('@')[0] || 'student').replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 32);
      const uni = universities.find((u) => u.id === sub.universityId) || activeUniversity;
      const pubRef = doc(db, 'publicProfiles', user.uid);
      const pubSnap = await getDoc(pubRef).catch(() => null);
      const isExistingFounder = pubSnap?.exists()
        ? pubSnap.data().role === FOUNDER_OWNER_ROLE || pubSnap.data().isFounderOwner === true
        : isFounderOwnerAccount(profile);
      const publicVerificationPatch: Record<string, unknown> = {
        ownerId: user.uid,
        displayName: sub.fullName,
        handle: pubSnap?.exists() ? pubSnap.data().handle || handle : handle,
        universityId: sub.universityId,
        universityShortName: uni.shortName,
        faculty: sub.faculty,
        department: sub.department,
        level: sub.level,
        ...(sub.studentCategory ? { studentCategory: sub.studentCategory } : {}),
        ...(typeof sub.admissionYear === 'number' ? { admissionYear: sub.admissionYear } : {}),
        verificationStatus: sub.status,
        bio: pubSnap?.exists() ? (pubSnap.data().bio ?? profile?.bio ?? '') : (profile?.bio || ''),
        ...(isExistingFounder ? {} : { matricNumber: sub.matricNumber }),
        updatedAt: serverTimestamp(),
      };
      if (pubSnap?.exists()) {
        await updateDoc(pubRef, publicVerificationPatch);
      } else {
        await setDoc(pubRef, {
          ...publicVerificationPatch,
          role: 'student',
          isFounderOwner: false,
        });
      }

      await addDoc(collection(db, 'verificationRequests'), {
        ownerId: user.uid,
        fullName: sub.fullName,
        email: sub.email,
        universityId: sub.universityId,
        country: sub.country,
        faculty: sub.faculty,
        department: sub.department,
        level: sub.level,
        ...(sub.studentCategory ? { studentCategory: sub.studentCategory } : {}),
        ...(typeof sub.admissionYear === 'number' ? { admissionYear: sub.admissionYear } : {}),
        matricNumber: sub.matricNumber,
        identityKey: sub.identityKey,
        evidenceMethod: sub.evidenceMethod,
        ...(sub.institutionalEmail ? { institutionalEmail: sub.institutionalEmail } : {}),
        ...(sub.aiAdvisoryNote ? { aiAdvisoryNote: sub.aiAdvisoryNote.slice(0, 680) } : {}),
        status: sub.status,
        ...(sub.formatValidationStatus ? { formatValidationStatus: sub.formatValidationStatus } : {}),
        ...(sub.matchedRuleLabel ? { matchedRuleLabel: sub.matchedRuleLabel.slice(0, 175) } : {}),
        ...(sub.reviewNote ? { reviewNote: sub.reviewNote.slice(0, 380) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await addDoc(collection(db, 'notifications'), {
          recipientId: user.uid,
          title: 'Verification request received',
          body: `Status: ${sub.status.replace('_', ' ')}. Track updates here inside FACEPOI CAMPUS.`,
          channel: 'in_app',
          deliveryStatus: 'delivered',
          read: false,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Notification write is non-fatal
      }

      firestoreSucceeded = true;
    } catch (fsErr: any) {
      if (fsErr?.message?.includes('already claimed')) {
        throw fsErr;
      }
      console.warn('Firestore write note, falling back to server student store:', fsErr?.message);
    }

    // 2. Always persist to server store & run authoritative institutional record matching
    let finalStatus: VerificationStatus = sub.status;
    let finalReviewNote = sub.reviewNote;
    try {
      const idToken = await user.getIdToken().catch(() => null);
      const srvRes = await fetch('/api/student/verify-submit', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({
          ...sub,
          ownerId: user.uid,
          email: user.email || sub.email,
          avatarDataUrl: profile?.avatarDataUrl,
          age: profile?.age,
          birthYear: profile?.birthYear,
          birthDate: profile?.birthDate,
        }),
      });
      const srvData = await srvRes.json();
      if (!srvRes.ok) {
        if (srvRes.status === 409) {
          throw new Error('That university matriculation ID is already claimed by another account.');
        }
        if (!firestoreSucceeded) {
          throw new Error(srvData.error || 'Verification submission could not be processed.');
        }
      } else {
        if (srvData.status) finalStatus = srvData.status as VerificationStatus;
        if (srvData.reviewNote) finalReviewNote = String(srvData.reviewNote);
      }
    } catch (srvErr: any) {
      if (!firestoreSucceeded) {
        throw srvErr;
      }
    }

    // 3. Immediately update local profile state (preserving server-assigned FOUNDER_OWNER role)
    const handle = (sub.email.split('@')[0] || 'student').replace(/[^a-zA-Z0-9_.]/g, '').slice(0, 32);
    const keepFounder = isFounderOwnerAccount(profile);
    setProfile({
      ownerId: user.uid,
      fullName: sub.fullName,
      handle,
      email: sub.email,
      universityId: sub.universityId,
      faculty: sub.faculty,
      department: sub.department,
      level: sub.level,
      studentCategory: sub.studentCategory,
      admissionYear: sub.admissionYear,
      matricNumber: sub.matricNumber,
      identityKey: sub.identityKey,
      verificationStatus: finalStatus,
      role: keepFounder ? FOUNDER_OWNER_ROLE : (profile?.role || 'student'),
      isFounderOwner: keepFounder,
      founderBadgeLabel: keepFounder ? 'FOUNDER & OWNER' : undefined,
      platformPosition: keepFounder ? profile?.platformPosition || 'Founder, Owner and Developer' : undefined,
      platformName: keepFounder ? profile?.platformName || 'FACEPOI CAMPUS' : undefined,
      bio: profile?.bio || '',
      avatarDataUrl: profile?.avatarDataUrl,
      age: profile?.age,
      birthYear: profile?.birthYear,
      birthDate: profile?.birthDate,
      joinedDate: profile?.joinedDate || new Date().toISOString(),
    });

    // 4. Update publicProfiles directory state (never exposing founder matricNumber)
    setPublicProfiles((prev) => {
      const filtered = prev.filter((p) => p.ownerId !== user.uid);
      const newCard: PublicProfileCard = {
        ownerId: user.uid,
        displayName: sub.fullName,
        handle,
        universityId: sub.universityId,
        faculty: sub.faculty,
        department: sub.department,
        level: sub.level,
        studentCategory: sub.studentCategory,
        admissionYear: sub.admissionYear,
        ...(keepFounder ? {} : { matricNumber: sub.matricNumber }),
        verificationStatus: finalStatus,
        role: keepFounder ? FOUNDER_OWNER_ROLE : (profile?.role || 'student'),
        isFounderOwner: keepFounder,
        ...(keepFounder ? { founderBadgeLabel: 'FOUNDER & OWNER' as const } : {}),
        platformPosition: keepFounder ? profile?.platformPosition || 'Founder, Owner and Developer' : undefined,
        platformName: keepFounder ? profile?.platformName || 'FACEPOI CAMPUS' : undefined,
        avatarDataUrl: profile?.avatarDataUrl,
        age: profile?.age,
        birthYear: profile?.birthYear,
        birthDate: profile?.birthDate,
      };
      return [newCard, ...filtered];
    });

    notify(
      finalStatus === 'verified'
        ? 'Student identity confirmed automatically against authorized records!'
        : 'Matriculation format validated. Queued for authorized review.'
    );
    return { status: finalStatus, reviewNote: finalReviewNote };
  };

  // Admin audit logger (immutable append-only trail in /auditLogs)
  const logAdminAudit = async (entry: {
    action: string;
    entityType: AdminAuditLogRecord['entityType'];
    entityId: string;
    universityId: string;
    summary: string;
    beforeSummary?: string;
    afterSummary?: string;
  }) => {
    if (!isAdmin || !user?.uid || !user?.email) return;
    try {
      await addDoc(collection(db, 'auditLogs'), {
        actorUid: user.uid,
        actorEmail: user.email,
        action: entry.action.slice(0, 80),
        entityType: entry.entityType,
        entityId: entry.entityId.slice(0, 160),
        universityId: entry.universityId.slice(0, 64),
        summary: entry.summary.slice(0, 400),
        ...(entry.beforeSummary ? { beforeSummary: entry.beforeSummary.slice(0, 300) } : {}),
        ...(entry.afterSummary ? { afterSummary: entry.afterSummary.slice(0, 300) } : {}),
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking audit logging fallback if network drops
    }
  };

  // Central University Directory & Matriculation Rule Handlers (Admin only, enforced by firestore.rules)
  const serializeDepartmentRule = (rule: DepartmentRuleRecord) => ({
    id: rule.id.slice(0, 140),
    universityId: rule.universityId.slice(0, 64),
    facultyName: rule.facultyName.trim().slice(0, 140),
    facultyPrefix: rule.facultyPrefix.trim().toUpperCase().slice(0, 24),
    departmentName: rule.departmentName.trim().slice(0, 140),
    deptCode: rule.deptCode.trim().toUpperCase().slice(0, 24),
    codeStatus: rule.codeStatus,
    ...(typeof rule.hasIndependentCode === 'boolean'
      ? { hasIndependentCode: rule.hasIndependentCode }
      : {}),
    ...(rule.applicableYears ? { applicableYears: rule.applicableYears.trim().slice(0, 80) } : {}),
    ...(rule.pattern ? { pattern: rule.pattern.trim().slice(0, 220) } : {}),
    ...(rule.example ? { example: rule.example.trim().slice(0, 80) } : {}),
    ...(rule.historicalPatterns && rule.historicalPatterns.length > 0
      ? { historicalPatterns: rule.historicalPatterns.slice(0, 12) }
      : {}),
    yearFormats: rule.yearFormats,
    serialDigits: Math.max(0, Math.min(12, Math.trunc(Number(rule.serialDigits) || 0))),
    ...(rule.sourceNote ? { sourceNote: rule.sourceNote.trim().slice(0, 400) } : {}),
    ...(rule.verificationSourceUrl
      ? { verificationSourceUrl: rule.verificationSourceUrl.trim().slice(0, 300) }
      : {}),
    ...(rule.verifiedAt ? { verifiedAt: rule.verifiedAt.trim().slice(0, 40) } : {}),
    ...(rule.verifiedBy ? { verifiedBy: rule.verifiedBy.trim().slice(0, 160) } : {}),
    active: rule.active !== false,
    updatedAt: serverTimestamp(),
  });

  const handleSaveDepartmentRule = async (rule: DepartmentRuleRecord) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    await setDoc(
      doc(db, 'universities', rule.universityId, 'departments', rule.id),
      serializeDepartmentRule(rule)
    );
    await logAdminAudit({
      action: rule.codeStatus === 'confirmed' ? 'save_confirmed_rule' : 'save_department_rule',
      entityType: 'department_rule',
      entityId: rule.id,
      universityId: rule.universityId,
      summary: `Saved ${rule.facultyName} → ${rule.departmentName} (${rule.codeStatus}, ${rule.active === false ? 'inactive' : 'active'}).`,
      afterSummary: `${rule.facultyPrefix || '-'}/${rule.deptCode || '-'} · ${rule.codeStatus}`,
    });
    notify(`Saved ${rule.facultyName} → ${rule.departmentName}.`);
  };

  const handleToggleDepartmentActive = async (rule: DepartmentRuleRecord, nextActive: boolean) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    const updated: DepartmentRuleRecord = { ...rule, active: nextActive };
    await setDoc(
      doc(db, 'universities', rule.universityId, 'departments', rule.id),
      serializeDepartmentRule(updated)
    );
    await logAdminAudit({
      action: nextActive ? 'reactivate_department' : 'deactivate_department',
      entityType: 'department_rule',
      entityId: rule.id,
      universityId: rule.universityId,
      summary: `${nextActive ? 'Reactivated' : 'Deactivated'} ${rule.facultyName} → ${rule.departmentName}.`,
    });
    notify(`${nextActive ? 'Reactivated' : 'Deactivated'} ${rule.departmentName}.`);
  };

  const handleVerifyDepartmentRule = async (rule: DepartmentRuleRecord, sourceUrl?: string) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    if (!rule.facultyPrefix.trim() || !rule.deptCode.trim() || !rule.pattern) {
      throw new Error('Cannot verify without a faculty prefix, department code, and validated rule pattern.');
    }
    const today = new Date().toISOString().slice(0, 10);
    const updated: DepartmentRuleRecord = {
      ...rule,
      codeStatus: 'confirmed',
      verifiedAt: today,
      verifiedBy: user?.email || 'admin',
      verificationSourceUrl: sourceUrl?.trim() || rule.verificationSourceUrl,
    };
    await setDoc(
      doc(db, 'universities', rule.universityId, 'departments', rule.id),
      serializeDepartmentRule(updated)
    );
    await logAdminAudit({
      action: 'verify_department_code',
      entityType: 'department_rule',
      entityId: rule.id,
      universityId: rule.universityId,
      summary: `Officially verified ${rule.facultyName} → ${rule.departmentName} (${rule.facultyPrefix}/${rule.deptCode}).`,
      beforeSummary: `status=${rule.codeStatus}`,
      afterSummary: `status=confirmed, verifiedAt=${today}`,
    });
    notify(`Verified official code ${rule.facultyPrefix}/${rule.deptCode} for ${rule.departmentName}.`);
  };

  const handleSaveFacultyRecord = async (faculty: FacultyDirectoryRecord) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    await setDoc(doc(db, 'universities', faculty.universityId, 'faculties', faculty.id), {
      id: faculty.id.slice(0, 140),
      universityId: faculty.universityId.slice(0, 64),
      name: faculty.name.trim().slice(0, 140),
      officialPrefix: faculty.officialPrefix.trim().toUpperCase().slice(0, 24),
      prefixStatus: faculty.prefixStatus,
      ...(faculty.sourceNote ? { sourceNote: faculty.sourceNote.trim().slice(0, 400) } : {}),
      ...(faculty.verificationSourceUrl
        ? { verificationSourceUrl: faculty.verificationSourceUrl.trim().slice(0, 300) }
        : {}),
      ...(faculty.verifiedAt ? { verifiedAt: faculty.verifiedAt.trim().slice(0, 40) } : {}),
      ...(faculty.verifiedBy ? { verifiedBy: faculty.verifiedBy.trim().slice(0, 160) } : {}),
      active: faculty.active !== false,
      updatedAt: serverTimestamp(),
    });
    await logAdminAudit({
      action: 'save_faculty',
      entityType: 'faculty',
      entityId: faculty.id,
      universityId: faculty.universityId,
      summary: `Updated faculty ${faculty.name} (prefix: ${faculty.officialPrefix || 'unconfirmed'}, ${faculty.prefixStatus}).`,
    });
    notify(`Saved faculty ${faculty.name}.`);
  };

  const handleDeleteDepartmentRule = async (uniId: string, deptId: string) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    await deleteDoc(doc(db, 'universities', uniId, 'departments', deptId));
    await logAdminAudit({
      action: 'delete_department_rule',
      entityType: 'department_rule',
      entityId: deptId,
      universityId: uniId,
      summary: `Deleted department rule ${deptId} from ${uniId}.`,
    });
    notify('Removed department rule from directory.');
  };

  const handleBulkImportRules = async (rules: DepartmentRuleRecord[]): Promise<number> => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    if (rules.length === 0) return 0;
    let written = 0;
    const CHUNK_SIZE = 400;
    for (let i = 0; i < rules.length; i += CHUNK_SIZE) {
      const slice = rules.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const rule of slice) {
        const ref = doc(db, 'universities', rule.universityId, 'departments', rule.id);
        batch.set(ref, serializeDepartmentRule(rule));
      }
      await batch.commit();
      written += slice.length;
    }
    await logAdminAudit({
      action: 'bulk_import_rules',
      entityType: 'directory_import',
      entityId: rules[0].universityId,
      universityId: rules[0].universityId,
      summary: `Bulk imported ${written} department record(s) into ${rules[0].universityId}.`,
    });
    notify(`Imported ${written} department rule${written === 1 ? '' : 's'} into Firestore.`);
    return written;
  };

  const handleSeedAauBaseline = async (): Promise<number> => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    const facBatch = writeBatch(db);
    for (const fac of INITIAL_AAU_FACULTIES) {
      facBatch.set(doc(db, 'universities', fac.universityId, 'faculties', fac.id), {
        id: fac.id,
        universityId: fac.universityId,
        name: fac.name,
        officialPrefix: fac.officialPrefix,
        prefixStatus: fac.prefixStatus,
        ...(fac.sourceNote ? { sourceNote: fac.sourceNote.slice(0, 400) } : {}),
        ...(fac.verificationSourceUrl ? { verificationSourceUrl: fac.verificationSourceUrl } : {}),
        ...(fac.verifiedAt ? { verifiedAt: fac.verifiedAt } : {}),
        ...(fac.verifiedBy ? { verifiedBy: fac.verifiedBy } : {}),
        active: fac.active,
        updatedAt: serverTimestamp(),
      });
    }
    await facBatch.commit();
    const count = await handleBulkImportRules(INITIAL_AAU_DEPARTMENT_RULES);
    return count;
  };

  const handleUpdateUniversity = async (u: UniversityRecord) => {
    if (!isAdmin) throw new Error('Administrator authorization required.');
    await setDoc(doc(db, 'universities', u.id), {
      id: u.id,
      name: u.name.trim().slice(0, 160),
      shortName: u.shortName.trim().toUpperCase().slice(0, 24),
      country: u.country.trim().slice(0, 80),
      region: (u.region || '').trim().slice(0, 80),
      city: (u.city || '').trim().slice(0, 80),
      domain: (u.domain || '').trim().slice(0, 120),
      matricPattern: u.matricPattern.trim().slice(0, 200),
      matricExample: u.matricExample.trim().slice(0, 60),
      verificationMode: u.verificationMode,
      partnershipStatus: u.partnershipStatus,
      active: u.active !== false,
      faculties: (u.faculties || []).slice(0, 60),
      ...(u.sourceNote ? { sourceNote: u.sourceNote.trim().slice(0, 300) } : {}),
      updatedAt: serverTimestamp(),
    });
    await logAdminAudit({
      action: 'update_university',
      entityType: 'university',
      entityId: u.id,
      universityId: u.id,
      summary: `Updated ${u.shortName} university validation defaults (${u.verificationMode}).`,
    });
    notify(`Updated ${u.shortName} directory settings.`);
  };

  // Post CRUD & Polls & Drafts (Dual-layer Firestore + /api/social/*)
  const handleCreatePost = async (payload: CreatePostSubmitPayload) => {
    if (!user) throw new Error('Sign in to post.');
    const hashtags = Array.from(
      new Set([...(payload.tags || []), ...(payload.body.match(/#[a-zA-Z0-9_]+/g) || [])])
    ).slice(0, 12);
    const authorAvatar = profile?.avatarUrl || profile?.avatarDataUrl;
    const nowIso = new Date().toISOString();
    let generatedId = `post_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const baseDoc = {
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || user.email?.split('@')[0] || 'Student',
      authorHandle: profile?.handle || user.email?.split('@')[0] || 'student',
      ...(authorAvatar ? { authorAvatar } : {}),
      authorFaculty: profile?.faculty || activeUniversity.shortName,
      authorVerified: profile?.verificationStatus === 'verified',
      universityId: payload.universityId || activeUniversity.id,
      ...(payload.department ? { department: payload.department } : {}),
      category: payload.category,
      body: payload.body,
      hashtags,
      tags: payload.tags || [],
      mentions: payload.mentions || [],
      ...(payload.feeling ? { feeling: payload.feeling } : {}),
      ...(payload.activity ? { activity: payload.activity } : {}),
      ...(payload.location ? { location: payload.location } : {}),
      ...(payload.gifUrl ? { gifUrl: payload.gifUrl } : {}),
      ...(payload.poll ? { poll: payload.poll } : {}),
      ...(payload.mediaItems?.length ? { mediaItems: payload.mediaItems } : {}),
      ...(payload.mediaDataUrl ? { mediaDataUrl: payload.mediaDataUrl, mediaType: payload.mediaType || 'image' } : {}),
      ...(payload.mediaChecksum ? { mediaChecksum: payload.mediaChecksum } : {}),
      isOfficial: isAdmin && payload.category === 'announcement',
      visibility: payload.visibility || 'public',
      likedBy: [] as string[],
      repostedBy: [] as string[],
      bookmarkedBy: [] as string[],
      likesCount: 0,
      commentsCount: 0,
      repostsCount: 0,
    };

    let postRefId: string;
    try {
      const postRef = await addDoc(collection(db, 'posts'), {
        ...baseDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      postRefId = postRef.id;
    } catch (firestoreErr) {
      // Optional server fallback only if API backend is reachable
      const fallbackPost: CampusPost = { id: generatedId, ...baseDoc, createdAt: nowIso };
      const srvRes = await fetch('/api/social/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fallbackPost),
      }).catch(() => null);
      if (!srvRes?.ok) {
        throw new Error(formatSaveErrorMessage(firestoreErr, 'Could not publish post permanently.'));
      }
      postRefId = generatedId;
    }
    generatedId = postRefId;

    const savedPost: CampusPost = {
      id: generatedId,
      ...baseDoc,
      createdAt: nowIso,
    };
    setPosts((prev) => [savedPost, ...prev.filter((p) => p.id !== savedPost.id)]);

    void fetch('/api/social/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(savedPost),
    }).catch(() => {});

    // Notify any @mentioned users in the post body
    const mentionedHandles = Array.from(
      new Set([
        ...(payload.mentions || []).map((m) => m.replace(/^@/, '').toLowerCase()),
        ...(payload.body.match(/@([a-zA-Z0-9_.]+)/g) || []).map((m) => m.slice(1).toLowerCase()),
      ])
    );
    for (const h of mentionedHandles.slice(0, 6)) {
      const target = publicProfiles.find((p) => p.handle.toLowerCase() === h && p.ownerId !== user.uid);
      if (target) {
        void dispatchServerNotification({
          recipientId: target.ownerId,
          eventType: 'mention',
          title: 'Mentioned you in a post',
          body: payload.body.slice(0, 140),
          senderId: user.uid,
          senderName: profile?.fullName || user.displayName || 'Student',
          senderAvatar: authorAvatar,
          targetType: 'post',
          targetId: generatedId,
          targetUniversityId: savedPost.universityId,
          idempotencyKey: `mention_${generatedId}_${target.ownerId}`,
        });
      }
    }

    setEditingPost(null);
    setCreatePostPresetCategory(undefined);
    navigateTo('home');
    notify('Post published live.');
  };

  const handleUpdatePost = async (postId: string, payload: CreatePostSubmitPayload) => {
    if (!user) throw new Error('Sign in required.');
    const hashtags = Array.from(
      new Set([...(payload.tags || []), ...(payload.body.match(/#[a-zA-Z0-9_]+/g) || [])])
    ).slice(0, 12);
    const patch: Partial<CampusPost> = {
      body: payload.body,
      category: payload.category,
      visibility: payload.visibility,
      universityId: payload.universityId,
      department: payload.department,
      location: payload.location,
      feeling: payload.feeling,
      activity: payload.activity,
      gifUrl: payload.gifUrl,
      poll: payload.poll,
      hashtags,
      tags: payload.tags,
      mentions: payload.mentions,
      mediaItems: payload.mediaItems,
      mediaDataUrl: payload.mediaDataUrl,
      mediaType: payload.mediaType,
      mediaChecksum: payload.mediaChecksum,
      isEdited: true,
      editedAt: new Date().toISOString(),
    };

    try {
      await setDoc(doc(db, 'posts', postId), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
    } catch (firestoreErr) {
      const srvRes = await fetch(`/api/social/posts/${encodeURIComponent(postId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, isAdmin, ...patch }),
      }).catch(() => null);
      if (!srvRes?.ok) {
        throw new Error(formatSaveErrorMessage(firestoreErr, 'Could not update post permanently.'));
      }
    }

    void fetch(`/api/social/posts/${encodeURIComponent(postId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, isAdmin, ...patch }),
    }).catch(() => {});

    setPosts((prev) => prev.map((p) => (p.id === postId ? { ...p, ...patch } : p)));
    setEditingPost(null);
    navigateTo('home');
    notify('Post updated.');
  };

  const handleDeletePost = async (postId: string) => {
    if (!user) return;
    const prevPosts = [...posts];
    setPosts((prev) => prev.filter((p) => p.id !== postId));
    let deleted = false;
    try {
      await deleteDoc(doc(db, 'posts', postId));
      deleted = true;
    } catch {
      // fallback
    }
    const res = await fetch(
      `/api/social/posts/${encodeURIComponent(postId)}?uid=${encodeURIComponent(user.uid)}&isAdmin=${isAdmin}`,
      { method: 'DELETE' }
    ).catch(() => null);
    if (res?.ok) deleted = true;

    if (!deleted) {
      setPosts(prevPosts);
      notify('Could not delete post. Please check permissions.');
      return;
    }
    notify('Post deleted.');
  };

  const handleVotePoll = async (post: CampusPost, optionId: string) => {
    if (!user || !post.poll) return;
    const nextPoll = voteOnPoll(post.poll, optionId, user.uid);
    setPosts((prev) => prev.map((p) => (p.id === post.id ? { ...p, poll: nextPoll } : p)));
    try {
      await updateDoc(doc(db, 'posts', post.id), { poll: nextPoll, updatedAt: serverTimestamp() });
    } catch {
      // fallback
    }
    await fetch(`/api/social/posts/${encodeURIComponent(post.id)}/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, optionId }),
    }).catch(() => {});
  };

  const handleSaveDraft = async (draft: Omit<PostDraft, 'updatedAt'>) => {
    if (!user) return;
    const fullDraft: PostDraft = { ...draft, updatedAt: new Date().toISOString() };
    setPostDrafts((prev) => [fullDraft, ...prev.filter((d) => d.id !== fullDraft.id)]);
    await fetch('/api/social/drafts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(fullDraft),
    }).catch(() => {});
    try {
      await setDoc(doc(db, 'postDrafts', fullDraft.id), { ...fullDraft, updatedAt: serverTimestamp() });
    } catch {
      // server fallback suffices
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    if (!user) return;
    setPostDrafts((prev) => prev.filter((d) => d.id !== draftId));
    await fetch(`/api/social/drafts/${encodeURIComponent(draftId)}?uid=${encodeURIComponent(user.uid)}`, {
      method: 'DELETE',
    }).catch(() => {});
    try {
      await deleteDoc(doc(db, 'postDrafts', draftId));
    } catch {
      // ignore
    }
  };

  const handleToggleLike = async (post: CampusPost) => {
    if (!user) return;
    const liked = post.likedBy.includes(user.uid);
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              likedBy: liked ? p.likedBy.filter((i) => i !== user.uid) : [...p.likedBy, user.uid],
              likesCount: Math.max(0, p.likesCount + (liked ? -1 : 1)),
            }
          : p
      )
    );
    try {
      await updateDoc(doc(db, 'posts', post.id), {
        likedBy: liked ? arrayRemove(user.uid) : arrayUnion(user.uid),
        likesCount: increment(liked ? -1 : 1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const srv = await fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, action: 'like' }),
      }).catch(() => null);
      if (!srv?.ok) {
        setPosts(prevPosts);
        notify(formatSaveErrorMessage(err, 'Could not save like.'));
        return;
      }
    }
    void fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, action: 'like' }),
    }).catch(() => {});
    if (!liked && post.authorId !== user.uid) {
      void dispatchServerNotification({
        recipientId: post.authorId,
        eventType: 'post_like',
        title: 'Liked your campus post',
        body: post.body.slice(0, 100),
        senderId: user.uid,
        senderName: profile?.fullName || user.displayName || 'Student',
        senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
        targetType: 'post',
        targetId: post.id,
        targetUniversityId: post.universityId,
        idempotencyKey: `like_${post.id}_${user.uid}`,
      });
    }
  };

  const handleToggleRepost = async (post: CampusPost) => {
    if (!user) return;
    const reposted = post.repostedBy.includes(user.uid);
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              repostedBy: reposted ? p.repostedBy.filter((i) => i !== user.uid) : [...p.repostedBy, user.uid],
              repostsCount: Math.max(0, p.repostsCount + (reposted ? -1 : 1)),
            }
          : p
      )
    );
    try {
      await updateDoc(doc(db, 'posts', post.id), {
        repostedBy: reposted ? arrayRemove(user.uid) : arrayUnion(user.uid),
        repostsCount: increment(reposted ? -1 : 1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const srv = await fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, action: 'repost' }),
      }).catch(() => null);
      if (!srv?.ok) {
        setPosts(prevPosts);
        notify(formatSaveErrorMessage(err, 'Could not save share.'));
        return;
      }
    }
    void fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, action: 'repost' }),
    }).catch(() => {});
    if (!reposted && post.authorId !== user.uid) {
      void dispatchServerNotification({
        recipientId: post.authorId,
        eventType: 'post_share',
        title: 'Shared your campus post',
        body: post.body.slice(0, 100),
        senderId: user.uid,
        senderName: profile?.fullName || user.displayName || 'Student',
        senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
        targetType: 'post',
        targetId: post.id,
        targetUniversityId: post.universityId,
        idempotencyKey: `repost_${post.id}_${user.uid}`,
      });
    }
  };

  const handleToggleBookmark = async (post: CampusPost) => {
    if (!user) return;
    const saved = post.bookmarkedBy.includes(user.uid);
    const prevPosts = posts;
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? {
              ...p,
              bookmarkedBy: saved
                ? p.bookmarkedBy.filter((i) => i !== user.uid)
                : [...p.bookmarkedBy, user.uid],
            }
          : p
      )
    );
    try {
      await updateDoc(doc(db, 'posts', post.id), {
        bookmarkedBy: saved ? arrayRemove(user.uid) : arrayUnion(user.uid),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      const srv = await fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, action: 'bookmark' }),
      }).catch(() => null);
      if (!srv?.ok) {
        setPosts(prevPosts);
        notify(formatSaveErrorMessage(err, 'Could not update bookmark.'));
        return;
      }
    }
    void fetch(`/api/social/posts/${encodeURIComponent(post.id)}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, action: 'bookmark' }),
    }).catch(() => {});
    notify(saved ? 'Removed from bookmarks.' : 'Saved to bookmarks.');
  };

  const handleAddComment = async (post: CampusPost, body: string) => {
    if (!user) return;
    const avatar = profile?.avatarUrl || profile?.avatarDataUrl;
    let commentId = `cmt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    try {
      const cRef = await addDoc(collection(db, 'posts', post.id, 'comments'), {
        authorId: user.uid,
        authorName: profile?.fullName || user.displayName || 'Student',
        authorHandle: profile?.handle || 'student',
        ...(avatar ? { authorAvatar: avatar } : {}),
        universityShortName: activeUniversity.shortName,
        body,
        verified: profile?.verificationStatus === 'verified',
        createdAt: serverTimestamp(),
      });
      commentId = cRef.id;
      await updateDoc(doc(db, 'posts', post.id), {
        commentsCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // fallback via server social store
    }

    const commentObj: PostComment = {
      id: commentId,
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || 'Student',
      authorHandle: profile?.handle || 'student',
      authorAvatar: avatar,
      universityShortName: activeUniversity.shortName,
      body,
      verified: profile?.verificationStatus === 'verified',
      createdAt: new Date().toISOString(),
    };
    setCommentsByPost((prev) => ({
      ...prev,
      [post.id]: [...(prev[post.id] || []), commentObj],
    }));
    setPosts((prev) =>
      prev.map((p) => (p.id === post.id ? { ...p, commentsCount: p.commentsCount + 1 } : p))
    );
    await fetch(`/api/social/posts/${encodeURIComponent(post.id)}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(commentObj),
    }).catch(() => {});

    if (post.authorId !== user.uid) {
      void dispatchServerNotification({
        recipientId: post.authorId,
        eventType: 'post_comment',
        title: 'Commented on your post',
        body: body.slice(0, 140),
        senderId: user.uid,
        senderName: profile?.fullName || user.displayName || 'Student',
        senderAvatar: avatar,
        targetType: 'post',
        targetId: post.id,
        targetUniversityId: post.universityId,
        idempotencyKey: `comment_${commentId}`,
      });
    }

    const mentionedHandles = Array.from(
      new Set((body.match(/@([a-zA-Z0-9_.]+)/g) || []).map((m) => m.slice(1).toLowerCase()))
    );
    for (const h of mentionedHandles.slice(0, 5)) {
      const target = publicProfiles.find(
        (p) => p.handle.toLowerCase() === h && p.ownerId !== user.uid && p.ownerId !== post.authorId
      );
      if (target) {
        void dispatchServerNotification({
          recipientId: target.ownerId,
          eventType: 'mention',
          title: 'Mentioned you in a comment',
          body: body.slice(0, 140),
          senderId: user.uid,
          senderName: profile?.fullName || user.displayName || 'Student',
          senderAvatar: avatar,
          targetType: 'post',
          targetId: post.id,
          targetUniversityId: post.universityId,
          idempotencyKey: `cmention_${commentId}_${target.ownerId}`,
        });
      }
    }
  };

  const handleToggleFollowAuthor = async (targetUserId: string, targetName: string) => {
    if (!user || targetUserId === user.uid) return;
    const followId = `${user.uid}_${targetUserId}`;
    const alreadyFollowing = followedUserIds.includes(targetUserId);
    try {
      if (alreadyFollowing) {
        await deleteDoc(doc(db, 'follows', followId));
        setFollowedUserIds((prev) => prev.filter((id) => id !== targetUserId));
        notify(`Unfollowed ${targetName}.`);
      } else {
        await setDoc(doc(db, 'follows', followId), {
          followerId: user.uid,
          targetUserId,
          createdAt: serverTimestamp(),
        });
        setFollowedUserIds((prev) => (prev.includes(targetUserId) ? prev : [...prev, targetUserId]));
        notify(`Following ${targetName}.`);
        void dispatchServerNotification({
          recipientId: targetUserId,
          eventType: 'new_follower',
          title: 'Started following you',
          body: `${profile?.fullName || user.displayName || 'A student'} is now following your campus updates.`,
          senderId: user.uid,
          senderName: profile?.fullName || user.displayName || 'Student',
          senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
          targetType: 'profile',
          targetId: user.uid,
          targetUniversityId: activeUniversity.id,
          idempotencyKey: `follow_${user.uid}_${targetUserId}`,
        });
      }
    } catch {
      if (alreadyFollowing) {
        setFollowedUserIds((prev) => prev.filter((id) => id !== targetUserId));
      } else {
        setFollowedUserIds((prev) => [...prev, targetUserId]);
        void dispatchServerNotification({
          recipientId: targetUserId,
          eventType: 'new_follower',
          title: 'Started following you',
          body: `${profile?.fullName || user.displayName || 'A student'} is now following your campus updates.`,
          senderId: user.uid,
          senderName: profile?.fullName || user.displayName || 'Student',
          senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
          targetType: 'profile',
          targetId: user.uid,
          targetUniversityId: activeUniversity.id,
          idempotencyKey: `follow_${user.uid}_${targetUserId}`,
        });
      }
    }
  };

  // Stories CRUD (Dual-layer Firestore + /api/social/stories)
  const handleCreateStory = async (payload: CreateStoryPayload) => {
    if (!user) throw new Error('Sign in required.');
    const nowMs = Date.now();
    const expiresDate = new Date(nowMs + 24 * 60 * 60 * 1000);
    const expiresTs = Timestamp.fromDate(expiresDate);
    const authorAvatar = profile?.avatarUrl || profile?.avatarDataUrl;
    let storyId = `story_${nowMs}_${Math.random().toString(36).slice(2, 6)}`;

    const docPayload = {
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || 'Student',
      authorHandle: profile?.handle || 'student',
      ...(authorAvatar ? { authorAvatar } : {}),
      universityId: activeUniversity.id,
      caption: payload.caption,
      ...(payload.mediaDataUrl ? { mediaDataUrl: payload.mediaDataUrl } : {}),
      ...(payload.mediaUrl ? { mediaUrl: payload.mediaUrl } : {}),
      mediaType: payload.mediaType,
      accentTheme: payload.accentTheme,
      visibility: payload.visibility,
      viewerIds: [] as string[],
      viewsCount: 0,
      reactions: {},
      repliesCount: 0,
    };

    try {
      const ref = await addDoc(collection(db, 'stories'), {
        ...docPayload,
        createdAt: serverTimestamp(),
        expiresAt: expiresTs,
      });
      storyId = ref.id;
    } catch (firestoreErr) {
      const fallbackStory: CampusStory = {
        id: storyId,
        ...docPayload,
        createdAt: new Date(nowMs).toISOString(),
        expiresAt: expiresDate.toISOString(),
      };
      const srv = await fetch('/api/social/stories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fallbackStory),
      }).catch(() => null);
      if (!srv?.ok) {
        throw new Error(formatSaveErrorMessage(firestoreErr, 'Could not publish story permanently.'));
      }
    }

    const newStory: CampusStory = {
      id: storyId,
      ...docPayload,
      createdAt: new Date(nowMs).toISOString(),
      expiresAt: expiresDate.toISOString(),
    };
    setStories((prev) => [newStory, ...prev.filter((s) => s.id !== newStory.id)]);

    void fetch('/api/social/stories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newStory),
    }).catch(() => {});

    notify('Campus story published (24h).');
  };

  const handleViewStory = useCallback(
    (storyId: string) => {
      if (!user) return;
      setStories((prev) =>
        prev.map((s) => {
          if (s.id !== storyId) return s;
          const set = new Set(s.viewerIds || []);
          set.add(user.uid);
          return { ...s, viewerIds: Array.from(set), viewsCount: set.size };
        })
      );
      fetch(`/api/social/stories/${encodeURIComponent(storyId)}/view`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ viewerId: user.uid }),
      }).catch(() => {});
    },
    [user]
  );

  const handleReactStory = async (story: CampusStory, emoji: string) => {
    if (!user) return;
    const nextReactions = toggleEmojiReaction(story.reactions, emoji, user.uid);
    setStories((prev) =>
      prev.map((s) => (s.id === story.id ? { ...s, reactions: nextReactions } : s))
    );
    await fetch(`/api/social/stories/${encodeURIComponent(story.id)}/react`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, emoji }),
    }).catch(() => {});
    if (story.authorId !== user.uid) {
      void dispatchServerNotification({
        recipientId: story.authorId,
        eventType: 'story_reaction',
        title: `Reacted ${emoji} to your campus story`,
        body: story.caption.slice(0, 100),
        senderId: user.uid,
        senderName: profile?.fullName || user.displayName || 'Student',
        senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
        targetType: 'profile',
        targetId: story.authorId,
        targetUniversityId: story.universityId,
        idempotencyKey: `storyreact_${story.id}_${user.uid}_${emoji}`,
      });
    }
  };

  const handleReplyStory = async (story: CampusStory, replyText: string) => {
    if (!user) return;
    await fetch(`/api/social/stories/${encodeURIComponent(story.id)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid }),
    }).catch(() => {});

    const authorCard = publicProfiles.find((p) => p.ownerId === story.authorId) || {
      ownerId: story.authorId,
      displayName: story.authorName,
      handle: story.authorHandle || 'student',
      universityId: story.universityId,
      verificationStatus: 'unverified',
    };
    const tid = await handleStartDirectChat(authorCard);
    await handleSendMessage(tid, `Replied to your story: "${replyText}"`);
    notify(`Reply sent to ${story.authorName}.`);
  };

  const handleDeleteStory = async (storyId: string) => {
    if (!user) return;
    const prevStories = [...stories];
    setStories((prev) => prev.filter((s) => s.id !== storyId));
    let deleted = false;
    try {
      await deleteDoc(doc(db, 'stories', storyId));
      deleted = true;
    } catch {
      // ignore
    }
    const res = await fetch(
      `/api/social/stories/${encodeURIComponent(storyId)}?uid=${encodeURIComponent(user.uid)}&isAdmin=${isAdmin}`,
      { method: 'DELETE' }
    ).catch(() => null);
    if (res?.ok) deleted = true;

    if (!deleted) {
      setStories(prevStories);
      notify('Could not remove story. Please check permissions.');
      return;
    }
    notify('Story removed.');
  };

  // Academic Resource CRUD
  const handleCreateResource = async (
    payload: Omit<AcademicResource, 'id' | 'contributorId' | 'contributorName' | 'verified' | 'downloads' | 'createdAt'>
  ) => {
    if (!user) return;
    await addDoc(collection(db, 'academicResources'), {
      contributorId: user.uid,
      contributorName: profile?.fullName || user.displayName || 'Student',
      universityId: payload.universityId,
      faculty: payload.faculty,
      department: payload.department,
      courseCode: payload.courseCode,
      title: payload.title,
      ...(payload.description ? { description: payload.description } : {}),
      resourceType: payload.resourceType,
      level: payload.level,
      ...(payload.resourceUrl ? { resourceUrl: payload.resourceUrl } : {}),
      ...(payload.fileName ? { fileName: payload.fileName } : {}),
      ...(typeof payload.fileSizeBytes === 'number' ? { fileSizeBytes: payload.fileSizeBytes } : {}),
      ...(payload.fileChecksum ? { fileChecksum: payload.fileChecksum } : {}),
      verified: false,
      downloads: 0,
      createdAt: serverTimestamp(),
    });
    notify('Academic resource saved to Firestore.');
  };

  // Marketplace CRUD
  const handleCreateListing = async (
    payload: Omit<MarketplaceListing, 'id' | 'sellerId' | 'sellerName' | 'sellerVerified' | 'status' | 'verifiedListing' | 'createdAt'>
  ) => {
    if (!user) return;
    await addDoc(collection(db, 'marketplace'), {
      sellerId: user.uid,
      sellerName: profile?.fullName || user.displayName || 'Student',
      sellerVerified: profile?.verificationStatus === 'verified',
      universityId: payload.universityId,
      listingType: payload.listingType,
      title: payload.title,
      description: payload.description,
      priceNgn: payload.priceNgn,
      ...(payload.priceUnit ? { priceUnit: payload.priceUnit } : {}),
      location: payload.location,
      ...(payload.imageDataUrl ? { imageDataUrl: payload.imageDataUrl } : {}),
      status: 'active',
      verifiedListing: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notify('Listing published live.');
  };

  const handleMessageSeller = async (listing: MarketplaceListing) => {
    if (!user) return;
    const participantIds = Array.from(new Set([user.uid, listing.sellerId]));
    const ref = await addDoc(collection(db, 'threads'), {
      participantIds,
      title: `${listing.title.slice(0, 48)}`,
      subtitle: `Marketplace inquiry with ${listing.sellerName}`,
      universityId: listing.universityId,
      isGroup: false,
      lastMessage: 'Inquiry started',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setActiveThreadId(ref.id);
    setActiveNav('messages');
  };

  // Events CRUD
  const handleCreateEvent = async (
    payload: Omit<CampusEventItem, 'id' | 'authorId' | 'attendeeIds' | 'createdAt'>
  ) => {
    if (!user) return;
    const evRef = await addDoc(collection(db, 'events'), {
      authorId: user.uid,
      organizer: payload.organizer,
      universityId: payload.universityId,
      kind: payload.kind,
      title: payload.title,
      summary: payload.summary,
      dateLabel: payload.dateLabel,
      venue: payload.venue,
      ...(payload.externalUrl ? { externalUrl: payload.externalUrl } : {}),
      ...(payload.deadlineLabel ? { deadlineLabel: payload.deadlineLabel } : {}),
      isOfficialAnnouncement: payload.isOfficialAnnouncement,
      attendeeIds: [],
      createdAt: serverTimestamp(),
    });
    if (payload.isOfficialAnnouncement || payload.kind === 'news' || payload.kind === 'event') {
      const campusPeers = publicProfiles
        .filter((p) => p.universityId === payload.universityId && p.ownerId !== user.uid)
        .slice(0, 30);
      for (const peer of campusPeers) {
        void dispatchServerNotification({
          recipientId: peer.ownerId,
          eventType: payload.isOfficialAnnouncement ? 'campus_university_announcement' : 'campus_event',
          title: payload.isOfficialAnnouncement ? `Official Announcement: ${payload.title.slice(0, 60)}` : `New Campus Event: ${payload.title.slice(0, 60)}`,
          body: `${payload.organizer} · ${payload.dateLabel} at ${payload.venue}`,
          senderId: user.uid,
          senderName: profile?.fullName || payload.organizer || 'Campus Office',
          senderAvatar: profile?.avatarDataUrl,
          targetType: 'event',
          targetId: evRef.id,
          targetUniversityId: payload.universityId,
          idempotencyKey: `event_pub_${evRef.id}_${peer.ownerId}`,
        });
      }
    }
    notify('Entry published live.');
  };

  const handleToggleRsvp = async (item: CampusEventItem) => {
    if (!user) return;
    const going = item.attendeeIds.includes(user.uid);
    await updateDoc(doc(db, 'events', item.id), {
      attendeeIds: going ? arrayRemove(user.uid) : arrayUnion(user.uid),
    });
    if (!going && item.authorId !== user.uid) {
      void dispatchServerNotification({
        recipientId: item.authorId,
        eventType: 'campus_event',
        title: `New RSVP for ${item.title.slice(0, 60)}`,
        body: `${profile?.fullName || user.displayName || 'A student'} is attending ${item.dateLabel} at ${item.venue}.`,
        senderId: user.uid,
        senderName: profile?.fullName || user.displayName || 'Student',
        senderAvatar: profile?.avatarDataUrl,
        targetType: 'event',
        targetId: item.id,
        targetUniversityId: item.universityId,
        idempotencyKey: `rsvp_${item.id}_${user.uid}`,
      });
    }
  };

  // Messaging CRUD (Messenger-grade dual-layer Firestore + /api/social/threads + WebSocket)
  const handleCreateThread = async (
    title: string,
    isGroup: boolean,
    extraParticipantIds: string[] = []
  ) => {
    if (!user) return;
    const participantIds = Array.from(new Set([user.uid, ...extraParticipantIds]));
    let threadId = `thr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const baseThread = {
      participantIds,
      title,
      subtitle: `${activeUniversity.shortName} · Created by ${profile?.fullName || user.displayName || 'Student'}`,
      universityId: activeUniversity.id,
      isGroup,
      lastMessage: 'Conversation created',
    };
    try {
      const ref = await addDoc(collection(db, 'threads'), {
        ...baseThread,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      threadId = ref.id;
    } catch {
      // server store handles persistence cleanly
    }

    const newThread: ChatThread = {
      id: threadId,
      ...baseThread,
      updatedAt: new Date().toISOString(),
      messages: [],
    };
    setThreads((prev) => [newThread, ...prev.filter((t) => t.id !== newThread.id)]);
    await fetch('/api/social/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newThread),
    }).catch(() => {});
    setActiveThreadId(threadId);
  };

  const handleStartDirectChat = async (targetUser: PublicProfileCard): Promise<string> => {
    if (!user) throw new Error('Sign in required.');
    const existing = threads.find(
      (t) =>
        !t.isGroup &&
        t.participantIds.includes(targetUser.ownerId) &&
        t.participantIds.includes(user.uid)
    );
    if (existing) {
      return existing.id;
    }
    const threadId = `dm_${[user.uid, targetUser.ownerId].sort().join('_')}`;
    const baseThread = {
      participantIds: [user.uid, targetUser.ownerId],
      title: targetUser.displayName,
      subtitle: formatPublicIdentitySubtitle(targetUser, activeUniversity.shortName),
      universityId: activeUniversity.id,
      isGroup: false,
      lastMessage: 'Direct conversation started',
    };
    try {
      await setDoc(doc(db, 'threads', threadId), {
        ...baseThread,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // already exists in Firestore or server store fallback
    }
    const newThread: ChatThread = {
      id: threadId,
      ...baseThread,
      updatedAt: new Date().toISOString(),
      messages: [],
    };
    setThreads((prev) => [newThread, ...prev.filter((t) => t.id !== newThread.id)]);
    await fetch('/api/social/threads', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newThread),
    }).catch(() => {});
    return threadId;
  };

  const handleUpdateProfile = async (updated: {
    fullName: string;
    age?: number;
    birthYear?: number;
    birthDate?: string;
    bio?: string;
    avatarDataUrl?: string;
    avatarUrl?: string;
    coverDataUrl?: string;
    coverUrl?: string;
    faculty?: string;
    department?: string;
    level?: string;
    matricNumber?: string;
  }) => {
    if (!user) throw new Error('Sign in required.');

    const patchPayload: Record<string, any> = {
      fullName: updated.fullName,
      ...(typeof updated.age === 'number' && Number.isFinite(updated.age) ? { age: updated.age } : {}),
      ...(typeof updated.birthYear === 'number' && Number.isFinite(updated.birthYear)
        ? { birthYear: updated.birthYear }
        : {}),
      ...(updated.birthDate !== undefined ? { birthDate: updated.birthDate } : {}),
      ...(updated.bio !== undefined ? { bio: updated.bio } : {}),
      ...(updated.avatarDataUrl !== undefined ? { avatarDataUrl: updated.avatarDataUrl } : {}),
      ...(updated.avatarUrl !== undefined ? { avatarUrl: updated.avatarUrl } : {}),
      ...(updated.coverDataUrl !== undefined ? { coverDataUrl: updated.coverDataUrl } : {}),
      ...(updated.coverUrl !== undefined ? { coverUrl: updated.coverUrl } : {}),
      ...(updated.faculty !== undefined ? { faculty: updated.faculty } : {}),
      ...(updated.department !== undefined ? { department: updated.department } : {}),
      ...(updated.level !== undefined ? { level: updated.level } : {}),
      ...(updated.matricNumber !== undefined ? { matricNumber: updated.matricNumber } : {}),
    };

    // 1. Save authoritatively to Firestore first (works directly on Cloudflare Workers & everywhere)
    const userRef = doc(db, 'users', user.uid);
    const pubRef = doc(db, 'publicProfiles', user.uid);
    const [existingUserSnap, existingPubSnap] = await Promise.all([
      getDoc(userRef).catch(() => null),
      getDoc(pubRef).catch(() => null),
    ]);

    const isFounder =
      isFounderOwnerAccount(profile) ||
      (existingUserSnap?.exists() &&
        (existingUserSnap.data().role === FOUNDER_OWNER_ROLE ||
          existingUserSnap.data().isFounderOwner === true));

    const publicPatchPayload = { ...patchPayload };
    if (isFounder) {
      delete publicPatchPayload.matricNumber;
    }

    try {
      if (existingUserSnap?.exists()) {
        const cleanPrivateUpdate: Record<string, unknown> = {
          ...patchPayload,
          updatedAt: serverTimestamp(),
        };
        await updateDoc(userRef, cleanPrivateUpdate);
      } else {
        const uni = universities.find((u) => u.id === (profile?.universityId || activeUniversity.id)) || activeUniversity;
        const { privateDoc } = buildInitialUserDocPayloads(
          {
            ownerId: user.uid,
            email: user.email || '',
            fullName: updated.fullName,
            universityId: profile?.universityId || uni.id,
            universityShortName: uni.shortName,
            faculty: updated.faculty ?? profile?.faculty,
            department: updated.department ?? profile?.department,
            level: updated.level ?? profile?.level,
            matricNumber: updated.matricNumber ?? profile?.matricNumber,
            bio: updated.bio ?? profile?.bio,
            avatarDataUrl: updated.avatarDataUrl ?? profile?.avatarDataUrl,
            avatarUrl: updated.avatarUrl ?? profile?.avatarUrl,
            coverDataUrl: updated.coverDataUrl ?? profile?.coverDataUrl,
            coverUrl: updated.coverUrl ?? profile?.coverUrl,
            age: updated.age ?? profile?.age,
            birthYear: updated.birthYear ?? profile?.birthYear,
            birthDate: updated.birthDate ?? profile?.birthDate,
            verificationStatus:
              profile?.verificationStatus === 'pending' ||
              profile?.verificationStatus === 'manual_review' ||
              profile?.verificationStatus === 'source_unavailable'
                ? profile.verificationStatus
                : 'unverified',
          },
          serverTimestamp()
        );
        await setDoc(userRef, privateDoc, { merge: false });
      }

      if (existingPubSnap?.exists()) {
        await updateDoc(pubRef, {
          displayName: updated.fullName,
          ...publicPatchPayload,
          updatedAt: serverTimestamp(),
        });
      } else {
        const uni = universities.find((u) => u.id === (profile?.universityId || activeUniversity.id)) || activeUniversity;
        const { publicDoc } = buildInitialUserDocPayloads(
          {
            ownerId: user.uid,
            email: user.email || '',
            fullName: updated.fullName,
            universityId: profile?.universityId || uni.id,
            universityShortName: uni.shortName,
            faculty: updated.faculty ?? profile?.faculty,
            department: updated.department ?? profile?.department,
            level: updated.level ?? profile?.level,
            matricNumber: isFounder ? undefined : (updated.matricNumber ?? profile?.matricNumber),
            bio: updated.bio ?? profile?.bio,
            avatarDataUrl: updated.avatarDataUrl ?? profile?.avatarDataUrl,
            avatarUrl: updated.avatarUrl ?? profile?.avatarUrl,
            coverDataUrl: updated.coverDataUrl ?? profile?.coverDataUrl,
            coverUrl: updated.coverUrl ?? profile?.coverUrl,
            age: updated.age ?? profile?.age,
            birthYear: updated.birthYear ?? profile?.birthYear,
            birthDate: updated.birthDate ?? profile?.birthDate,
            verificationStatus:
              profile?.verificationStatus === 'pending' ||
              profile?.verificationStatus === 'manual_review' ||
              profile?.verificationStatus === 'source_unavailable'
                ? profile.verificationStatus
                : 'unverified',
          },
          serverTimestamp()
        );
        await setDoc(pubRef, publicDoc, { merge: false });
      }
    } catch (firestoreErr) {
      throw new Error(formatSaveErrorMessage(firestoreErr, 'Could not save profile changes to database.'));
    }

    // 2. Update local state after confirmed Firestore save
    const savedProfile: StudentProfile = {
      ...(profile || {
        ownerId: user.uid,
        fullName: updated.fullName,
        handle: (user.email || 'student').split('@')[0].replace(/[^a-zA-Z0-9_.]/g, ''),
        email: user.email || '',
        universityId: activeUniversity.id,
        faculty: '',
        department: '',
        level: '100L',
        verificationStatus: 'unverified',
        role: 'student',
        bio: '',
        joinedDate: new Date().toISOString(),
      }),
      ...patchPayload,
      fullName: updated.fullName,
      ...(isFounder
        ? {
            role: FOUNDER_OWNER_ROLE,
            isFounderOwner: true,
            founderBadgeLabel: 'FOUNDER & OWNER' as const,
          }
        : {}),
    };
    setProfile(savedProfile);

    // 3. Best-effort secondary sync to Express API if configured (non-blocking for Cloudflare Workers)
    void (async () => {
      const idToken = await user.getIdToken().catch(() => null);
      await fetch(`/api/student/profile/${encodeURIComponent(user.uid)}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify(patchPayload),
      }).catch(() => {});
    })();

    // Update local directory immediately (preserving founder badge & privacy)
    setPublicProfiles((prev) =>
      prev.map((p) => {
        if (p.ownerId !== user.uid) return p;
        const next: PublicProfileCard = {
          ...p,
          displayName: updated.fullName,
          bio: updated.bio !== undefined ? updated.bio : p.bio,
          avatarDataUrl:
            updated.avatarDataUrl !== undefined ? updated.avatarDataUrl : p.avatarDataUrl,
          avatarUrl: updated.avatarUrl !== undefined ? updated.avatarUrl : p.avatarUrl,
          coverDataUrl:
            updated.coverDataUrl !== undefined ? updated.coverDataUrl : p.coverDataUrl,
          coverUrl: updated.coverUrl !== undefined ? updated.coverUrl : p.coverUrl,
          age: updated.age ?? p.age,
          birthYear: updated.birthYear ?? p.birthYear,
          birthDate: updated.birthDate ?? p.birthDate,
          faculty: updated.faculty ?? p.faculty,
          department: updated.department ?? p.department,
          level: updated.level ?? p.level,
          ...(isFounder ? {} : { matricNumber: updated.matricNumber ?? p.matricNumber }),
          ...(isFounder
            ? {
                role: FOUNDER_OWNER_ROLE,
                isFounderOwner: true,
                founderBadgeLabel: 'FOUNDER & OWNER' as const,
              }
            : {}),
        };
        if (isFounder) delete next.matricNumber;
        return next;
      })
    );
    notify('Profile & settings saved live.');
  };

  const handleTypingChange = useCallback(
    (thread: ChatThread, isTyping: boolean) => {
      if (!user || !wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
      wsRef.current.send(
        JSON.stringify({
          type: 'typing',
          threadId: thread.id,
          participantIds: thread.participantIds,
          senderName: profile?.fullName || user.displayName || 'Student',
          isTyping,
        })
      );
    },
    [user, profile?.fullName]
  );

  const handleSendMessage = async (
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
  ) => {
    if (!user) return;
    const senderAvatar = profile?.avatarUrl || profile?.avatarDataUrl;
    const senderName = profile?.fullName || user.displayName || 'Student';
    let msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

    const msgPayload: ChatMessage = {
      id: msgId,
      senderId: user.uid,
      senderName,
      ...(senderAvatar ? { senderAvatar } : {}),
      body,
      ...(options?.mediaDataUrl ? { mediaDataUrl: options.mediaDataUrl } : {}),
      ...(options?.mediaUrl ? { mediaUrl: options.mediaUrl } : {}),
      ...(options?.mediaType ? { mediaType: options.mediaType } : {}),
      ...(options?.fileName ? { fileName: options.fileName } : {}),
      ...(options?.mimeType ? { mimeType: options.mimeType } : {}),
      ...(typeof options?.durationSec === 'number' ? { durationSec: options.durationSec } : {}),
      ...(options?.replyTo ? { replyTo: options.replyTo } : {}),
      ...(options?.forwardedFrom ? { forwardedFrom: options.forwardedFrom } : {}),
      deliveredTo: [user.uid],
      readBy: [user.uid],
      createdAt: new Date().toISOString(),
    };

    let firestoreSaved = false;
    let lastSendErr: unknown = null;
    try {
      const { id: _localId, ...firestoreMsg } = msgPayload;
      const msgRef = await addDoc(collection(db, 'threads', threadId, 'messages'), {
        ...firestoreMsg,
        createdAt: serverTimestamp(),
      });
      msgId = msgRef.id;
      msgPayload.id = msgRef.id;
      await updateDoc(doc(db, 'threads', threadId), {
        lastMessage: body.slice(0, 120),
        updatedAt: serverTimestamp(),
      });
      firestoreSaved = true;
    } catch (err) {
      lastSendErr = err;
    }

    const thread = threads.find((t) => t.id === threadId);
    let srvRes: { thread?: ChatThread } | null = null;
    if (!firestoreSaved) {
      if (thread) {
        await fetch('/api/social/threads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...thread, messages: undefined }),
        }).catch(() => {});
      }
      const res = await fetch(`/api/social/threads/${encodeURIComponent(threadId)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msgPayload),
      }).catch(() => null);
      if (!res?.ok) {
        throw new Error(formatSaveErrorMessage(lastSendErr, 'Message could not be sent permanently.'));
      }
      srvRes = await res.json().catch(() => null);
    } else {
      void (async () => {
        if (thread) {
          await fetch('/api/social/threads', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...thread, messages: undefined }),
          }).catch(() => {});
        }
        await fetch(`/api/social/threads/${encodeURIComponent(threadId)}/messages`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(msgPayload),
        }).catch(() => {});
      })();
    }

    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== threadId) return t;
        if (srvRes?.thread) return applyThreadTombstones(srvRes.thread as ChatThread, user.uid, t.messages || []);
        return {
          ...t,
          lastMessage: body.slice(0, 120),
          updatedAt: msgPayload.createdAt,
          messages: [...t.messages.filter((m) => m.id !== msgPayload.id), msgPayload],
        };
      })
    );

    if (thread) {
      const mentionedHandles = new Set(
        (body.match(/@([a-zA-Z0-9_.]+)/g) || []).map((m) => m.slice(1).toLowerCase())
      );
      for (const recipientId of thread.participantIds) {
        if (recipientId === user.uid) continue;
        const recipientCard = publicProfiles.find((p) => p.ownerId === recipientId);
        const isMention = recipientCard && mentionedHandles.has(recipientCard.handle.toLowerCase());
        const eventType: NotificationEventType = isMention
          ? 'message_mention'
          : thread.isGroup
            ? 'message_group'
            : 'message_private';
        void dispatchServerNotification({
          recipientId,
          eventType,
          title: isMention
            ? `Mentioned you in ${thread.title}`
            : thread.isGroup
              ? `New message in ${thread.title}`
              : 'New private message',
          body: body.slice(0, 160),
          senderId: user.uid,
          senderName,
          senderAvatar,
          targetType: 'thread',
          targetId: threadId,
          targetUniversityId: thread.universityId,
          idempotencyKey: `msg_${msgId}_${recipientId}`,
        });
      }
    }
  };

  const handleEditMessage = async (threadId: string, messageId: string, nextBody: string) => {
    if (!user) return;
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.id === messageId
                  ? { ...m, body: nextBody, isEdited: true, editedAt: new Date().toISOString() }
                  : m
              ),
            }
          : t
      )
    );
    await fetch(
      `/api/social/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(messageId)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, body: nextBody }),
      }
    ).catch(() => {});
    try {
      await updateDoc(doc(db, 'threads', threadId, 'messages', messageId), {
        body: nextBody,
        isEdited: true,
        editedAt: serverTimestamp(),
      });
    } catch {
      // ignore
    }
  };

  const handleDeleteMessage = async (
    threadId: string,
    messageId: string,
    scope: 'me' | 'everyone'
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!user) return { ok: false, error: 'You must be signed in to delete messages.' };

    const localThread = threads.find((t) => t.id === threadId);
    const localMsg = localThread?.messages.find((m) => m.id === messageId);
    const isLastMessage = Boolean(
      localThread &&
        localThread.messages.length > 0 &&
        localThread.messages[localThread.messages.length - 1]?.id === messageId
    );

    if (scope === 'everyone' && localMsg && localMsg.senderId !== user.uid) {
      const errMsg = 'Only the original sender can delete this message for everyone.';
      notify(errMsg);
      return { ok: false, error: errMsg };
    }

    // 1. Authoritative Firestore deletion FIRST (primary persistent DB, works on Cloudflare Workers & all devices)
    let firestoreConfirmed = false;
    let firestoreError: unknown = null;
    try {
      if (scope === 'everyone') {
        await updateDoc(doc(db, 'threads', threadId, 'messages', messageId), {
          body: DELETED_MESSAGE_PLACEHOLDER,
          isEdited: false,
          editedAt: deleteField(),
          mediaDataUrl: deleteField(),
          mediaUrl: deleteField(),
          mediaType: deleteField(),
          fileName: deleteField(),
          mimeType: deleteField(),
          durationSec: deleteField(),
          replyTo: deleteField(),
          forwardedFrom: deleteField(),
          reactions: deleteField(),
          pinnedBy: deleteField(),
          deletedForEveryone: true,
          deletedAt: serverTimestamp(),
          deletedBy: user.uid,
        });
        await updateDoc(doc(db, 'threads', threadId), {
          pinnedMessageIds: arrayRemove(messageId),
          ...(isLastMessage ? { lastMessage: DELETED_MESSAGE_PLACEHOLDER } : {}),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      } else {
        await updateDoc(doc(db, 'threads', threadId, 'messages', messageId), {
          deletedFor: arrayUnion(user.uid),
        });
      }
      firestoreConfirmed = true;
    } catch (fsErr) {
      firestoreError = fsErr;
    }

    // 2. Sync to Express API (for attachment cleanup, notification redaction, WS broadcast) OR use as
    // authoritative fallback when the thread/message only lives in the legacy Express store or Firestore is offline.
    let serverData: any = null;
    let expressConfirmed = false;
    const idToken = await user.getIdToken().catch(() => null);
    const deleteUrl = `/api/social/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(
      messageId
    )}?uid=${encodeURIComponent(user.uid)}&scope=${scope}`;
    const deleteHeaders = {
      'Content-Type': 'application/json',
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    };

    if (firestoreConfirmed) {
      try {
        serverData = await apiFetch(deleteUrl, { method: 'DELETE', headers: deleteHeaders });
      } catch {
        // Firestore already confirmed and persisted the deletion.
        // Ignore 404/503 from secondary Express store (e.g., missing social-store.json or Workers deploy).
      }
    } else {
      try {
        serverData = await apiFetch(deleteUrl, { method: 'DELETE', headers: deleteHeaders });
        expressConfirmed = true;
      } catch (apiErr: any) {
        const fsCode = String((firestoreError as { code?: string })?.code || '').toLowerCase();
        const apiMessage = apiErr instanceof Error ? apiErr.message : '';
        const errorMsg =
          fsCode === 'permission-denied'
            ? 'You do not have permission to delete this message. Confirm your email is verified and you are a participant.'
            : apiMessage && !/conversation thread not found/i.test(apiMessage)
              ? apiMessage
              : formatSaveErrorMessage(firestoreError || apiErr, 'Message deletion failed. Please try again.');
        notify(errorMsg);
        return { ok: false, error: errorMsg };
      }
    }

    if (!firestoreConfirmed && !expressConfirmed) {
      const errorMsg = 'Message deletion could not be confirmed by the database. Please try again.';
      notify(errorMsg);
      return { ok: false, error: errorMsg };
    }

    // 3. Database confirmed — record persistent local tombstone for "delete for me"
    if (scope === 'me') {
      recordDeletedTombstones(user.uid, threadId, [messageId]);
    }

    // 4. Apply confirmed deletion to React state immediately
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id !== threadId) return t;
        if (expressConfirmed && serverData?.thread) {
          return applyThreadTombstones(serverData.thread as ChatThread, user.uid, []);
        }
        const tombstones = deletedMsgTombstonesRef.current[threadId];
        const updatedMsgs = t.messages
          .map((m) => {
            if (m.id !== messageId) return m;
            if (scope === 'everyone') {
              return redactDeletedMessage(
                m,
                serverData?.message?.deletedAt || new Date().toISOString(),
                user.uid
              );
            }
            return {
              ...m,
              deletedFor: Array.from(new Set([...(m.deletedFor || []), user.uid])),
            };
          })
          .filter((m) => !isMessageDeletedForUser(m, user.uid, tombstones));

        const pinnedMessageIds = (t.pinnedMessageIds || []).filter((pid) => {
          if (scope === 'everyone' && pid === messageId) return false;
          if (scope === 'me' && pid === messageId) return false;
          return true;
        });
        const lastM = updatedMsgs[updatedMsgs.length - 1];
        return {
          ...t,
          messages: updatedMsgs,
          pinnedMessageIds,
          lastMessage: lastM
            ? lastM.deletedForEveryone
              ? DELETED_MESSAGE_PLACEHOLDER
              : lastM.body.slice(0, 140)
            : 'No messages yet',
        };
      })
    );

    const cleanupNote =
      scope === 'everyone' && serverData?.attachmentCleanup === 'deleted'
        ? ' Attachment removed.'
        : '';
    notify(
      scope === 'everyone'
        ? `Message deleted for everyone.${cleanupNote}`
        : 'Message deleted for you.'
    );
    return { ok: true };
  };

  const handleReactMessage = async (threadId: string, messageId: string, emoji: string) => {
    if (!user) return;
    setThreads((prev) =>
      prev.map((t) =>
        t.id === threadId
          ? {
              ...t,
              messages: t.messages.map((m) =>
                m.id === messageId
                  ? { ...m, reactions: toggleEmojiReaction(m.reactions, emoji, user.uid) }
                  : m
              ),
            }
          : t
      )
    );
    await fetch(
      `/api/social/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(
        messageId
      )}/react`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid, emoji }),
      }
    ).catch(() => {});
  };

  const handlePinMessage = async (threadId: string, messageId: string) => {
    if (!user) return;
    const res = await fetch(
      `/api/social/threads/${encodeURIComponent(threadId)}/messages/${encodeURIComponent(
        messageId
      )}/pin`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: user.uid }),
      }
    )
      .then((r) => r.json())
      .catch(() => null);
    if (res?.thread) {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId ? applyThreadTombstones(res.thread as ChatThread, user.uid, t.messages || []) : t
        )
      );
    }
  };

  const handleUpdateThreadMeta = async (
    threadId: string,
    patch: { archive?: boolean; mute?: boolean; block?: boolean }
  ) => {
    if (!user) return;
    const res = await fetch(`/api/social/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: user.uid, ...patch }),
    })
      .then((r) => r.json())
      .catch(() => null);
    if (res?.thread) {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId ? applyThreadTombstones(res.thread as ChatThread, user.uid, t.messages || []) : t
        )
      );
    }
    if (typeof patch.mute === 'boolean') {
      void handleToggleMuteThread(threadId);
    }
    if (typeof patch.block === 'boolean') {
      const thr = threads.find((t) => t.id === threadId);
      const otherIds = (thr?.participantIds || []).filter((pid) => pid !== user.uid);
      if (otherIds.length > 0) {
        const nextBlockedSet = new Set(presencePrivacy.blockedUserIds || []);
        for (const targetUserId of otherIds) {
          if (patch.block) nextBlockedSet.add(targetUserId);
          else nextBlockedSet.delete(targetUserId);
        }
        await handleUpdatePresencePrivacy({ blockedUserIds: Array.from(nextBlockedSet) });
        const token = await user.getIdToken().catch(() => null);
        if (token) {
          for (const targetUserId of otherIds) {
            void fetch('/api/presence/block', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ targetUserId, blocked: patch.block }),
            }).catch(() => {});
          }
        }
      }
    }
  };

  // Reports
  const handleCreateReport = async (
    targetType: ReportRecord['targetType'],
    targetId: string,
    targetTitle: string,
    reason: string
  ) => {
    if (!user) {
      setVerifyModalOpen(true);
      return;
    }
    await addDoc(collection(db, 'reports'), {
      reporterId: user.uid,
      targetType,
      targetId,
      targetTitle: targetTitle.slice(0, 180),
      reason: reason.slice(0, 480),
      status: 'open',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notify('Report submitted for moderation review.');
  };

  // Admin actions
  const handleUpdatePresencePrivacy = async (patch: Partial<PresencePrivacySettings>) => {
    if (!user?.uid) throw new Error('Sign in required.');
    const nextPrivacy: PresencePrivacySettings = {
      ...presencePrivacy,
      ...patch,
      blockedUserIds: Array.isArray(patch.blockedUserIds)
        ? patch.blockedUserIds.slice(0, 500)
        : (presencePrivacy.blockedUserIds || []).slice(0, 500),
    };
    try {
      await setDoc(doc(db, 'presencePrivacy', user.uid), {
        ownerId: user.uid,
        activeStatusEnabled: Boolean(nextPrivacy.activeStatusEnabled),
        onlineVisibility: nextPrivacy.onlineVisibility,
        lastActiveVisibility: nextPrivacy.lastActiveVisibility,
        blockedUserIds: nextPrivacy.blockedUserIds,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      throw new Error(formatSaveErrorMessage(err, 'Could not save privacy settings.'));
    }
    setPresencePrivacy(nextPrivacy);
    void (async () => {
      const token = await user.getIdToken().catch(() => null);
      if (!token) return;
      await fetch('/api/presence/privacy', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(patch),
      }).catch(() => {});
    })();
  };

  const handleReviewVerification = async (
    req: VerificationSubmission,
    decision: 'verified' | 'rejected',
    note: string,
    correction?: { faculty?: string; department?: string }
  ) => {
    const nextFaculty = correction?.faculty?.trim() || req.faculty;
    const nextDepartment = correction?.department?.trim() || req.department;
    const assignmentChanged = nextFaculty !== req.faculty || nextDepartment !== req.department;

    // 1. Update Firestore authoritatively first (works on Cloudflare Workers without API_ORIGIN)
    let firestoreUpdated = false;
    let lastReviewErr: unknown = null;
    try {
      await updateDoc(doc(db, 'verificationRequests', req.id), {
        status: decision,
        reviewNote: note,
        ...(assignmentChanged ? { faculty: nextFaculty, department: nextDepartment } : {}),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'users', req.ownerId), {
        verificationStatus: decision,
        ...(assignmentChanged ? { faculty: nextFaculty, department: nextDepartment } : {}),
        updatedAt: serverTimestamp(),
      });
      await updateDoc(doc(db, 'publicProfiles', req.ownerId), {
        verificationStatus: decision,
        ...(assignmentChanged ? { faculty: nextFaculty, department: nextDepartment } : {}),
        updatedAt: serverTimestamp(),
      });
      firestoreUpdated = true;
    } catch (err) {
      lastReviewErr = err;
    }

    // 2. Sync secondary server API (required only as fallback if Firestore update failed)
    const token = await getAdminToken().catch(() => null);
    if (token) {
      const srvRes = await fetch('/api/admin/verification/review', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          requestId: req.id,
          ownerId: req.ownerId,
          decision,
          note,
          ...(assignmentChanged ? { faculty: nextFaculty, department: nextDepartment } : {}),
        }),
      }).catch(() => null);
      if (!firestoreUpdated && !srvRes?.ok) {
        throw new Error(formatSaveErrorMessage(lastReviewErr, 'Could not save verification decision.'));
      }
    } else if (!firestoreUpdated) {
      throw new Error(formatSaveErrorMessage(lastReviewErr, 'Could not save verification decision.'));
    }

    setVerificationQueue((prev) =>
      prev.map((item) =>
        item.id === req.id
          ? {
              ...item,
              status: decision,
              reviewNote: note,
              ...(assignmentChanged ? { faculty: nextFaculty, department: nextDepartment } : {}),
            }
          : item
      )
    );

    const bodyMsg = assignmentChanged
      ? `${note} Updated assignment: ${nextFaculty} / ${nextDepartment}.`
      : note;
    try {
      await addDoc(collection(db, 'notifications'), {
        recipientId: req.ownerId,
        title: `Verification ${decision}`,
        body: bodyMsg,
        channel: 'in_app',
        deliveryStatus: 'delivered',
        read: false,
        createdAt: serverTimestamp(),
      });
    } catch {
      // Non-fatal
    }
    await logAdminAudit({
      action: assignmentChanged ? `reassign_and_${decision}` : `verification_${decision}`,
      entityType: 'verification_request',
      entityId: req.id,
      universityId: req.universityId,
      summary: `Marked ${req.fullName} (${req.matricNumber}) as ${decision}${assignmentChanged ? ` and reassigned to ${nextFaculty} / ${nextDepartment}` : ''}.`,
      beforeSummary: assignmentChanged ? `${req.faculty} / ${req.department}` : undefined,
      afterSummary: assignmentChanged ? `${nextFaculty} / ${nextDepartment}` : undefined,
    });
    notify(`Marked ${req.fullName} as ${decision}${assignmentChanged ? ' (faculty/dept updated)' : ''}.`);
  };

  // Deduplicated Notification Merge (Server SSE Engine + Firestore legacy records)
  const notifications = useMemo(() => {
    const map = new Map<string, NotificationItem>();
    for (const fn of firestoreNotifications) {
      map.set(fn.id, fn);
    }
    for (const sn of serverNotifications) {
      map.set(sn.id, sn);
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [firestoreNotifications, serverNotifications]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const handleMarkAsRead = async (id: string) => {
    setServerNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    setFirestoreNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (user?.uid) {
      await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: user.uid }),
      }).catch(() => {});
      if (firestoreNotifications.some((n) => n.id === id)) {
        await updateDoc(doc(db, 'notifications', id), { read: true }).catch(() => {});
      }
    }
  };

  const handleMarkAllAsRead = async () => {
    setServerNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    setFirestoreNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    if (user?.uid) {
      await fetch('/api/notifications/read-all', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ recipientId: user.uid }),
      }).catch(() => {});
      for (const fn of firestoreNotifications.filter((n) => !n.read)) {
        await updateDoc(doc(db, 'notifications', fn.id), { read: true }).catch(() => {});
      }
    }
  };

  const handleDeleteNotification = async (id: string) => {
    setServerNotifications((prev) => prev.filter((n) => n.id !== id));
    setFirestoreNotifications((prev) => prev.filter((n) => n.id !== id));
    setFloatingToasts((prev) => prev.filter((t) => t.id !== id));
    if (user?.uid) {
      await fetch(
        `/api/notifications/${encodeURIComponent(id)}?recipientId=${encodeURIComponent(user.uid)}`,
        { method: 'DELETE' }
      ).catch(() => {});
    }
  };

  const handleOpenNotificationItem = (item: NotificationItem) => {
    if (!item.read) {
      void handleMarkAsRead(item.id);
    }
    if (item.targetType === 'thread' || item.targetType === 'message' || item.category === 'messages') {
      if (item.targetId) setActiveThreadId(item.targetId);
      navigateTo('messages');
      return;
    }
    if (item.targetType === 'post' || item.targetType === 'comment') {
      if (item.targetId) setActivePostCommentsId(item.targetId);
      navigateTo('home');
      return;
    }
    if (item.targetType === 'event' || item.eventType === 'campus_event') {
      navigateTo('events');
      return;
    }
    if (item.targetType === 'resource' || item.eventType === 'campus_academic') {
      navigateTo('academics');
      return;
    }
    if (item.targetType === 'listing') {
      navigateTo('marketplace');
      return;
    }
    if (item.targetType === 'ai' || item.category === 'ai') {
      navigateTo('ai');
      return;
    }
    if (item.targetType === 'settings' || item.category === 'security') {
      setSettingsInitialTab('notifications');
      navigateTo('settings');
      return;
    }
    if (item.targetType === 'profile') {
      navigateTo('profile');
      return;
    }
    navigateTo('home');
  };

  const handleUpdateNotificationPreferences = async (patch: Partial<NotificationPreferences>) => {
    if (!user?.uid) throw new Error('Sign in required.');
    const mergedPrefs: NotificationPreferences = {
      ...(notificationPreferences || {
        userId: user.uid,
        messages: true,
        messageReactions: true,
        messageMentions: true,
        likes: true,
        comments: true,
        replies: true,
        shares: true,
        followers: true,
        followRequests: true,
        mentions: true,
        tags: true,
        campusAnnouncements: true,
        academicAnnouncements: true,
        campusEvents: true,
        aiAlerts: true,
        securityAlerts: true,
        inAppPopups: true,
        pushNotifications: true,
        emailNotifications: true,
        soundEnabled: true,
        vibrationEnabled: true,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        messagePreview: 'full',
        mutedThreadIds: [],
        mutedUserIds: [],
        updatedAt: new Date().toISOString(),
      }),
      ...patch,
      userId: user.uid,
      emailNotifications:
        typeof patch.emailNotifications === 'boolean'
          ? patch.emailNotifications
          : (notificationPreferences?.emailNotifications ?? true),
      securityAlerts: true,
      updatedAt: new Date().toISOString(),
    };
    try {
      await setDoc(doc(db, 'notificationPreferences', user.uid), {
        ownerId: user.uid,
        prefs: mergedPrefs,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      throw new Error(formatSaveErrorMessage(err, 'Could not save notification preferences.'));
    }
    setNotificationPreferences(mergedPrefs);
    void fetch(`/api/notifications/preferences/${encodeURIComponent(user.uid)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    }).catch(() => {});
  };

  const handleToggleMuteThread = async (threadId: string) => {
    const current = notificationPreferences?.mutedThreadIds || [];
    const exists = current.includes(threadId);
    const next = exists ? current.filter((id) => id !== threadId) : [...current, threadId];
    await handleUpdateNotificationPreferences({ mutedThreadIds: next });
    notify(exists ? 'Conversation notifications unmuted.' : 'Conversation notifications muted.');
  };

  const handleRemoveDeviceToken = async (token: string) => {
    if (!user?.uid) return;
    await fetch('/api/notifications/device-token', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, userId: user.uid }),
    });
    setDeviceTokens((prev) => prev.filter((t) => t.token !== token));
    notify('Device unregistered from push alerts.');
  };

  const handleRequestPushPermission = async (): Promise<boolean> => {
    if (!user?.uid) {
      setVerifyModalOpen(true);
      return false;
    }
    const result = await requestAndRegisterPushToken(user.uid);
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPushPermissionStatus(Notification.permission);
    }
    if (result.granted) {
      const res = await fetch(`/api/notifications/devices/${encodeURIComponent(user.uid)}`);
      const data = await res.json();
      if (Array.isArray(data?.devices)) setDeviceTokens(data.devices);
      notify('Browser push alerts enabled for this device.');
      return true;
    }
    notify(result.error || 'Notification permission not granted.');
    return false;
  };

  const trimmedSearch = searchQuery.trim().toLowerCase();
  const searchResults = useMemo(() => {
    if (!trimmedSearch) {
      return { posts: [], resources: [], listings: [], events: [], universities: [] };
    }
    return {
      posts: posts
        .filter(
          (p) =>
            p.body.toLowerCase().includes(trimmedSearch) ||
            p.authorName.toLowerCase().includes(trimmedSearch)
        )
        .slice(0, 3),
      resources: resources
        .filter(
          (r) =>
            r.title.toLowerCase().includes(trimmedSearch) ||
            r.courseCode.toLowerCase().includes(trimmedSearch) ||
            r.department.toLowerCase().includes(trimmedSearch)
        )
        .slice(0, 3),
      listings: listings
        .filter(
          (l) =>
            l.title.toLowerCase().includes(trimmedSearch) ||
            l.location.toLowerCase().includes(trimmedSearch)
        )
        .slice(0, 3),
      events: events
        .filter(
          (e) =>
            e.title.toLowerCase().includes(trimmedSearch) ||
            e.venue.toLowerCase().includes(trimmedSearch)
        )
        .slice(0, 3),
      universities: universities
        .filter(
          (u) =>
            u.name.toLowerCase().includes(trimmedSearch) ||
            u.shortName.toLowerCase().includes(trimmedSearch) ||
            u.city.toLowerCase().includes(trimmedSearch)
        )
        .slice(0, 3),
    };
  }, [trimmedSearch, posts, resources, listings, events, universities]);

  const totalSearchHits =
    searchResults.posts.length +
    searchResults.resources.length +
    searchResults.listings.length +
    searchResults.events.length +
    searchResults.universities.length;

  const userInitials = useMemo(() => {
    const raw = (profile?.fullName || user?.displayName || '').trim();
    if (!raw) return 'FC';
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    return raw.slice(0, 2).toUpperCase();
  }, [profile?.fullName, user?.displayName]);

  const topTabs: { id: NavSection; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'academics', label: 'Academic Hub', icon: BookOpen },
    { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag },
    { id: 'events', label: 'Events & News', icon: Calendar },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
  ];

  const sidebarItems: { id: NavSection; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home Feed', icon: Home },
    { id: 'stories', label: 'Campus Stories', icon: Sparkles },
    { id: 'create', label: 'Create Post', icon: PlusSquare },
    { id: 'discover', label: 'Discover Campuses', icon: Compass },
    { id: 'academics', label: 'Academic Hub', icon: BookOpen },
    { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag },
    { id: 'events', label: 'Events & News', icon: Calendar },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'ai', label: 'FACEPOI Campus AI', icon: Sparkles },
    { id: 'monetisation', label: 'Monetisation Hub', icon: Briefcase },
    { id: 'settings', label: 'Account Settings', icon: UserCog },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    ...(isAdmin
      ? [
          { id: 'resources' as NavSection, label: 'Resource Manager', icon: Cpu },
          { id: 'admin' as NavSection, label: 'Founder Admin', icon: ShieldCheck },
        ]
      : []),
  ];

  const mobileTabs: { id: NavSection; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'academics', label: 'Hub', icon: BookOpen },
    { id: 'create', label: 'Create', icon: PlusSquare },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'profile', label: 'Profile', icon: UserIcon },
  ];

  const closeSearch = () => {
    setSearchFocused(false);
    setMobileSearchOpen(false);
    setSearchQuery('');
  };

  if (authAction) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B1220] flex items-center justify-center p-6">
              <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 p-8 text-center shadow-lg">
                <p className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                  Loading FACEPOI CAMPUS account recovery…
                </p>
              </div>
            </div>
          }
        >
          <ResetPasswordPage
            action={authAction}
            onRequestResetEmail={handlePasswordReset}
            onGoToSignIn={(email) => {
              setAuthAction(null);
              clearResetLinkParams(true);
              setActiveNav('home');
              setAuthModalPreset({ tab: 'email', emailMode: 'signin', email });
              setVerifyModalOpen(true);
            }}
            onGoHome={() => {
              setAuthAction(null);
              clearResetLinkParams(true);
              setActiveNav('home');
            }}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B101B] text-slate-900 dark:text-white flex flex-col">
        {/* Sticky Facebook-Beta 3-Zone Top Bar */}
        <header className="sticky top-0 z-30 h-14 px-2.5 sm:px-4 bg-white/95 dark:bg-[#141C2B]/95 backdrop-blur border-b border-slate-200/80 dark:border-slate-800/80 shadow-[0_1px_2px_rgba(15,23,42,0.04)] flex items-center justify-between gap-2">
          {/* Left Zone: Logo + Live Global Search */}
          <div className="relative flex items-center gap-2 sm:gap-2.5 min-w-0 sm:flex-1 sm:max-w-[380px]">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="shrink-0 focus:outline-none"
              aria-label="FACEPOI Campus Home"
            >
              <span className="sm:hidden inline-flex items-center">
                <FacepoiLogo compact />
              </span>
              <span className="hidden sm:inline-flex items-center">
                <FacepoiLogo className="gap-2" />
              </span>
            </button>

            <div className="hidden sm:flex relative flex-1 min-w-[155px] max-w-[240px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                role="searchbox"
                value={searchQuery}
                onFocus={() => setSearchFocused(true)}
                onBlur={() => setTimeout(() => setSearchFocused(false), 180)}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchFocused(false);
                    setSearchQuery('');
                  }
                }}
                placeholder="Search campus…"
                aria-label="Search FACEPOI Campus"
                className="w-full h-9 pl-9 pr-8 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-[13px] text-slate-900 dark:text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40 transition-shadow"
              />
              {searchQuery && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Global Search Results Dropdown */}
            {searchFocused && trimmedSearch && (
              <div className="hidden sm:block absolute left-0 top-12 w-[340px] max-w-[90vw] fb-card rounded-2xl shadow-xl p-2 z-50 max-h-[420px] overflow-y-auto space-y-2">
                {totalSearchHits === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 p-3 text-center">
                    No live matches for &ldquo;{searchQuery.trim()}&rdquo;.
                  </p>
                ) : (
                  <>
                    {searchResults.universities.length > 0 && (
                      <div>
                        <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">Campuses</p>
                        {searchResults.universities.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setActiveUniversityId(u.id);
                              navigateTo('home');
                              closeSearch();
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white block truncate">{u.name}</span>
                            <span className="text-slate-500">{u.shortName} · {u.city}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.posts.length > 0 && (
                      <div>
                        <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">Posts</p>
                        {searchResults.posts.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setActivePostCommentsId(p.id);
                              navigateTo('home');
                              closeSearch();
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white block truncate">{p.authorName}</span>
                            <span className="text-slate-500 block truncate">{p.body}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.resources.length > 0 && (
                      <div>
                        <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">Academic Hub</p>
                        {searchResults.resources.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              navigateTo('academics');
                              closeSearch();
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white block truncate">{r.courseCode} · {r.title}</span>
                            <span className="text-slate-500">{r.department}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.listings.length > 0 && (
                      <div>
                        <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">Marketplace</p>
                        {searchResults.listings.map((l) => (
                          <button
                            key={l.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              navigateTo('marketplace');
                              closeSearch();
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white block truncate">{l.title}</span>
                            <span className="text-slate-500">₦{Number(l.priceNgn || 0).toLocaleString('en-NG')} · {l.location}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    {searchResults.events.length > 0 && (
                      <div>
                        <p className="px-2.5 py-1 text-[11px] font-semibold text-slate-400">Events</p>
                        {searchResults.events.map((ev) => (
                          <button
                            key={ev.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              navigateTo('events');
                              closeSearch();
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-[#F0F2F5] dark:hover:bg-[#1C2638] text-xs"
                          >
                            <span className="font-semibold text-slate-900 dark:text-white block truncate">{ev.title}</span>
                            <span className="text-slate-500">{ev.dateLabel} · {ev.venue}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Center Zone: Iconic Facebook 5-Tab Navigation Bar */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center justify-center h-full gap-1 lg:gap-2"
          >
            {topTabs.map((tab) => {
              const Icon = tab.icon;
              const active = activeNav === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => navigateTo(tab.id)}
                  title={tab.label}
                  aria-label={tab.label}
                  aria-current={active ? 'page' : undefined}
                  className={`relative h-full w-14 lg:w-20 xl:w-24 flex items-center justify-center transition-colors ${
                    active
                      ? 'text-[#1877F2]'
                      : 'text-slate-500 dark:text-slate-400 hover:bg-[#F0F2F5]/80 dark:hover:bg-[#1C2638]/80 rounded-xl my-1 h-[calc(100%-8px)]'
                  }`}
                >
                  <Icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.4 : 1.9} />
                  {active && (
                    <span className="absolute bottom-0 inset-x-1 h-[3px] rounded-t-full bg-[#1877F2]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Zone: Circular Utility Controls + Account */}
          <div className="flex items-center justify-end gap-1.5 shrink-0 sm:flex-1 sm:max-w-[260px]">
            <button
              type="button"
              onClick={() => setMobileSearchOpen((v) => !v)}
              title="Search"
              aria-label="Search"
              className="sm:hidden w-9 h-9 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setLowBandwidth((v) => !v)}
              title="Toggle Low-Bandwidth Mode"
              aria-label="Toggle Low-Bandwidth Mode"
              className={`w-9 h-9 inline-flex items-center justify-center rounded-full transition-colors ${
                lowBandwidth
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                  : 'bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#253249]'
              }`}
            >
              <WifiOff className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((v) => !v)}
              title="Toggle Light / Dark Mode"
              aria-label="Toggle Light / Dark Mode"
              className="w-9 h-9 inline-flex items-center justify-center rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#253249] transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              title="Notifications"
              aria-label="Notifications"
              className={`relative w-9 h-9 inline-flex items-center justify-center rounded-full transition-colors ${
                activeNav === 'notifications'
                  ? 'bg-[#1877F2]/15 text-[#1877F2]'
                  : 'bg-[#F0F2F5] dark:bg-[#1C2638] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#253249]'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 px-1 min-w-[16px] h-4 rounded-full bg-rose-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
            {user ? (
              <button
                type="button"
                onClick={() => navigateTo('profile')}
                title="View profile"
                aria-label="View profile"
                className="w-9 h-9 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-xs font-bold flex items-center justify-center shrink-0 hover:opacity-95 transition-opacity"
              >
                {profile?.avatarUrl || profile?.avatarDataUrl ? (
                  <SafeImage
                    src={profile.avatarUrl || profile.avatarDataUrl || ''}
                    alt={profile.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  userInitials
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setVerifyModalOpen(true)}
                className="h-9 px-3.5 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </button>
            )}
          </div>
        </header>

        {/* Expandable Mobile Search Strip */}
        {mobileSearchOpen && (
          <div className="sm:hidden sticky top-14 z-20 px-3 py-2 bg-white dark:bg-[#141C2B] border-b border-slate-200 dark:border-slate-800 space-y-2 shadow-sm">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                role="searchbox"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search posts, courses, campuses…"
                className="w-full h-9 pl-9 pr-8 rounded-full bg-[#F0F2F5] dark:bg-[#1C2638] text-[13px] text-slate-900 dark:text-white focus:outline-none"
              />
              <button
                type="button"
                onClick={closeSearch}
                aria-label="Close search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {trimmedSearch && (
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {totalSearchHits === 0 && (
                  <p className="py-2 text-center text-slate-500">No matches found.</p>
                )}
                {searchResults.universities.map((u) => (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => {
                      setActiveUniversityId(u.id);
                      navigateTo('home');
                      closeSearch();
                    }}
                    className="w-full text-left py-2"
                  >
                    <strong className="text-slate-900 dark:text-white">{u.name}</strong>
                    <span className="block text-slate-500">{u.shortName} · {u.city}</span>
                  </button>
                ))}
                {searchResults.posts.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setActivePostCommentsId(p.id);
                      navigateTo('home');
                      closeSearch();
                    }}
                    className="w-full text-left py-2"
                  >
                    <strong className="text-slate-900 dark:text-white">{p.authorName}</strong>
                    <span className="block text-slate-500 truncate">{p.body}</span>
                  </button>
                ))}
                {searchResults.resources.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      navigateTo('academics');
                      closeSearch();
                    }}
                    className="w-full text-left py-2"
                  >
                    <strong className="text-slate-900 dark:text-white">{r.courseCode} · {r.title}</strong>
                  </button>
                ))}
                {searchResults.listings.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => {
                      navigateTo('marketplace');
                      closeSearch();
                    }}
                    className="w-full text-left py-2"
                  >
                    <strong className="text-slate-900 dark:text-white">{l.title}</strong>
                    <span className="block text-slate-500">₦{Number(l.priceNgn || 0).toLocaleString('en-NG')}</span>
                  </button>
                ))}
                {searchResults.events.map((ev) => (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => {
                      navigateTo('events');
                      closeSearch();
                    }}
                    className="w-full text-left py-2"
                  >
                    <strong className="text-slate-900 dark:text-white">{ev.title}</strong>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 3-Column Facebook-Beta Main Workspace Shell */}
        <div className="flex-1 w-full max-w-[1440px] mx-auto flex justify-between gap-2 lg:gap-4">
          {/* Left Navigation Rail */}
          {activeNav !== 'messages' && (
          <aside className="hidden lg:flex flex-col w-[260px] shrink-0 py-4 pl-3 pr-1 gap-0.5 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto no-scrollbar">
            {/* Personal Profile Shortcut Row */}
            <button
              type="button"
              onClick={() => (user ? navigateTo('profile') : setVerifyModalOpen(true))}
              className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] text-left transition-colors mb-1"
            >
              <div className="w-9 h-9 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-xs font-bold flex items-center justify-center shrink-0">
                {profile?.avatarUrl || profile?.avatarDataUrl ? (
                  <SafeImage
                    src={profile.avatarUrl || profile.avatarDataUrl || ''}
                    alt={profile.fullName}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  userInitials
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5 flex-wrap">
                  <span className="truncate">{profile?.fullName || user?.displayName || 'Sign In / Verify ID'}</span>
                  {isFounderOwnerAccount(profile) && <FounderBadge size="xs" />}
                  {profile?.verificationStatus === 'verified' && (
                    <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" aria-label="Verified student" />
                  )}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {isFounderOwnerAccount(profile)
                    ? 'Founder & Owner · FACEPOI CAMPUS'
                    : `${activeUniversity.shortName} · ${user ? 'Student Profile' : 'Join your campus'}`}
                </p>
              </div>
            </button>

            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => preloadNavSection(item.id)}
                  onFocus={() => preloadNavSection(item.id)}
                  onClick={() => {
                    if (item.id === 'create') {
                      setEditingPost(null);
                      setCreatePostPresetCategory(undefined);
                    }
                    navigateTo(item.id);
                  }}
                  className={`flex items-center gap-3 px-2.5 py-2.5 rounded-xl text-[14px] transition-colors text-left ${
                    active
                      ? 'bg-[#1877F2]/10 text-[#1877F2] font-semibold'
                      : 'text-slate-800 dark:text-slate-200 font-medium hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[#1877F2] text-white'
                        : item.id === 'ai'
                          ? 'gradient-ai-accent text-white'
                          : 'bg-white dark:bg-[#141C2B] text-[#1877F2] shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="truncate">{item.label}</span>
                  {item.id === 'notifications' && unreadCount > 0 && (
                    <span className="ml-auto text-[11px] font-bold text-rose-600 tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </button>
              );
            })}

            <hr className="my-2 border-slate-200/80 dark:border-slate-800/80" />

            <button
              type="button"
              onClick={() => navigateTo('privacy')}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium text-left transition-colors ${
                activeNav === 'privacy'
                  ? 'bg-[#1877F2]/10 text-[#1877F2]'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
              }`}
            >
              <FileText className="w-4 h-4 shrink-0" />
              <span>Privacy Policy</span>
            </button>
            <button
              type="button"
              onClick={() => navigateTo('support')}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-xl text-[13px] font-medium text-left transition-colors ${
                activeNav === 'support'
                  ? 'bg-[#1877F2]/10 text-[#1877F2]'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
              }`}
            >
              <LifeBuoy className="w-4 h-4 shrink-0" />
              <span>App Support</span>
            </button>

            <div className="mt-auto pt-4 px-2.5 text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5 leading-relaxed">
              <p className="font-semibold text-slate-700 dark:text-slate-300">FACEPOI Campus</p>
              <p>One Platform. Every Campus.</p>
              <p>Founder: Prosper Ozoya Irhebhude</p>
              <p className="truncate">{PRIMARY_ADMIN_EMAIL}</p>
            </div>
          </aside>
          )}

          {/* Center Main Content Column */}
          <main
            className={`flex-1 min-w-0 mx-auto w-full ${
              activeNav === 'messages'
                ? 'px-1 sm:px-3 py-2 pb-16 lg:pb-2 max-w-[1440px]'
                : activeNav === 'ai' || activeNav === 'stories' || activeNav === 'create'
                  ? 'px-3 sm:px-4 py-4 pb-20 lg:pb-8 max-w-6xl'
                  : activeNav === 'home'
                    ? 'px-3 sm:px-4 py-4 pb-20 lg:pb-8 max-w-[680px]'
                    : 'px-3 sm:px-4 py-4 pb-20 lg:pb-8 max-w-5xl'
            }`}
          >
            <Suspense fallback={activeNav === 'messages' ? <MessagesSkeleton /> : <TabViewSkeleton />}>
            {activeNav === 'home' && (
              <FeedView
                activeUniversity={activeUniversity}
                posts={posts}
                stories={stories}
                commentsByPost={commentsByPost}
                activePostCommentsId={activePostCommentsId}
                onExpandComments={setActivePostCommentsId}
                scope={feedScope}
                onScopeChange={setFeedScope}
                lowBandwidth={lowBandwidth}
                feedLoading={feedLoading}
                isRefreshing={feedRefreshing}
                hasMorePosts={hasMorePosts}
                loadingMorePosts={loadingMorePosts}
                onLoadMorePosts={loadMorePosts}
                authUid={user?.uid || null}
                profile={profile}
                isAdmin={isAdmin}
                publicProfiles={publicProfiles}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onOpenFullComposer={(preset, postToEdit) => {
                  setCreatePostPresetCategory(preset);
                  setEditingPost(postToEdit || null);
                  navigateTo('create');
                }}
                onOpenStoriesDashboard={() => navigateTo('stories')}
                onDeletePost={handleDeletePost}
                onToggleLike={handleToggleLike}
                onToggleRepost={handleToggleRepost}
                onToggleBookmark={handleToggleBookmark}
                onVotePoll={handleVotePoll}
                onAddComment={handleAddComment}
                onCreateStory={handleCreateStory}
                onViewStory={handleViewStory}
                onReactStory={handleReactStory}
                onReplyStory={handleReplyStory}
                onDeleteStory={handleDeleteStory}
                onReportPost={(post, reason) =>
                  handleCreateReport('post', post.id, post.body.slice(0, 60), reason)
                }
                followedUserIds={followedUserIds}
                onToggleFollowAuthor={handleToggleFollowAuthor}
                presenceMap={presenceMap}
                onSharePost={(post) => {
                  if (user && post.authorId !== user.uid) {
                    void dispatchServerNotification({
                      recipientId: post.authorId,
                      eventType: 'shared_interaction',
                      title: 'Shared your campus post',
                      body: post.body.slice(0, 100),
                      senderId: user.uid,
                      senderName: profile?.fullName || user.displayName || 'Student',
                      senderAvatar: profile?.avatarUrl || profile?.avatarDataUrl,
                      targetType: 'post',
                      targetId: post.id,
                      targetUniversityId: post.universityId,
                      idempotencyKey: `share_${post.id}_${user.uid}`,
                    });
                  }
                }}
              />
            )}

            {activeNav === 'create' && (
              <CreatePostView
                activeUniversity={activeUniversity}
                universities={universities}
                authUid={user?.uid || null}
                profile={profile}
                isAdmin={isAdmin}
                publicProfiles={publicProfiles}
                editingPost={editingPost}
                presetCategory={createPostPresetCategory}
                drafts={postDrafts}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCancel={() => {
                  setEditingPost(null);
                  setCreatePostPresetCategory(undefined);
                  navigateTo('home');
                }}
                onPublishPost={handleCreatePost}
                onUpdatePost={handleUpdatePost}
                onSaveDraft={handleSaveDraft}
                onDeleteDraft={handleDeleteDraft}
              />
            )}

            {activeNav === 'stories' && (
              <StoriesDashboardView
                activeUniversity={activeUniversity}
                stories={stories}
                lowBandwidth={lowBandwidth}
                authUid={user?.uid || null}
                profile={profile}
                isAdmin={isAdmin}
                publicProfiles={publicProfiles}
                presenceMap={presenceMap}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateStory={handleCreateStory}
                onViewStory={handleViewStory}
                onReactStory={handleReactStory}
                onReplyStory={handleReplyStory}
                onDeleteStory={handleDeleteStory}
              />
            )}

            {activeNav === 'discover' && (
              <div className="space-y-5">
                <div>
                  <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
                    Discover Campus Hubs &amp; Universities
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Explore every module inside FACEPOI CAMPUS or switch institutions.
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {[
                    { id: 'academics' as NavSection, label: 'Academic Hub', desc: 'Notes & past questions', icon: BookOpen },
                    { id: 'marketplace' as NavSection, label: 'Marketplace & Housing', desc: 'Items, hostels & services', icon: ShoppingBag },
                    { id: 'events' as NavSection, label: 'Events & News', desc: 'Scholarships & lost/found', icon: Calendar },
                    { id: 'ai' as NavSection, label: 'FACEPOI Campus AI', desc: 'Your intelligent university assistant.', icon: Sparkles },
                    { id: 'monetisation' as NavSection, label: 'Monetisation Hub', desc: '20 channels, ads & plans', icon: Briefcase },
                    ...(isAdmin
                      ? [
                          { id: 'resources' as NavSection, label: 'Resource Manager', desc: '24 categories · up to 400 each', icon: Cpu },
                          { id: 'admin' as NavSection, label: 'Founder Admin', desc: 'Queues & live analytics', icon: ShieldCheck },
                        ]
                      : []),
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => setActiveNav(card.id)}
                        className="text-left p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 hover:border-[#2563EB] transition-colors space-y-1.5"
                      >
                        <Icon className="w-5 h-5 text-[#2563EB]" />
                        <p className="font-bold text-sm text-slate-900 dark:text-white">{card.label}</p>
                        <p className="text-[11px] text-slate-500">{card.desc}</p>
                      </button>
                    );
                  })}
                </div>
                <section className="space-y-3">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Registered Universities ({universities.length})
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {universities.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => {
                          setActiveUniversityId(u.id);
                          setActiveNav('home');
                        }}
                        className={`text-left p-4 rounded-2xl border transition-colors ${
                          u.id === activeUniversity.id
                            ? 'bg-blue-50 dark:bg-blue-950/40 border-[#2563EB]'
                            : 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-800'
                        }`}
                      >
                        <p className="font-bold text-sm text-slate-900 dark:text-white">{u.name}</p>
                        <p className="text-xs text-slate-500">
                          {u.city}, {u.country} · {u.faculties.length} faculties · {u.partnershipStatus.replace('_', ' ')}
                        </p>
                      </button>
                    ))}
                  </div>
                </section>
              </div>
            )}

            {activeNav === 'academics' && (
              <AcademicHubView
                activeUniversity={activeUniversity}
                resources={resources}
                authUid={user?.uid || null}
                isAdmin={isAdmin}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateResource={handleCreateResource}
                onIncrementDownload={async (res) => {
                  await updateDoc(doc(db, 'academicResources', res.id), {
                    downloads: increment(1),
                  });
                }}
                onDeleteResource={async (id) => {
                  const prev = [...resources];
                  setResources((curr) => curr.filter((r) => r.id !== id));
                  try {
                    await deleteDoc(doc(db, 'academicResources', id));
                    notify('Resource deleted.');
                  } catch {
                    setResources(prev);
                    notify('Could not delete resource. Permission denied.');
                  }
                }}
                onReportResource={(res, reason) =>
                  handleCreateReport('academic_resource', res.id, res.title, reason)
                }
              />
            )}

            {activeNav === 'marketplace' && (
              <MarketplaceView
                activeUniversity={activeUniversity}
                listings={listings}
                lowBandwidth={lowBandwidth}
                authUid={user?.uid || null}
                isAdmin={isAdmin}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateListing={handleCreateListing}
                onUpdateStatus={async (id, status) => {
                  await updateDoc(doc(db, 'marketplace', id), { status, updatedAt: serverTimestamp() });
                  notify(`Listing marked as ${status}.`);
                }}
                onDeleteListing={async (id) => {
                  const prev = [...listings];
                  setListings((curr) => curr.filter((l) => l.id !== id));
                  try {
                    await deleteDoc(doc(db, 'marketplace', id));
                    notify('Listing removed.');
                  } catch {
                    setListings(prev);
                    notify('Could not remove listing. Permission denied.');
                  }
                }}
                onMessageSeller={handleMessageSeller}
                onReportListing={(item, reason) =>
                  handleCreateReport('listing', item.id, item.title, reason)
                }
              />
            )}

            {activeNav === 'events' && (
              <EventsView
                activeUniversity={activeUniversity}
                events={events}
                authUid={user?.uid || null}
                isAdmin={isAdmin}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateEvent={handleCreateEvent}
                onToggleRsvp={handleToggleRsvp}
                onDeleteEvent={async (id) => {
                  const prev = [...events];
                  setEvents((curr) => curr.filter((ev) => ev.id !== id));
                  try {
                    await deleteDoc(doc(db, 'events', id));
                    notify('Entry deleted.');
                  } catch {
                    setEvents(prev);
                    notify('Could not delete entry. Permission denied.');
                  }
                }}
              />
            )}

            {activeNav === 'messages' && (
              <MessagesView
                activeUniversity={activeUniversity}
                threads={threads}
                activeThreadId={activeThreadId}
                onSelectThread={setActiveThreadId}
                authUid={user?.uid || null}
                publicProfiles={publicProfiles}
                onlineUserIds={onlineUserIds}
                presenceMap={presenceMap}
                typingByThread={typingByThread}
                onTypingChange={handleTypingChange}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateThread={handleCreateThread}
                onStartDirectChat={handleStartDirectChat}
                onSendMessage={handleSendMessage}
                onEditMessage={handleEditMessage}
                onDeleteMessage={handleDeleteMessage}
                onReactMessage={handleReactMessage}
                onPinMessage={handlePinMessage}
                onUpdateThreadMeta={handleUpdateThreadMeta}
                onReportThread={(thread, reason) =>
                  handleCreateReport('message', thread.id, thread.title, reason)
                }
                mutedThreadIds={notificationPreferences?.mutedThreadIds || []}
                onToggleMuteThread={handleToggleMuteThread}
                hasOlderMessages={Boolean(resolvedThreadId && hasOlderMessagesByThread[resolvedThreadId])}
                loadingOlderMessages={loadingOlderMessages}
                onLoadOlderMessages={handleLoadOlderMessages}
              />
            )}

            {activeNav === 'ai' && (
              <FacepoiAiView
                activeUniversity={activeUniversity}
                profile={profile}
                authUid={user?.uid || null}
                onAiTaskCompleted={(mode, summary) => {
                  if (user?.uid) {
                    void dispatchServerNotification({
                      recipientId: user.uid,
                      eventType: 'ai_task_completed',
                      title: `FACEPOI Campus AI (${mode.replace('_', ' ')}) ready`,
                      body: summary,
                      senderName: 'FACEPOI Campus AI',
                      targetType: 'ai',
                      targetUniversityId: activeUniversity.id,
                    });
                  }
                }}
              />
            )}

            {activeNav === 'settings' && (
              <SettingsView
                profile={profile}
                activeUniversity={activeUniversity}
                onUpdateProfile={handleUpdateProfile}
                onOpenVerify={() => setVerifyModalOpen(true)}
                notificationPreferences={notificationPreferences}
                onUpdateNotificationPreferences={handleUpdateNotificationPreferences}
                deviceTokens={deviceTokens}
                onRemoveDeviceToken={handleRemoveDeviceToken}
                onRequestPushPermission={handleRequestPushPermission}
                pushPermissionStatus={pushPermissionStatus}
                onTestChime={playNotificationChime}
                initialTab={settingsInitialTab}
                presencePrivacy={presencePrivacy}
                onUpdatePresencePrivacy={handleUpdatePresencePrivacy}
                authEmail={user?.email || null}
                emailVerified={Boolean(user?.emailVerified)}
                authProviders={user?.providerData?.map((p) => p.providerId) || []}
                onResendVerificationEmail={
                  user
                    ? async () => {
                        await handleSendVerificationEmail(user);
                        notify(`Verification email sent to ${user.email}`);
                      }
                    : undefined
                }
                onReloadUser={
                  user
                    ? async () => {
                        await user.reload();
                        notify('Account status refreshed.');
                      }
                    : undefined
                }
                onLinkEmailPassword={user ? handleLinkEmailPassword : undefined}
                onPasswordReset={handlePasswordReset}
                onSignOut={handleSignOut}
              />
            )}

            {activeNav === 'resources' && (
              <ResourceManagerView
                isAdmin={isAdmin}
                getAdminToken={getAdminToken}
              />
            )}

            {activeNav === 'monetisation' && (
              <MonetisationHubView
                currentUserId={user?.uid}
                currentUserEmail={user?.email || undefined}
                universities={universities.map((u) => ({ id: u.id, name: u.name, shortName: u.shortName }))}
                getAuthToken={async () => (user ? user.getIdToken() : null)}
              />
            )}

            {activeNav === 'admin' && (
              <AdminDashboardView
                isAdmin={isAdmin}
                adminEmail={user?.email || null}
                getAdminToken={getAdminToken}
                universities={universities}
                liveCounts={{
                  posts: posts.length,
                  stories: stories.length,
                  resources: resources.length,
                  listings: listings.length,
                  events: events.length,
                  usersTotal: usersTotalCount,
                  postsTotal: postsTotalCount,
                }}
                liveStorageBytes={liveStorageBytes}
                adminUsers={adminUsers}
                verificationQueue={verificationQueue}
                reports={reports}
                supportRequests={supportRequests}
                onReviewVerification={handleReviewVerification}
                onUpdateReportStatus={async (id, status) => {
                  await updateDoc(doc(db, 'reports', id), { status, updatedAt: serverTimestamp() });
                }}
                onUpdateSupportStatus={async (id, status) => {
                  await updateDoc(doc(db, 'supportRequests', id), { status, updatedAt: serverTimestamp() });
                  notify(`Support ticket marked as ${status}.`);
                }}
                onAddUniversity={async (u) => {
                  await setDoc(doc(db, 'universities', u.id), {
                    id: u.id,
                    name: u.name,
                    shortName: u.shortName,
                    country: u.country,
                    region: u.region,
                    city: u.city,
                    domain: u.domain,
                    matricPattern: u.matricPattern,
                    matricExample: u.matricExample,
                    verificationMode: u.verificationMode,
                    partnershipStatus: u.partnershipStatus,
                    active: u.active,
                    faculties: u.faculties,
                    ...(u.sourceNote ? { sourceNote: u.sourceNote.slice(0, 300) } : {}),
                    updatedAt: serverTimestamp(),
                  });
                  notify(`Added ${u.shortName} to registry.`);
                }}
                departmentRulesByUniversity={departmentRulesByUniversity}
                facultiesByUniversity={facultiesByUniversity}
                auditLogs={auditLogs}
                onSelectDirectoryUniversity={setWatchedUniversityId}
                onSaveDepartmentRule={handleSaveDepartmentRule}
                onToggleDepartmentActive={handleToggleDepartmentActive}
                onVerifyDepartmentRule={handleVerifyDepartmentRule}
                onSaveFacultyRecord={handleSaveFacultyRecord}
                onDeleteDepartmentRule={handleDeleteDepartmentRule}
                onBulkImportRules={handleBulkImportRules}
                onSeedAauBaseline={handleSeedAauBaseline}
                onUpdateUniversity={handleUpdateUniversity}
              />
            )}

            {activeNav === 'notifications' && (
              <NotificationCenterView
                notifications={notifications}
                unreadCount={unreadCount}
                onMarkAsRead={handleMarkAsRead}
                onMarkAllAsRead={handleMarkAllAsRead}
                onDeleteNotification={handleDeleteNotification}
                onOpenItem={handleOpenNotificationItem}
                onOpenSettings={() => {
                  setSettingsInitialTab('notifications');
                  navigateTo('settings');
                }}
                presenceMap={presenceMap}
                publicProfiles={publicProfiles}
              />
            )}

            {activeNav === 'profile' && (
              <div className="space-y-4 max-w-3xl mx-auto">
                <div className="fb-card rounded-2xl overflow-hidden">
                  {/* Cover Photo Header */}
                  <div className="relative h-44 sm:h-56 gradient-campus-hero overflow-hidden">
                    {profile?.coverUrl || profile?.coverDataUrl ? (
                      <button
                        type="button"
                        onClick={() =>
                          setProfileLightbox({
                            src: profile.coverUrl || profile.coverDataUrl || '',
                            alt: 'Cover Photo',
                          })
                        }
                        className="w-full h-full block focus:outline-none"
                      >
                        <SafeImage
                          src={profile.coverUrl || profile.coverDataUrl || ''}
                          alt="Profile cover photo"
                          className="w-full h-full object-cover"
                        />
                      </button>
                    ) : !lowBandwidth ? (
                      <img
                        src={MEDIA_ASSETS.heroCampus}
                        alt={activeUniversity.name}
                        className="w-full h-full object-cover opacity-55 mix-blend-luminosity"
                      />
                    ) : null}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#07152E]/80 via-[#07152E]/20 to-transparent pointer-events-none" />
                    {user && (
                      <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setProfileCropMode('cover')}
                          className="h-8 px-3 rounded-lg bg-slate-950/75 hover:bg-slate-950 text-white text-xs font-semibold inline-flex items-center gap-1.5 backdrop-blur whitespace-nowrap shrink-0"
                        >
                          <ImageIcon className="w-3.5 h-3.5" />
                          <span>{profile?.coverUrl || profile?.coverDataUrl ? 'Change Cover' : 'Add Cover Photo'}</span>
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="px-5 pb-5 -mt-12 relative z-10 space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="flex items-end gap-3.5 min-w-0">
                        <div className="relative shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              const src = profile?.avatarUrl || profile?.avatarDataUrl;
                              if (src) setProfileLightbox({ src, alt: profile?.fullName || 'Profile Photo' });
                              else if (user) setProfileCropMode('avatar');
                            }}
                            className="w-24 h-24 rounded-full overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white border-4 border-white dark:border-[#141C2B] flex items-center justify-center text-2xl font-extrabold shadow-md"
                          >
                            {profile?.avatarUrl || profile?.avatarDataUrl ? (
                              <SafeImage
                                src={profile.avatarUrl || profile.avatarDataUrl || ''}
                                alt={profile.fullName}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              userInitials
                            )}
                          </button>
                          {user && (
                            <button
                              type="button"
                              onClick={() => setProfileCropMode('avatar')}
                              aria-label="Update profile photo"
                              className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white border-2 border-white dark:border-[#141C2B] flex items-center justify-center shadow"
                            >
                              <Camera className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <div className="pb-1 min-w-0">
                          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap leading-tight">
                            <span className="truncate">{profile?.fullName || user?.displayName || 'Guest Student'}</span>
                            {isFounderOwnerAccount(profile) && <FounderBadge size="sm" />}
                            {profile?.verificationStatus === 'verified' && (
                              <BadgeCheck className="w-5 h-5 text-[#1877F2] shrink-0" aria-label="Verified student" />
                            )}
                          </h1>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {isFounderOwnerAccount(profile)
                              ? 'Founder, Owner and Developer · FACEPOI CAMPUS'
                              : `${user?.email || 'Not signed in'} · ${activeUniversity.name}`}
                          </p>
                          {profile?.bio && (
                            <p className="text-xs text-slate-700 dark:text-slate-300 mt-1.5">{profile.bio}</p>
                          )}
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 pb-1">
                        {user && (
                          <button
                            type="button"
                            onClick={() => {
                              setSettingsInitialTab('profile');
                              navigateTo('settings');
                            }}
                            className="h-9 px-3.5 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] hover:bg-slate-200 dark:hover:bg-[#253249] text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            Edit Profile
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setVerifyModalOpen(true)}
                          className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                        >
                          {user ? 'Update Verification' : 'Sign In / Verify'}
                        </button>
                        {user && (
                          <button
                            type="button"
                            onClick={handleSignOut}
                            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] hover:bg-slate-200 dark:hover:bg-[#253249] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                          >
                            <LogOut className="w-3.5 h-3.5" /> Sign Out
                          </button>
                        )}
                      </div>
                    </div>
                    {profile && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                        <div>
                          <span className="text-slate-400 block mb-0.5">Status</span>
                          <strong className="capitalize text-slate-900 dark:text-white">
                            {profile.verificationStatus.replace('_', ' ')}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">Faculty</span>
                          <strong className="text-slate-900 dark:text-white">{profile.faculty || '—'}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">Department</span>
                          <strong className="text-slate-900 dark:text-white">{profile.department || '—'}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">Level</span>
                          <strong className="text-slate-900 dark:text-white">{profile.level || '—'}</strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">
                            {isFounderOwnerAccount(profile) ? 'Platform Role' : 'Matric No.'}
                          </span>
                          <strong className={isFounderOwnerAccount(profile) ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-white'}>
                            {isFounderOwnerAccount(profile)
                              ? 'Founder & Owner · FACEPOI CAMPUS'
                              : profile.matricNumber || '—'}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">Age / Birth Date</span>
                          <strong className="text-slate-900 dark:text-white">
                            {profile.age ? `${profile.age} yrs` : '—'}
                            {profile.birthDate ? ` · ${profile.birthDate}` : profile.birthYear ? ` (${profile.birthYear})` : ''}
                          </strong>
                        </div>
                      </div>
                    )}
                    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap gap-4 text-xs">
                      <button
                        type="button"
                        onClick={() => navigateTo('privacy')}
                        className="text-[#1877F2] font-semibold hover:underline"
                      >
                        Privacy Policy
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateTo('support')}
                        className="text-[#1877F2] font-semibold hover:underline"
                      >
                        App Support &amp; Deletion Requests
                      </button>
                    </div>
                  </div>
                </div>

                {profileCropMode && profile && (
                  <ImageCropperModal
                    open={Boolean(profileCropMode)}
                    mode={profileCropMode}
                    ownerId={profile.ownerId}
                    onClose={() => setProfileCropMode(null)}
                    onUploaded={async (uploadedUrl) => {
                      if (profileCropMode === 'avatar') {
                        await handleUpdateProfile({
                          fullName: profile.fullName,
                          avatarDataUrl: uploadedUrl,
                          avatarUrl: uploadedUrl,
                        });
                      } else {
                        await handleUpdateProfile({
                          fullName: profile.fullName,
                          coverDataUrl: uploadedUrl,
                          coverUrl: uploadedUrl,
                        });
                      }
                      setProfileCropMode(null);
                    }}
                  />
                )}

                <ImageLightbox
                  src={profileLightbox?.src || null}
                  alt={profileLightbox?.alt}
                  onClose={() => setProfileLightbox(null)}
                />
              </div>
            )}

            {activeNav === 'privacy' && (
              <PrivacyPolicyView
                onBack={() => navigateTo('home')}
                onOpenSupport={() => navigateTo('support')}
              />
            )}

            {activeNav === 'support' && (
              <SupportView
                onBack={() => navigateTo('home')}
                onOpenPrivacy={() => navigateTo('privacy')}
                authEmail={user ? user.email : null}
                authUid={user ? user.uid : null}
                onSubmitSupportRequest={
                  user
                    ? async (req) => {
                        const docRef = await addDoc(collection(db, 'supportRequests'), {
                          ...req,
                          status: 'open',
                          createdAt: serverTimestamp(),
                          updatedAt: serverTimestamp(),
                        });
                        return docRef.id;
                      }
                    : undefined
                }
              />
            )}

            </Suspense>

            {/* Global Public Website Footer */}
            {activeNav !== 'messages' && (
              <footer
                className={`mt-10 pt-5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400 ${
                  activeNav === 'home' ? 'xl:hidden' : ''
                }`}
              >
                <span>
                  © {new Date().getFullYear()} <strong className="text-slate-700 dark:text-slate-200">FACEPOI CAMPUS</strong> · ONE PLATFORM. EVERY CAMPUS.
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <a
                    href="/privacy-policy"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo('privacy');
                    }}
                    className="hover:text-[#2563EB] font-medium"
                  >
                    Privacy Policy
                  </a>
                  <a
                    href="/support"
                    onClick={(e) => {
                      e.preventDefault();
                      navigateTo('support');
                    }}
                    className="hover:text-[#2563EB] font-medium"
                  >
                    Support
                  </a>
                  <a href={`mailto:${PRIMARY_ADMIN_EMAIL}`} className="hover:text-[#2563EB]">
                    {PRIMARY_ADMIN_EMAIL}
                  </a>
                </div>
              </footer>
            )}
          </main>

          {/* Right Contextual Rail (Home Feed Only) */}
          {activeNav === 'home' && (
            <RightRail
              activeUniversity={activeUniversity}
              universities={universities}
              onSelectUniversity={setActiveUniversityId}
              events={events}
              listings={listings}
              resources={resources}
              lowBandwidth={lowBandwidth}
              profile={profile}
              onOpenVerify={() => setVerifyModalOpen(true)}
              onNavigate={navigateTo}
            />
          )}
        </div>

        {/* Mobile 5-Tab Bottom Navigation (Compact h-14) */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 h-14 pb-safe bg-white/95 dark:bg-[#141C2B]/95 backdrop-blur border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-5">
          {mobileTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeNav === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id === 'create') {
                    setEditingPost(null);
                    setCreatePostPresetCategory(undefined);
                  }
                  navigateTo(tab.id);
                }}
                className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                  active ? 'text-[#1877F2]' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.4 : 1.9} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <Suspense fallback={null}>
          {verifyModalOpen && (
            <AuthVerifyModal
              open={verifyModalOpen}
              onClose={() => {
                setVerifyModalOpen(false);
                setAuthModalPreset({});
              }}
              universities={universities}
              activeUniversity={activeUniversity}
              departmentRulesByUniversity={departmentRulesByUniversity}
              onSelectUniversityId={setWatchedUniversityId}
              profile={profile}
              authUid={user?.uid || null}
              authEmail={user?.email || null}
              emailVerified={Boolean(user?.emailVerified)}
              onResendVerificationEmail={
                user
                  ? async () => {
                      await handleSendVerificationEmail(user);
                      notify(`Verification email sent to ${user.email}`);
                    }
                  : undefined
              }
              onReloadUser={
                user
                  ? async () => {
                      await user.reload();
                      notify('Account status refreshed.');
                    }
                  : undefined
              }
              onSignInGoogle={handleGoogleSignIn}
              externalGoogleAuthError={googleAuthExternalError}
              onClearExternalGoogleAuthError={() => setGoogleAuthExternalError(null)}
              onEmailAuth={handleEmailAuth}
              onPasswordReset={handlePasswordReset}
              onCheckDuplicateIdentity={handleCheckDuplicateIdentity}
              onSubmitVerification={handleSubmitVerification}
              onOpenPrivacy={() => navigateTo('privacy')}
              onOpenSupport={() => navigateTo('support')}
              initialAuthTab={authModalPreset.tab}
              initialEmailMode={authModalPreset.emailMode}
              initialEmail={authModalPreset.email}
            />
          )}
        </Suspense>

        <NotificationToastContainer
          toasts={floatingToasts}
          onDismiss={(id) => setFloatingToasts((prev) => prev.filter((t) => t.id !== id))}
          onOpenItem={handleOpenNotificationItem}
          publicProfiles={publicProfiles}
        />

        {toast && (
          <div className="fixed bottom-20 lg:bottom-6 right-4 z-50 px-4 py-2.5 rounded-xl bg-[#07152E] dark:bg-white text-white dark:text-[#07152E] text-xs font-semibold shadow-lg">
            {toast}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
