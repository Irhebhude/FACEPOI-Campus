import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_GLOBAL_REGIONS,
  PROTECTED_FREE_CORE_FEATURES,
  REVENUE_CHANNELS,
  assertNotProtectedCore,
  calculateCommissionAndTax,
  isValidSafeHttpsUrl,
  sanitizeCsvCell,
} from './monetisationTypes.ts';
import {
  generateSecurePaymentReference,
  getPaymentProvidersStatus,
  initializeProviderPayment,
  verifyFlutterwaveWebhookSignature,
  verifyPaystackWebhookSignature,
} from '../../server/paymentProviders.ts';
import { MonetisationStore } from '../../server/monetisationStore.ts';

function withTempStore(fn: (store: MonetisationStore, filePath: string) => void): void {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'facepoi-monetisation-test-'));
  const filePath = path.join(dir, 'monetisation-store.json');
  try {
    const store = new MonetisationStore(filePath);
    fn(store, filePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('REVENUE_CHANNELS defines all 20 unique channels safely disabled by default', () => {
  assert.equal(REVENUE_CHANNELS.length, 20);
  const nums = REVENUE_CHANNELS.map((c) => c.number).sort((a, b) => a - b);
  assert.deepEqual(nums, Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(new Set(REVENUE_CHANNELS.map((c) => c.id)).size, 20);
  assert.equal(new Set(REVENUE_CHANNELS.map((c) => c.slug)).size, 20);
  for (const ch of REVENUE_CHANNELS) {
    assert.equal(assertNotProtectedCore(ch.slug), true);
    assert.equal(assertNotProtectedCore(ch.name), true);
  }
  assert.ok(PROTECTED_FREE_CORE_FEATURES.includes('student_identity_verification'));
  assert.ok(PROTECTED_FREE_CORE_FEATURES.includes('campus_safety_alerts'));
});

test('Global regions include Nigeria, Other Africa, Europe, North America, Asia, and International', () => {
  const codes = DEFAULT_GLOBAL_REGIONS.map((r) => r.code);
  assert.deepEqual(codes, ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL']);
});

test('calculateCommissionAndTax calculates fees, VAT, seller net, and caps bounds', () => {
  const res = calculateCommissionAndTax({
    grossAmountMinor: 100000, // ₦1,000.00
    commissionBps: 500, // 5%
    taxRateBps: 750, // 7.5%
    taxEnabled: true,
  });
  assert.equal(res.commissionMinor, 5000);
  assert.equal(res.taxMinor, 7500);
  assert.equal(res.sellerNetMinor, 95000);
  assert.equal(res.buyerTotalMinor, 107500);

  const noTax = calculateCommissionAndTax({
    grossAmountMinor: 100000,
    commissionBps: 99999, // capped to 50%
    taxRateBps: 750,
    taxEnabled: false,
  });
  assert.equal(noTax.commissionMinor, 50000);
  assert.equal(noTax.taxMinor, 0);
});

test('sanitizeCsvCell neutralizes spreadsheet formula injection and escapes quotes', () => {
  assert.equal(sanitizeCsvCell('=CMD|"/c calc"!A0'), `"'=CMD|""/c calc""!A0"`);
  assert.equal(sanitizeCsvCell('+1+1'), `"'+1+1"`);
  assert.equal(sanitizeCsvCell('-SUM(A1)'), `"'-SUM(A1)"`);
  assert.equal(sanitizeCsvCell('@HYPERLINK("x")'), `"'@HYPERLINK(""x"")"`);
  assert.equal(sanitizeCsvCell('Normal "Title"'), `"Normal ""Title"""`);
});

test('isValidSafeHttpsUrl rejects javascript/data protocols and malformed URLs', () => {
  assert.equal(isValidSafeHttpsUrl('https://facepoi.example/campaign'), true);
  assert.equal(isValidSafeHttpsUrl('http://localhost:3000'), true);
  assert.equal(isValidSafeHttpsUrl('javascript:alert(1)'), false);
  assert.equal(isValidSafeHttpsUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isValidSafeHttpsUrl('not-a-url'), false);
});

test('Paystack HMAC-SHA512 webhook verification validates raw body integrity', () => {
  const secret = 'sk_test_example_secret_for_unit_test';
  const rawBody = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'FP-1' } }));
  const validSig = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');

  assert.equal(verifyPaystackWebhookSignature(rawBody, validSig, secret), true);
  assert.equal(verifyPaystackWebhookSignature(rawBody, validSig, undefined), false);
  assert.equal(verifyPaystackWebhookSignature(Buffer.from(rawBody.toString() + ' '), validSig, secret), false);
  assert.equal(verifyPaystackWebhookSignature(rawBody, 'deadbeef', secret), false);
});

