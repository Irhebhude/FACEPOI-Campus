export type VerificationStatus =
  | 'unverified'
  | 'pending'
  | 'manual_review'
  | 'verified'
  | 'rejected'
  | 'source_unavailable'
  | 'expired';

export type VerificationMode =
  | 'manual_review'
  | 'institutional_email'
  | 'authorized_api'
  | 'portal_check';

export type PartnershipStatus =
  | 'independent_community'
  | 'pending_authorization'
  | 'authorized_partner';

export type UserRole =
  | 'student'
  | 'moderator'
  | 'university_admin'
  | 'platform_owner'
  | 'FOUNDER_OWNER';

export type NavSection =
  | 'home'
  | 'stories'
  | 'discover'
  | 'create'
  | 'messages'
  | 'profile'
  | 'settings'
  | 'notifications'
  | 'academics'
  | 'marketplace'
  | 'events'
  | 'ai'
  | 'resources'
  | 'admin'
  | 'monetisation'
  | 'privacy'
  | 'support';

export type DepartmentCodeStatus =
  | 'confirmed'
  | 'documented_historical'
  | 'alternative_historical'
  | 'unconfirmed'
  | 'historical_only'
  | 'no_independent_code';

export type YearFormatMode = '2_digit' | '4_digit' | 'both';

export type StudentCategory =
  | 'current_student'
  | 'graduate_alumni'
  | 'postgraduate'
  | 'former_student';

export type FormatValidationStatus =
  | 'matched_confirmed_rule'
  | 'matched_historical_rule'
  | 'historical_verification_required'
  | 'unconfirmed_department_code'
  | 'no_independent_code'
  | 'mismatch'
  | 'missing';

export interface HistoricalMatricPattern {
  label: string;
  pattern: string;
  example: string;
  applicableYears?: string;
}

export interface DepartmentRuleRecord {
  id: string;
  universityId: string;
  facultyName: string;
  facultyPrefix: string;
  departmentName: string;
  deptCode: string;
  codeStatus: DepartmentCodeStatus;
  hasIndependentCode?: boolean;
  applicableYears?: string;
  pattern?: string;
  example?: string;
  historicalPatterns?: HistoricalMatricPattern[];
  yearFormats: YearFormatMode;
  serialDigits: number;
  sourceNote?: string;
  verificationSourceUrl?: string;
  verifiedAt?: string;
  verifiedBy?: string;
  active: boolean;
  updatedAt?: string;
}

export interface FacultyDirectoryRecord {
  id: string;
  universityId: string;
  name: string;
  officialPrefix: string;
  prefixStatus: 'confirmed' | 'documented_historical' | 'unconfirmed';
  sourceNote?: string;
  verificationSourceUrl?: string;
  verifiedAt?: string;
  verifiedBy?: string;
  active: boolean;
  updatedAt?: string;
}

export interface AdminAuditLogRecord {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  entityType: 'department_rule' | 'faculty' | 'university' | 'verification_request' | 'directory_import';
  entityId: string;
  universityId: string;
  summary: string;
  beforeSummary?: string;
  afterSummary?: string;
  createdAt: string;
}

export interface FacultyRecord {
  name: string;
  departments: string[];
}

export interface UniversityRecord {
  id: string;
  name: string;
  shortName: string;
  country: string;
  region: string;
  city: string;
  domain: string;
  matricPattern: string;
  matricExample: string;
  verificationMode: VerificationMode;
  partnershipStatus: PartnershipStatus;
  active: boolean;
  launchCampus?: boolean;
  faculties: string[];
  facultyDepartments?: FacultyRecord[];
  sourceNote?: string;
}

export interface StudentProfile {
  ownerId: string;
  fullName: string;
  handle: string;
  email: string;
  universityId: string;
  faculty: string;
  department: string;
  level: string;
  studentCategory?: StudentCategory;
  admissionYear?: number;
  matricNumber?: string;
  identityKey?: string;
  verificationStatus: VerificationStatus;
  role: UserRole;
  isFounderOwner?: boolean;
  founderBadgeLabel?: 'FOUNDER & OWNER';
  platformPosition?: string;
  platformName?: string;
  bio: string;
  avatarDataUrl?: string;
  avatarUrl?: string;
  coverDataUrl?: string;
  coverUrl?: string;
  age?: number;
  birthYear?: number;
  birthDate?: string;
  isOnline?: boolean;
  lastSeenAt?: string;
  joinedDate: string;
}

