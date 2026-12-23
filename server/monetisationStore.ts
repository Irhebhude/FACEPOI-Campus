import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_GLOBAL_REGIONS,
  REVENUE_CHANNELS,
  assertNotProtectedCore,
  calculateCommissionAndTax,
  isValidSafeHttpsUrl,
  sanitizeCsvCell,
  type AdCampaign,
  type AdReportRecord,
  type AdvertiserAccount,
  type ChannelRevenueBreakdown,
  type CurrencyTotals,
  type GlobalRegionCode,
  type GlobalRegionConfig,
  type InstitutionalContract,
  type InvoiceRecord,
  type MarketplaceOrder,
  type MonetisationAuditLog,
  type MonetisationDashboardSummary,
  type PaymentProviderId,
  type PlatformMonetisationSettings,
  type RevenueChannelConfig,
  type SubscriptionPlan,
  type SubscriptionRecord,
  type TransactionRecord,
  type TransactionStatus,
} from '../src/lib/monetisationTypes.ts';

export interface MonetisationStoreState {
  version: number;
  settings: PlatformMonetisationSettings;
  channels: RevenueChannelConfig[];
  regions: GlobalRegionConfig[];
  plans: SubscriptionPlan[];
  subscriptions: SubscriptionRecord[];
  advertisers: AdvertiserAccount[];
  campaigns: AdCampaign[];
  adReports: AdReportRecord[];
  contracts: InstitutionalContract[];
  orders: MarketplaceOrder[];
  transactions: TransactionRecord[];
  invoices: InvoiceRecord[];
  auditLogs: MonetisationAuditLog[];
  processedWebhookEvents: string[];
}

const DEFAULT_SETTINGS: PlatformMonetisationSettings = {
  globalEnabled: false,
  taxEnabled: true,
  requireAdApproval: true,
  privacyConsentRequiredForAds: true,
  defaultCurrency: 'NGN',
  nonEscrowPolicyNotice:
    'FACEPOI CAMPUS uses direct non-escrow settlement through licensed payment providers. We do not hold customer or seller funds in house.',
  studentSafetyExemptNotice:
    'Essential student identity verification, campus safety alerts, abuse reporting, and privacy controls remain permanently free.',
  updatedAt: '',
  updatedBy: 'system_init',
};

const DRAFT_PLAN_TEMPLATES: Omit<SubscriptionPlan, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'plan_student_supporter_draft',
    channelId: 'ch_11_premium_memberships',
    name: 'Student Plus (Draft)',
    audience: 'student',
    description: 'Optional profile customisation and media perks. Identity verification and campus safety remain free.',
    currency: 'NGN',
    monthlyPriceMinor: 50000, // ₦500.00
    annualPriceMinor: 500000, // ₦5,000.00
    regionCodes: ['NG', 'AF'],
    features: ['Custom profile themes', 'Extended study media uploads', 'Priority community badges'],
    consentDisclosure: 'Optional paid membership. You authorise the stated amount only after confirming checkout. Cancel any time.',
    autoRenewAllowed: true,
    status: 'draft',
  },
  {
    id: 'plan_premium_member_draft',
    channelId: 'ch_11_premium_memberships',
    name: 'FACEPOI Premium Member (Draft)',
    audience: 'premium_member',
    description: 'Enhanced networking, analytics insights on own posts, and premium member perks.',
    currency: 'NGN',
    monthlyPriceMinor: 150000, // ₦1,500.00
    annualPriceMinor: 1500000, // ₦15,000.00
    regionCodes: ['NG', 'AF', 'INTL'],
    features: ['All Student Plus perks', 'Creator post insights', 'Early access to new campus tools'],
    consentDisclosure: 'Explicit confirmation required before billing. No automatic charge occurs without your authorisation.',
    autoRenewAllowed: true,
    status: 'draft',
  },
  {
    id: 'plan_campus_ai_draft',
    channelId: 'ch_10_campus_ai_subscriptions',
    name: 'Campus AI Study Pro (Draft)',
    audience: 'campus_ai',
    description: 'Higher quotas for optional AI study assistance, exam revision summaries, and research support.',
    currency: 'NGN',
    monthlyPriceMinor: 250000, // ₦2,500.00
    annualPriceMinor: 2400000, // ₦24,000.00
    regionCodes: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    features: ['Expanded daily AI study sessions', 'Document revision helper', 'Multi-course study planner'],
    consentDisclosure: 'Optional AI subscription. Core platform safety and verification are never restricted.',
    autoRenewAllowed: true,
    status: 'draft',
  },
  {
    id: 'plan_business_storefront_draft',
    channelId: 'ch_14_business_storefronts',
    name: 'Business Storefront Pro (Draft)',
    audience: 'business',
    description: 'Dedicated campus storefront, verified business trust badge eligibility, and seller earnings ledger.',
    currency: 'NGN',
    monthlyPriceMinor: 500000, // ₦5,000.00
    annualPriceMinor: 5000000, // ₦50,000.00
    regionCodes: ['NG', 'AF', 'INTL'],
    features: ['Custom storefront page', 'Seller earnings & receipts', 'Eligible for featured directory listings'],
    consentDisclosure: 'Business subscription only. Sales settle directly via licensed providers (non-escrow).',
    autoRenewAllowed: true,
    status: 'draft',
  },
  {
    id: 'plan_employer_recruitment_draft',
    channelId: 'ch_08_job_internship_packages',
    name: 'Employer Recruitment Package (Draft)',
    audience: 'employer',
    description: 'Post verified campus jobs, graduate roles, and internship listings across selected universities.',
    currency: 'NGN',
    monthlyPriceMinor: 2500000, // ₦25,000.00
    annualPriceMinor: 24000000, // ₦240,000.00
    regionCodes: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    features: ['Screened employer badge', 'Targeted job & internship slots', 'Aggregate applicant funnel counts'],
    consentDisclosure: 'Employers must pass fraud screening. Zero access to private student messages or matric records.',
    autoRenewAllowed: false,
    status: 'draft',
  },
  {
    id: 'plan_university_starter_draft',
    channelId: 'ch_01_university_licensing',
    name: 'University Enterprise Licence (Draft)',
    audience: 'university',
    description: 'Institutional portal licensing with RBAC seats, aggregated analytics, and custom onboarding.',
    currency: 'USD',
    monthlyPriceMinor: 100000, // $1,000.00
    annualPriceMinor: 1000000, // $10,000.00
    regionCodes: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    features: ['Institutional RBAC seats', 'Aggregated cohort insights', 'Dedicated onboarding & SLA'],
    consentDisclosure: 'Requires signed university agreement and invoice settlement.',
    autoRenewAllowed: false,
    status: 'draft',
  },
  {
    id: 'plan_enterprise_api_draft',
    channelId: 'ch_19_api_enterprise_integrations',
    name: 'Enterprise API & White-Label (Draft)',
    audience: 'enterprise',
    description: 'Authorized API access tiers and white-label institutional integration support.',
    currency: 'USD',
    monthlyPriceMinor: 250000, // $2,500.00
    annualPriceMinor: 2500000, // $25,000.00
    regionCodes: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
    features: ['Scoped rate-limited API keys', 'Enterprise webhooks', 'Non-PII institutional integration'],
    consentDisclosure: 'Requires executed enterprise order form and compliance review.',
    autoRenewAllowed: false,
    status: 'draft',
  },
];

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function createInitialState(): MonetisationStoreState {
  const ts = nowIso();
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS, updatedAt: ts },
    channels: REVENUE_CHANNELS.map((ch) => ({
      ...ch,
      enabled: false,
      commissionBps: ch.defaultCommissionBps,
      activeRegions: [...ch.supportedRegions],
      updatedAt: ts,
      updatedBy: 'system_init',
    })),
    regions: DEFAULT_GLOBAL_REGIONS.map((r) => ({ ...r, updatedAt: ts })),
    plans: DRAFT_PLAN_TEMPLATES.map((p) => ({ ...p, createdAt: ts, updatedAt: ts })),
    subscriptions: [],
    advertisers: [],
    campaigns: [],
    adReports: [],
    contracts: [],
    orders: [],
    transactions: [],
    invoices: [],
    auditLogs: [],
    processedWebhookEvents: [],
  };
}