test('Flutterwave webhook hash verification enforces constant-time exact match', () => {
  assert.equal(verifyFlutterwaveWebhookSignature('secret-hash-123', 'secret-hash-123'), true);
  assert.equal(verifyFlutterwaveWebhookSignature('wrong-hash', 'secret-hash-123'), false);
  assert.equal(verifyFlutterwaveWebhookSignature(undefined, 'secret-hash-123'), false);
  assert.equal(verifyFlutterwaveWebhookSignature('secret-hash-123', ''), false);
});

test('Payment provider adapters honestly fail closed when credentials are missing', async () => {
  const statuses = getPaymentProvidersStatus({});
  assert.equal(statuses.find((s) => s.id === 'paystack')?.configured, false);
  assert.equal(statuses.find((s) => s.id === 'flutterwave')?.configured, false);
  assert.equal(statuses.find((s) => s.id === 'flutterwave')?.webhookConfigured, false);

  const ref = generateSecurePaymentReference('NG', 'FP');
  assert.match(ref, /^FP-NG-\d{8}-[A-F0-9]{12}$/);

  const res = await initializeProviderPayment(
    'paystack',
    {
      reference: ref,
      email: 'student@example.com',
      amountMinor: 100000,
      currency: 'NGN',
      callbackUrl: 'https://example.com/callback',
    },
    {}
  );
  assert.equal(res.ok, false);
  assert.equal(res.statusCode, 503);
});

test('MonetisationStore initializes with zero fake revenue, disabled channels, and ESTIMATE ONLY forecast', () => {
  withTempStore((store) => {
    const summary = store.computeDashboardSummary();
    assert.equal(summary.totalsByCurrency.length, 0);
    assert.equal(summary.transactionCounts.total, 0);
    assert.equal(summary.byChannel.length, 20);
    assert.equal(summary.byChannel.every((c) => !c.enabled), true);
    assert.equal(summary.forecast.estimateOnly, true);
    assert.equal(summary.forecast.label, 'ESTIMATE ONLY');
    assert.deepEqual(summary.forecast.projectedAnnualByCurrencyMinor, {});
    assert.equal(store.getSettings().globalEnabled, false);
  });
});

test('MonetisationStore enforces explicit billing consent, non-escrow orders, and idempotent webhooks', () => {
  withTempStore((store, filePath) => {
    const admin = { uid: 'founder_1', email: 'facepoicampus@gmail.com' };
    store.updateSettings({ globalEnabled: true }, admin);
    store.updateChannel('ch_11_premium_memberships', { enabled: true }, admin);
    store.updateChannel('ch_07_marketplace_commissions', { enabled: true, commissionBps: 500 }, admin);
    store.updatePlan('plan_premium_member_draft', { status: 'active' }, admin);

    // Must reject without explicit consent
    assert.throws(() => {
      store.createSubscriptionCheckout({
        planId: 'plan_premium_member_draft',
        userId: 'stu_1',
        userEmail: 'stu@example.com',
        billingCycle: 'monthly',
        regionCode: 'NG',
        provider: 'paystack',
        consentAccepted: false,
        autoRenewAuthorized: false,
        reference: 'FPSUB-TEST-NO-CONSENT',
      });
    }, /consent/i);

    const checkout = store.createSubscriptionCheckout({
      planId: 'plan_premium_member_draft',
      userId: 'stu_1',
      userEmail: 'stu@example.com',
      billingCycle: 'monthly',
      regionCode: 'NG',
      provider: 'paystack',
      consentAccepted: true,
      autoRenewAuthorized: false,
      reference: 'FPSUB-TEST-001',
    });
    assert.equal(checkout.subscription.status, 'pending_payment');

    // Reject underpaid webhook settlement
    const underpaid = store.applyVerifiedPaymentOutcome({
      reference: 'FPSUB-TEST-001',
      provider: 'paystack',
      status: 'succeeded',
      amountMinor: 100,
      currency: 'NGN',
      source: 'webhook',
    });
    assert.equal(underpaid.applied, false);

    // Accept exact verified webhook outcome once, ignore duplicate event ID
    const paid = store.applyVerifiedPaymentOutcome({
      reference: 'FPSUB-TEST-001',
      webhookEventId: 'evt_paystack_001',
      provider: 'paystack',
      providerTransactionId: 'ps_999',
      status: 'succeeded',
      amountMinor: checkout.transaction.amountMinor,
      currency: 'NGN',
      source: 'webhook',
    });
    assert.equal(paid.applied, true);
    assert.equal(paid.duplicate, false);

    const dup = store.applyVerifiedPaymentOutcome({
      reference: 'FPSUB-TEST-001',
      webhookEventId: 'evt_paystack_001',
      provider: 'paystack',
      status: 'succeeded',
      amountMinor: checkout.transaction.amountMinor,
      currency: 'NGN',
      source: 'webhook',
    });
    assert.equal(dup.applied, false);
    assert.equal(dup.duplicate, true);

    // Create direct non-escrow marketplace order
    const ord = store.createMarketplaceOrder({
      listingId: 'lst_1',
      listingTitle: '=Textbook Deal',
      buyerUid: 'stu_1',
      buyerEmail: 'stu@example.com',
      sellerUid: 'seller_1',
      regionCode: 'NG',
      currency: 'NGN',
      grossAmountMinor: 1000000, // ₦10,000
      provider: 'paystack',
      reference: 'FPORD-TEST-001',
    });
    assert.equal(ord.order.settlementModel, 'direct_non_escrow');
    assert.equal(ord.order.commissionAmountMinor, 50000); // 5%
    assert.equal(ord.order.sellerNetMinor, 950000);

    // Verify CSV contains the marketplace order description and neutralizes formula-leading cells
    const csv = store.exportFinancialReportCsv();
    assert.ok(csv.includes('Marketplace order: =Textbook Deal (direct non-escrow)'));
    assert.equal(sanitizeCsvCell('=Textbook Deal'), `"'=Textbook Deal"`);

    // Verify persistence across reload
    const reloaded = new MonetisationStore(filePath);
    const summary = reloaded.computeDashboardSummary();
    assert.equal(summary.entityCounts.subscriptionsActive, 1);
    assert.equal(summary.transactionCounts.succeeded, 1);
    assert.equal(summary.totalsByCurrency[0].subscriptionRevenueMinor, 150000);
  });
});