export interface PublicProfileCard {
  ownerId: string;
  displayName: string;
  handle: string;
  universityId: string;
  universityShortName?: string;
  faculty?: string;
  department?: string;
  level?: string;
  studentCategory?: StudentCategory;
  admissionYear?: number;
  matricNumber?: string;
  verificationStatus: VerificationStatus;
  role?: UserRole;
  isFounderOwner?: boolean;
  founderBadgeLabel?: 'FOUNDER & OWNER';
  platformPosition?: string;
  platformName?: string;
  bio?: string;
  avatarDataUrl?: string;
  avatarUrl?: string;
  coverDataUrl?: string;
  coverUrl?: string;
  age?: number;
  birthYear?: number;
  birthDate?: string;
  isOnline?: boolean;
  lastSeenAt?: string;
}

export interface VerificationSubmission {
  id: string;
  ownerId: string;
  fullName: string;
  email: string;
  universityId: string;
  country: string;
  faculty: string;
  department: string;
  level: string;
  studentCategory?: StudentCategory;
  admissionYear?: number;
  matricNumber: string;
  evidenceMethod: 'institutional_email' | 'student_id_document' | 'manual_review' | 'authorized_api' | 'ai_model_validated';
  institutionalEmail?: string;
  aiAdvisoryNote?: string;
  formatValidationStatus?: FormatValidationStatus;
  matchedRuleLabel?: string;
  status: Exclude<VerificationStatus, 'unverified'>;
  reviewNote?: string;
  submittedAt: string;
  identityKey: string;
}

export interface PostComment {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle?: string;
  authorAvatar?: string;
  universityShortName: string;
  body: string;
  createdAt: string;
  verified: boolean;
  authorIsFounderOwner?: boolean;
}

export interface PostMediaItem {
  url: string;
  type: 'image' | 'video';
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
  checksum?: string;
}

export interface PostPollOption {
  id: string;
  text: string;
  voterIds: string[];
}

export interface PostPoll {
  question: string;
  options: PostPollOption[];
  expiresAt?: string;
}

export interface PostDraft {
  id: string;
  ownerId: string;
  universityId: string;
  category: CampusPost['category'];
  department?: string;
  body: string;
  tags: string[];
  mentions: string[];
  feeling?: string;
  activity?: string;
  location?: string;
  gifUrl?: string;
  visibility: 'public' | 'campus_only';
  poll?: PostPoll;
  mediaItems?: PostMediaItem[];
  updatedAt: string;
}

export interface CampusPost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorAvatar?: string;
  authorFaculty: string;
  authorVerified: boolean;
  authorIsFounderOwner?: boolean;
  universityId: string;
  department?: string;
  category: 'campus' | 'academic' | 'announcement' | 'journalism' | 'discussion';
  body: string;
  hashtags: string[];
  tags?: string[];
  mentions?: string[];
  feeling?: string;
  activity?: string;
  location?: string;
  gifUrl?: string;
  poll?: PostPoll;
  mediaDataUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  mediaChecksum?: string;
  mediaItems?: PostMediaItem[];
  isOfficial: boolean;
  visibility: 'public' | 'campus_only';
  isEdited?: boolean;
  editedAt?: string;
  likedBy: string[];
  repostedBy: string[];
  bookmarkedBy: string[];
  likesCount: number;
  commentsCount: number;
  repostsCount: number;
  createdAt: string;
  comments?: PostComment[];
}

export interface CampusStory {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle?: string;
  authorAvatar?: string;
  authorIsFounderOwner?: boolean;
  universityId: string;
  caption: string;
  mediaDataUrl?: string;
  mediaUrl?: string;
  mediaType?: 'text' | 'image' | 'video';
  accentTheme: 'navy' | 'blue' | 'cyan' | 'violet';
  visibility?: 'public' | 'campus_only';
  viewerIds?: string[];
  viewsCount?: number;
  reactions?: Record<string, string[]>;
  repliesCount?: number;
  createdAt: string;
  expiresAt: string;
}

