/**
 * FACEPOI CAMPUS — 20-Channel Global Monetisation Ecosystem
 * Shared types, channel registry, global regions, and compliance guards.
 *
 * Strictly zero fake revenue, zero fake customers, zero monetization of
 * essential student identity verification or core campus safety features.
 */

export type MonetisationAudience =
  | 'student'
  | 'premium_member'
  | 'campus_ai'
  | 'business'
  | 'employer'
  | 'university'
  | 'enterprise';

export type PaymentProviderId = 'paystack' | 'flutterwave';

export type GlobalRegionCode = 'NG' | 'AF' | 'EU' | 'NA' | 'AS' | 'INTL';

export type RevenueChannelCategory =
  | 'institutional'
  | 'advertising'
  | 'marketplace'
  | 'subscriptions'
  | 'recruitment'
  | 'commerce'
  | 'platform';

export type BillingModel =
  | 'contract'
  | 'campaign'
  | 'commission'
  | 'subscription'
  | 'one_time'
  | 'hybrid';

export interface RevenueChannelDefinition {
  id: string;
  number: number;
  slug: string;
  name: string;
  category: RevenueChannelCategory;
  description: string;
  billingModel: BillingModel;
  defaultCommissionBps: number; // 100 bps = 1%
  requiresPaymentCredentials: boolean;
  requiresCommercialAgreement: boolean;
  supportedRegions: GlobalRegionCode[];
  requiresAdminApproval: boolean;
  notes: string;
}

export interface RevenueChannelConfig extends RevenueChannelDefinition {
  enabled: boolean;
  commissionBps: number;
  activeRegions: GlobalRegionCode[];
  updatedAt: string;
  updatedBy: string;
}

export interface GlobalRegionConfig {
  code: GlobalRegionCode;
  label: string;
  defaultCurrency: 'NGN' | 'USD' | 'EUR' | 'GBP' | 'GHS' | 'KES' | 'ZAR' | 'CAD' | 'INR' | 'SGD';
  taxLabel: string;
  taxRateBps: number; // 750 = 7.5%
  supportedProviders: PaymentProviderId[];
  notes: string;
  enabled: boolean;
  updatedAt: string;
}

