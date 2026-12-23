import crypto from 'node:crypto';
import type { GlobalRegionCode, PaymentProviderId } from '../src/lib/monetisationTypes.ts';

export interface ProviderStatusInfo {
  id: PaymentProviderId;
  displayName: string;
  configured: boolean;
  webhookConfigured: boolean;
  mode: 'live_key' | 'test_key' | 'unconfigured';
  missingEnvVars: string[];
  supportedRegions: GlobalRegionCode[];
  documentationUrl: string;
}

export interface InitializePaymentInput {
  reference: string;
  email: string;
  amountMinor: number;
  currency: string;
  callbackUrl: string;
  metadata?: Record<string, string | number | boolean>;
}

export interface InitializePaymentResult {
  ok: boolean;
  provider: PaymentProviderId;
  authorizationUrl?: string;
  accessCode?: string;
  error?: string;
  statusCode?: number;
}

export interface VerifyPaymentResult {
  ok: boolean;
  provider: PaymentProviderId;
  verifiedStatus: 'succeeded' | 'pending' | 'failed' | 'unconfigured' | 'error';
  providerTransactionId?: string;
  amountMinor?: number;
  currency?: string;
  error?: string;
}

export interface RefundPaymentResult {
  ok: boolean;
  provider: PaymentProviderId;
  refundReference?: string;
  status?: string;
  error?: string;
}

function getKeyMode(secret?: string): 'live_key' | 'test_key' | 'unconfigured' {
  const s = (secret || '').trim();
  if (!s) return 'unconfigured';
  if (s.startsWith('sk_live_') || s.startsWith('FLWSECK-')) return 'live_key';
  if (s.startsWith('sk_test_') || s.includes('_TEST')) return 'test_key';
  return 'live_key';
}

export function generateSecurePaymentReference(regionCode: GlobalRegionCode, prefix = 'FP'): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const randomPart = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `${prefix}-${regionCode}-${datePart}-${randomPart}`;
}

export function getPaymentProvidersStatus(env: NodeJS.ProcessEnv = process.env): ProviderStatusInfo[] {
  const paystackSecret = env.PAYSTACK_SECRET_KEY?.trim();
  const flwSecret = env.FLUTTERWAVE_SECRET_KEY?.trim();
  const flwWebhookHash = env.FLUTTERWAVE_WEBHOOK_HASH?.trim();

  return [
    {
      id: 'paystack',
      displayName: 'Paystack',
      configured: Boolean(paystackSecret),
      webhookConfigured: Boolean(paystackSecret), // Paystack signs webhooks with PAYSTACK_SECRET_KEY (HMAC-SHA512)
      mode: getKeyMode(paystackSecret),
      missingEnvVars: paystackSecret ? [] : ['PAYSTACK_SECRET_KEY'],
      supportedRegions: ['NG', 'AF'],
      documentationUrl: 'https://paystack.com/docs/api/',
    },
    {
      id: 'flutterwave',
      displayName: 'Flutterwave',
      configured: Boolean(flwSecret),
      webhookConfigured: Boolean(flwWebhookHash),
      mode: getKeyMode(flwSecret),
      missingEnvVars: [
        ...(flwSecret ? [] : ['FLUTTERWAVE_SECRET_KEY']),
        ...(flwWebhookHash ? [] : ['FLUTTERWAVE_WEBHOOK_HASH']),
      ],
      supportedRegions: ['NG', 'AF', 'EU', 'NA', 'AS', 'INTL'],
      documentationUrl: 'https://developer.flutterwave.com/docs',
    },
  ];
}