export interface AcademicResource {
  id: string;
  contributorId: string;
  contributorName: string;
  universityId: string;
  faculty: string;
  department: string;
  courseCode: string;
  title: string;
  description?: string;
  resourceType: 'lecture_note' | 'past_question' | 'study_guide' | 'timetable' | 'exam_notice';
  level: string;
  resourceUrl?: string;
  fileName?: string;
  fileSizeBytes?: number;
  fileChecksum?: string;
  verified: boolean;
  downloads: number;
  createdAt: string;
}

export interface MarketplaceListing {
  id: string;
  sellerId: string;
  sellerName: string;
  sellerVerified: boolean;
  universityId: string;
  listingType: 'product' | 'service' | 'accommodation' | 'roommate';
  title: string;
  description: string;
  priceNgn: number;
  priceUnit?: string;
  location: string;
  facilities?: string[];
  imageDataUrl?: string;
  status: 'active' | 'reserved' | 'sold' | 'flagged';
  verifiedListing: boolean;
  createdAt: string;
}

export interface CampusEventItem {
  id: string;
  authorId: string;
  organizer: string;
  universityId: string;
  kind: 'event' | 'news' | 'scholarship' | 'internship' | 'job' | 'lost_found';
  title: string;
  summary: string;
  dateLabel: string;
  venue: string;
  externalUrl?: string;
  deadlineLabel?: string;
  isOfficialAnnouncement: boolean;
  attendeeIds: string[];
  createdAt: string;
}

export interface MessageReplyPreview {
  messageId: string;
  senderId: string;
  senderName: string;
  snippet: string;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  senderAvatar?: string;
  senderIsFounderOwner?: boolean;
  body: string;
  mediaDataUrl?: string;
  mediaUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  fileName?: string;
  mimeType?: string;
  durationSec?: number;
  replyTo?: MessageReplyPreview;
  forwardedFrom?: string;
  isEdited?: boolean;
  editedAt?: string;
  deletedFor?: string[];
  deletedForEveryone?: boolean;
  deletedAt?: string;
  deletedBy?: string;
  reactions?: Record<string, string[]>;
  pinnedBy?: string[];
  deliveredTo?: string[];
  readBy?: string[];
  createdAt: string;
}

export interface ChatThread {
  id: string;
  participantIds: string[];
  title: string;
  subtitle?: string;
  universityId: string;
  isGroup: boolean;
  lastMessage?: string;
  lastMessageSenderId?: string;
  typingBy?: Record<string, string>;
  unreadCounts?: Record<string, number>;
  archivedBy?: string[];
  mutedBy?: string[];
  blockedBy?: string[];
  pinnedMessageIds?: string[];
  deletedMessageIds?: string[];
  updatedAt: string;
  messages: ChatMessage[];
}

export type NotificationCategory =
  | 'messages'
  | 'social'
  | 'followers'
  | 'security'
  | 'campus'
  | 'ai'
  | 'verification'
  | 'system';

export type NotificationEventType =
  // Messaging
  | 'message_private'
  | 'message_group'
  | 'message_reply'
  | 'message_reaction'
  | 'message_mention'
  | 'message_request'
  | 'message_missed'
  | 'group_invitation'
  // Social activity
  | 'post_like'
  | 'comment_like'
  | 'post_comment'
  | 'comment_reply'
  | 'post_share'
  | 'mention'
  | 'tag'
  | 'story_reaction'
  | 'shared_interaction'
  // Profile & Followers
  | 'new_follower'
  | 'follow_request'
  | 'follow_accepted'
  | 'profile_warning'
  | 'account_activity'
  // Security & Account updates
  | 'security_new_signin'
  | 'security_unusual_signin'
  | 'security_new_device'
  | 'security_password_changed'
  | 'security_email_changed'
  | 'security_recovery'
  | 'security_warning'
  | 'security_admin_announcement'
  // Campus & University updates
  | 'campus_university_announcement'
  | 'campus_faculty_announcement'
  | 'campus_department_announcement'
  | 'campus_class_update'
  | 'campus_event'
  | 'campus_academic'
  | 'campus_community'
  // FACEPOI Campus AI
  | 'ai_task_completed'
  | 'ai_alert'
  | 'ai_verification_result'
  | 'ai_system_notification'
  // System
  | 'system_general';