export interface SubscriptionPlan {
  id: string;
  channelId: string;
  name: string;
  audience: MonetisationAudience;
  description: string;
  currency: string;
  monthlyPriceMinor: number; // kobo / cents
  annualPriceMinor: number; // kobo / cents
  regionCodes: GlobalRegionCode[];
  features: string[];
  consentDisclosure: string;
  autoRenewAllowed: boolean;
  status: 'draft' | 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionRecord {
  id: string;
  planId: string;
  planName: string;
  audience: MonetisationAudience;
  userId: string;
  userEmail: string;
  billingCycle: 'monthly' | 'annual';
  currency: string;
  amountMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: 'pending_payment' | 'active' | 'cancelled' | 'expired' | 'refunded';
  consentAcceptedAt: string;
  autoRenewAuthorized: boolean;
  provider?: PaymentProviderId;
  latestTransactionRef?: string;
  currentPeriodStart?: string;
  currentPeriodEnd?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdvertiserAccount {
  id: string;
  ownerUid: string;
  ownerEmail: string;
  businessName: string;
  websiteUrl?: string;
  contactEmail: string;
  countryCode: GlobalRegionCode;
  industry: string;
  registrationNumber?: string;
  privacyPledgeAcceptedAt: string;
  status: 'pending' | 'approved' | 'suspended';
  isVerifiedAccount: boolean;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdCampaign {
  id: string;
  advertiserId: string;
  advertiserName: string;
  ownerUid: string;
  channelId: string;
  title: string;
  headline: string;
  body: string;
  ctaLabel: string;
  destinationUrl: string;
  creativeImageUrl?: string;
  sponsoredLabel: 'Sponsored' | 'Sponsored Campaign' | 'Promoted Event' | 'Recruitment Ad' | 'Sponsored Course';
  targetUniversityIds: string[];
  targetRegions: GlobalRegionCode[];
  currency: string;
  budgetMinor: number;
  spendMinor: number;
  startDate: string;
  endDate: string;
  status: 'draft' | 'pending_approval' | 'active' | 'paused' | 'suspended' | 'completed';
  paymentStatus: 'unpaid' | 'pending' | 'paid' | 'refunded';
  latestTransactionRef?: string;
  impressions: number;
  clicks: number;
  conversions: number;
  reportCount: number;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AdReportRecord {
  id: string;
  campaignId: string;
  reporterUid?: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'dismissed';
  createdAt: string;
}

export interface InstitutionalContract {
  id: string;
  channelId: string;
  organizationName: string;
  organizationType: 'university' | 'education_body' | 'enterprise' | 'brand_sponsor';
  universityId?: string;
  contactName: string;
  contactEmail: string;
  regionCode: GlobalRegionCode;
  currency: string;
  annualValueMinor: number;
  billingCycle: 'monthly' | 'quarterly' | 'annual' | 'custom';
  whiteLabelEnabled: boolean;
  whiteLabelDomain?: string;
  seatLimit: number;
  rbacRoles: string[];
  startDate: string;
  endDate: string;
  renewalReminderDate: string;
  status: 'draft' | 'pending_signature' | 'active' | 'renewal_due' | 'expired' | 'terminated';
  billingStatus: 'unbilled' | 'invoiced' | 'paid' | 'overdue';
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface MarketplaceOrder {
  id: string;
  channelId: string;
  listingId: string;
  listingTitle: string;
  buyerUid: string;
  buyerEmail: string;
  sellerUid: string;
  regionCode: GlobalRegionCode;
  currency: string;
  grossAmountMinor: number;
  commissionBps: number;
  commissionAmountMinor: number;
  taxMinor: number;
  sellerNetMinor: number;
  paymentProvider?: PaymentProviderId;
  transactionRef?: string;
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded';
  fulfillmentStatus: 'awaiting_payment' | 'processing' | 'delivered' | 'cancelled' | 'refunded';
  settlementModel: 'direct_non_escrow';
  createdAt: string;
  updatedAt: string;
}

export type TransactionStatus =
  | 'pending'
  | 'succeeded'
  | 'failed'
  | 'refunded'
  | 'chargeback';

export interface TransactionRecord {
  id: string;
  reference: string;
  idempotencyKey: string;
  provider: PaymentProviderId | 'manual_invoice';
  providerTransactionId?: string;
  channelId: string;
  regionCode: GlobalRegionCode;
  currency: string;
  amountMinor: number;
  taxMinor: number;
  commissionMinor: number;
  netMinor: number;
  status: TransactionStatus;
  userId?: string;
  organizationId?: string;
  entityType: 'subscription' | 'campaign' | 'order' | 'contract' | 'listing_boost' | 'api_plan' | 'affiliate';
  entityId: string;
  description: string;
  failureReason?: string;
  refundedAmountMinor?: number;
  refundReason?: string;
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InvoiceRecord {
  id: string;
  invoiceNumber: string;
  issuedToName: string;
  issuedToEmail: string;
  ownerUid?: string;
  regionCode: GlobalRegionCode;
  currency: string;
  lineItems: { description: string; quantity: number; unitAmountMinor: number; totalMinor: number }[];
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  status: 'draft' | 'issued' | 'paid' | 'void' | 'refunded';
  transactionRef?: string;
  dueDate: string;
  paidAt?: string;
  createdAt: string;
}

export interface MonetisationAuditLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  role: 'admin' | 'user' | 'webhook';
  action: string;
  targetType: string;
  targetId: string;
  summary: string;
  createdAt: string;
}

export interface PlatformMonetisationSettings {
  globalEnabled: boolean;
  taxEnabled: boolean;
  requireAdApproval: boolean;
  privacyConsentRequiredForAds: boolean;
  defaultCurrency: 'NGN' | 'USD';
  nonEscrowPolicyNotice: string;
  studentSafetyExemptNotice: string;
  updatedAt: string;
  updatedBy: string;
}

export interface CurrencyTotals {
  currency: string;
  totalRevenueMinor: number;
  dailyRevenueMinor: number;
  weeklyRevenueMinor: number;
  monthlyRevenueMinor: number;
  annualRevenueMinor: number;
  subscriptionRevenueMinor: number;
  advertiserRevenueMinor: number;
  universityContractRevenueMinor: number;
  marketplaceCommissionMinor: number;
  affiliateEarningsMinor: number;
  refundsAndChargebacksMinor: number;
  pendingAmountMinor: number;
  failedAmountMinor: number;
}

export interface ChannelRevenueBreakdown {
  channelId: string;
  number: number;
  name: string;
  category: RevenueChannelCategory;
  enabled: boolean;
  succeededCount: number;
  pendingCount: number;
  failedCount: number;
  refundedCount: number;
  revenueByCurrencyMinor: Record<string, number>;
}

export interface RevenueForecastEstimate {
  estimateOnly: true;
  label: string;
  projectedMonthlyByCurrencyMinor: Record<string, number>;
  projectedAnnualByCurrencyMinor: Record<string, number>;
  methodologyNote: string;
}

export interface MonetisationDashboardSummary {
  totalsByCurrency: CurrencyTotals[];
  transactionCounts: {
    total: number;
    pending: number;
    succeeded: number;
    failed: number;
    refunded: number;
    chargeback: number;
  };
  byChannel: ChannelRevenueBreakdown[];
  forecast: RevenueForecastEstimate;
  entityCounts: {
    advertisersTotal: number;
    advertisersPending: number;
    campaignsActive: number;
    campaignsPending: number;
    subscriptionsActive: number;
    contractsActive: number;
    contractsRenewalDue: number;
    ordersTotal: number;
    openAdReports: number;
  };
  dataTruthNote: string;
}

/**
 * Complete registry of all 20 requested FACEPOI CAMPUS revenue channels.
 * Enabled defaults to false so zero paid services activate without explicit Founder approval.
 */
export const REVENUE_CHANNELS: RevenueChannelDefinition[] = [
  {
    id: 'ch_01_university_licensing',
    number: 1,
    slug: 'university-enterprise-licensing',
    name: 'University Enterprise Licensing',
    category: 'institutional',
    description: 'Annual enterprise software agreements for universities and higher-education systems.',
    billingModel: 'contract',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: false,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Billed via institutional contract and invoice; requires signed university agreement.',
  },
  {
    id: 'ch_02_brand_sponsorships',
    number: 2,
    slug: 'brand-sponsorships',
    name: 'National & International Brand Sponsorships',
    category: 'advertising',
    description: 'Multi-campus flagship sponsorships for national and global brands.',
    billingModel: 'contract',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Includes mandatory sponsored disclosure label; never shares student private data.',
  },
  {
    id: 'ch_03_sponsored_campus_campaigns',
    number: 3,
    slug: 'sponsored-campus-campaigns',
    name: 'Sponsored Campus Campaigns',
    category: 'advertising',
    description: 'Targeted campus awareness campaigns across selected universities and regions.',
    billingModel: 'campaign',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Aggregate campaign metrics only (impressions, clicks, conversions).',
  },
  {
    id: 'ch_04_premium_ad_placements',
    number: 4,
    slug: 'premium-advertising-placements',
    name: 'Premium Advertising Placements',
    category: 'advertising',
    description: 'High-visibility approved placements within campus hubs and discovery surfaces.',
    billingModel: 'campaign',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Requires Founder/admin creative review and user ad-reporting controls.',
  },
  {
    id: 'ch_05_sponsored_posts',
    number: 5,
    slug: 'sponsored-posts-announcements',
    name: 'Sponsored Posts & Announcements',
    category: 'advertising',
    description: 'Clearly labelled sponsored announcements appearing in student feeds.',
    billingModel: 'campaign',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Must display "Sponsored" label clearly; safety notices always take priority.',
  },
  {
    id: 'ch_06_featured_directory',
    number: 6,
    slug: 'featured-business-directory',
    name: 'Featured Business Directory Listings',
    category: 'marketplace',
    description: 'Promoted placement for verified campus businesses and service providers.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Only approved business accounts qualify for featured directory placement.',
  },
  {
    id: 'ch_07_marketplace_commissions',
    number: 7,
    slug: 'marketplace-transaction-commissions',
    name: 'Marketplace Transaction Commissions',
    category: 'marketplace',
    description: 'Configurable commission fee on eligible campus marketplace orders.',
    billingModel: 'commission',
    defaultCommissionBps: 500, // 5%
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'INTL'],
    requiresAdminApproval: false,
    notes: 'Direct non-escrow settlement; FACEPOI CAMPUS does not hold customer funds.',
  },
  {
    id: 'ch_08_job_internship_packages',
    number: 8,
    slug: 'job-internship-recruitment-packages',
    name: 'Job & Internship Recruitment Packages',
    category: 'recruitment',
    description: 'Employer packages for posting campus jobs, NYSC roles, and verified internships.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Employers undergo screening to protect students from recruitment fraud.',
  },
  {
    id: 'ch_09_recruitment_advertising',
    number: 9,
    slug: 'recruitment-advertising',
    name: 'Recruitment Advertising',
    category: 'recruitment',
    description: 'Targeted graduate-scheme and career fair advertising campaigns.',
    billingModel: 'campaign',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Labelled "Recruitment Ad"; zero access to private student records.',
  },
  {
    id: 'ch_10_campus_ai_subscriptions',
    number: 10,
    slug: 'facepoi-campus-ai-subscriptions',
    name: 'FACEPOI Campus AI Premium Subscriptions',
    category: 'subscriptions',
    description: 'Optional enhanced study-assistant tiers with higher usage limits.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: false,
    notes: 'Requires explicit consent before billing; core safety remains free.',
  },
  {
    id: 'ch_11_premium_memberships',
    number: 11,
    slug: 'facepoi-campus-premium-memberships',
    name: 'FACEPOI Campus Premium Memberships',
    category: 'subscriptions',
    description: 'Optional member perks such as custom profile themes and extended media tools.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: false,
    notes: 'Never gates student identity verification or core academic/safety access.',
  },
  {
    id: 'ch_12_event_promotion',
    number: 12,
    slug: 'university-event-promotion-packages',
    name: 'University Event Promotion Packages',
    category: 'advertising',
    description: 'Featured promotion for concerts, conferences, hackathons, and student events.',
    billingModel: 'campaign',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Displayed with "Promoted Event" badge.',
  },
  {
    id: 'ch_13_ticket_commissions',
    number: 13,
    slug: 'ticket-sales-commissions',
    name: 'Ticket Sales Commissions',
    category: 'commerce',
    description: 'Configurable platform fee on paid event tickets processed via licensed providers.',
    billingModel: 'commission',
    defaultCommissionBps: 400, // 4%
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'INTL'],
    requiresAdminApproval: false,
    notes: 'Direct settlement via Paystack/Flutterwave; zero in-house fund custody.',
  },
  {
    id: 'ch_14_business_storefronts',
    number: 14,
    slug: 'business-storefront-subscriptions',
    name: 'Business Storefront Subscriptions',
    category: 'marketplace',
    description: 'Monthly or annual storefront plans for campus sellers and local merchants.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: false,
    notes: 'Includes seller earnings dashboard and receipt history.',
  },
  {
    id: 'ch_15_affiliate_commissions',
    number: 15,
    slug: 'ecommerce-affiliate-commissions',
    name: 'E-Commerce Affiliate Commissions',
    category: 'commerce',
    description: 'Partner referral revenue from approved textbook, software, and student deals.',
    billingModel: 'commission',
    defaultCommissionBps: 800, // 8%
    requiresPaymentCredentials: false,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Requires signed affiliate partner agreements and clear affiliate disclosure.',
  },
  {
    id: 'ch_16_university_analytics',
    number: 16,
    slug: 'university-analytics-insights',
    name: 'University Analytics & Institutional Insights',
    category: 'institutional',
    description: 'Anonymised, aggregated campus engagement and cohort analytics dashboards.',
    billingModel: 'contract',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: false,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Aggregated statistics only — never exposes individual private messages or PII.',
  },
  {
    id: 'ch_17_verified_business_accounts',
    number: 17,
    slug: 'verified-business-organisation-accounts',
    name: 'Verified Business & Organisation Accounts',
    category: 'subscriptions',
    description: 'Verification and annual trust badge plans for businesses and organisations.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: false,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Separate from free student identity verification and Founder & Owner badge.',
  },
  {
    id: 'ch_18_sponsored_courses',
    number: 18,
    slug: 'sponsored-courses-certifications',
    name: 'Sponsored Educational Courses & Certifications',
    category: 'advertising',
    description: 'Approved ed-tech courses, bootcamps, and certification sponsorships.',
    billingModel: 'hybrid',
    defaultCommissionBps: 1000, // 10%
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Labelled "Sponsored Course"; reviewed for educational authenticity.',
  },
  {
    id: 'ch_19_api_enterprise_integrations',
    number: 19,
    slug: 'api-access-enterprise-integrations',
    name: 'API Access & Enterprise Integrations',
    category: 'platform',
    description: 'Metered or tiered API integrations for authorized partners and universities.',
    billingModel: 'subscription',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: true,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Scoped API keys with rate limits and strict non-PII data boundaries.',
  },
  {
    id: 'ch_20_white_label_licensing',
    number: 20,
    slug: 'white-label-campus-platform-licensing',
    name: 'White-Label Campus Platform Licensing',
    category: 'institutional',
    description: 'Custom-branded FACEPOI CAMPUS deployments for partner institutions globally.',
    billingModel: 'contract',
    defaultCommissionBps: 0,
    requiresPaymentCredentials: false,
    requiresCommercialAgreement: true,
    supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    requiresAdminApproval: true,
    notes: 'Includes institutional SLAs, custom domains, and dedicated RBAC seats.',
  },
];

export const DEFAULT_GLOBAL_REGIONS: GlobalRegionConfig[] = [
  {
    code: 'NG',
    label: 'Nigeria',
    defaultCurrency: 'NGN',
    taxLabel: 'VAT',
    taxRateBps: 750, // 7.5%
    supportedProviders: ['paystack', 'flutterwave'],
    notes: 'Primary launch market. Paystack & Flutterwave require live merchant KYC and API keys.',
    enabled: true,
    updatedAt: '',
  },
  {
    code: 'AF',
    label: 'Other African Countries',
    defaultCurrency: 'USD',
    taxLabel: 'Regional Tax',
    taxRateBps: 0,
    supportedProviders: ['flutterwave', 'paystack'],
    notes: 'Availability depends on merchant settlement countries enabled on Flutterwave/Paystack.',
    enabled: true,
    updatedAt: '',
  },
  {
    code: 'EU',
    label: 'Europe',
    defaultCurrency: 'EUR',
    taxLabel: 'VAT (configurable)',
    taxRateBps: 0,
    supportedProviders: ['flutterwave'],
    notes: 'Requires GDPR compliance, VAT registration per country, and eligible EU acquiring.',
    enabled: false,
    updatedAt: '',
  },
  {
    code: 'NA',
    label: 'North America',
    defaultCurrency: 'USD',
    taxLabel: 'Sales Tax (configurable)',
    taxRateBps: 0,
    supportedProviders: ['flutterwave'],
    notes: 'Requires regional tax compliance and eligible USD acquiring agreement.',
    enabled: false,
    updatedAt: '',
  },
  {
    code: 'AS',
    label: 'Asia',
    defaultCurrency: 'USD',
    taxLabel: 'GST/Tax (configurable)',
    taxRateBps: 0,
    supportedProviders: ['flutterwave'],
    notes: 'Configure country-specific tax and licensed local acquiring before activating.',
    enabled: false,
    updatedAt: '',
  },
  {
    code: 'INTL',
    label: 'Other International Markets',
    defaultCurrency: 'USD',
    taxLabel: 'Tax (configurable)',
    taxRateBps: 0,
    supportedProviders: ['flutterwave'],
    notes: 'Enable only after verifying legal, tax, and payment-provider coverage.',
    enabled: false,
    updatedAt: '',
  },
];

/**
 * Protected core features that must NEVER be placed behind paywalls.
 */
export const PROTECTED_FREE_CORE_FEATURES = [
  'student_identity_verification',
  'campus_safety_alerts',
  'abuse_and_fraud_reporting',
  'privacy_and_data_controls',
] as const;

export function calculateCommissionAndTax(params: {
  grossAmountMinor: number;
  commissionBps: number;
  taxRateBps: number;
  taxEnabled: boolean;
}): {
  grossAmountMinor: number;
  commissionMinor: number;
  taxMinor: number;
  sellerNetMinor: number;
  buyerTotalMinor: number;
} {
  const gross = Math.max(0, Math.round(params.grossAmountMinor));
  const safeCommBps = Math.min(5000, Math.max(0, Math.round(params.commissionBps))); // cap 50%
  const safeTaxBps = params.taxEnabled ? Math.min(3000, Math.max(0, Math.round(params.taxRateBps))) : 0;
  const commissionMinor = Math.round((gross * safeCommBps) / 10_000);
  const taxMinor = Math.round((gross * safeTaxBps) / 10_000);
  const sellerNetMinor = Math.max(0, gross - commissionMinor);
  const buyerTotalMinor = gross + taxMinor;
  return {
    grossAmountMinor: gross,
    commissionMinor,
    taxMinor,
    sellerNetMinor,
    buyerTotalMinor,
  };
}

export function formatMoneyMinor(amountMinor: number, currency = 'NGN'): string {
  const major = (Number.isFinite(amountMinor) ? amountMinor : 0) / 100;
  try {
    return new Intl.NumberFormat('en-NG', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(major);
  } catch {
    return `${currency.toUpperCase()} ${major.toFixed(2)}`;
  }
}

export function sanitizeCsvCell(raw: unknown): string {
  const str = String(raw ?? '');
  const trimmed = str.replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function isValidSafeHttpsUrl(raw?: string): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function assertNotProtectedCore(slugOrName: string): boolean {
  const lower = (slugOrName || '').toLowerCase();
  if (
    lower.includes('student_identity_verification') ||
    lower.includes('student verification fee') ||
    lower.includes('safety alert fee') ||
    lower.includes('emergency alert paywall')
  ) {
    return false;
  }
  return true;
}