export function verifyPaystackWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | undefined,
  secretKey?: string
): boolean {
  const secret = (secretKey || '').trim();
  const sig = (signatureHeader || '').trim().toLowerCase();
  if (!secret || !sig) return false;
  const computed = crypto.createHmac('sha512', secret).update(rawBody).digest('hex').toLowerCase();
  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(sig, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyFlutterwaveWebhookSignature(
  verifHashHeader: string | undefined,
  expectedHash?: string
): boolean {
  const expected = (expectedHash || '').trim();
  const received = (verifHashHeader || '').trim();
  if (!expected || !received) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(received, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function initializeProviderPayment(
  provider: PaymentProviderId,
  input: InitializePaymentInput,
  env: NodeJS.ProcessEnv = process.env
): Promise<InitializePaymentResult> {
  if (provider === 'paystack') {
    const secret = env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret) {
      return {
        ok: false,
        provider,
        statusCode: 503,
        error: 'Paystack is not configured. Set PAYSTACK_SECRET_KEY in server environment secrets.',
      };
    }
    try {
      const res = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: input.email,
          amount: Math.round(input.amountMinor),
          currency: input.currency.toUpperCase(),
          reference: input.reference,
          callback_url: input.callbackUrl,
          metadata: input.metadata || {},
        }),
      });
      const json = (await res.json()) as {
        status?: boolean;
        message?: string;
        data?: { authorization_url?: string; access_code?: string };
      };
      if (!res.ok || !json.status || !json.data?.authorization_url) {
        return {
          ok: false,
          provider,
          statusCode: res.status || 502,
          error: json.message || 'Paystack rejected payment initialization.',
        };
      }
      return {
        ok: true,
        provider,
        authorizationUrl: json.data.authorization_url,
        accessCode: json.data.access_code,
      };
    } catch (err) {
      return {
        ok: false,
        provider,
        statusCode: 502,
        error: err instanceof Error ? err.message : 'Unable to reach Paystack API.',
      };
    }
  }

  const flwSecret = env.FLUTTERWAVE_SECRET_KEY?.trim();
  if (!flwSecret) {
    return {
      ok: false,
      provider,
      statusCode: 503,
      error: 'Flutterwave is not configured. Set FLUTTERWAVE_SECRET_KEY in server environment secrets.',
    };
  }
  try {
    const res = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${flwSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        tx_ref: input.reference,
        amount: Number((input.amountMinor / 100).toFixed(2)),
        currency: input.currency.toUpperCase(),
        redirect_url: input.callbackUrl,
        customer: { email: input.email },
        meta: input.metadata || {},
      }),
    });
    const json = (await res.json()) as {
      status?: string;
      message?: string;
      data?: { link?: string };
    };
    if (!res.ok || json.status !== 'success' || !json.data?.link) {
      return {
        ok: false,
        provider,
        statusCode: res.status || 502,
        error: json.message || 'Flutterwave rejected payment initialization.',
      };
    }
    return {
      ok: true,
      provider,
      authorizationUrl: json.data.link,
    };
  } catch (err) {
    return {
      ok: false,
      provider,
      statusCode: 502,
      error: err instanceof Error ? err.message : 'Unable to reach Flutterwave API.',
    };
  }
}

