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
  | 'platform_owner';

export type NavSection =
  | 'home'
  | 'discover'
  | 'create'
  | 'messages'
  | 'profile'
  | 'notifications'
  | 'academics'
  | 'marketplace'
  | 'events'
  | 'ai'
  | 'resources'
  | 'admin'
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
  bio: string;
  avatarDataUrl?: string;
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
  verificationStatus: VerificationStatus;
  bio?: string;
  avatarDataUrl?: string;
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
  evidenceMethod: 'institutional_email' | 'student_id_document' | 'manual_review' | 'authorized_api';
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
  universityShortName: string;
  body: string;
  createdAt: string;
  verified: boolean;
}

export interface CampusPost {
  id: string;
  authorId: string;
  authorName: string;
  authorHandle: string;
  authorFaculty: string;
  authorVerified: boolean;
  universityId: string;
  category: 'campus' | 'academic' | 'announcement' | 'journalism' | 'discussion';
  body: string;
  hashtags: string[];
  mediaDataUrl?: string;
  mediaType?: 'image' | 'video' | 'audio' | 'document';
  mediaChecksum?: string;
  isOfficial: boolean;
  visibility: 'public' | 'campus_only';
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
  universityId: string;
  caption: string;
  mediaDataUrl?: string;
  accentTheme: 'navy' | 'blue' | 'cyan' | 'violet';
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

export interface ChatMessage {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  mediaDataUrl?: string;
  mediaType?: 'image' | 'audio' | 'document';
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
  updatedAt: string;
  messages: ChatMessage[];
}

export interface NotificationItem {
  id: string;
  recipientId: string;
  title: string;
  body: string;
  channel: 'in_app' | 'push' | 'email' | 'sms';
  deliveryStatus: 'queued' | 'delivered' | 'failed' | 'not_configured';
  createdAt: string;
  read: boolean;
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