export interface NotificationItem {
  id: string;
  recipientId: string;
  title: string;
  body: string;
  channel: 'in_app' | 'push' | 'email' | 'sms';
  deliveryStatus: 'queued' | 'delivered' | 'failed' | 'not_configured';
  createdAt: string;
  read: boolean;
  category?: NotificationCategory;
  eventType?: NotificationEventType;
  senderId?: string;
  senderName?: string;
  senderAvatar?: string;
  senderHandle?: string;
  senderIsFounderOwner?: boolean;
  targetType?:
    | 'post'
    | 'comment'
    | 'message'
    | 'thread'
    | 'profile'
    | 'event'
    | 'resource'
    | 'listing'
    | 'verification'
    | 'settings'
    | 'ai';
  targetId?: string;
  targetUniversityId?: string;
  actionUrl?: string;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  idempotencyKey?: string;
  metadata?: Record<string, any>;
}

export interface NotificationPreferences {
  userId: string;
  // Messaging
  messages: boolean;
  messageReactions: boolean;
  messageMentions: boolean;
  // Social activity
  likes: boolean;
  comments: boolean;
  replies: boolean;
  shares: boolean;
  // Profile & Followers
  followers: boolean;
  followRequests: boolean;
  mentions: boolean;
  tags: boolean;
  // Campus & Academic
  campusAnnouncements: boolean;
  academicAnnouncements: boolean;
  campusEvents: boolean;
  // AI Alerts
  aiAlerts: boolean;
  // Security Alerts (CRITICAL: cannot be disabled by user for account security)
  securityAlerts: boolean;
  // Delivery channels
  inAppPopups: boolean;
  pushNotifications: boolean;
  emailNotifications: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  // Quiet hours
  quietHoursEnabled: boolean;
  quietHoursStart: string; // e.g. "22:00"
  quietHoursEnd: string; // e.g. "07:00"
  // Privacy & Muting
  messagePreview: 'full' | 'sender_only' | 'hidden';
  mutedUserIds?: string[];
  mutedThreadIds?: string[];
  updatedAt: string;
}

export interface DeviceTokenRegistration {
  token: string;
  userId: string;
  platform: 'web' | 'android' | 'ios';
  deviceName?: string;
  userAgent?: string;
  registeredAt: string;
  lastSeenAt: string;
  active: boolean;
}

export type ProviderCategoryId =
  | 'ai_llm'
  | 'ai_vision'
  | 'ocr'
  | 'database'
  | 'backend_hosting'
  | 'api_hosting'
  | 'auth'
  | 'object_storage'
  | 'image_hosting'
  | 'video_storage'
  | 'audio_storage'
  | 'document_storage'
  | 'cdn'
  | 'realtime'
  | 'push'
  | 'email'
  | 'sms'
  | 'caching'
  | 'workers'
  | 'queues'
  | 'search'
  | 'analytics'
  | 'monitoring'
  | 'backup';

export type ResetSchedule = 'daily' | 'weekly' | 'monthly' | 'annual';

export type ProviderStatus =
  | 'connected_active'
  | 'connected_standby'
  | 'quota_exhausted'
  | 'rate_limited'
  | 'temporarily_unavailable'
  | 'awaiting_credentials'
  | 'renewal_pending'
  | 'disabled'
  | 'incompatible'
  | 'configuration_required';

export type SocialNetworkPolicy = 'yes' | 'conditional' | 'no' | 'unknown';

export type ProviderLifecycleStage =
  | 'discovered'
  | 'adapter_implemented'
  | 'live_connected'
  | 'failover_ready';