export async function verifyProviderPayment(
  provider: PaymentProviderId,
  reference: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<VerifyPaymentResult> {
  if (provider === 'paystack') {
    const secret = env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret) {
      return {
        ok: false,
        provider,
        verifiedStatus: 'unconfigured',
        error: 'PAYSTACK_SECRET_KEY is not configured on the server.',
      };
    }
    try {
      const res = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        { headers: { Authorization: `Bearer ${secret}` } }
      );
      const json = (await res.json()) as {
        status?: boolean;
        message?: string;
        data?: { id?: number | string; status?: string; amount?: number; currency?: string };
      };
      if (!res.ok || !json.status || !json.data) {
        return { ok: false, provider, verifiedStatus: 'error', error: json.message || `HTTP ${res.status}` };
      }
      const st = (json.data.status || '').toLowerCase();
      return {
        ok: true,
        provider,
        verifiedStatus: st === 'success' ? 'succeeded' : st === 'failed' || st === 'abandoned' ? 'failed' : 'pending',
        providerTransactionId: json.data.id !== undefined ? String(json.data.id) : undefined,
        amountMinor: typeof json.data.amount === 'number' ? Math.round(json.data.amount) : undefined,
        currency: json.data.currency?.toUpperCase(),
      };
    } catch (err) {
      return { ok: false, provider, verifiedStatus: 'error', error: err instanceof Error ? err.message : 'Network error' };
    }
  }

  const flwSecret = env.FLUTTERWAVE_SECRET_KEY?.trim();
  if (!flwSecret) {
    return {
      ok: false,
      provider,
      verifiedStatus: 'unconfigured',
      error: 'FLUTTERWAVE_SECRET_KEY is not configured on the server.',
    };
  }
  try {
    const res = await fetch(
      `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${flwSecret}` } }
    );
    const json = (await res.json()) as {
      status?: string;
      message?: string;
      data?: { id?: number | string; status?: string; amount?: number; currency?: string };
    };
    if (!res.ok || json.status !== 'success' || !json.data) {
      return { ok: false, provider, verifiedStatus: 'error', error: json.message || `HTTP ${res.status}` };
    }
    const st = (json.data.status || '').toLowerCase();
    return {
      ok: true,
      provider,
      verifiedStatus: st === 'successful' ? 'succeeded' : st === 'failed' || st === 'cancelled' ? 'failed' : 'pending',
      providerTransactionId: json.data.id !== undefined ? String(json.data.id) : undefined,
      amountMinor: typeof json.data.amount === 'number' ? Math.round(json.data.amount * 100) : undefined,
      currency: json.data.currency?.toUpperCase(),
    };
  } catch (err) {
    return { ok: false, provider, verifiedStatus: 'error', error: err instanceof Error ? err.message : 'Network error' };
  }
}

export async function refundProviderPayment(
  provider: PaymentProviderId,
  params: { reference: string; providerTransactionId?: string; amountMinor?: number; reason?: string },
  env: NodeJS.ProcessEnv = process.env
): Promise<RefundPaymentResult> {
  if (provider === 'paystack') {
    const secret = env.PAYSTACK_SECRET_KEY?.trim();
    if (!secret) {
      return { ok: false, provider, error: 'PAYSTACK_SECRET_KEY is not configured on the server.' };
    }
    try {
      const res = await fetch('https://api.paystack.co/refund', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transaction: params.providerTransactionId || params.reference,
          ...(params.amountMinor ? { amount: Math.round(params.amountMinor) } : {}),
          merchant_note: params.reason || 'Authorized FACEPOI CAMPUS refund',
        }),
      });
      const json = (await res.json()) as {
        status?: boolean;
        message?: string;
        data?: { id?: number | string; status?: string };
      };
      if (!res.ok || !json.status) {
        return { ok: false, provider, error: json.message || `Paystack refund failed (HTTP ${res.status})` };
      }
      return {
        ok: true,
        provider,
        refundReference: json.data?.id !== undefined ? String(json.data.id) : undefined,
        status: json.data?.status || 'processed',
      };
    } catch (err) {
      return { ok: false, provider, error: err instanceof Error ? err.message : 'Paystack refund network error' };
    }
  }

  const flwSecret = env.FLUTTERWAVE_SECRET_KEY?.trim();
  if (!flwSecret) {
    return { ok: false, provider, error: 'FLUTTERWAVE_SECRET_KEY is not configured on the server.' };
  }
  if (!params.providerTransactionId) {
    return { ok: false, provider, error: 'Flutterwave refund requires a verified provider transaction ID.' };
  }
  try {
    const res = await fetch(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(params.providerTransactionId)}/refund`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${flwSecret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...(params.amountMinor ? { amount: Number((params.amountMinor / 100).toFixed(2)) } : {}),
          comments: params.reason || 'Authorized FACEPOI CAMPUS refund',
        }),
      }
    );
    const json = (await res.json()) as {
      status?: string;
      message?: string;
      data?: { id?: number | string; status?: string };
    };
    if (!res.ok || json.status !== 'success') {
      return { ok: false, provider, error: json.message || `Flutterwave refund failed (HTTP ${res.status})` };
    }
    return {
      ok: true,
      provider,
      refundReference: json.data?.id !== undefined ? String(json.data.id) : undefined,
      status: json.data?.status || 'processed',
    };
  } catch (err) {
    return { ok: false, provider, error: err instanceof Error ? err.message : 'Flutterwave refund network error' };
  }
}
