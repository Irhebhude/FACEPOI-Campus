import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Globe2,
  Megaphone,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import {
  formatMoneyMinor,
  type AdCampaign,
  type AdvertiserAccount,
  type GlobalRegionCode,
  type GlobalRegionConfig,
  type InvoiceRecord,
  type MarketplaceOrder,
  type PaymentProviderId,
  type PlatformMonetisationSettings,
  type RevenueChannelConfig,
  type SubscriptionPlan,
  type SubscriptionRecord,
} from '../lib/monetisationTypes';

interface ProviderPublicInfo {
  id: PaymentProviderId;
  displayName: string;
  configured: boolean;
  supportedRegions: GlobalRegionCode[];
}

interface CatalogResponse {
  settings: PlatformMonetisationSettings;
  channels: RevenueChannelConfig[];
  regions: GlobalRegionConfig[];
  activePlans: SubscriptionPlan[];
  providers: ProviderPublicInfo[];
  protectedFreeCore: string[];
}

interface UserOverviewResponse {
  subscriptions: SubscriptionRecord[];
  advertisers: AdvertiserAccount[];
  campaigns: AdCampaign[];
  buyerOrders: MarketplaceOrder[];
  sellerOrders: MarketplaceOrder[];
  invoices: InvoiceRecord[];
  sellerEarningsByCurrencyMinor: Record<string, number>;
}

interface EligibleAd {
  id: string;
  advertiserName: string;
  sponsoredLabel: AdCampaign['sponsoredLabel'];
  headline: string;
  body: string;
  ctaLabel: string;
  destinationUrl: string;
  creativeImageUrl?: string;
  channelId: string;
}

interface MonetisationHubViewProps {
  currentUserId?: string;
  currentUserEmail?: string;
  universities: Array<{ id: string; name: string; shortName?: string }>;
  getAuthToken: () => Promise<string | null>;
}

type HubTab = 'channels' | 'subscriptions' | 'advertisers' | 'marketplace' | 'enterprise';

const CATEGORY_LABELS: Record<RevenueChannelConfig['category'], string> = {
  institutional: 'Institutional',
  advertising: 'Advertising & Sponsorships',
  marketplace: 'Marketplace & Directory',
  subscriptions: 'Subscriptions & Trust',
  recruitment: 'Recruitment',
  commerce: 'Tickets & Affiliate',
  platform: 'API & Platform',
};

