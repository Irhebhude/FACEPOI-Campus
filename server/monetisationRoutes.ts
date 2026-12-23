import express from 'express';
import { z } from 'zod';
import {
  AUTHORIZED_ADMIN_EMAILS,
  verifyFirebaseAdminBearer,
  verifyFirebaseUserBearer,
} from './adminAuth.ts';
import type { MonetisationStore } from './monetisationStore.ts';
import {
  generateSecurePaymentReference,
  getPaymentProvidersStatus,
  initializeProviderPayment,
  refundProviderPayment,
  verifyFlutterwaveWebhookSignature,
  verifyPaystackWebhookSignature,
  verifyProviderPayment,
} from './paymentProviders.ts';
import {
  PROTECTED_FREE_CORE_FEATURES,
  type GlobalRegionCode,
  type PaymentProviderId,
} from '../src/lib/monetisationTypes.ts';

const regionCodeSchema = z.enum(['NG', 'AF', 'EU', 'NA', 'AS', 'INTL']);
const providerSchema = z.enum(['paystack', 'flutterwave']);
const currencySchema = z.enum(['NGN', 'USD', 'EUR', 'GBP', 'GHS', 'KES', 'ZAR', 'CAD', 'INR', 'SGD']);
const audienceSchema = z.enum([
  'student',
  'premium_member',
  'campus_ai',
  'business',
  'employer',
  'university',
  'enterprise',
]);
const sponsoredLabelSchema = z.enum([
  'Sponsored',
  'Sponsored Campaign',
  'Promoted Event',
  'Recruitment Ad',
  'Sponsored Course',
]);

interface AuthedRequest extends express.Request {
  authUser?: { uid: string; email: string; emailVerified: boolean };
}

function getSafeCallbackUrl(req: express.Request): string {
  const configured = process.env.VITE_PUBLIC_APP_ORIGIN?.trim();
  if (configured) {
    try {
      const u = new URL(configured);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return `${u.origin}/?section=monetisation`;
      }
    } catch {
      // fall through
    }
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim() || req.get('host') || 'localhost:3000';
  return `${proto}://${host}/?section=monetisation`;
}

/**
 * Raw-body webhook router — MUST be mounted BEFORE express.json() so HMAC-SHA512
 * signatures are validated against the exact unparsed request body bytes.
 */