export type OperationalStatusLabel =
  | 'Discovered'
  | 'Eligibility Confirmed'
  | 'Eligibility Verified'
  | 'Awaiting Deployment'
  | 'Installed'
  | 'Awaiting Credentials'
  | 'Configured'
  | 'Authentication Verified'
  | 'Connection Tested'
  | 'Operational'
  | 'Rate Limited'
  | 'Quota Warning'
  | 'Quota Exhausted'
  | 'Temporarily Unavailable'
  | 'Disabled'
  | 'Integration Failed';

export type RegionContinent =
  | 'Africa'
  | 'North America'
  | 'South America'
  | 'Europe'
  | 'Asia'
  | 'Oceania'
  | 'Global';

export type NigeriaSupportPolicy = 'yes' | 'conditional' | 'no' | 'unknown';

export type IntegrationMethod =
  | 'rest_api'
  | 'sdk'
  | 'webhook'
  | 'self_hosted'
  | 'static_host'
  | 'smtp'
  | 'oauth';

export type ProviderHostingType =
  | 'core_runtime'
  | 'hosted_free_recurring'
  | 'public_keyless_service'
  | 'auto_installable_oss'
  | 'self_hosted_oss'
  | 'excluded';

export type ZeroCredentialClass =
  | 'A_public_service'
  | 'B_installable_oss'
  | 'C_self_hosted_oss'
  | 'D_not_eligible';

export interface SelfHostedResourceRequirements {
  cpu: string;
  ram: string;
  storage: string;
  network: string;
}

export interface VerificationSteps {
  dns: boolean;
  https: boolean;
  auth: boolean;
  request: boolean;
  response: boolean;
  rateLimits: boolean;
}

export type FailureClassification =
  | 'rate_limited'
  | 'quota_exhausted'
  | 'timeout'
  | 'malformed_response'
  | 'capacity_error'
  | 'auth_failed'
  | 'connectivity_error'
  | 'upstream_5xx'
  | 'unknown_error';

export type QuotaVisibility =
  | 'verified_headers'
  | 'documented_limit'
  | 'quota_unverified';

export interface ProviderAuditRecord {
  providerId: string;
  providerName: string;
  capabilityPool: string;
  endpointValid: boolean;
  authRequirement: 'none_public' | 'self_hosted_oss' | 'configured' | 'awaiting_credentials';
  availableForRouting: boolean;
  exclusionReason: string | null;
  responseFormatValid: boolean;
  quotaVisibility: QuotaVisibility;
  nigeriaAccessible: boolean;
  commercialPermitted: boolean;
  compatibleAlternativesCount: number;
}

export type ProviderRecoveryStage =
  | 'healthy'
  | 'preparing'
  | 'cooldown'
  | 'probing'
  | 'canary_ramp'
  | 'exhausted';

export interface ProviderCompatibilityProfile {
  capabilityPool: string;
  inputFormats?: string[];
  outputFormats?: string[];
  supportedLanguages?: string[];
  supportsNigeria?: boolean;
  freshnessTier?: 'realtime' | 'daily' | 'periodic' | 'static';
  requiresIdempotencyForRetry?: boolean;
}

export interface ProviderHistoryEntry {
  id: string;
  timestamp: string;
  eventType:
    | 'threshold_70'
    | 'prepare_80'
    | 'prefer_switch_85'
    | 'hard_stop_95'
    | 'exhausted_100'
    | 'failover_triggered'
    | 'failover_succeeded'
    | 'failover_failed'
    | 'cooldown_started'
    | 'recovery_probe'
    | 'canary_promoted'
    | 'flap_detected'
    | 'restored';
  detail: string;
  latencyMs?: number | null;
  targetProviderId?: string | null;
  failureClass?: FailureClassification;
}

