import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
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
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  BadgeCheck,
  Bell,
  BookOpen,
  Calendar,
  Compass,
  Cpu,
  FileText,
  Home,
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
  WifiOff,
  X,
} from 'lucide-react';
import {
  PRIMARY_ADMIN_EMAIL,
  auth,
  db,
  googleProvider,
  isAuthorizedAdminEmail,
} from './lib/firebase';
import type {
  AcademicResource,
  AdminAuditLogRecord,
  CampusEventItem,
  CampusPost,
  CampusStory,
  ChatMessage,
  ChatThread,
  DepartmentRuleRecord,
  FacultyDirectoryRecord,
  MarketplaceListing,
  NavSection,
  NotificationItem,
  PostComment,
  ReportRecord,
  StudentProfile,
  SupportRequest,
  UniversityRecord,
  VerificationSubmission,
} from './lib/types';
import {
  INITIAL_AAU_DEPARTMENT_RULES,
  INITIAL_AAU_FACULTIES,
  INITIAL_UNIVERSITIES,
} from './data/universities';
import { mergeDirectoryRulesById } from './lib/verificationEngine';
import { MEDIA_ASSETS } from './data/seedData';
import { formatTimestampIso } from './lib/mediaUtils';
import { FacepoiLogo } from './components/Logo';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthVerifyModal } from './components/AuthVerifyModal';
import { FeedView } from './components/FeedView';
import { RightRail } from './components/RightRail';
import { AcademicHubView } from './components/AcademicHubView';
import { MarketplaceView } from './components/MarketplaceView';
import { EventsView } from './components/EventsView';
import { MessagesView } from './components/MessagesView';
import { FacepoiAiView } from './components/FacepoiAiView';
import { ResourceManagerView } from './components/ResourceManagerView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { PrivacyPolicyView } from './components/PrivacyPolicyView';
import { SupportView } from './components/SupportView';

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
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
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
  const [composerSignal, setComposerSignal] = useState(0);

  const navigateTo = (section: NavSection) => {
    setActiveNav(section);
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
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    const onPopState = () => setActiveNav(getNavFromPathname());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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
        setNotifications([]);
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

  // Load user's private profile
  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (!snap.exists()) {
          setProfile(null);
          return;
        }
        const d = snap.data();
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
          role: d.role || 'student',
          bio: d.bio || '',
          avatarDataUrl: d.avatarDataUrl,
          joinedDate: formatTimestampIso(d.createdAt),
        });
      },
      (err) => {
        console.warn('Profile read note:', err.message);
      }
    );
    return () => unsub();
  }, [user]);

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

  // Public live collections
  useEffect(() => {
    const unsubUnis = onSnapshot(
      query(collection(db, 'universities'), where('active', '==', true), limit(50)),
      (snap) => {
        setFirestoreUniversities(
          snap.docs.map((d) => ({ id: d.id, ...d.data() } as UniversityRecord))
        );
      },
      () => {}
    );

    const unsubPosts = onSnapshot(
      query(collection(db, 'posts'), where('visibility', '==', 'public'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setPosts(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              authorId: data.authorId,
              authorName: data.authorName,
              authorHandle: data.authorHandle || 'student',
              authorFaculty: data.authorFaculty || '',
              authorVerified: Boolean(data.authorVerified),
              universityId: data.universityId,
              category: data.category,
              body: data.body,
              hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
              mediaDataUrl: data.mediaDataUrl,
              mediaType: data.mediaType,
              mediaChecksum: data.mediaChecksum,
              isOfficial: Boolean(data.isOfficial),
              visibility: data.visibility || 'public',
              likedBy: Array.isArray(data.likedBy) ? data.likedBy : [],
              repostedBy: Array.isArray(data.repostedBy) ? data.repostedBy : [],
              bookmarkedBy: Array.isArray(data.bookmarkedBy) ? data.bookmarkedBy : [],
              likesCount: Number(data.likesCount || 0),
              commentsCount: Number(data.commentsCount || 0),
              repostsCount: Number(data.repostsCount || 0),
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      (err) => console.warn('Posts listener note:', err.message)
    );

    const unsubStories = onSnapshot(
      query(collection(db, 'stories'), orderBy('createdAt', 'desc'), limit(25)),
      (snap) => {
        setStories(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              authorId: data.authorId,
              authorName: data.authorName,
              authorHandle: data.authorHandle,
              universityId: data.universityId,
              caption: data.caption,
              mediaDataUrl: data.mediaDataUrl,
              accentTheme: data.accentTheme || 'blue',
              createdAt: formatTimestampIso(data.createdAt),
              expiresAt: formatTimestampIso(data.expiresAt),
            };
          })
        );
      },
      () => {}
    );

    const unsubRes = onSnapshot(
      query(collection(db, 'academicResources'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setResources(
          snap.docs.map((d) => {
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
          })
        );
      },
      () => {}
    );

    const unsubMkt = onSnapshot(
      query(
        collection(db, 'marketplace'),
        where('status', 'in', ['active', 'reserved', 'sold']),
        orderBy('createdAt', 'desc'),
        limit(40)
      ),
      (snap) => {
        setListings(
          snap.docs.map((d) => {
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
          })
        );
      },
      () => {}
    );

    const unsubEvents = onSnapshot(
      query(collection(db, 'events'), orderBy('createdAt', 'desc'), limit(40)),
      (snap) => {
        setEvents(
          snap.docs.map((d) => {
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
          })
        );
      },
      () => {}
    );

    return () => {
      unsubUnis();
      unsubPosts();
      unsubStories();
      unsubRes();
      unsubMkt();
      unsubEvents();
    };
  }, []);

  // Load threaded comments when a post is expanded
  useEffect(() => {
    if (!activePostCommentsId) return;
    const unsub = onSnapshot(
      query(collection(db, 'posts', activePostCommentsId, 'comments'), orderBy('createdAt', 'asc'), limit(50)),
      (snap) => {
        const list: PostComment[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorId: data.authorId,
            authorName: data.authorName,
            authorHandle: data.authorHandle,
            universityShortName: data.universityShortName,
            body: data.body,
            verified: Boolean(data.verified),
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setCommentsByPost((prev) => ({ ...prev, [activePostCommentsId]: list }));
      },
      () => {}
    );
    return () => unsub();
  }, [activePostCommentsId]);

  // Authenticated private collections (threads, notifications)
  useEffect(() => {
    if (!user) return;
    const unsubThreads = onSnapshot(
      query(
        collection(db, 'threads'),
        where('participantIds', 'array-contains', user.uid),
        limit(30)
      ),
      (snap) => {
        setThreads((prev) =>
          snap.docs.map((d) => {
            const data = d.data();
            const existingMsgs = prev.find((t) => t.id === d.id)?.messages || [];
            return {
              id: d.id,
              participantIds: Array.isArray(data.participantIds) ? data.participantIds : [],
              title: data.title,
              subtitle: data.subtitle,
              universityId: data.universityId,
              isGroup: Boolean(data.isGroup),
              lastMessage: data.lastMessage,
              updatedAt: formatTimestampIso(data.updatedAt),
              messages: existingMsgs,
            };
          })
        );
      },
      () => {}
    );

    const unsubNotifs = onSnapshot(
      query(collection(db, 'notifications'), where('recipientId', '==', user.uid), limit(30)),
      (snap) => {
        setNotifications(
          snap.docs.map((d) => {
            const data = d.data();
            return {
              id: d.id,
              recipientId: data.recipientId,
              title: data.title,
              body: data.body,
              channel: data.channel,
              deliveryStatus: data.deliveryStatus,
              read: Boolean(data.read),
              createdAt: formatTimestampIso(data.createdAt),
            };
          })
        );
      },
      () => {}
    );

    return () => {
      unsubThreads();
      unsubNotifs();
    };
  }, [user]);

  // Subscribe to messages for the active thread (primitive dependency avoids listener thrashing)
  const resolvedThreadId = activeThreadId || threads[0]?.id || null;
  useEffect(() => {
    if (!user || !resolvedThreadId) return;
    const unsub = onSnapshot(
      query(collection(db, 'threads', resolvedThreadId, 'messages'), orderBy('createdAt', 'asc'), limit(80)),
      (snap) => {
        const msgs: ChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            senderId: data.senderId,
            senderName: data.senderName,
            body: data.body,
            mediaDataUrl: data.mediaDataUrl,
            mediaType: data.mediaType,
            createdAt: formatTimestampIso(data.createdAt),
          };
        });
        setThreads((prev) => prev.map((t) => (t.id === resolvedThreadId ? { ...t, messages: msgs } : t)));
      },
      () => {}
    );
    return () => unsub();
  }, [user, resolvedThreadId]);

  // Admin queues & bounded real stats
  useEffect(() => {
    if (!isAdmin) return;
    const unsubQueue = onSnapshot(
      query(collection(db, 'verificationRequests'), limit(50)),
      (snap) => {
        setVerificationQueue(
          snap.docs.map((d) => {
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
          })
        );
      },
      () => {}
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

  // Auth handlers
  const handleGoogleSignIn = async () => {
    await signInWithPopup(auth, googleProvider);
    notify('Signed in with Google.');
  };

  const handleEmailAuth = async (
    mode: 'signin' | 'signup',
    email: string,
    password: string,
    fullName?: string
  ) => {
    if (mode === 'signup') {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      if (fullName) await updateProfile(cred.user, { displayName: fullName });
      await sendEmailVerification(cred.user);
      notify('Account created! Please verify your email address before posting.');
    } else {
      await signInWithEmailAndPassword(auth, email, password);
      notify('Signed in successfully.');
    }
  };

  const handleCheckDuplicateIdentity = async (identityKey: string): Promise<boolean> => {
    try {
      const snap = await getDoc(doc(db, 'identityIndex', identityKey));
      if (!snap.exists()) return false;
      return snap.data().ownerId !== user?.uid;
    } catch {
      return false;
    }
  };

  const handleSubmitVerification = async (
    sub: Omit<VerificationSubmission, 'id' | 'submittedAt'>
  ) => {
    if (!user) throw new Error('Sign in required.');
    if (!user.emailVerified) {
      throw new Error('Verify your email address first so Firestore rules authorize this submission.');
    }

    // Reserve deterministic identity key to prevent duplicate matriculation records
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
    await setDoc(doc(db, 'publicProfiles', user.uid), {
      ownerId: user.uid,
      displayName: sub.fullName,
      handle,
      universityId: sub.universityId,
      universityShortName: uni.shortName,
      faculty: sub.faculty,
      department: sub.department,
      level: sub.level,
      ...(sub.studentCategory ? { studentCategory: sub.studentCategory } : {}),
      ...(typeof sub.admissionYear === 'number' ? { admissionYear: sub.admissionYear } : {}),
      verificationStatus: sub.status,
      bio: profile?.bio || '',
      updatedAt: serverTimestamp(),
    });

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

    await addDoc(collection(db, 'notifications'), {
      recipientId: user.uid,
      title: 'Verification request received',
      body: `Status: ${sub.status.replace('_', ' ')}. Track updates here inside FACEPOI CAMPUS.`,
      channel: 'in_app',
      deliveryStatus: 'delivered',
      read: false,
      createdAt: serverTimestamp(),
    });
    notify('Verification request submitted to Firestore.');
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

  // Post CRUD
  const handleCreatePost = async (payload: {
    body: string;
    category: CampusPost['category'];
    visibility: 'public' | 'campus_only';
    mediaDataUrl?: string;
    mediaType?: 'image';
    mediaChecksum?: string;
  }) => {
    if (!user || !user.emailVerified) {
      throw new Error('Sign in with a verified email account to post.');
    }
    const hashtags = Array.from(new Set(payload.body.match(/#[a-zA-Z0-9_]+/g) || [])).slice(0, 10);
    await addDoc(collection(db, 'posts'), {
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || user.email?.split('@')[0] || 'Student',
      authorHandle: profile?.handle || user.email?.split('@')[0] || 'student',
      authorFaculty: profile?.faculty || activeUniversity.shortName,
      authorVerified: profile?.verificationStatus === 'verified',
      universityId: activeUniversity.id,
      category: payload.category,
      body: payload.body,
      hashtags,
      ...(payload.mediaDataUrl ? { mediaDataUrl: payload.mediaDataUrl, mediaType: payload.mediaType || 'image' } : {}),
      ...(payload.mediaChecksum ? { mediaChecksum: payload.mediaChecksum } : {}),
      isOfficial: isAdmin && payload.category === 'announcement',
      visibility: 'public',
      likedBy: [],
      repostedBy: [],
      bookmarkedBy: [],
      likesCount: 0,
      commentsCount: 0,
      repostsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    notify('Post published live.');
  };

  const handleToggleLike = async (post: CampusPost) => {
    if (!user) return;
    const liked = post.likedBy.includes(user.uid);
    await updateDoc(doc(db, 'posts', post.id), {
      likedBy: liked ? arrayRemove(user.uid) : arrayUnion(user.uid),
      likesCount: increment(liked ? -1 : 1),
      updatedAt: serverTimestamp(),
    });
  };

  const handleToggleRepost = async (post: CampusPost) => {
    if (!user) return;
    const reposted = post.repostedBy.includes(user.uid);
    await updateDoc(doc(db, 'posts', post.id), {
      repostedBy: reposted ? arrayRemove(user.uid) : arrayUnion(user.uid),
      repostsCount: increment(reposted ? -1 : 1),
      updatedAt: serverTimestamp(),
    });
  };

  const handleToggleBookmark = async (post: CampusPost) => {
    if (!user) return;
    const saved = post.bookmarkedBy.includes(user.uid);
    await updateDoc(doc(db, 'posts', post.id), {
      bookmarkedBy: saved ? arrayRemove(user.uid) : arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });
    notify(saved ? 'Removed from bookmarks.' : 'Saved to bookmarks.');
  };

  const handleAddComment = async (post: CampusPost, body: string) => {
    if (!user) return;
    await addDoc(collection(db, 'posts', post.id, 'comments'), {
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || 'Student',
      authorHandle: profile?.handle || 'student',
      universityShortName: activeUniversity.shortName,
      body,
      verified: profile?.verificationStatus === 'verified',
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'posts', post.id), {
      commentsCount: increment(1),
      updatedAt: serverTimestamp(),
    });
  };

  const handleCreateStory = async (payload: {
    caption: string;
    accentTheme: CampusStory['accentTheme'];
    mediaDataUrl?: string;
  }) => {
    if (!user) return;
    const expires = Timestamp.fromDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
    await addDoc(collection(db, 'stories'), {
      authorId: user.uid,
      authorName: profile?.fullName || user.displayName || 'Student',
      authorHandle: profile?.handle || 'student',
      universityId: activeUniversity.id,
      caption: payload.caption,
      ...(payload.mediaDataUrl ? { mediaDataUrl: payload.mediaDataUrl } : {}),
      accentTheme: payload.accentTheme,
      createdAt: serverTimestamp(),
      expiresAt: expires,
    });
    notify('Campus story published (24h).');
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
    await addDoc(collection(db, 'events'), {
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
    notify('Entry published live.');
  };

  const handleToggleRsvp = async (item: CampusEventItem) => {
    if (!user) return;
    const going = item.attendeeIds.includes(user.uid);
    await updateDoc(doc(db, 'events', item.id), {
      attendeeIds: going ? arrayRemove(user.uid) : arrayUnion(user.uid),
    });
  };

  // Messaging CRUD
  const handleCreateThread = async (title: string, isGroup: boolean) => {
    if (!user) return;
    const ref = await addDoc(collection(db, 'threads'), {
      participantIds: [user.uid],
      title,
      subtitle: `${activeUniversity.shortName} · Created by ${profile?.fullName || user.displayName || 'Student'}`,
      universityId: activeUniversity.id,
      isGroup,
      lastMessage: 'Conversation created',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    setActiveThreadId(ref.id);
  };

  const handleSendMessage = async (
    threadId: string,
    body: string,
    mediaDataUrl?: string,
    mediaType?: 'image'
  ) => {
    if (!user) return;
    await addDoc(collection(db, 'threads', threadId, 'messages'), {
      senderId: user.uid,
      senderName: profile?.fullName || user.displayName || 'Student',
      body,
      ...(mediaDataUrl ? { mediaDataUrl, mediaType: mediaType || 'image' } : {}),
      createdAt: serverTimestamp(),
    });
    await updateDoc(doc(db, 'threads', threadId), {
      lastMessage: body.slice(0, 120),
      updatedAt: serverTimestamp(),
    });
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
  const handleReviewVerification = async (
    req: VerificationSubmission,
    decision: 'verified' | 'rejected',
    note: string,
    correction?: { faculty?: string; department?: string }
  ) => {
    const nextFaculty = correction?.faculty?.trim() || req.faculty;
    const nextDepartment = correction?.department?.trim() || req.department;
    const assignmentChanged = nextFaculty !== req.faculty || nextDepartment !== req.department;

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
    await addDoc(collection(db, 'notifications'), {
      recipientId: req.ownerId,
      title: `Verification ${decision}`,
      body: assignmentChanged
        ? `${note} Updated assignment: ${nextFaculty} / ${nextDepartment}.`
        : note,
      channel: 'in_app',
      deliveryStatus: 'delivered',
      read: false,
      createdAt: serverTimestamp(),
    });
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

  const unreadCount = notifications.filter((n) => !n.read).length;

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
    { id: 'discover', label: 'Discover Campuses', icon: Compass },
    { id: 'academics', label: 'Academic Hub', icon: BookOpen },
    { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag },
    { id: 'events', label: 'Events & News', icon: Calendar },
    { id: 'messages', label: 'Messages', icon: MessageSquare },
    { id: 'ai', label: 'FACEPOI Campus AI', icon: Sparkles },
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
                className="w-9 h-9 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-xs font-bold flex items-center justify-center shrink-0 hover:opacity-95 transition-opacity"
              >
                {userInitials}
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
          <aside className="hidden lg:flex flex-col w-[260px] shrink-0 py-4 pl-3 pr-1 gap-0.5 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto no-scrollbar">
            {/* Personal Profile Shortcut Row */}
            <button
              type="button"
              onClick={() => (user ? navigateTo('profile') : setVerifyModalOpen(true))}
              className="flex items-center gap-3 px-2.5 py-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] text-left transition-colors mb-1"
            >
              <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white text-xs font-bold flex items-center justify-center shrink-0">
                {userInitials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1">
                  <span>{profile?.fullName || user?.displayName || 'Sign In / Verify ID'}</span>
                  {profile?.verificationStatus === 'verified' && (
                    <BadgeCheck className="w-3.5 h-3.5 text-[#1877F2] shrink-0" />
                  )}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {activeUniversity.shortName} · {user ? 'Student Profile' : 'Join your campus'}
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
                  onClick={() => navigateTo(item.id)}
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

          {/* Center Main Content Column */}
          <main
            className={`flex-1 min-w-0 mx-auto w-full px-3 sm:px-4 py-4 pb-20 lg:pb-8 ${
              activeNav === 'home' ? 'max-w-[680px]' : 'max-w-5xl'
            }`}
          >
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
                authUid={user?.uid || null}
                profile={profile}
                isAdmin={isAdmin}
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreatePost={handleCreatePost}
                onDeletePost={async (id) => {
                  await deleteDoc(doc(db, 'posts', id));
                  notify('Post deleted.');
                }}
                onToggleLike={handleToggleLike}
                onToggleRepost={handleToggleRepost}
                onToggleBookmark={handleToggleBookmark}
                onAddComment={handleAddComment}
                onCreateStory={handleCreateStory}
                onReportPost={(post, reason) =>
                  handleCreateReport('post', post.id, post.body.slice(0, 60), reason)
                }
                openComposerSignal={composerSignal}
                onComposerSignalHandled={() => setComposerSignal(0)}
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
                  await deleteDoc(doc(db, 'academicResources', id));
                  notify('Resource deleted.');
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
                  await deleteDoc(doc(db, 'marketplace', id));
                  notify('Listing removed.');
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
                  await deleteDoc(doc(db, 'events', id));
                  notify('Entry deleted.');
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
                onOpenVerify={() => setVerifyModalOpen(true)}
                onCreateThread={handleCreateThread}
                onSendMessage={handleSendMessage}
              />
            )}

            {activeNav === 'ai' && (
              <FacepoiAiView activeUniversity={activeUniversity} profile={profile} />
            )}

            {activeNav === 'resources' && (
              <ResourceManagerView
                isAdmin={isAdmin}
                getAdminToken={getAdminToken}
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
              <div className="space-y-4">
                <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">Notifications</h1>
                {notifications.length === 0 ? (
                  <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center text-sm text-slate-500">
                    No live notifications yet. Verification updates and alerts appear here in real time.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        className={`p-4 rounded-2xl border flex items-start justify-between gap-3 ${
                          n.read
                            ? 'bg-white dark:bg-[#0F1D33] border-slate-200 dark:border-slate-800'
                            : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800'
                        }`}
                      >
                        <div>
                          <p className="text-sm font-bold text-slate-900 dark:text-white">{n.title}</p>
                          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.body}</p>
                          <p className="text-[11px] text-slate-400 mt-1">Channel: {n.channel} · {n.deliveryStatus}</p>
                        </div>
                        {!n.read && (
                          <button
                            type="button"
                            onClick={() => updateDoc(doc(db, 'notifications', n.id), { read: true })}
                            className="text-xs font-semibold text-[#2563EB] shrink-0"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeNav === 'profile' && (
              <div className="space-y-4 max-w-3xl mx-auto">
                <div className="fb-card rounded-2xl overflow-hidden">
                  <div className="relative h-40 sm:h-48 gradient-campus-hero overflow-hidden">
                    {!lowBandwidth && (
                      <img
                        src={MEDIA_ASSETS.heroCampus}
                        alt={activeUniversity.name}
                        className="w-full h-full object-cover opacity-55 mix-blend-luminosity"
                      />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#07152E]/80 via-[#07152E]/20 to-transparent" />
                  </div>
                  <div className="px-5 pb-5 -mt-12 relative z-10 space-y-4">
                    <div className="flex flex-wrap items-end justify-between gap-3">
                      <div className="flex items-end gap-3.5 min-w-0">
                        <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#07152E] to-[#1877F2] text-white border-4 border-white dark:border-[#141C2B] flex items-center justify-center text-2xl font-extrabold shadow-md shrink-0">
                          {userInitials}
                        </div>
                        <div className="pb-1 min-w-0">
                          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5 leading-tight">
                            <span className="truncate">{profile?.fullName || user?.displayName || 'Guest Student'}</span>
                            {profile?.verificationStatus === 'verified' && (
                              <BadgeCheck className="w-5 h-5 text-[#1877F2] shrink-0" />
                            )}
                          </h1>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {user?.email || 'Not signed in'} · {activeUniversity.name}
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pb-1">
                        <button
                          type="button"
                          onClick={() => setVerifyModalOpen(true)}
                          className="h-9 px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold transition-colors"
                        >
                          {user ? 'Update Verification' : 'Sign In / Verify'}
                        </button>
                        {user && (
                          <button
                            type="button"
                            onClick={() => signOut(auth)}
                            className="h-9 inline-flex items-center gap-1.5 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] hover:bg-slate-200 dark:hover:bg-[#253249] text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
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
                          <span className="text-slate-400 block mb-0.5">Category</span>
                          <strong className="text-slate-900 dark:text-white">
                            {profile.studentCategory ? profile.studentCategory.replace(/_/g, ' ') : 'Current student'}
                          </strong>
                        </div>
                        <div>
                          <span className="text-slate-400 block mb-0.5">Admission Year</span>
                          <strong className="text-slate-900 dark:text-white">
                            {profile.admissionYear || '—'}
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
                authEmail={user?.emailVerified ? user.email : null}
                authUid={user?.emailVerified ? user.uid : null}
                onSubmitSupportRequest={
                  user?.emailVerified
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

            {/* Global Public Website Footer */}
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
                    navigateTo('home');
                    setComposerSignal((s) => s + 1);
                  } else {
                    navigateTo(tab.id);
                  }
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

        <AuthVerifyModal
          open={verifyModalOpen}
          onClose={() => setVerifyModalOpen(false)}
          universities={universities}
          activeUniversity={activeUniversity}
          departmentRulesByUniversity={departmentRulesByUniversity}
          onSelectUniversityId={setWatchedUniversityId}
          profile={profile}
          authUid={user?.uid || null}
          authEmail={user?.email || null}
          onSignInGoogle={handleGoogleSignIn}
          onEmailAuth={handleEmailAuth}
          onCheckDuplicateIdentity={handleCheckDuplicateIdentity}
          onSubmitVerification={handleSubmitVerification}
          onOpenPrivacy={() => navigateTo('privacy')}
          onOpenSupport={() => navigateTo('support')}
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