export function createMonetisationWebhookRouter(store: MonetisationStore): express.Router {
  const router = express.Router();

  router.post(
    '/api/monetisation/webhooks/paystack',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req, res) => {
      const secret = process.env.PAYSTACK_SECRET_KEY?.trim();
      if (!secret) {
        return res.status(503).json({
          ok: false,
          error: 'Paystack webhook verification is not configured (missing PAYSTACK_SECRET_KEY).',
        });
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8');
      const sig = req.header('x-paystack-signature');
      if (!verifyPaystackWebhookSignature(rawBody, sig, secret)) {
        return res.status(401).json({ ok: false, error: 'Invalid Paystack webhook signature.' });
      }
      let payload: {
        event?: string;
        data?: { id?: number | string; reference?: string; status?: string; amount?: number; currency?: string };
      };
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({ ok: false, error: 'Invalid JSON payload.' });
      }
      const event = (payload.event || '').toLowerCase();
      const ref = payload.data?.reference;
      if (!ref) {
        return res.status(200).json({ ok: true, ignored: true });
      }
      const eventId = `paystack:${event}:${payload.data?.id || ref}`;

      if (event === 'charge.success') {
        const verified = await verifyProviderPayment('paystack', ref);
        if (!verified.ok || verified.verifiedStatus !== 'succeeded') {
          return res.status(202).json({ ok: true, verified: false, status: verified.verifiedStatus });
        }
        const outcome = store.applyVerifiedPaymentOutcome({
          reference: ref,
          webhookEventId: eventId,
          provider: 'paystack',
          providerTransactionId: verified.providerTransactionId,
          status: 'succeeded',
          amountMinor: verified.amountMinor,
          currency: verified.currency,
          source: 'webhook',
        });
        return res.status(200).json({ ok: true, ...outcome });
      }

      if (event === 'charge.dispute.create' || event === 'dispute.create') {
        const outcome = store.applyVerifiedPaymentOutcome({
          reference: ref,
          webhookEventId: eventId,
          provider: 'paystack',
          providerTransactionId: payload.data?.id !== undefined ? String(payload.data.id) : undefined,
          status: 'chargeback',
          reason: 'Paystack dispute opened.',
          source: 'webhook',
        });
        return res.status(200).json({ ok: true, ...outcome });
      }

      if (event === 'refund.processed') {
        const outcome = store.applyVerifiedPaymentOutcome({
          reference: ref,
          webhookEventId: eventId,
          provider: 'paystack',
          providerTransactionId: payload.data?.id !== undefined ? String(payload.data.id) : undefined,
          status: 'refunded',
          amountMinor: payload.data?.amount,
          reason: 'Refund confirmed by Paystack.',
          source: 'webhook',
        });
        return res.status(200).json({ ok: true, ...outcome });
      }

      return res.status(200).json({ ok: true, ignored: true, event });
    }
  );

  router.post(
    '/api/monetisation/webhooks/flutterwave',
    express.raw({ type: 'application/json', limit: '2mb' }),
    async (req, res) => {
      const expectedHash = process.env.FLUTTERWAVE_WEBHOOK_HASH?.trim();
      if (!expectedHash) {
        return res.status(503).json({
          ok: false,
          error: 'Flutterwave webhook verification is not configured (missing FLUTTERWAVE_WEBHOOK_HASH).',
        });
      }
      const receivedHash = req.header('verif-hash');
      if (!verifyFlutterwaveWebhookSignature(receivedHash, expectedHash)) {
        return res.status(401).json({ ok: false, error: 'Invalid Flutterwave webhook signature.' });
      }
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''), 'utf8');
      let payload: {
        event?: string;
        data?: { id?: number | string; tx_ref?: string; status?: string; amount?: number; currency?: string };
      };
      try {
        payload = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return res.status(400).json({ ok: false, error: 'Invalid JSON payload.' });
      }
      const event = (payload.event || '').toLowerCase();
      const ref = payload.data?.tx_ref;
      if (!ref) {
        return res.status(200).json({ ok: true, ignored: true });
      }
      const eventId = `flutterwave:${event}:${payload.data?.id || ref}`;
      if (event === 'charge.completed' && (payload.data?.status || '').toLowerCase() === 'successful') {
        const verified = await verifyProviderPayment('flutterwave', ref);
        if (!verified.ok || verified.verifiedStatus !== 'succeeded') {
          return res.status(202).json({ ok: true, verified: false, status: verified.verifiedStatus });
        }
        const outcome = store.applyVerifiedPaymentOutcome({
          reference: ref,
          webhookEventId: eventId,
          provider: 'flutterwave',
          providerTransactionId: verified.providerTransactionId,
          status: 'succeeded',
          amountMinor: verified.amountMinor,
          currency: verified.currency,
          source: 'webhook',
        });
        return res.status(200).json({ ok: true, ...outcome });
      }
      if (event === 'charge.completed' && (payload.data?.status || '').toLowerCase() === 'failed') {
        const outcome = store.applyVerifiedPaymentOutcome({
          reference: ref,
          webhookEventId: eventId,
          provider: 'flutterwave',
          status: 'failed',
          reason: 'Flutterwave payment failed.',
          source: 'webhook',
        });
        return res.status(200).json({ ok: true, ...outcome });
      }
      return res.status(200).json({ ok: true, ignored: true, event });
    }
  );

  return router;
}