export interface ProviderEntry {
  id: string;
  name: string;
  category: ProviderCategoryId;
  freeTierEligible: boolean;
  paidOnly?: boolean;
  isRecurringFree?: boolean;
  hostingType?: ProviderHostingType;
  zeroCredClass?: ZeroCredentialClass;
  corsCompatible?: 'yes' | 'no' | 'unknown' | 'server_proxy';
  probeEndpointUrl?: string;
  probeAccept?: string;
  packageName?: string;
  resourceRequirements?: SelfHostedResourceRequirements;
  discoveredFrom?: string;
  needsBillingReview?: boolean;
  websiteUrl?: string;
  pricingUrl?: string;
  regions?: string[];
  socialNetworkPermitted?: SocialNetworkPolicy;
  socialNetworkPolicyNote?: string;
  billingRequired?: boolean;
  overagesCanBeDisabled?: 'yes' | 'hard_cap' | 'no' | 'unknown';
  quotaShared?: boolean;
  exclusionReason?: string;
  adapterImplemented?: boolean;
  lifecycleStage?: ProviderLifecycleStage;
  preExhaustionThresholdPct?: number;
  prepareThresholdPct?: number;
  warningThresholdsPct?: number[];
  hardStopThresholdPct?: number;
  expansionBatch?: string;
  domainGroup?: string;
  hqRegion?: RegionContinent;
  nigeriaSupported?: NigeriaSupportPolicy;
  monthlyQuotaLabel?: string;
  dailyQuotaLabel?: string;
  rollingQuotaLabel?: string;
  integrationMethod?: IntegrationMethod;
  geographicRestrictions?: string;
  freeTierRestrictions?: string;
  commercialUseEligible?: boolean;
  operationalStatusLabel?: OperationalStatusLabel;
  rateLimitRemaining?: number | null;
  rateLimitResetAt?: string | null;
  lastConnectionTestResult?: string | null;
  dnsResolved?: boolean | null;
  dnsAddress?: string | null;
  httpStatusCode?: number | null;
  authVerified?: boolean;
  safeRequestVerified?: boolean;
  responseValidated?: boolean;
  quotaRemainingReported?: number | null;
  credentialSource?: 'env' | 'vault' | 'none' | 'not_required';
  verificationSteps?: VerificationSteps;
  quotaLabel: string;
  quotaLimit: number;
  quotaUnit: string;
  used: number;
  usageSource: 'provider_reported' | 'estimated' | 'unconnected';
  sharedQuotaGroup?: string;
  capabilities?: string[];
  compatibilityProfile?: ProviderCompatibilityProfile;
  credentialsPresent?: boolean;
  verifiedByLiveTest?: boolean;
  lastProbeError?: string | null;
  resetSchedule: ResetSchedule;
  renewalDate: string;
  circuitState: 'closed' | 'open' | 'half_open';
  errorCount: number;
  latencyMs: number | null;
  status: ProviderStatus;
  envKeysRequired: string[];
  integrationNote: string;
  setupInstructions?: string;
  docsUrl: string;
  lastCheckedAt: string | null;
  // Intelligent Failover & Controlled Recovery state
  capabilityPool?: string;
  quotaVisibility?: QuotaVisibility;
  recoveryStage?: ProviderRecoveryStage;
  trafficWeightPct?: number;
  cooldownUntil?: string | null;
  retryAfterAt?: string | null;
  flapCount?: number;
  consecutiveRecoverySuccesses?: number;
  preparedFallbackId?: string | null;
  lastQuotaResetAt?: string | null;
  lastFailureClass?: FailureClassification | null;
  providerHistory?: ProviderHistoryEntry[];
}

export interface RotationEvent {
  id: string;
  timestamp: string;
  category: ProviderCategoryId;
  capabilityPool?: string;
  fromProvider: string;
  toProvider: string | null;
  reason: string;
  safeToSwitch: boolean;
  preExhaustion?: boolean;
  failureClass?: FailureClassification;
  decisionLatencyMs?: number;
  fallbackResponseLatencyMs?: number;
  switchingTimeMs?: number;
  outcome?: 'switched' | 'prepared' | 'recovered' | 'queued' | 'blocked' | 'info';
}

export interface ReportRecord {
  id: string;
  reporterId: string;
  targetType: 'post' | 'listing' | 'academic_resource' | 'user' | 'message';
  targetId: string;
  targetTitle?: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  createdAt: string;
}

export interface SupportRequest {
  id: string;
  ownerId: string;
  contactEmail: string;
  topic: 'account' | 'verification' | 'technical' | 'report' | 'deletion' | 'other';
  subject: string;
  message: string;
  status: 'open' | 'reviewing' | 'resolved';
  createdAt: string;
}