function ensureDirectories(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function reconcileState(raw: Partial<MonetisationStoreState>): MonetisationStoreState {
  const base = createInitialState();
  const ts = nowIso();
  const existingChannelMap = new Map((raw.channels || []).map((c) => [c.id, c]));
  const channels: RevenueChannelConfig[] = REVENUE_CHANNELS.map((def) => {
    const saved = existingChannelMap.get(def.id);
    if (!saved) {
      return {
        ...def,
        enabled: false,
        commissionBps: def.defaultCommissionBps,
        activeRegions: [...def.supportedRegions],
        updatedAt: ts,
        updatedBy: 'system_init',
      };
    }
    return {
      ...def,
      enabled: Boolean(saved.enabled),
      commissionBps: Number.isFinite(saved.commissionBps)
        ? Math.min(5000, Math.max(0, Math.round(saved.commissionBps)))
        : def.defaultCommissionBps,
      activeRegions: Array.isArray(saved.activeRegions) && saved.activeRegions.length > 0
        ? saved.activeRegions
        : [...def.supportedRegions],
      updatedAt: saved.updatedAt || ts,
      updatedBy: saved.updatedBy || 'system_init',
    };
  });

  const existingRegionMap = new Map((raw.regions || []).map((r) => [r.code, r]));
  const regions: GlobalRegionConfig[] = DEFAULT_GLOBAL_REGIONS.map((def) => {
    const saved = existingRegionMap.get(def.code);
    if (!saved) return { ...def, updatedAt: ts };
    return {
      ...def,
      ...saved,
      code: def.code,
      taxRateBps: Number.isFinite(saved.taxRateBps)
        ? Math.min(3000, Math.max(0, Math.round(saved.taxRateBps)))
        : def.taxRateBps,
      enabled: Boolean(saved.enabled),
      updatedAt: saved.updatedAt || ts,
    };
  });

  return {
    version: 1,
    settings: { ...base.settings, ...(raw.settings || {}) },
    channels,
    regions,
    plans: Array.isArray(raw.plans) && raw.plans.length > 0 ? raw.plans : base.plans,
    subscriptions: Array.isArray(raw.subscriptions) ? raw.subscriptions : [],
    advertisers: Array.isArray(raw.advertisers) ? raw.advertisers : [],
    campaigns: Array.isArray(raw.campaigns) ? raw.campaigns : [],
    adReports: Array.isArray(raw.adReports) ? raw.adReports : [],
    contracts: Array.isArray(raw.contracts) ? raw.contracts : [],
    orders: Array.isArray(raw.orders) ? raw.orders : [],
    transactions: Array.isArray(raw.transactions) ? raw.transactions : [],
    invoices: Array.isArray(raw.invoices) ? raw.invoices : [],
    auditLogs: Array.isArray(raw.auditLogs) ? raw.auditLogs : [],
    processedWebhookEvents: Array.isArray(raw.processedWebhookEvents)
      ? raw.processedWebhookEvents
      : [],
  };
}

export class MonetisationStore {
  private readonly filePath: string;
  private state: MonetisationStoreState;

  constructor(filePath?: string) {
    this.filePath =
      filePath ||
      path.join(process.cwd(), '.facepoi-data', 'monetisation-store.json');
    this.state = this.load();
  }

  private load(): MonetisationStoreState {
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<MonetisationStoreState>;
        return reconcileState(parsed);
      }
    } catch {
      // Fallback to clean structural defaults if unreadable
    }
    const fresh = createInitialState();
    this.saveState(fresh);
    return fresh;
  }

  private saveState(next: MonetisationStoreState): void {
    ensureDirectories(this.filePath);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.filePath);
    this.state = next;
  }

  private persist(): void {
    this.saveState(this.state);
  }

  appendAuditLog(entry: Omit<MonetisationAuditLog, 'id' | 'createdAt'>): MonetisationAuditLog {
    const rec: MonetisationAuditLog = {
      ...entry,
      id: makeId('aud'),
      createdAt: nowIso(),
    };
    this.state.auditLogs.unshift(rec);
    if (this.state.auditLogs.length > 2000) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 2000);
    }
    this.persist();
    return rec;
  }

  getSettings(): PlatformMonetisationSettings {
    return { ...this.state.settings };
  }

  getChannels(): RevenueChannelConfig[] {
    return this.state.channels.map((c) => ({ ...c, activeRegions: [...c.activeRegions] }));
  }

  getChannel(id: string): RevenueChannelConfig | undefined {
    return this.state.channels.find((c) => c.id === id);
  }

  getRegions(): GlobalRegionConfig[] {
    return this.state.regions.map((r) => ({ ...r, supportedProviders: [...r.supportedProviders] }));
  }

  getRegion(code: GlobalRegionCode): GlobalRegionConfig | undefined {
    return this.state.regions.find((r) => r.code === code);
  }

  getPlans(onlyActive = false): SubscriptionPlan[] {
    const list = onlyActive
      ? this.state.plans.filter((p) => p.status === 'active')
      : this.state.plans;
    return list.map((p) => ({ ...p, features: [...p.features], regionCodes: [...p.regionCodes] }));
  }

  getPlan(id: string): SubscriptionPlan | undefined {
    return this.state.plans.find((p) => p.id === id);
  }

  updateSettings(
    patch: Partial<Pick<PlatformMonetisationSettings, 'globalEnabled' | 'taxEnabled' | 'requireAdApproval' | 'privacyConsentRequiredForAds' | 'defaultCurrency'>>,
    actor: { uid: string; email: string }
  ): PlatformMonetisationSettings {
    const ts = nowIso();
    this.state.settings = {
      ...this.state.settings,
      ...patch,
      updatedAt: ts,
      updatedBy: actor.email,
    };
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'settings.updated',
      targetType: 'settings',
      targetId: 'platform',
      summary: `Updated monetisation settings: ${Object.keys(patch).join(', ')}`,
    });
    return this.getSettings();
  }

  updateChannel(
    channelId: string,
    patch: { enabled?: boolean; commissionBps?: number; activeRegions?: GlobalRegionCode[] },
    actor: { uid: string; email: string }
  ): RevenueChannelConfig {
    const idx = this.state.channels.findIndex((c) => c.id === channelId);
    if (idx === -1) throw new Error('Revenue channel not found.');
    const current = this.state.channels[idx];
    if (!assertNotProtectedCore(current.slug) || !assertNotProtectedCore(current.name)) {
      throw new Error('Protected core safety and student identity verification features cannot be monetised.');
    }
    const next: RevenueChannelConfig = {
      ...current,
      enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : current.enabled,
      commissionBps:
        patch.commissionBps !== undefined
          ? Math.min(5000, Math.max(0, Math.round(patch.commissionBps)))
          : current.commissionBps,
      activeRegions:
        Array.isArray(patch.activeRegions) && patch.activeRegions.length > 0
          ? patch.activeRegions
          : current.activeRegions,
      updatedAt: nowIso(),
      updatedBy: actor.email,
    };
    this.state.channels[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'channel.updated',
      targetType: 'channel',
      targetId: channelId,
      summary: `Channel #${next.number} (${next.name}) set enabled=${next.enabled}, commissionBps=${next.commissionBps}`,
    });
    return { ...next, activeRegions: [...next.activeRegions] };
  }

  updateRegion(
    code: GlobalRegionCode,
    patch: Partial<Pick<GlobalRegionConfig, 'enabled' | 'taxLabel' | 'taxRateBps' | 'defaultCurrency' | 'supportedProviders' | 'notes'>>,
    actor: { uid: string; email: string }
  ): GlobalRegionConfig {
    const idx = this.state.regions.findIndex((r) => r.code === code);
    if (idx === -1) throw new Error('Region not found.');
    const cur = this.state.regions[idx];
    const next: GlobalRegionConfig = {
      ...cur,
      ...patch,
      code: cur.code,
      taxRateBps:
        patch.taxRateBps !== undefined
          ? Math.min(3000, Math.max(0, Math.round(patch.taxRateBps)))
          : cur.taxRateBps,
      updatedAt: nowIso(),
    };
    this.state.regions[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'region.updated',
      targetType: 'region',
      targetId: code,
      summary: `Region ${code} updated (enabled=${next.enabled}, taxBps=${next.taxRateBps}, currency=${next.defaultCurrency})`,
    });
    return { ...next };
  }

  createPlan(
    input: Omit<SubscriptionPlan, 'id' | 'createdAt' | 'updatedAt'>,
    actor: { uid: string; email: string }
  ): SubscriptionPlan {
    if (!assertNotProtectedCore(input.name) || !assertNotProtectedCore(input.description)) {
      throw new Error('Core student identity verification and safety features cannot be placed behind a paid plan.');
    }
    if (!this.getChannel(input.channelId)) {
      throw new Error('Referenced revenue channel does not exist.');
    }
    const ts = nowIso();
    const plan: SubscriptionPlan = {
      ...input,
      id: makeId('plan'),
      monthlyPriceMinor: Math.max(0, Math.round(input.monthlyPriceMinor)),
      annualPriceMinor: Math.max(0, Math.round(input.annualPriceMinor)),
      createdAt: ts,
      updatedAt: ts,
    };
    this.state.plans.push(plan);
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'plan.created',
      targetType: 'plan',
      targetId: plan.id,
      summary: `Created plan "${plan.name}" (${plan.audience}, ${plan.status})`,
    });
    return { ...plan };
  }

  updatePlan(
    planId: string,
    patch: Partial<Omit<SubscriptionPlan, 'id' | 'createdAt' | 'updatedAt'>>,
    actor: { uid: string; email: string }
  ): SubscriptionPlan {
    const idx = this.state.plans.findIndex((p) => p.id === planId);
    if (idx === -1) throw new Error('Subscription plan not found.');
    const cur = this.state.plans[idx];
    const nextName = patch.name ?? cur.name;
    const nextDesc = patch.description ?? cur.description;
    if (!assertNotProtectedCore(nextName) || !assertNotProtectedCore(nextDesc)) {
      throw new Error('Core student identity verification and safety features cannot be monetised.');
    }
    const next: SubscriptionPlan = {
      ...cur,
      ...patch,
      monthlyPriceMinor:
        patch.monthlyPriceMinor !== undefined
          ? Math.max(0, Math.round(patch.monthlyPriceMinor))
          : cur.monthlyPriceMinor,
      annualPriceMinor:
        patch.annualPriceMinor !== undefined
          ? Math.max(0, Math.round(patch.annualPriceMinor))
          : cur.annualPriceMinor,
      updatedAt: nowIso(),
    };
    this.state.plans[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'plan.updated',
      targetType: 'plan',
      targetId: planId,
      summary: `Updated plan "${next.name}" (status=${next.status})`,
    });
    return { ...next };
  }

  createSubscriptionCheckout(params: {
    planId: string;
    userId: string;
    userEmail: string;
    billingCycle: 'monthly' | 'annual';
    regionCode: GlobalRegionCode;
    provider: PaymentProviderId;
    consentAccepted: boolean;
    autoRenewAuthorized: boolean;
    reference: string;
  }): { subscription: SubscriptionRecord; transaction: TransactionRecord; invoice: InvoiceRecord } {
    if (!params.consentAccepted) {
      throw new Error('Explicit billing consent is required before initiating any charge.');
    }
    const plan = this.getPlan(params.planId);
    if (!plan || plan.status !== 'active') {
      throw new Error('This subscription plan is not currently active for checkout.');
    }
    const channel = this.getChannel(plan.channelId);
    if (!this.state.settings.globalEnabled || !channel?.enabled) {
      throw new Error('Monetisation for this channel is currently paused by the Founder.');
    }
    const region = this.getRegion(params.regionCode);
    const amountMinor = params.billingCycle === 'annual' ? plan.annualPriceMinor : plan.monthlyPriceMinor;
    const calc = calculateCommissionAndTax({
      grossAmountMinor: amountMinor,
      commissionBps: 0,
      taxRateBps: region?.taxRateBps ?? 0,
      taxEnabled: this.state.settings.taxEnabled,
    });
    const ts = nowIso();
    const sub: SubscriptionRecord = {
      id: makeId('sub'),
      planId: plan.id,
      planName: plan.name,
      audience: plan.audience,
      userId: params.userId,
      userEmail: params.userEmail,
      billingCycle: params.billingCycle,
      currency: plan.currency,
      amountMinor: calc.grossAmountMinor,
      taxMinor: calc.taxMinor,
      totalMinor: calc.buyerTotalMinor,
      status: 'pending_payment',
      consentAcceptedAt: ts,
      autoRenewAuthorized: Boolean(params.autoRenewAuthorized && plan.autoRenewAllowed),
      provider: params.provider,
      latestTransactionRef: params.reference,
      createdAt: ts,
      updatedAt: ts,
    };
    const tx: TransactionRecord = {
      id: makeId('tx'),
      reference: params.reference,
      idempotencyKey: `sub_init:${params.reference}`,
      provider: params.provider,
      channelId: plan.channelId,
      regionCode: params.regionCode,
      currency: plan.currency,
      amountMinor: calc.buyerTotalMinor,
      taxMinor: calc.taxMinor,
      commissionMinor: 0,
      netMinor: calc.grossAmountMinor,
      status: 'pending',
      userId: params.userId,
      entityType: 'subscription',
      entityId: sub.id,
      description: `${plan.name} (${params.billingCycle})`,
      createdAt: ts,
      updatedAt: ts,
    };
    const inv: InvoiceRecord = {
      id: makeId('inv'),
      invoiceNumber: `INV-${new Date().getFullYear()}-${String(this.state.invoices.length + 1).padStart(5, '0')}`,
      issuedToName: params.userEmail,
      issuedToEmail: params.userEmail,
      ownerUid: params.userId,
      regionCode: params.regionCode,
      currency: plan.currency,
      lineItems: [
        {
          description: `${plan.name} — ${params.billingCycle} billing`,
          quantity: 1,
          unitAmountMinor: calc.grossAmountMinor,
          totalMinor: calc.grossAmountMinor,
        },
      ],
      subtotalMinor: calc.grossAmountMinor,
      taxMinor: calc.taxMinor,
      totalMinor: calc.buyerTotalMinor,
      status: 'issued',
      transactionRef: params.reference,
      dueDate: ts,
      createdAt: ts,
    };
    this.state.subscriptions.unshift(sub);
    this.state.transactions.unshift(tx);
    this.state.invoices.unshift(inv);
    this.appendAuditLog({
      actorUid: params.userId,
      actorEmail: params.userEmail,
      role: 'user',
      action: 'subscription.checkout_initiated',
      targetType: 'subscription',
      targetId: sub.id,
      summary: `Initiated ${params.billingCycle} checkout for ${plan.name} (${params.reference})`,
    });
    return { subscription: { ...sub }, transaction: { ...tx }, invoice: { ...inv } };
  }

  cancelSubscription(
    subscriptionId: string,
    actor: { uid: string; email: string; isAdmin?: boolean }
  ): SubscriptionRecord {
    const idx = this.state.subscriptions.findIndex((s) => s.id === subscriptionId);
    if (idx === -1) throw new Error('Subscription not found.');
    const cur = this.state.subscriptions[idx];
    if (!actor.isAdmin && cur.userId !== actor.uid) {
      throw new Error('You do not have permission to cancel this subscription.');
    }
    const ts = nowIso();
    const next: SubscriptionRecord = {
      ...cur,
      status: 'cancelled',
      autoRenewAuthorized: false,
      cancelledAt: ts,
      updatedAt: ts,
    };
    this.state.subscriptions[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: actor.isAdmin ? 'admin' : 'user',
      action: 'subscription.cancelled',
      targetType: 'subscription',
      targetId: subscriptionId,
      summary: `Cancelled subscription "${next.planName}"`,
    });
    return { ...next };
  }

  registerAdvertiser(params: {
    ownerUid: string;
    ownerEmail: string;
    businessName: string;
    websiteUrl?: string;
    contactEmail: string;
    countryCode: GlobalRegionCode;
    industry: string;
    registrationNumber?: string;
    privacyPledgeAccepted: boolean;
  }): AdvertiserAccount {
    if (!params.privacyPledgeAccepted) {
      throw new Error('You must accept the student privacy protection pledge to register as an advertiser.');
    }
    if (params.websiteUrl && !isValidSafeHttpsUrl(params.websiteUrl)) {
      throw new Error('Advertiser website URL must be a valid http(s) URL.');
    }
    const ts = nowIso();
    const acc: AdvertiserAccount = {
      id: makeId('adv'),
      ownerUid: params.ownerUid,
      ownerEmail: params.ownerEmail,
      businessName: params.businessName.trim(),
      websiteUrl: params.websiteUrl?.trim() || undefined,
      contactEmail: params.contactEmail.trim(),
      countryCode: params.countryCode,
      industry: params.industry.trim(),
      registrationNumber: params.registrationNumber?.trim() || undefined,
      privacyPledgeAcceptedAt: ts,
      status: 'pending',
      isVerifiedAccount: false,
      createdAt: ts,
      updatedAt: ts,
    };
    this.state.advertisers.unshift(acc);
    this.appendAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      role: 'user',
      action: 'advertiser.registered',
      targetType: 'advertiser',
      targetId: acc.id,
      summary: `Registered advertiser "${acc.businessName}" (pending approval)`,
    });
    return { ...acc };
  }

  updateAdvertiserStatus(
    advertiserId: string,
    patch: { status: AdvertiserAccount['status']; isVerifiedAccount?: boolean; reviewNote?: string },
    actor: { uid: string; email: string }
  ): AdvertiserAccount {
    const idx = this.state.advertisers.findIndex((a) => a.id === advertiserId);
    if (idx === -1) throw new Error('Advertiser account not found.');
    const cur = this.state.advertisers[idx];
    const next: AdvertiserAccount = {
      ...cur,
      status: patch.status,
      isVerifiedAccount:
        patch.isVerifiedAccount !== undefined ? patch.isVerifiedAccount : cur.isVerifiedAccount,
      reviewNote: patch.reviewNote,
      updatedAt: nowIso(),
    };
    this.state.advertisers[idx] = next;
    // Suspending an advertiser automatically suspends all their active campaigns
    if (patch.status === 'suspended') {
      for (const c of this.state.campaigns) {
        if (c.advertiserId === advertiserId && (c.status === 'active' || c.status === 'pending_approval')) {
          c.status = 'suspended';
          c.reviewNote = patch.reviewNote || 'Advertiser account suspended by admin.';
          c.updatedAt = nowIso();
        }
      }
    }
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'advertiser.status_updated',
      targetType: 'advertiser',
      targetId: advertiserId,
      summary: `Advertiser "${next.businessName}" set to ${next.status} (verified=${next.isVerifiedAccount})`,
    });
    return { ...next };
  }

  createCampaign(params: {
    ownerUid: string;
    ownerEmail: string;
    advertiserId: string;
    channelId: string;
    title: string;
    headline: string;
    body: string;
    ctaLabel: string;
    destinationUrl: string;
    creativeImageUrl?: string;
    sponsoredLabel: AdCampaign['sponsoredLabel'];
    targetUniversityIds: string[];
    targetRegions: GlobalRegionCode[];
    currency: string;
    budgetMinor: number;
    startDate: string;
    endDate: string;
  }): AdCampaign {
    const advertiser = this.state.advertisers.find((a) => a.id === params.advertiserId);
    if (!advertiser) throw new Error('Advertiser account not found.');
    if (advertiser.ownerUid !== params.ownerUid) {
      throw new Error('You can only create campaigns for your own advertiser account.');
    }
    if (advertiser.status === 'suspended') {
      throw new Error('Suspended advertiser accounts cannot create campaigns.');
    }
    if (!isValidSafeHttpsUrl(params.destinationUrl)) {
      throw new Error('Destination URL must be a valid http(s) URL.');
    }
    if (params.creativeImageUrl && !isValidSafeHttpsUrl(params.creativeImageUrl)) {
      throw new Error('Creative image URL must be a valid http(s) URL.');
    }
    const channel = this.getChannel(params.channelId);
    if (!channel) throw new Error('Invalid advertising channel.');
    const ts = nowIso();
    const campaign: AdCampaign = {
      id: makeId('cmp'),
      advertiserId: advertiser.id,
      advertiserName: advertiser.businessName,
      ownerUid: params.ownerUid,
      channelId: params.channelId,
      title: params.title.trim(),
      headline: params.headline.trim(),
      body: params.body.trim(),
      ctaLabel: params.ctaLabel.trim() || 'Learn More',
      destinationUrl: params.destinationUrl.trim(),
      creativeImageUrl: params.creativeImageUrl?.trim() || undefined,
      sponsoredLabel: params.sponsoredLabel,
      targetUniversityIds: params.targetUniversityIds,
      targetRegions: params.targetRegions.length > 0 ? params.targetRegions : ['NG'],
      currency: params.currency.toUpperCase(),
      budgetMinor: Math.max(0, Math.round(params.budgetMinor)),
      spendMinor: 0,
      startDate: params.startDate,
      endDate: params.endDate,
      status: 'pending_approval',
      paymentStatus: 'unpaid',
      impressions: 0,
      clicks: 0,
      conversions: 0,
      reportCount: 0,
      createdAt: ts,
      updatedAt: ts,
    };
    this.state.campaigns.unshift(campaign);
    this.appendAuditLog({
      actorUid: params.ownerUid,
      actorEmail: params.ownerEmail,
      role: 'user',
      action: 'campaign.submitted',
      targetType: 'campaign',
      targetId: campaign.id,
      summary: `Submitted campaign "${campaign.title}" for admin approval`,
    });
    return { ...campaign };
  }

  renewCampaign(
    campaignId: string,
    params: { endDate: string; budgetMinor: number },
    actor: { uid: string; email: string }
  ): AdCampaign {
    const idx = this.state.campaigns.findIndex((c) => c.id === campaignId);
    if (idx === -1) throw new Error('Campaign not found.');
    const cur = this.state.campaigns[idx];
    if (cur.ownerUid !== actor.uid) {
      throw new Error('You can only renew your own campaigns.');
    }
    if (cur.status === 'suspended') {
      throw new Error('Suspended campaigns cannot be renewed until reviewed by an admin.');
    }
    const next: AdCampaign = {
      ...cur,
      endDate: params.endDate,
      budgetMinor: Math.max(cur.budgetMinor, Math.round(params.budgetMinor)),
      status: 'pending_approval',
      updatedAt: nowIso(),
    };
    this.state.campaigns[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'user',
      action: 'campaign.renewed',
      targetType: 'campaign',
      targetId: campaignId,
      summary: `Requested renewal for campaign "${next.title}" until ${next.endDate}`,
    });
    return { ...next };
  }

  updateCampaignStatus(
    campaignId: string,
    patch: { status: AdCampaign['status']; reviewNote?: string },
    actor: { uid: string; email: string }
  ): AdCampaign {
    const idx = this.state.campaigns.findIndex((c) => c.id === campaignId);
    if (idx === -1) throw new Error('Campaign not found.');
    const cur = this.state.campaigns[idx];
    const next: AdCampaign = {
      ...cur,
      status: patch.status,
      reviewNote: patch.reviewNote,
      updatedAt: nowIso(),
    };
    this.state.campaigns[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'campaign.status_updated',
      targetType: 'campaign',
      targetId: campaignId,
      summary: `Campaign "${next.title}" set to ${next.status}`,
    });
    return { ...next };
  }

  getEligibleAds(params: { universityId?: string; regionCode?: GlobalRegionCode; limit?: number }): Array<{
    id: string;
    advertiserName: string;
    sponsoredLabel: AdCampaign['sponsoredLabel'];
    headline: string;
    body: string;
    ctaLabel: string;
    destinationUrl: string;
    creativeImageUrl?: string;
    channelId: string;
  }> {
    if (!this.state.settings.globalEnabled) return [];
    const now = Date.now();
    const limit = Math.min(10, Math.max(1, params.limit || 4));
    return this.state.campaigns
      .filter((c) => {
        if (c.status !== 'active') return false;
        const ch = this.getChannel(c.channelId);
        if (!ch?.enabled) return false;
        if (params.regionCode && !c.targetRegions.includes(params.regionCode)) return false;
        if (
          params.universityId &&
          c.targetUniversityIds.length > 0 &&
          !c.targetUniversityIds.includes(params.universityId)
        ) {
          return false;
        }
        const start = Date.parse(c.startDate);
        const end = Date.parse(c.endDate);
        if (Number.isFinite(start) && now < start) return false;
        if (Number.isFinite(end) && now > end + 86_400_000) return false;
        return true;
      })
      .slice(0, limit)
      .map((c) => ({
        id: c.id,
        advertiserName: c.advertiserName,
        sponsoredLabel: c.sponsoredLabel,
        headline: c.headline,
        body: c.body,
        ctaLabel: c.ctaLabel,
        destinationUrl: c.destinationUrl,
        creativeImageUrl: c.creativeImageUrl,
        channelId: c.channelId,
      }));
  }

  recordCampaignEvent(campaignId: string, eventType: 'impression' | 'click' | 'conversion'): void {
    const c = this.state.campaigns.find((item) => item.id === campaignId);
    if (!c || c.status !== 'active') return;
    if (eventType === 'impression') c.impressions += 1;
    else if (eventType === 'click') c.clicks += 1;
    else if (eventType === 'conversion') c.conversions += 1;
    c.updatedAt = nowIso();
    this.persist();
  }

  reportCampaign(params: {
    campaignId: string;
    reporterUid?: string;
    reason: string;
    details: string;
  }): AdReportRecord {
    const c = this.state.campaigns.find((item) => item.id === params.campaignId);
    if (!c) throw new Error('Campaign not found.');
    const rep: AdReportRecord = {
      id: makeId('adr'),
      campaignId: c.id,
      reporterUid: params.reporterUid,
      reason: params.reason.trim(),
      details: params.details.trim(),
      status: 'open',
      createdAt: nowIso(),
    };
    c.reportCount += 1;
    this.state.adReports.unshift(rep);
    this.persist();
    return { ...rep };
  }

  createMarketplaceOrder(params: {
    channelId?: string;
    listingId: string;
    listingTitle: string;
    buyerUid: string;
    buyerEmail: string;
    sellerUid: string;
    regionCode: GlobalRegionCode;
    currency: string;
    grossAmountMinor: number;
    provider: PaymentProviderId;
    reference: string;
  }): { order: MarketplaceOrder; transaction: TransactionRecord; invoice: InvoiceRecord } {
    const channelId = params.channelId || 'ch_07_marketplace_commissions';
    const channel = this.getChannel(channelId);
    if (!this.state.settings.globalEnabled || !channel?.enabled) {
      throw new Error('Marketplace commission checkout is currently disabled by the Founder.');
    }
    const region = this.getRegion(params.regionCode);
    const calc = calculateCommissionAndTax({
      grossAmountMinor: params.grossAmountMinor,
      commissionBps: channel.commissionBps,
      taxRateBps: region?.taxRateBps ?? 0,
      taxEnabled: this.state.settings.taxEnabled,
    });
    const ts = nowIso();
    const order: MarketplaceOrder = {
      id: makeId('ord'),
      channelId,
      listingId: params.listingId,
      listingTitle: params.listingTitle.trim(),
      buyerUid: params.buyerUid,
      buyerEmail: params.buyerEmail,
      sellerUid: params.sellerUid,
      regionCode: params.regionCode,
      currency: params.currency.toUpperCase(),
      grossAmountMinor: calc.grossAmountMinor,
      commissionBps: channel.commissionBps,
      commissionAmountMinor: calc.commissionMinor,
      taxMinor: calc.taxMinor,
      sellerNetMinor: calc.sellerNetMinor,
      paymentProvider: params.provider,
      transactionRef: params.reference,
      paymentStatus: 'pending',
      fulfillmentStatus: 'awaiting_payment',
      settlementModel: 'direct_non_escrow',
      createdAt: ts,
      updatedAt: ts,
    };
    const tx: TransactionRecord = {
      id: makeId('tx'),
      reference: params.reference,
      idempotencyKey: `ord_init:${params.reference}`,
      provider: params.provider,
      channelId,
      regionCode: params.regionCode,
      currency: order.currency,
      amountMinor: calc.buyerTotalMinor,
      taxMinor: calc.taxMinor,
      commissionMinor: calc.commissionMinor,
      netMinor: calc.commissionMinor,
      status: 'pending',
      userId: params.buyerUid,
      entityType: 'order',
      entityId: order.id,
      description: `Marketplace order: ${order.listingTitle} (direct non-escrow)`,
      createdAt: ts,
      updatedAt: ts,
    };
    const inv: InvoiceRecord = {
      id: makeId('inv'),
      invoiceNumber: `INV-${new Date().getFullYear()}-${String(this.state.invoices.length + 1).padStart(5, '0')}`,
      issuedToName: params.buyerEmail,
      issuedToEmail: params.buyerEmail,
      ownerUid: params.buyerUid,
      regionCode: params.regionCode,
      currency: order.currency,
      lineItems: [
        {
          description: `${order.listingTitle} (Direct non-escrow settlement)`,
          quantity: 1,
          unitAmountMinor: calc.grossAmountMinor,
          totalMinor: calc.grossAmountMinor,
        },
      ],
      subtotalMinor: calc.grossAmountMinor,
      taxMinor: calc.taxMinor,
      totalMinor: calc.buyerTotalMinor,
      status: 'issued',
      transactionRef: params.reference,
      dueDate: ts,
      createdAt: ts,
    };
    this.state.orders.unshift(order);
    this.state.transactions.unshift(tx);
    this.state.invoices.unshift(inv);
    this.appendAuditLog({
      actorUid: params.buyerUid,
      actorEmail: params.buyerEmail,
      role: 'user',
      action: 'order.created',
      targetType: 'order',
      targetId: order.id,
      summary: `Created direct non-escrow order "${order.listingTitle}" (${params.reference})`,
    });
    return { order: { ...order }, transaction: { ...tx }, invoice: { ...inv } };
  }

  createContract(
    input: Omit<InstitutionalContract, 'id' | 'createdAt' | 'updatedAt'>,
    actor: { uid: string; email: string }
  ): InstitutionalContract {
    if (!this.getChannel(input.channelId)) throw new Error('Invalid revenue channel.');
    const ts = nowIso();
    const contract: InstitutionalContract = {
      ...input,
      id: makeId('ctr'),
      annualValueMinor: Math.max(0, Math.round(input.annualValueMinor)),
      seatLimit: Math.max(1, Math.round(input.seatLimit)),
      createdAt: ts,
      updatedAt: ts,
    };
    this.state.contracts.unshift(contract);
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'contract.created',
      targetType: 'contract',
      targetId: contract.id,
      summary: `Created contract for "${contract.organizationName}" (${contract.status})`,
    });
    return { ...contract };
  }

  updateContract(
    contractId: string,
    patch: Partial<Omit<InstitutionalContract, 'id' | 'createdAt' | 'updatedAt'>>,
    actor: { uid: string; email: string }
  ): InstitutionalContract {
    const idx = this.state.contracts.findIndex((c) => c.id === contractId);
    if (idx === -1) throw new Error('Contract not found.');
    const cur = this.state.contracts[idx];
    const next: InstitutionalContract = {
      ...cur,
      ...patch,
      annualValueMinor:
        patch.annualValueMinor !== undefined
          ? Math.max(0, Math.round(patch.annualValueMinor))
          : cur.annualValueMinor,
      seatLimit:
        patch.seatLimit !== undefined ? Math.max(1, Math.round(patch.seatLimit)) : cur.seatLimit,
      updatedAt: nowIso(),
    };
    this.state.contracts[idx] = next;
    this.appendAuditLog({
      actorUid: actor.uid,
      actorEmail: actor.email,
      role: 'admin',
      action: 'contract.updated',
      targetType: 'contract',
      targetId: contractId,
      summary: `Updated contract "${next.organizationName}" (status=${next.status}, billing=${next.billingStatus})`,
    });
    return { ...next };
  }

  applyVerifiedPaymentOutcome(params: {
    reference: string;
    webhookEventId?: string;
    provider: PaymentProviderId;
    providerTransactionId?: string;
    status: TransactionStatus;
    amountMinor?: number;
    currency?: string;
    reason?: string;
    source: 'webhook' | 'verify_api' | 'admin_refund';
  }): { applied: boolean; duplicate: boolean; transaction?: TransactionRecord } {
    if (params.webhookEventId && this.state.processedWebhookEvents.includes(params.webhookEventId)) {
      return { applied: false, duplicate: true };
    }
    const tx = this.state.transactions.find((t) => t.reference === params.reference);
    if (!tx) {
      if (params.webhookEventId) {
        this.state.processedWebhookEvents.push(params.webhookEventId);
        this.persist();
      }
      return { applied: false, duplicate: false };
    }
    // Never accept an underpaid or mismatched currency settlement
    if (
      params.status === 'succeeded' &&
      ((params.currency && params.currency.toUpperCase() !== tx.currency.toUpperCase()) ||
        (typeof params.amountMinor === 'number' && params.amountMinor < tx.amountMinor))
    ) {
      this.appendAuditLog({
        actorUid: 'system',
        actorEmail: params.provider,
        role: 'webhook',
        action: 'payment.mismatch_rejected',
        targetType: 'transaction',
        targetId: tx.id,
        summary: `Rejected mismatched settlement for ${tx.reference} (got ${params.currency} ${params.amountMinor}, expected ${tx.currency} ${tx.amountMinor})`,
      });
      return { applied: false, duplicate: false, transaction: { ...tx } };
    }

    const ts = nowIso();
    tx.status = params.status;
    if (params.providerTransactionId) tx.providerTransactionId = params.providerTransactionId;
    if (params.status === 'succeeded') tx.verifiedAt = ts;
    if (params.status === 'failed' || params.status === 'chargeback') tx.failureReason = params.reason;
    if (params.status === 'refunded') {
      tx.refundedAmountMinor = params.amountMinor ?? tx.amountMinor;
      tx.refundReason = params.reason;
    }
    tx.updatedAt = ts;

    // Cascade verified status to owning entity & invoice
    const inv = this.state.invoices.find((i) => i.transactionRef === tx.reference);
    if (inv) {
      if (params.status === 'succeeded') {
        inv.status = 'paid';
        inv.paidAt = ts;
      } else if (params.status === 'refunded') {
        inv.status = 'refunded';
      }
    }

    if (tx.entityType === 'subscription') {
      const sub = this.state.subscriptions.find((s) => s.id === tx.entityId);
      if (sub) {
        if (params.status === 'succeeded') {
          const days = sub.billingCycle === 'annual' ? 365 : 30;
          sub.status = 'active';
          sub.currentPeriodStart = ts;
          sub.currentPeriodEnd = new Date(Date.now() + days * 86_400_000).toISOString();
        } else if (params.status === 'refunded') {
          sub.status = 'refunded';
        }
        sub.updatedAt = ts;
      }
    } else if (tx.entityType === 'order') {
      const ord = this.state.orders.find((o) => o.id === tx.entityId);
      if (ord) {
        if (params.status === 'succeeded') {
          ord.paymentStatus = 'paid';
          ord.fulfillmentStatus = 'processing';
        } else if (params.status === 'failed') {
          ord.paymentStatus = 'failed';
        } else if (params.status === 'refunded') {
          ord.paymentStatus = 'refunded';
          ord.fulfillmentStatus = 'refunded';
        }
        ord.updatedAt = ts;
      }
    } else if (tx.entityType === 'campaign') {
      const cmp = this.state.campaigns.find((c) => c.id === tx.entityId);
      if (cmp) {
        if (params.status === 'succeeded') cmp.paymentStatus = 'paid';
        else if (params.status === 'refunded') cmp.paymentStatus = 'refunded';
        cmp.updatedAt = ts;
      }
    }

    if (params.webhookEventId) {
      this.state.processedWebhookEvents.push(params.webhookEventId);
      if (this.state.processedWebhookEvents.length > 5000) {
        this.state.processedWebhookEvents = this.state.processedWebhookEvents.slice(-5000);
      }
    }

    this.appendAuditLog({
      actorUid: params.source,
      actorEmail: params.provider,
      role: params.source === 'admin_refund' ? 'admin' : 'webhook',
      action: `payment.${params.status}`,
      targetType: 'transaction',
      targetId: tx.id,
      summary: `Transaction ${tx.reference} transitioned to ${params.status} via ${params.source}`,
    });

    return { applied: true, duplicate: false, transaction: { ...tx } };
  }

  getTransactionById(id: string): TransactionRecord | undefined {
    return this.state.transactions.find((t) => t.id === id);
  }

  getTransactionByRef(ref: string): TransactionRecord | undefined {
    return this.state.transactions.find((t) => t.reference === ref);
  }

  getInvoiceById(id: string): InvoiceRecord | undefined {
    return this.state.invoices.find((i) => i.id === id);
  }

  getUserOverview(uid: string): {
    subscriptions: SubscriptionRecord[];
    advertisers: AdvertiserAccount[];
    campaigns: AdCampaign[];
    buyerOrders: MarketplaceOrder[];
    sellerOrders: MarketplaceOrder[];
    invoices: InvoiceRecord[];
    sellerEarningsByCurrencyMinor: Record<string, number>;
  } {
    const sellerOrders = this.state.orders.filter((o) => o.sellerUid === uid);
    const sellerEarningsByCurrencyMinor: Record<string, number> = {};
    for (const o of sellerOrders) {
      if (o.paymentStatus === 'paid') {
        sellerEarningsByCurrencyMinor[o.currency] =
          (sellerEarningsByCurrencyMinor[o.currency] || 0) + o.sellerNetMinor;
      }
    }
    return {
      subscriptions: this.state.subscriptions.filter((s) => s.userId === uid),
      advertisers: this.state.advertisers.filter((a) => a.ownerUid === uid),
      campaigns: this.state.campaigns.filter((c) => c.ownerUid === uid),
      buyerOrders: this.state.orders.filter((o) => o.buyerUid === uid),
      sellerOrders,
      invoices: this.state.invoices.filter((i) => i.ownerUid === uid),
      sellerEarningsByCurrencyMinor,
    };
  }

  getAllAdminRecords() {
    return {
      advertisers: [...this.state.advertisers],
      campaigns: [...this.state.campaigns],
      adReports: [...this.state.adReports],
      contracts: [...this.state.contracts],
      subscriptions: [...this.state.subscriptions],
      orders: [...this.state.orders],
      transactions: [...this.state.transactions],
      invoices: [...this.state.invoices],
      auditLogs: [...this.state.auditLogs],
    };
  }

  computeDashboardSummary(): MonetisationDashboardSummary {
    const now = Date.now();
    const dayMs = 86_400_000;
    const totalsMap = new Map<string, CurrencyTotals>();
    const ensureCurrency = (currency: string): CurrencyTotals => {
      const code = currency.toUpperCase();
      let cur = totalsMap.get(code);
      if (!cur) {
        cur = {
          currency: code,
          totalRevenueMinor: 0,
          dailyRevenueMinor: 0,
          weeklyRevenueMinor: 0,
          monthlyRevenueMinor: 0,
          annualRevenueMinor: 0,
          subscriptionRevenueMinor: 0,
          advertiserRevenueMinor: 0,
          universityContractRevenueMinor: 0,
          marketplaceCommissionMinor: 0,
          affiliateEarningsMinor: 0,
          refundsAndChargebacksMinor: 0,
          pendingAmountMinor: 0,
          failedAmountMinor: 0,
        };
        totalsMap.set(code, cur);
      }
      return cur;
    };

    const txCounts = { total: 0, pending: 0, succeeded: 0, failed: 0, refunded: 0, chargeback: 0 };
    const channelMap = new Map<string, ChannelRevenueBreakdown>(
      this.state.channels.map((ch) => [
        ch.id,
        {
          channelId: ch.id,
          number: ch.number,
          name: ch.name,
          category: ch.category,
          enabled: ch.enabled,
          succeededCount: 0,
          pendingCount: 0,
          failedCount: 0,
          refundedCount: 0,
          revenueByCurrencyMinor: {},
        },
      ])
    );

    for (const tx of this.state.transactions) {
      txCounts.total += 1;
      txCounts[tx.status] += 1;
      const tot = ensureCurrency(tx.currency);
      const chBreak = channelMap.get(tx.channelId);
      const ts = Date.parse(tx.verifiedAt || tx.createdAt) || now;
      const ageMs = Math.max(0, now - ts);

      if (tx.status === 'succeeded') {
        tot.totalRevenueMinor += tx.netMinor;
        if (ageMs <= dayMs) tot.dailyRevenueMinor += tx.netMinor;
        if (ageMs <= 7 * dayMs) tot.weeklyRevenueMinor += tx.netMinor;
        if (ageMs <= 30 * dayMs) tot.monthlyRevenueMinor += tx.netMinor;
        if (ageMs <= 365 * dayMs) tot.annualRevenueMinor += tx.netMinor;

        if (tx.entityType === 'subscription') tot.subscriptionRevenueMinor += tx.netMinor;
        else if (tx.entityType === 'campaign') tot.advertiserRevenueMinor += tx.netMinor;
        else if (tx.entityType === 'contract') tot.universityContractRevenueMinor += tx.netMinor;
        else if (tx.entityType === 'order') tot.marketplaceCommissionMinor += tx.commissionMinor;
        else if (tx.entityType === 'affiliate') tot.affiliateEarningsMinor += tx.netMinor;

        if (chBreak) {
          chBreak.succeededCount += 1;
          chBreak.revenueByCurrencyMinor[tx.currency] =
            (chBreak.revenueByCurrencyMinor[tx.currency] || 0) + tx.netMinor;
        }
      } else if (tx.status === 'pending') {
        tot.pendingAmountMinor += tx.amountMinor;
        if (chBreak) chBreak.pendingCount += 1;
      } else if (tx.status === 'failed') {
        tot.failedAmountMinor += tx.amountMinor;
        if (chBreak) chBreak.failedCount += 1;
      } else if (tx.status === 'refunded' || tx.status === 'chargeback') {
        tot.refundsAndChargebacksMinor += tx.refundedAmountMinor ?? tx.amountMinor;
        if (chBreak) chBreak.refundedCount += 1;
      }
    }

    // Forecast estimate computed purely from active recurring subscriptions & active contracts
    const projectedMonthlyByCurrencyMinor: Record<string, number> = {};
    const projectedAnnualByCurrencyMinor: Record<string, number> = {};
    for (const sub of this.state.subscriptions) {
      if (sub.status === 'active') {
        const monthlyEq =
          sub.billingCycle === 'annual' ? Math.round(sub.amountMinor / 12) : sub.amountMinor;
        projectedMonthlyByCurrencyMinor[sub.currency] =
          (projectedMonthlyByCurrencyMinor[sub.currency] || 0) + monthlyEq;
        projectedAnnualByCurrencyMinor[sub.currency] =
          (projectedAnnualByCurrencyMinor[sub.currency] || 0) + monthlyEq * 12;
      }
    }
    for (const ctr of this.state.contracts) {
      if (ctr.status === 'active') {
        const monthlyEq = Math.round(ctr.annualValueMinor / 12);
        projectedMonthlyByCurrencyMinor[ctr.currency] =
          (projectedMonthlyByCurrencyMinor[ctr.currency] || 0) + monthlyEq;
        projectedAnnualByCurrencyMinor[ctr.currency] =
          (projectedAnnualByCurrencyMinor[ctr.currency] || 0) + ctr.annualValueMinor;
      }
    }

    const renewalSoonThreshold = now + 45 * dayMs;
    const contractsRenewalDue = this.state.contracts.filter((c) => {
      if (c.status === 'renewal_due') return true;
      if (c.status !== 'active') return false;
      const endMs = Date.parse(c.endDate);
      return Number.isFinite(endMs) && endMs <= renewalSoonThreshold;
    }).length;

    return {
      totalsByCurrency: Array.from(totalsMap.values()),
      transactionCounts: txCounts,
      byChannel: Array.from(channelMap.values()).sort((a, b) => a.number - b.number),
      forecast: {
        estimateOnly: true,
        label: 'ESTIMATE ONLY',
        projectedMonthlyByCurrencyMinor,
        projectedAnnualByCurrencyMinor,
        methodologyNote:
          'Calculated strictly from verified active subscriptions and active signed contracts. Returns zero when no recurring agreements are active.',
      },
      entityCounts: {
        advertisersTotal: this.state.advertisers.length,
        advertisersPending: this.state.advertisers.filter((a) => a.status === 'pending').length,
        campaignsActive: this.state.campaigns.filter((c) => c.status === 'active').length,
        campaignsPending: this.state.campaigns.filter((c) => c.status === 'pending_approval').length,
        subscriptionsActive: this.state.subscriptions.filter((s) => s.status === 'active').length,
        contractsActive: this.state.contracts.filter((c) => c.status === 'active').length,
        contractsRenewalDue,
        ordersTotal: this.state.orders.length,
        openAdReports: this.state.adReports.filter((r) => r.status === 'open').length,
      },
      dataTruthNote:
        'All revenue figures reflect verified persisted transactions only. No sample, mock, or placeholder earnings are included.',
    };
  }

  exportFinancialReportCsv(): string {
    const header = [
      'Reference',
      'Date',
      'Channel',
      'Region',
      'Provider',
      'EntityType',
      'Status',
      'Currency',
      'AmountMajor',
      'TaxMajor',
      'CommissionMajor',
      'NetMajor',
      'RefundedMajor',
      'Description',
    ].map(sanitizeCsvCell);

    const rows = this.state.transactions.map((tx) => {
      const ch = this.getChannel(tx.channelId);
      return [
        tx.reference,
        tx.createdAt,
        ch ? `#${ch.number} ${ch.name}` : tx.channelId,
        tx.regionCode,
        tx.provider,
        tx.entityType,
        tx.status,
        tx.currency,
        (tx.amountMinor / 100).toFixed(2),
        (tx.taxMinor / 100).toFixed(2),
        (tx.commissionMinor / 100).toFixed(2),
        (tx.netMinor / 100).toFixed(2),
        ((tx.refundedAmountMinor ?? 0) / 100).toFixed(2),
        tx.description,
      ]
        .map(sanitizeCsvCell)
        .join(',');
    });

    return [header.join(','), ...rows].join('\n');
  }
}