export function createMonetisationApiRouter(store: MonetisationStore): express.Router {
  const router = express.Router();

  const requireUser: express.RequestHandler = async (req: AuthedRequest, res, next) => {
    const check = await verifyFirebaseUserBearer(req.headers.authorization);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    req.authUser = check.user;
    next();
  };

  const requireAdmin: express.RequestHandler = async (req: AuthedRequest, res, next) => {
    const check = await verifyFirebaseAdminBearer(req.headers.authorization);
    if (!check.ok) return res.status(check.status).json({ error: check.error });
    req.authUser = check.user;
    next();
  };

  // --- Public read-only catalog & ad rendering ---
  router.get('/api/monetisation/public-catalog', (_req, res) => {
    const providers = getPaymentProvidersStatus().map((p) => ({
      id: p.id,
      displayName: p.displayName,
      configured: p.configured,
      supportedRegions: p.supportedRegions,
    }));
    res.json({
      settings: store.getSettings(),
      channels: store.getChannels(),
      regions: store.getRegions(),
      activePlans: store.getPlans(true),
      providers,
      protectedFreeCore: PROTECTED_FREE_CORE_FEATURES,
    });
  });

  router.get('/api/monetisation/ads/eligible', (req, res) => {
    const universityId = typeof req.query.universityId === 'string' ? req.query.universityId : undefined;
    const regionRaw = typeof req.query.regionCode === 'string' ? req.query.regionCode : undefined;
    const regionCode = regionCodeSchema.safeParse(regionRaw).success
      ? (regionRaw as GlobalRegionCode)
      : undefined;
    const limit = Math.min(10, Math.max(1, Number(req.query.limit) || 4));
    res.json({
      ads: store.getEligibleAds({ universityId, regionCode, limit }),
    });
  });

  router.post('/api/monetisation/ads/:campaignId/event', (req, res) => {
    const schema = z.object({ eventType: z.enum(['impression', 'click', 'conversion']) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid event type.' });
    store.recordCampaignEvent(req.params.campaignId, parsed.data.eventType);
    res.json({ ok: true });
  });

  router.post('/api/monetisation/ads/:campaignId/report', async (req: AuthedRequest, res) => {
    const schema = z.object({
      reason: z.string().trim().min(3).max(120),
      details: z.string().trim().max(1000).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please provide a valid reason for reporting this ad.' });
    let reporterUid: string | undefined;
    if (req.headers.authorization?.startsWith('Bearer ')) {
      const check = await verifyFirebaseUserBearer(req.headers.authorization);
      if (check.ok) reporterUid = check.user.uid;
    }
    try {
      const report = store.reportCampaign({
        campaignId: req.params.campaignId,
        reporterUid,
        reason: parsed.data.reason,
        details: parsed.data.details,
      });
      res.status(201).json({ ok: true, reportId: report.id });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Campaign not found.' });
    }
  });

  // --- Authenticated user endpoints ---
  router.get('/api/monetisation/my/overview', requireUser, (req: AuthedRequest, res) => {
    res.json(store.getUserOverview(req.authUser!.uid));
  });

  router.post('/api/monetisation/advertisers/register', requireUser, (req: AuthedRequest, res) => {
    const schema = z.object({
      businessName: z.string().trim().min(2).max(160),
      websiteUrl: z.string().trim().max(400).optional(),
      contactEmail: z.string().trim().email().max(200),
      countryCode: regionCodeSchema,
      industry: z.string().trim().min(2).max(120),
      registrationNumber: z.string().trim().max(80).optional(),
      privacyPledgeAccepted: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid advertiser registration details.', details: parsed.error.flatten() });
    }
    try {
      const advertiser = store.registerAdvertiser({
        ownerUid: req.authUser!.uid,
        ownerEmail: req.authUser!.email,
        ...parsed.data,
      });
      res.status(201).json({ ok: true, advertiser });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not register advertiser.' });
    }
  });

  router.post('/api/monetisation/campaigns', requireUser, (req: AuthedRequest, res) => {
    const schema = z.object({
      advertiserId: z.string().trim().min(3).max(80),
      channelId: z.string().trim().min(3).max(80),
      title: z.string().trim().min(3).max(160),
      headline: z.string().trim().min(3).max(120),
      body: z.string().trim().min(5).max(500),
      ctaLabel: z.string().trim().min(2).max(40).default('Learn More'),
      destinationUrl: z.string().trim().url().max(600),
      creativeImageUrl: z.string().trim().url().max(600).optional().or(z.literal('')),
      sponsoredLabel: sponsoredLabelSchema.default('Sponsored'),
      targetUniversityIds: z.array(z.string().trim().max(80)).max(50).default([]),
      targetRegions: z.array(regionCodeSchema).min(1).max(6).default(['NG']),
      currency: currencySchema.default('NGN'),
      budgetMinor: z.number().int().min(0).max(100_000_000_000),
      startDate: z.string().trim().min(8).max(40),
      endDate: z.string().trim().min(8).max(40),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid campaign details.', details: parsed.error.flatten() });
    }
    try {
      const campaign = store.createCampaign({
        ownerUid: req.authUser!.uid,
        ownerEmail: req.authUser!.email,
        ...parsed.data,
        creativeImageUrl: parsed.data.creativeImageUrl || undefined,
      });
      res.status(201).json({ ok: true, campaign });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not create campaign.' });
    }
  });

  router.post('/api/monetisation/campaigns/:id/renew', requireUser, (req: AuthedRequest, res) => {
    const schema = z.object({
      endDate: z.string().trim().min(8).max(40),
      budgetMinor: z.number().int().min(0).max(100_000_000_000),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid renewal details.' });
    try {
      const campaign = store.renewCampaign(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, campaign });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not renew campaign.' });
    }
  });

  router.post('/api/monetisation/subscriptions/checkout', requireUser, async (req: AuthedRequest, res) => {
    const schema = z.object({
      planId: z.string().trim().min(2).max(100),
      billingCycle: z.enum(['monthly', 'annual']),
      regionCode: regionCodeSchema.default('NG'),
      provider: providerSchema.default('paystack'),
      consentAccepted: z.boolean(),
      autoRenewAuthorized: z.boolean().default(false),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid subscription checkout request.' });
    if (!parsed.data.consentAccepted) {
      return res.status(400).json({ error: 'Explicit billing consent is required before initiating payment.' });
    }
    const reference = generateSecurePaymentReference(parsed.data.regionCode, 'FPSUB');
    try {
      const created = store.createSubscriptionCheckout({
        ...parsed.data,
        userId: req.authUser!.uid,
        userEmail: req.authUser!.email,
        reference,
      });
      const init = await initializeProviderPayment(parsed.data.provider as PaymentProviderId, {
        reference,
        email: req.authUser!.email,
        amountMinor: created.transaction.amountMinor,
        currency: created.transaction.currency,
        callbackUrl: getSafeCallbackUrl(req),
        metadata: { entityType: 'subscription', subscriptionId: created.subscription.id },
      });
      if (!init.ok) {
        store.applyVerifiedPaymentOutcome({
          reference,
          provider: parsed.data.provider,
          status: 'failed',
          reason: init.error,
          source: 'verify_api',
        });
        return res.status(init.statusCode || 503).json({
          ok: false,
          error: init.error,
          reference,
          providerConfigured: false,
        });
      }
      res.status(201).json({
        ok: true,
        reference,
        authorizationUrl: init.authorizationUrl,
        subscription: created.subscription,
        invoice: created.invoice,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start subscription checkout.' });
    }
  });

  router.post('/api/monetisation/subscriptions/:id/cancel', requireUser, (req: AuthedRequest, res) => {
    const isAdmin =
      req.authUser!.emailVerified &&
      (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(req.authUser!.email);
    try {
      const subscription = store.cancelSubscription(req.params.id, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
        isAdmin,
      });
      res.json({ ok: true, subscription });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'Unable to cancel subscription.' });
    }
  });

  router.post('/api/monetisation/marketplace/orders', requireUser, async (req: AuthedRequest, res) => {
    const schema = z.object({
      channelId: z.string().trim().max(80).optional(),
      listingId: z.string().trim().min(1).max(120),
      listingTitle: z.string().trim().min(2).max(200),
      sellerUid: z.string().trim().min(1).max(128),
      regionCode: regionCodeSchema.default('NG'),
      currency: currencySchema.default('NGN'),
      grossAmountMinor: z.number().int().min(100).max(100_000_000_000),
      provider: providerSchema.default('paystack'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid marketplace order payload.' });
    const reference = generateSecurePaymentReference(parsed.data.regionCode, 'FPORD');
    try {
      const created = store.createMarketplaceOrder({
        ...parsed.data,
        buyerUid: req.authUser!.uid,
        buyerEmail: req.authUser!.email,
        reference,
      });
      const init = await initializeProviderPayment(parsed.data.provider, {
        reference,
        email: req.authUser!.email,
        amountMinor: created.transaction.amountMinor,
        currency: created.transaction.currency,
        callbackUrl: getSafeCallbackUrl(req),
        metadata: {
          entityType: 'order',
          orderId: created.order.id,
          settlementModel: 'direct_non_escrow',
        },
      });
      if (!init.ok) {
        store.applyVerifiedPaymentOutcome({
          reference,
          provider: parsed.data.provider,
          status: 'failed',
          reason: init.error,
          source: 'verify_api',
        });
        return res.status(init.statusCode || 503).json({
          ok: false,
          error: init.error,
          reference,
          order: created.order,
          providerConfigured: false,
        });
      }
      res.status(201).json({
        ok: true,
        reference,
        authorizationUrl: init.authorizationUrl,
        order: created.order,
        invoice: created.invoice,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create order.' });
    }
  });

  router.post('/api/monetisation/payments/verify', requireUser, async (req: AuthedRequest, res) => {
    const schema = z.object({ reference: z.string().trim().min(4).max(120) });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Payment reference is required.' });
    const tx = store.getTransactionByRef(parsed.data.reference);
    if (!tx) return res.status(404).json({ error: 'Transaction not found.' });
    const isAdmin =
      req.authUser!.emailVerified &&
      (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(req.authUser!.email);
    if (!isAdmin && tx.userId !== req.authUser!.uid) {
      return res.status(403).json({ error: 'You are not authorized to verify this transaction.' });
    }
    if (tx.provider === 'manual_invoice') {
      return res.json({ ok: true, transaction: tx });
    }
    const verified = await verifyProviderPayment(tx.provider, tx.reference);
    if (!verified.ok) {
      return res.status(verified.verifiedStatus === 'unconfigured' ? 503 : 502).json({
        ok: false,
        verifiedStatus: verified.verifiedStatus,
        error: verified.error,
      });
    }
    if (verified.verifiedStatus === 'succeeded' || verified.verifiedStatus === 'failed') {
      const outcome = store.applyVerifiedPaymentOutcome({
        reference: tx.reference,
        provider: tx.provider,
        providerTransactionId: verified.providerTransactionId,
        status: verified.verifiedStatus,
        amountMinor: verified.amountMinor,
        currency: verified.currency,
        source: 'verify_api',
      });
      return res.json({ ok: true, verifiedStatus: verified.verifiedStatus, transaction: outcome.transaction });
    }
    res.json({ ok: true, verifiedStatus: verified.verifiedStatus, transaction: tx });
  });

  router.get('/api/monetisation/invoices/:id', requireUser, (req: AuthedRequest, res) => {
    const inv = store.getInvoiceById(req.params.id);
    if (!inv) return res.status(404).json({ error: 'Invoice not found.' });
    const isAdmin =
      req.authUser!.emailVerified &&
      (AUTHORIZED_ADMIN_EMAILS as readonly string[]).includes(req.authUser!.email);
    if (!isAdmin && inv.ownerUid !== req.authUser!.uid) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    res.json({ invoice: inv });
  });

  // --- Founder & Authorized Admin Monetisation Controls (separate from student verification) ---
  router.get('/api/admin/monetisation/dashboard', requireAdmin, (_req, res) => {
    res.json({
      summary: store.computeDashboardSummary(),
      settings: store.getSettings(),
      channels: store.getChannels(),
      regions: store.getRegions(),
      plans: store.getPlans(false),
      providers: getPaymentProvidersStatus(),
      records: store.getAllAdminRecords(),
    });
  });

  router.patch('/api/admin/monetisation/settings', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      globalEnabled: z.boolean().optional(),
      taxEnabled: z.boolean().optional(),
      requireAdApproval: z.boolean().optional(),
      privacyConsentRequiredForAds: z.boolean().optional(),
      defaultCurrency: z.enum(['NGN', 'USD']).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid settings patch.' });
    const settings = store.updateSettings(parsed.data, {
      uid: req.authUser!.uid,
      email: req.authUser!.email,
    });
    res.json({ ok: true, settings });
  });

  router.patch('/api/admin/monetisation/channels/:id', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      enabled: z.boolean().optional(),
      commissionBps: z.number().int().min(0).max(5000).optional(),
      activeRegions: z.array(regionCodeSchema).min(1).max(6).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid channel configuration.' });
    try {
      const channel = store.updateChannel(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, channel });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update channel.' });
    }
  });

  router.patch('/api/admin/monetisation/regions/:code', requireAdmin, (req: AuthedRequest, res) => {
    const codeCheck = regionCodeSchema.safeParse(req.params.code);
    if (!codeCheck.success) return res.status(400).json({ error: 'Invalid region code.' });
    const schema = z.object({
      enabled: z.boolean().optional(),
      taxLabel: z.string().trim().min(1).max(60).optional(),
      taxRateBps: z.number().int().min(0).max(3000).optional(),
      defaultCurrency: currencySchema.optional(),
      supportedProviders: z.array(providerSchema).min(1).max(2).optional(),
      notes: z.string().trim().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid region configuration.' });
    try {
      const region = store.updateRegion(codeCheck.data, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, region });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update region.' });
    }
  });

  router.post('/api/admin/monetisation/plans', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      channelId: z.string().trim().min(3).max(80),
      name: z.string().trim().min(2).max(120),
      audience: audienceSchema,
      description: z.string().trim().min(5).max(500),
      currency: currencySchema,
      monthlyPriceMinor: z.number().int().min(0).max(100_000_000_000),
      annualPriceMinor: z.number().int().min(0).max(100_000_000_000),
      regionCodes: z.array(regionCodeSchema).min(1).max(6),
      features: z.array(z.string().trim().min(1).max(120)).max(20),
      consentDisclosure: z.string().trim().min(10).max(500),
      autoRenewAllowed: z.boolean().default(false),
      status: z.enum(['draft', 'active', 'archived']).default('draft'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid subscription plan payload.' });
    try {
      const plan = store.createPlan(parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.status(201).json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create plan.' });
    }
  });

  router.patch('/api/admin/monetisation/plans/:id', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      description: z.string().trim().min(5).max(500).optional(),
      monthlyPriceMinor: z.number().int().min(0).max(100_000_000_000).optional(),
      annualPriceMinor: z.number().int().min(0).max(100_000_000_000).optional(),
      status: z.enum(['draft', 'active', 'archived']).optional(),
      autoRenewAllowed: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid plan update.' });
    try {
      const plan = store.updatePlan(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, plan });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update plan.' });
    }
  });

  router.post('/api/admin/monetisation/advertisers/:id/status', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      status: z.enum(['pending', 'approved', 'suspended']),
      isVerifiedAccount: z.boolean().optional(),
      reviewNote: z.string().trim().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid advertiser status update.' });
    try {
      const advertiser = store.updateAdvertiserStatus(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, advertiser });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update advertiser.' });
    }
  });

  router.post('/api/admin/monetisation/campaigns/:id/status', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      status: z.enum(['draft', 'pending_approval', 'active', 'paused', 'suspended', 'completed']),
      reviewNote: z.string().trim().max(400).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid campaign status update.' });
    try {
      const campaign = store.updateCampaignStatus(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, campaign });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update campaign.' });
    }
  });

  router.get('/api/admin/monetisation/contracts', requireAdmin, (_req, res) => {
    res.json({ contracts: store.getAllAdminRecords().contracts });
  });

  router.post('/api/admin/monetisation/contracts', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      channelId: z.string().trim().min(3).max(80),
      organizationName: z.string().trim().min(2).max(200),
      organizationType: z.enum(['university', 'education_body', 'enterprise', 'brand_sponsor']),
      universityId: z.string().trim().max(80).optional(),
      contactName: z.string().trim().min(2).max(120),
      contactEmail: z.string().trim().email().max(200),
      regionCode: regionCodeSchema,
      currency: currencySchema,
      annualValueMinor: z.number().int().min(0).max(1_000_000_000_000),
      billingCycle: z.enum(['monthly', 'quarterly', 'annual', 'custom']),
      whiteLabelEnabled: z.boolean().default(false),
      whiteLabelDomain: z.string().trim().max(180).optional(),
      seatLimit: z.number().int().min(1).max(100_000).default(10),
      rbacRoles: z.array(z.string().trim().min(1).max(40)).max(10).default(['institution_admin', 'analyst']),
      startDate: z.string().trim().min(8).max(40),
      endDate: z.string().trim().min(8).max(40),
      renewalReminderDate: z.string().trim().min(8).max(40),
      status: z.enum(['draft', 'pending_signature', 'active', 'renewal_due', 'expired', 'terminated']).default('draft'),
      billingStatus: z.enum(['unbilled', 'invoiced', 'paid', 'overdue']).default('unbilled'),
      notes: z.string().trim().max(1000).default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid contract details.' });
    try {
      const contract = store.createContract(parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.status(201).json({ ok: true, contract });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to create contract.' });
    }
  });

  router.patch('/api/admin/monetisation/contracts/:id', requireAdmin, (req: AuthedRequest, res) => {
    const schema = z.object({
      status: z.enum(['draft', 'pending_signature', 'active', 'renewal_due', 'expired', 'terminated']).optional(),
      billingStatus: z.enum(['unbilled', 'invoiced', 'paid', 'overdue']).optional(),
      whiteLabelEnabled: z.boolean().optional(),
      whiteLabelDomain: z.string().trim().max(180).optional(),
      seatLimit: z.number().int().min(1).max(100_000).optional(),
      notes: z.string().trim().max(1000).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid contract update.' });
    try {
      const contract = store.updateContract(req.params.id, parsed.data, {
        uid: req.authUser!.uid,
        email: req.authUser!.email,
      });
      res.json({ ok: true, contract });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update contract.' });
    }
  });

  router.post('/api/admin/monetisation/transactions/:id/refund', requireAdmin, async (req: AuthedRequest, res) => {
    const schema = z.object({
      amountMinor: z.number().int().positive().optional(),
      reason: z.string().trim().min(3).max(300).default('Authorized refund by Founder/Admin'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid refund request.' });
    const tx = store.getTransactionById(req.params.id);
    if (!tx) return res.status(404).json({ error: 'Transaction not found.' });
    if (tx.status !== 'succeeded') {
      return res.status(400).json({ error: 'Only succeeded transactions can be refunded.' });
    }
    if (tx.provider === 'manual_invoice') {
      const outcome = store.applyVerifiedPaymentOutcome({
        reference: tx.reference,
        provider: 'paystack',
        status: 'refunded',
        amountMinor: parsed.data.amountMinor ?? tx.amountMinor,
        reason: parsed.data.reason,
        source: 'admin_refund',
      });
      return res.json({ ok: true, transaction: outcome.transaction });
    }
    const result = await refundProviderPayment(tx.provider, {
      reference: tx.reference,
      providerTransactionId: tx.providerTransactionId,
      amountMinor: parsed.data.amountMinor,
      reason: parsed.data.reason,
    });
    if (!result.ok) {
      return res.status(503).json({ ok: false, error: result.error });
    }
    const outcome = store.applyVerifiedPaymentOutcome({
      reference: tx.reference,
      provider: tx.provider,
      providerTransactionId: result.refundReference || tx.providerTransactionId,
      status: 'refunded',
      amountMinor: parsed.data.amountMinor ?? tx.amountMinor,
      reason: parsed.data.reason,
      source: 'admin_refund',
    });
    res.json({ ok: true, refund: result, transaction: outcome.transaction });
  });

  router.get('/api/admin/monetisation/reports/export.csv', requireAdmin, (_req, res) => {
    const csv = store.exportFinancialReportCsv();
    const dateSlug = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="facepoi-campus-financial-report-${dateSlug}.csv"`);
    res.send(csv);
  });

  router.get('/api/admin/monetisation/audit-logs', requireAdmin, (_req, res) => {
    res.json({ auditLogs: store.getAllAdminRecords().auditLogs });
  });

  return router;
}