export default function MonetisationHubView({
  currentUserId,
  currentUserEmail,
  universities,
  getAuthToken,
}: MonetisationHubViewProps) {
  const [tab, setTab] = useState<HubTab>('channels');
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [overview, setOverview] = useState<UserOverviewResponse | null>(null);
  const [eligibleAds, setEligibleAds] = useState<EligibleAd[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'error' | 'warn'; text: string } | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // Subscription checkout state
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'annual'>('monthly');
  const [selectedRegion, setSelectedRegion] = useState<GlobalRegionCode>('NG');
  const [selectedProvider, setSelectedProvider] = useState<PaymentProviderId>('paystack');
  const [consentChecked, setConsentChecked] = useState<Record<string, boolean>>({});
  const [autoRenewChecked, setAutoRenewChecked] = useState<Record<string, boolean>>({});

  // Advertiser registration state
  const [bizName, setBizName] = useState('');
  const [bizWebsite, setBizWebsite] = useState('');
  const [bizEmail, setBizEmail] = useState(currentUserEmail || '');
  const [bizRegion, setBizRegion] = useState<GlobalRegionCode>('NG');
  const [bizIndustry, setBizIndustry] = useState('');
  const [bizRegNo, setBizRegNo] = useState('');
  const [privacyPledge, setPrivacyPledge] = useState(false);

  // Campaign creation state
  const [cmpAdvId, setCmpAdvId] = useState('');
  const [cmpChannelId, setCmpChannelId] = useState('ch_03_sponsored_campus_campaigns');
  const [cmpTitle, setCmpTitle] = useState('');
  const [cmpHeadline, setCmpHeadline] = useState('');
  const [cmpBody, setCmpBody] = useState('');
  const [cmpCta, setCmpCta] = useState('Learn More');
  const [cmpUrl, setCmpUrl] = useState('');
  const [cmpImageUrl, setCmpImageUrl] = useState('');
  const [cmpLabel, setCmpLabel] = useState<AdCampaign['sponsoredLabel']>('Sponsored');
  const [cmpCurrency, setCmpCurrency] = useState('NGN');
  const [cmpBudgetMajor, setCmpBudgetMajor] = useState('0');
  const [cmpStart, setCmpStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [cmpEnd, setCmpEnd] = useState(() =>
    new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  );
  const [cmpUniIds, setCmpUniIds] = useState<string[]>([]);

  // Ad report state
  const [reportingAdId, setReportingAdId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('Misleading claim');
  const [reportDetails, setReportDetails] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [catRes, adsRes] = await Promise.all([
        fetch('/api/monetisation/public-catalog'),
        fetch('/api/monetisation/ads/eligible?limit=4'),
      ]);
      if (catRes.ok) setCatalog((await catRes.json()) as CatalogResponse);
      if (adsRes.ok) {
        const d = (await adsRes.json()) as { ads?: EligibleAd[] };
        setEligibleAds(d.ads || []);
      }
      if (currentUserId) {
        const token = await getAuthToken();
        if (token) {
          const ovRes = await fetch('/api/monetisation/my/overview', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (ovRes.ok) {
            const ov = (await ovRes.json()) as UserOverviewResponse;
            setOverview(ov);
            if (!cmpAdvId && ov.advertisers.length > 0) setCmpAdvId(ov.advertisers[0].id);
          }
        }
      }
    } catch {
      setNotice({ kind: 'error', text: 'Unable to load monetisation configuration right now.' });
    } finally {
      setLoading(false);
    }
  }, [currentUserId, getAuthToken, cmpAdvId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSubscribe = async (plan: SubscriptionPlan) => {
    setNotice(null);
    if (!currentUserId) {
      setNotice({ kind: 'warn', text: 'Please sign in before starting a subscription checkout.' });
      return;
    }
    if (!consentChecked[plan.id]) {
      setNotice({
        kind: 'warn',
        text: 'Tick the billing consent checkbox to confirm you authorise this charge.',
      });
      return;
    }
    const token = await getAuthToken();
    if (!token) {
      setNotice({ kind: 'error', text: 'Unable to verify your session. Please sign in again.' });
      return;
    }
    const res = await fetch('/api/monetisation/subscriptions/checkout', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        planId: plan.id,
        billingCycle,
        regionCode: selectedRegion,
        provider: selectedProvider,
        consentAccepted: true,
        autoRenewAuthorized: Boolean(autoRenewChecked[plan.id] && plan.autoRenewAllowed),
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; authorizationUrl?: string };
    if (!res.ok || !data.ok) {
      setNotice({
        kind: 'warn',
        text: data.error || 'Checkout could not start because payment credentials are not yet configured.',
      });
      return;
    }
    if (data.authorizationUrl) {
      setNotice({
        kind: 'ok',
        text: 'Payment session created. Follow the provider checkout link to complete verification.',
      });
      window.location.assign(data.authorizationUrl);
    }
  };

  const handleCancelSubscription = async (subId: string) => {
    const token = await getAuthToken();
    if (!token) return;
    const res = await fetch(`/api/monetisation/subscriptions/${subId}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      setNotice({ kind: 'error', text: data.error || 'Unable to cancel subscription.' });
      return;
    }
    setNotice({ kind: 'ok', text: 'Subscription cancelled and auto-renew disabled.' });
    loadData();
  };

  const handleRegisterAdvertiser = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    if (!currentUserId) {
      setNotice({ kind: 'warn', text: 'Please sign in to register an advertiser account.' });
      return;
    }
    const token = await getAuthToken();
    if (!token) return;
    const res = await fetch('/api/monetisation/advertisers/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        businessName: bizName,
        websiteUrl: bizWebsite || undefined,
        contactEmail: bizEmail || currentUserEmail,
        countryCode: bizRegion,
        industry: bizIndustry,
        registrationNumber: bizRegNo || undefined,
        privacyPledgeAccepted: privacyPledge,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string; advertiser?: AdvertiserAccount };
    if (!res.ok || !data.ok) {
      setNotice({ kind: 'error', text: data.error || 'Could not register advertiser account.' });
      return;
    }
    setNotice({
      kind: 'ok',
      text: 'Advertiser account submitted for Founder/Admin approval.',
    });
    setBizName('');
    setBizWebsite('');
    setBizIndustry('');
    setBizRegNo('');
    setPrivacyPledge(false);
    if (data.advertiser) setCmpAdvId(data.advertiser.id);
    loadData();
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const token = await getAuthToken();
    if (!token) {
      setNotice({ kind: 'warn', text: 'Please sign in to submit a campaign.' });
      return;
    }
    const budgetMinor = Math.max(0, Math.round(Number(cmpBudgetMajor || 0) * 100));
    const res = await fetch('/api/monetisation/campaigns', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        advertiserId: cmpAdvId,
        channelId: cmpChannelId,
        title: cmpTitle,
        headline: cmpHeadline,
        body: cmpBody,
        ctaLabel: cmpCta,
        destinationUrl: cmpUrl,
        creativeImageUrl: cmpImageUrl || '',
        sponsoredLabel: cmpLabel,
        targetUniversityIds: cmpUniIds,
        targetRegions: [bizRegion],
        currency: cmpCurrency,
        budgetMinor,
        startDate: cmpStart,
        endDate: cmpEnd,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      setNotice({ kind: 'error', text: data.error || 'Unable to submit campaign.' });
      return;
    }
    setNotice({
      kind: 'ok',
      text: 'Campaign submitted for mandatory review and approval before going live.',
    });
    setCmpTitle('');
    setCmpHeadline('');
    setCmpBody('');
    setCmpUrl('');
    setCmpImageUrl('');
    loadData();
  };

  const handleReportAd = async (campaignId: string) => {
    const token = currentUserId ? await getAuthToken() : null;
    const res = await fetch(`/api/monetisation/ads/${campaignId}/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ reason: reportReason, details: reportDetails }),
    });
    if (res.ok) {
      setNotice({ kind: 'ok', text: 'Thank you. This sponsored placement has been reported for review.' });
      setReportingAdId(null);
      setReportDetails('');
    }
  };

  const channels = catalog?.channels || [];
  const filteredChannels =
    categoryFilter === 'all' ? channels : channels.filter((c) => c.category === categoryFilter);
  const activeCount = channels.filter((c) => c.enabled).length;
  const anyProviderConfigured = (catalog?.providers || []).some((p) => p.configured);

  return (
    <div className="space-y-5 pb-12">
      {/* Header */}
      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 text-[#1877F2]">
              <Globe2 className="w-5 h-5" />
              <span className="text-xs font-bold uppercase tracking-wider">
                POI FOUNDATION · ONE PLATFORM. EVERY CAMPUS.
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white">
              FACEPOI CAMPUS Global Monetisation Hub
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              20 configurable revenue channels covering university enterprise licensing, brand
              sponsorships, direct non-escrow marketplace commerce, recruitment, optional plans, and
              API integrations. All paid features stay paused until activated by the Founder.
            </p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <p className="text-slate-500">Global Switch</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {catalog?.settings.globalEnabled ? 'Enabled' : 'Paused (Safe Default)'}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <p className="text-slate-500">Active Channels</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {activeCount} / {channels.length || 20}
              </p>
            </div>
            <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <p className="text-slate-500">Live Payment Keys</p>
              <p className="font-bold text-slate-900 dark:text-white">
                {anyProviderConfigured ? 'Configured' : 'Awaiting Setup'}
              </p>
            </div>
          </div>
        </div>

        {/* Free core safety pledge */}
        <div className="mt-4 flex items-start gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200">
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <p>
            <strong>Student Protection Guarantee:</strong> Essential student identity verification,
            campus safety alerts, abuse reporting, and privacy controls remain permanently free.
            Student private messages and matriculation numbers are never sold or shared with
            advertisers.
          </p>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-start gap-2.5 p-3.5 rounded-xl border text-xs ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : notice.kind === 'warn'
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          {notice.kind === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'channels', label: '20 Channels', icon: Sparkles },
            { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
            { id: 'advertisers', label: 'Advertiser Portal', icon: Megaphone },
            { id: 'marketplace', label: 'Marketplace & Earnings', icon: ShoppingBag },
            { id: 'enterprise', label: 'University & Enterprise', icon: Building2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`h-9 px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                tab === item.id
                  ? 'bg-[#1877F2] text-white'
                  : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center text-sm text-slate-500">
          Loading monetisation catalog…
        </div>
      ) : tab === 'channels' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                categoryFilter === 'all'
                  ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                  : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              All 20 Channels
            </button>
            {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setCategoryFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${
                  categoryFilter === k
                    ? 'bg-slate-900 dark:bg-white text-white dark:text-slate-900'
                    : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredChannels.map((ch) => (
              <div
                key={ch.id}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-[11px] font-bold text-[#1877F2]">
                    Channel {String(ch.number).padStart(2, '0')} · {CATEGORY_LABELS[ch.category]}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      ch.enabled && catalog?.settings.globalEnabled
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {ch.enabled && catalog?.settings.globalEnabled ? 'Active' : 'Disabled'}
                  </span>
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">{ch.name}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 flex-1">{ch.description}</p>
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 space-y-1">
                  <p>
                    Model: <strong className="text-slate-700 dark:text-slate-200 capitalize">{ch.billingModel.replace('_', ' ')}</strong>
                    {ch.commissionBps > 0 && ` · ${(ch.commissionBps / 100).toFixed(2)}% fee`}
                  </p>
                  <p>
                    Requirements:{' '}
                    {ch.requiresPaymentCredentials ? 'Payment API keys' : 'Contract / Invoice'}
                    {ch.requiresCommercialAgreement ? ' + Signed agreement' : ''}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {/* Global Regions Matrix */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Global Market Readiness
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {(catalog?.regions || []).map((r) => (
                <div
                  key={r.code}
                  className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-900 dark:text-white">{r.label}</span>
                    <span className="text-[10px] font-semibold text-slate-500">
                      {r.enabled ? 'Enabled' : 'Inactive'}
                    </span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300">
                    Currency: <strong>{r.defaultCurrency}</strong> · {r.taxLabel}:{' '}
                    <strong>{(r.taxRateBps / 100).toFixed(2)}%</strong>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Providers: {r.supportedProviders.join(', ')}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      ) : tab === 'subscriptions' ? (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center gap-3 text-xs">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Billing Cycle:</span>
              <button
                type="button"
                onClick={() => setBillingCycle('monthly')}
                className={`px-3 py-1.5 rounded-lg font-semibold ${
                  billingCycle === 'monthly'
                    ? 'bg-[#1877F2] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingCycle('annual')}
                className={`px-3 py-1.5 rounded-lg font-semibold ${
                  billingCycle === 'annual'
                    ? 'bg-[#1877F2] text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                Annual
              </button>
            </div>
            <label className="flex items-center gap-2">
              <span className="text-slate-500">Market:</span>
              <select
                value={selectedRegion}
                onChange={(e) => setSelectedRegion(e.target.value as GlobalRegionCode)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              >
                {(catalog?.regions || []).map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2">
              <span className="text-slate-500">Provider:</span>
              <select
                value={selectedProvider}
                onChange={(e) => setSelectedProvider(e.target.value as PaymentProviderId)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              >
                {(catalog?.providers || []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.displayName} ({p.configured ? 'Configured' : 'Keys Required'})
                  </option>
                ))}
              </select>
            </label>
          </div>

          {(catalog?.activePlans || []).length === 0 ? (
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-center space-y-2">
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                No paid subscription plans are live yet
              </p>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                Draft templates for students, premium members, Campus AI, businesses, employers,
                universities, and enterprise partners are ready inside Founder &amp; Admin controls
                and remain inactive until payment credentials and pricing are approved.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {catalog!.activePlans.map((plan) => {
                const amount = billingCycle === 'annual' ? plan.annualPriceMinor : plan.monthlyPriceMinor;
                return (
                  <div
                    key={plan.id}
                    className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col gap-3"
                  >
                    <div>
                      <span className="text-[11px] font-bold uppercase text-[#1877F2]">
                        {plan.audience.replace('_', ' ')}
                      </span>
                      <h3 className="text-base font-bold text-slate-900 dark:text-white">{plan.name}</h3>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{plan.description}</p>
                    </div>
                    <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
                      {formatMoneyMinor(amount, plan.currency)}
                      <span className="text-xs font-normal text-slate-500"> / {billingCycle}</span>
                    </p>
                    <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-300 flex-1">
                      {plan.features.map((f) => (
                        <li key={f} className="flex items-start gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{f}</span>
                        </li>
                      ))}
                    </ul>
                    <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300 border-t border-slate-100 dark:border-slate-800 pt-2">
                      <input
                        type="checkbox"
                        checked={Boolean(consentChecked[plan.id])}
                        onChange={(e) =>
                          setConsentChecked((prev) => ({ ...prev, [plan.id]: e.target.checked }))
                        }
                        className="mt-0.5"
                      />
                      <span>{plan.consentDisclosure}</span>
                    </label>
                    {plan.autoRenewAllowed && (
                      <label className="flex items-center gap-2 text-[11px] text-slate-500">
                        <input
                          type="checkbox"
                          checked={Boolean(autoRenewChecked[plan.id])}
                          onChange={(e) =>
                            setAutoRenewChecked((prev) => ({ ...prev, [plan.id]: e.target.checked }))
                          }
                        />
                        <span>Optional: Enable auto-renew reminder / authorisation</span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSubscribe(plan)}
                      className="w-full h-9 rounded-xl bg-[#1877F2] text-white text-xs font-semibold hover:bg-blue-700"
                    >
                      Proceed to Verified Checkout
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* User's subscriptions & invoices */}
          {currentUserId && (
            <div className="grid md:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">My Subscriptions</h3>
                {(overview?.subscriptions || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No subscription records yet.</p>
                ) : (
                  overview!.subscriptions.map((sub) => (
                    <div
                      key={sub.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{sub.planName}</p>
                        <p className="text-slate-500">
                          {formatMoneyMinor(sub.totalMinor, sub.currency)} · {sub.billingCycle} ·{' '}
                          <span className="uppercase font-semibold">{sub.status}</span>
                        </p>
                      </div>
                      {sub.status === 'active' && (
                        <button
                          type="button"
                          onClick={() => handleCancelSubscription(sub.id)}
                          className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 font-semibold"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Receipt className="w-4 h-4" /> My Invoices &amp; Receipts
                </h3>
                {(overview?.invoices || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No invoices issued yet.</p>
                ) : (
                  overview!.invoices.map((inv) => (
                    <div
                      key={inv.id}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{inv.invoiceNumber}</p>
                        <p className="text-slate-500">
                          {formatMoneyMinor(inv.totalMinor, inv.currency)} · {inv.status.toUpperCase()}
                        </p>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {inv.createdAt.slice(0, 10)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      ) : tab === 'advertisers' ? (
        <div className="space-y-4">
          {eligibleAds.length > 0 && (
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active Sponsored Placements
              </h3>
              <div className="grid sm:grid-cols-2 gap-3">
                {eligibleAds.map((ad) => (
                  <div
                    key={ad.id}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-700 dark:text-amber-300 uppercase text-[10px]">
                        {ad.sponsoredLabel} · {ad.advertiserName}
                      </span>
                      <button
                        type="button"
                        onClick={() => setReportingAdId(ad.id)}
                        className="text-[11px] text-slate-500 hover:underline"
                      >
                        Report Ad
                      </button>
                    </div>
                    <p className="font-bold text-slate-900 dark:text-white">{ad.headline}</p>
                    <p className="text-slate-600 dark:text-slate-300">{ad.body}</p>
                    <a
                      href={ad.destinationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        fetch(`/api/monetisation/ads/${ad.id}/event`, {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ eventType: 'click' }),
                        }).catch(() => {});
                      }}
                      className="inline-block text-[#1877F2] font-semibold hover:underline"
                    >
                      {ad.ctaLabel} →
                    </a>
                    {reportingAdId === ad.id && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-2">
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1"
                        >
                          <option>Misleading claim</option>
                          <option>Scam or fraud concern</option>
                          <option>Inappropriate for students</option>
                          <option>Broken destination link</option>
                        </select>
                        <input
                          value={reportDetails}
                          onChange={(e) => setReportDetails(e.target.value)}
                          placeholder="Optional details"
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1"
                        />
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => handleReportAd(ad.id)}
                            className="px-3 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                          >
                            Submit Report
                          </button>
                          <button
                            type="button"
                            onClick={() => setReportingAdId(null)}
                            className="px-3 py-1 rounded-lg border border-slate-300 dark:border-slate-700"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-4">
            {/* Register Advertiser */}
            <form
              onSubmit={handleRegisterAdvertiser}
              className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Register Advertiser / Sponsor Account
              </h3>
              <p className="text-slate-500">
                All advertisers require Founder/Admin approval before campaigns can publish.
                Advertisers receive aggregate performance totals only — never student private data.
              </p>
              <input
                required
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                placeholder="Business or organisation name"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              />
              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  required
                  type="email"
                  value={bizEmail}
                  onChange={(e) => setBizEmail(e.target.value)}
                  placeholder="Contact email"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                />
                <input
                  required
                  value={bizIndustry}
                  onChange={(e) => setBizIndustry(e.target.value)}
                  placeholder="Industry (e.g. Education, FinTech)"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                <input
                  value={bizWebsite}
                  onChange={(e) => setBizWebsite(e.target.value)}
                  placeholder="Website (https://...)"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                />
                <select
                  value={bizRegion}
                  onChange={(e) => setBizRegion(e.target.value as GlobalRegionCode)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                >
                  {(catalog?.regions || []).map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <input
                value={bizRegNo}
                onChange={(e) => setBizRegNo(e.target.value)}
                placeholder="Company registration number (optional)"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
              />
              <label className="flex items-start gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={privacyPledge}
                  onChange={(e) => setPrivacyPledge(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I accept that FACEPOI CAMPUS never shares student personal data, private messages,
                  or matriculation numbers, and all promotions carry a visible sponsored label.
                </span>
              </label>
              <button
                type="submit"
                className="w-full h-9 rounded-xl bg-[#1877F2] text-white font-semibold hover:bg-blue-700"
              >
                Submit Advertiser Application
              </button>
            </form>

            {/* Submit Campaign */}
            <form
              onSubmit={handleCreateCampaign}
              className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Create Sponsored Campaign
              </h3>
              {(overview?.advertisers || []).length === 0 ? (
                <p className="text-slate-500">
                  Register an advertiser account first to submit targeted campus campaigns.
                </p>
              ) : (
                <>
                  <select
                    value={cmpAdvId}
                    onChange={(e) => setCmpAdvId(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  >
                    {overview!.advertisers.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.businessName} ({a.status})
                      </option>
                    ))}
                  </select>
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <select
                      value={cmpChannelId}
                      onChange={(e) => setCmpChannelId(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    >
                      {channels
                        .filter((c) => c.category === 'advertising' || c.category === 'recruitment')
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            #{c.number} {c.name}
                          </option>
                        ))}
                    </select>
                    <select
                      value={cmpLabel}
                      onChange={(e) => setCmpLabel(e.target.value as AdCampaign['sponsoredLabel'])}
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    >
                      <option value="Sponsored">Disclosure: Sponsored</option>
                      <option value="Sponsored Campaign">Disclosure: Sponsored Campaign</option>
                      <option value="Promoted Event">Disclosure: Promoted Event</option>
                      <option value="Recruitment Ad">Disclosure: Recruitment Ad</option>
                      <option value="Sponsored Course">Disclosure: Sponsored Course</option>
                    </select>
                  </div>
                  <input
                    required
                    value={cmpTitle}
                    onChange={(e) => setCmpTitle(e.target.value)}
                    placeholder="Internal campaign title"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                  <input
                    required
                    value={cmpHeadline}
                    onChange={(e) => setCmpHeadline(e.target.value)}
                    placeholder="Public headline"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                  <textarea
                    required
                    rows={2}
                    value={cmpBody}
                    onChange={(e) => setCmpBody(e.target.value)}
                    placeholder="Sponsored message copy"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                  <div className="grid sm:grid-cols-2 gap-2.5">
                    <input
                      required
                      type="url"
                      value={cmpUrl}
                      onChange={(e) => setCmpUrl(e.target.value)}
                      placeholder="Destination URL (https://...)"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                    <input
                      value={cmpCta}
                      onChange={(e) => setCmpCta(e.target.value)}
                      placeholder="Button label"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                  </div>
                  <input
                    type="url"
                    value={cmpImageUrl}
                    onChange={(e) => setCmpImageUrl(e.target.value)}
                    placeholder="Creative image URL (optional, https://...)"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      value={cmpCurrency}
                      onChange={(e) => setCmpCurrency(e.target.value.toUpperCase())}
                      placeholder="NGN"
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                    <input
                      type="number"
                      min="0"
                      value={cmpBudgetMajor}
                      onChange={(e) => setCmpBudgetMajor(e.target.value)}
                      placeholder="Budget"
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                    <select
                      multiple={false}
                      value={cmpUniIds[0] || ''}
                      onChange={(e) => setCmpUniIds(e.target.value ? [e.target.value] : [])}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-2"
                    >
                      <option value="">All Campuses</option>
                      {universities.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.shortName || u.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="date"
                      value={cmpStart}
                      onChange={(e) => setCmpStart(e.target.value)}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                    <input
                      type="date"
                      value={cmpEnd}
                      onChange={(e) => setCmpEnd(e.target.value)}
                      className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full h-9 rounded-xl bg-[#1877F2] text-white font-semibold hover:bg-blue-700"
                  >
                    Submit Campaign for Approval
                  </button>
                </>
              )}
            </form>
          </div>

          {currentUserId && (overview?.campaigns || []).length > 0 && (
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                My Campaigns (Aggregate Performance Only)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2 pr-3">Campaign</th>
                      <th className="py-2 pr-3">Label</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Budget</th>
                      <th className="py-2 pr-3">Impressions</th>
                      <th className="py-2 pr-3">Clicks</th>
                      <th className="py-2">Conversions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview!.campaigns.map((c) => (
                      <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/60">
                        <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">
                          {c.title}
                        </td>
                        <td className="py-2 pr-3">{c.sponsoredLabel}</td>
                        <td className="py-2 pr-3 uppercase font-semibold">{c.status}</td>
                        <td className="py-2 pr-3">{formatMoneyMinor(c.budgetMinor, c.currency)}</td>
                        <td className="py-2 pr-3">{c.impressions}</td>
                        <td className="py-2 pr-3">{c.clicks}</td>
                        <td className="py-2">{c.conversions}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      ) : tab === 'marketplace' ? (
        <div className="space-y-4">
          <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-2xl p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1">
            <p className="font-bold">Direct Non-Escrow Settlement Policy</p>
            <p>
              {catalog?.settings.nonEscrowPolicyNotice ||
                'FACEPOI CAMPUS uses direct non-escrow settlement through licensed payment providers. We do not hold customer or seller funds in house.'}
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Seller Net Earnings (Verified Paid Orders Only)
              </h3>
              {Object.keys(overview?.sellerEarningsByCurrencyMinor || {}).length === 0 ? (
                <p className="text-xs text-slate-500">
                  No verified marketplace sales recorded for your account yet (₦0.00 / $0.00).
                </p>
              ) : (
                Object.entries(overview!.sellerEarningsByCurrencyMinor).map(([cur, amt]) => (
                  <p key={cur} className="text-xl font-extrabold text-slate-900 dark:text-white">
                    {formatMoneyMinor(amt, cur)}
                  </p>
                ))
              )}
            </div>

            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Active Commission Rates
              </h3>
              {channels
                .filter((c) => c.billingModel === 'commission' || c.billingModel === 'hybrid')
                .map((c) => (
                  <div key={c.id} className="flex justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                    <span className="text-slate-700 dark:text-slate-300">{c.name}</span>
                    <span className="font-bold text-slate-900 dark:text-white">
                      {(c.commissionBps / 100).toFixed(2)}%
                    </span>
                  </div>
                ))}
            </div>
          </div>

          {currentUserId && (overview?.buyerOrders.length || overview?.sellerOrders.length) ? (
            <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Order History</h3>
              {[...(overview?.buyerOrders || []), ...(overview?.sellerOrders || [])].map((o) => (
                <div
                  key={o.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs flex flex-wrap justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{o.listingTitle}</p>
                    <p className="text-slate-500">
                      Gross: {formatMoneyMinor(o.grossAmountMinor, o.currency)} · Commission:{' '}
                      {formatMoneyMinor(o.commissionAmountMinor, o.currency)} · Seller Net:{' '}
                      {formatMoneyMinor(o.sellerNetMinor, o.currency)}
                    </p>
                  </div>
                  <span className="uppercase font-semibold text-slate-600 dark:text-slate-300">
                    {o.paymentStatus} · Non-Escrow
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
          <h2 className="text-base font-extrabold text-slate-900 dark:text-white">
            University Licensing, Institutional Analytics &amp; White-Label Deployments
          </h2>
          <p>
            POI FOUNDATION partners with universities, higher-education ministries, and global
            enterprise institutions through signed agreements with dedicated invoicing, RBAC seats,
            renewal reminders, and custom-branded deployments.
          </p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {[
              { title: 'Ch. 01 · Enterprise Licensing', desc: 'Campus-wide institutional software licences.' },
              { title: 'Ch. 16 · Institutional Insights', desc: 'Aggregated non-PII engagement reports.' },
              { title: 'Ch. 19 · API Integrations', desc: 'Scoped, rate-limited institutional API tiers.' },
              { title: 'Ch. 20 · White-Label Campus', desc: 'Custom domain & branded deployment options.' },
            ].map((card) => (
              <div
                key={card.title}
                className="rounded-xl border border-slate-200 dark:border-slate-800 p-3 space-y-1"
              >
                <p className="font-bold text-slate-900 dark:text-white">{card.title}</p>
                <p className="text-slate-500">{card.desc}</p>
              </div>
            ))}
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
            <p className="font-semibold text-slate-900 dark:text-white">
              Commercial Enquiries &amp; Contract Management
            </p>
            <p className="text-slate-600 dark:text-slate-300 mt-1">
              Authorized institutional contracts are managed by Founder Prosper Ozoya Irhebhude via
              the protected Admin Console (<strong>facepoicampus@gmail.com</strong>).
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