test('Advertiser workflow enforces privacy pledge, admin approval, suspension cascade, and non-PII ad payload', () => {
  withTempStore((store) => {
    const admin = { uid: 'founder_1', email: 'facepoicampus@gmail.com' };
    store.updateSettings({ globalEnabled: true }, admin);
    store.updateChannel('ch_03_sponsored_campus_campaigns', { enabled: true }, admin);

    assert.throws(() => {
      store.registerAdvertiser({
        ownerUid: 'adv_user',
        ownerEmail: 'brand@example.com',
        businessName: 'Campus Books Ltd',
        contactEmail: 'brand@example.com',
        countryCode: 'NG',
        industry: 'Education',
        privacyPledgeAccepted: false,
      });
    }, /privacy/i);

    const adv = store.registerAdvertiser({
      ownerUid: 'adv_user',
      ownerEmail: 'brand@example.com',
      businessName: 'Campus Books Ltd',
      contactEmail: 'brand@example.com',
      countryCode: 'NG',
      industry: 'Education',
      privacyPledgeAccepted: true,
    });
    assert.equal(adv.status, 'pending');

    const cmp = store.createCampaign({
      ownerUid: 'adv_user',
      ownerEmail: 'brand@example.com',
      advertiserId: adv.id,
      channelId: 'ch_03_sponsored_campus_campaigns',
      title: 'Semester Textbook Promo',
      headline: 'Save on engineering texts',
      body: 'Verified campus delivery.',
      ctaLabel: 'Browse',
      destinationUrl: 'https://campusbooks.example.com',
      sponsoredLabel: 'Sponsored',
      targetUniversityIds: ['aau'],
      targetRegions: ['NG'],
      currency: 'NGN',
      budgetMinor: 5000000,
      startDate: '2020-01-01',
      endDate: '2035-01-01',
    });
    assert.equal(cmp.status, 'pending_approval');
    assert.equal(store.getEligibleAds({ universityId: 'aau', regionCode: 'NG' }).length, 0);

    store.updateCampaignStatus(cmp.id, { status: 'active' }, admin);
    const eligible = store.getEligibleAds({ universityId: 'aau', regionCode: 'NG' });
    assert.equal(eligible.length, 1);
    assert.equal(eligible[0].sponsoredLabel, 'Sponsored');
    assert.equal('ownerUid' in eligible[0], false);

    store.recordCampaignEvent(cmp.id, 'impression');
    store.recordCampaignEvent(cmp.id, 'click');
    const ov = store.getUserOverview('adv_user');
    assert.equal(ov.campaigns[0].impressions, 1);
    assert.equal(ov.campaigns[0].clicks, 1);

    // Suspending advertiser automatically suspends their active campaign
    store.updateAdvertiserStatus(adv.id, { status: 'suspended' }, admin);
    assert.equal(store.getEligibleAds({ universityId: 'aau', regionCode: 'NG' }).length, 0);
  });
});

test('Store blocks paywalling protected core features in plans', () => {
  withTempStore((store) => {
    const admin = { uid: 'founder_1', email: 'facepoicampus@gmail.com' };
    assert.throws(() => {
      store.createPlan(
        {
          channelId: 'ch_11_premium_memberships',
          name: 'Student Verification Fee',
          audience: 'student',
          description: 'Paid check',
          currency: 'NGN',
          monthlyPriceMinor: 50000,
          annualPriceMinor: 500000,
          regionCodes: ['NG'],
          features: ['x'],
          consentDisclosure: 'Test disclosure text.',
          autoRenewAllowed: false,
          status: 'draft',
        },
        admin
      );
    }, /Protected|cannot be/i);
  });
});
