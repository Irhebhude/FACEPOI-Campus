import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  formatMoneyMinor,
  type AdCampaign,
  type AdReportRecord,
  type AdvertiserAccount,
  type GlobalRegionCode,
  type GlobalRegionConfig,
  type InstitutionalContract,
  type MonetisationAudience,
  type MonetisationAuditLog,
  type MonetisationDashboardSummary,
  type PlatformMonetisationSettings,
  type RevenueChannelConfig,
  type SubscriptionPlan,
  type TransactionRecord,
} from '../lib/monetisationTypes';

interface ProviderAdminStatus {
  id: 'paystack' | 'flutterwave';
  displayName: string;
  configured: boolean;
  webhookConfigured: boolean;
  mode: 'live_key' | 'test_key' | 'unconfigured';
  missingEnvVars: string[];
  supportedRegions: GlobalRegionCode[];
}

interface AdminDashboardPayload {
  summary: MonetisationDashboardSummary;
  settings: PlatformMonetisationSettings;
  channels: RevenueChannelConfig[];
  regions: GlobalRegionConfig[];
  plans: SubscriptionPlan[];
  providers: ProviderAdminStatus[];
  records: {
    advertisers: AdvertiserAccount[];
    campaigns: AdCampaign[];
    adReports: AdReportRecord[];
    contracts: InstitutionalContract[];
    transactions: TransactionRecord[];
    auditLogs: MonetisationAuditLog[];
  };
}

interface FounderMonetisationAdminProps {
  getAdminToken: () => Promise<string | null>;
  universities: Array<{ id: string; name: string }>;
}

type AdminSubTab = 'overview' | 'channels' | 'approvals' | 'plans' | 'contracts' | 'ledger';

export default function FounderMonetisationAdmin({
  getAdminToken,
  universities,
}: FounderMonetisationAdminProps) {
  const [subTab, setSubTab] = useState<AdminSubTab>('overview');
  const [data, setData] = useState<AdminDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  // New contract form
  const [orgName, setOrgName] = useState('');
  const [orgType, setOrgType] = useState<InstitutionalContract['organizationType']>('university');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contractChannel, setContractChannel] = useState('ch_01_university_licensing');
  const [contractRegion, setContractRegion] = useState<GlobalRegionCode>('NG');
  const [contractCurrency, setContractCurrency] = useState('USD');
  const [contractValueMajor, setContractValueMajor] = useState('0');
  const [contractUniId, setContractUniId] = useState('');
  const [whiteLabel, setWhiteLabel] = useState(false);
  const [seatLimit, setSeatLimit] = useState('25');

  // Quick plan creator
  const [planName, setPlanName] = useState('');
  const [planAudience, setPlanAudience] = useState<MonetisationAudience>('premium_member');
  const [planCurrency, setPlanCurrency] = useState('NGN');
  const [planMonthlyMajor, setPlanMonthlyMajor] = useState('0');
  const [planAnnualMajor, setPlanAnnualMajor] = useState('0');
  const [planChannel, setPlanChannel] = useState('ch_11_premium_memberships');

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = await getAdminToken();
      if (!token) {
        setError('Administrator sign-in token is required.');
        return;
      }
      const res = await fetch('/api/admin/monetisation/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        setError(j.error || `Failed to load monetisation controls (HTTP ${res.status}).`);
        return;
      }
      setData((await res.json()) as AdminDashboardPayload);
    } catch {
      setError('Unable to reach monetisation admin API.');
    } finally {
      setLoading(false);
    }
  }, [getAdminToken]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const adminFetch = async (url: string, init: RequestInit) => {
    setFeedback('');
    const token = await getAdminToken();
    if (!token) {
      setError('Administrator session required.');
      return null;
    }
    const res = await fetch(url, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers || {}),
      },
    });
    const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok) {
      setFeedback(json.error || `Action failed (HTTP ${res.status}).`);
      return null;
    }
    await fetchDashboard();
    return json;
  };

  const handleExportCsv = async () => {
    const token = await getAdminToken();
    if (!token) return;
    const res = await fetch('/api/admin/monetisation/reports/export.csv', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      setFeedback('Unable to export CSV report.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `facepoi-campus-financial-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateContract = async (e: React.FormEvent) => {
    e.preventDefault();
    const today = new Date().toISOString().slice(0, 10);
    const nextYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
    const reminder = new Date(Date.now() + 320 * 86_400_000).toISOString().slice(0, 10);
    const ok = await adminFetch('/api/admin/monetisation/contracts', {
      method: 'POST',
      body: JSON.stringify({
        channelId: contractChannel,
        organizationName: orgName,
        organizationType: orgType,
        universityId: contractUniId || undefined,
        contactName,
        contactEmail,
        regionCode: contractRegion,
        currency: contractCurrency,
        annualValueMinor: Math.max(0, Math.round(Number(contractValueMajor || 0) * 100)),
        billingCycle: 'annual',
        whiteLabelEnabled: whiteLabel,
        seatLimit: Math.max(1, Number(seatLimit || 25)),
        rbacRoles: ['institution_admin', 'analyst'],
        startDate: today,
        endDate: nextYear,
        renewalReminderDate: reminder,
        status: 'draft',
        billingStatus: 'unbilled',
        notes: '',
      }),
    });
    if (ok) {
      setOrgName('');
      setContactName('');
      setContactEmail('');
      setContractValueMajor('0');
      setFeedback('Draft institutional contract created.');
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await adminFetch('/api/admin/monetisation/plans', {
      method: 'POST',
      body: JSON.stringify({
        channelId: planChannel,
        name: planName,
        audience: planAudience,
        description: `Optional ${planAudience.replace('_', ' ')} plan.`,
        currency: planCurrency,
        monthlyPriceMinor: Math.max(0, Math.round(Number(planMonthlyMajor || 0) * 100)),
        annualPriceMinor: Math.max(0, Math.round(Number(planAnnualMajor || 0) * 100)),
        regionCodes: ['NG', 'AF'],
        features: ['Optional paid tier'],
        consentDisclosure: 'Explicit billing consent required prior to charging.',
        autoRenewAllowed: false,
        status: 'draft',
      }),
    });
    if (ok) {
      setPlanName('');
      setPlanMonthlyMajor('0');
      setPlanAnnualMajor('0');
      setFeedback('Draft subscription plan added.');
    }
  };

  if (loading && !data) {
    return (
      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 text-xs text-slate-500">
        Loading Founder &amp; Admin monetisation controls…
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-2xl p-4 text-xs text-rose-800 dark:text-rose-200 flex items-center gap-2">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span>{error}</span>
      </div>
    );
  }

  if (!data) return null;
  const { summary, settings, channels, regions, plans, providers, records } = data;
  const defaultTotals = summary.totalsByCurrency[0];

  return (
    <div className="space-y-4">
      {/* Header & Global Safety Controls */}
      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Founder &amp; Admin Monetisation Control Center
          </h2>
          <p className="text-[11px] text-slate-500">
            Protected separately from student verification. Zero simulated revenue or fake records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              adminFetch('/api/admin/monetisation/settings', {
                method: 'PATCH',
                body: JSON.stringify({ globalEnabled: !settings.globalEnabled }),
              })
            }
            className={`h-8 px-3 rounded-lg text-xs font-bold ${
              settings.globalEnabled
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
            }`}
          >
            Global Monetisation: {settings.globalEnabled ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="h-8 px-3 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
          <button
            type="button"
            onClick={fetchDashboard}
            className="h-8 px-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          {feedback}
        </div>
      )}

      {/* Sub-tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            ['overview', 'Overview & Reports'],
            ['channels', '20 Channels'],
            ['approvals', `Approvals (${summary.entityCounts.advertisersPending + summary.entityCounts.campaignsPending})`],
            ['plans', 'Plans, Regions & Keys'],
            ['contracts', `Contracts (${records.contracts.length})`],
            ['ledger', `Ledger & Audit (${summary.transactionCounts.total})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`h-8 px-3 rounded-lg text-xs font-semibold whitespace-nowrap ${
              subTab === id
                ? 'bg-[#1877F2] text-white'
                : 'bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              {
                label: 'Verified Total Revenue',
                value: defaultTotals
                  ? formatMoneyMinor(defaultTotals.totalRevenueMinor, defaultTotals.currency)
                  : '₦0.00',
              },
              {
                label: 'Monthly / Annual (Verified)',
                value: defaultTotals
                  ? `${formatMoneyMinor(defaultTotals.monthlyRevenueMinor, defaultTotals.currency)}`
                  : '₦0.00',
              },
              {
                label: 'Pending / Failed Tx',
                value: `${summary.transactionCounts.pending} / ${summary.transactionCounts.failed}`,
              },
              {
                label: 'Refunds / Chargebacks',
                value: `${summary.transactionCounts.refunded} / ${summary.transactionCounts.chargeback}`,
              },
            ].map((k) => (
              <div
                key={k.label}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-3.5"
              >
                <p className="text-[11px] text-slate-500">{k.label}</p>
                <p className="text-lg font-extrabold text-slate-900 dark:text-white mt-0.5">{k.value}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            {[
              ['Subscriptions', defaultTotals?.subscriptionRevenueMinor ?? 0],
              ['Advertisers', defaultTotals?.advertiserRevenueMinor ?? 0],
              ['University Contracts', defaultTotals?.universityContractRevenueMinor ?? 0],
              ['Marketplace Comm.', defaultTotals?.marketplaceCommissionMinor ?? 0],
              ['Affiliate Earnings', defaultTotals?.affiliateEarningsMinor ?? 0],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-xl p-3"
              >
                <p className="text-[11px] text-slate-500">{label}</p>
                <p className="font-bold text-slate-900 dark:text-white">
                  {formatMoneyMinor(Number(val), defaultTotals?.currency || 'NGN')}
                </p>
              </div>
            ))}
          </div>

          {/* Forecast ESTIMATE ONLY */}
          <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 text-xs space-y-1">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-amber-200 text-amber-900 font-bold text-[10px]">
                {summary.forecast.label}
              </span>
              <span className="font-bold text-slate-900 dark:text-white">
                Recurring Revenue Projection
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-300">{summary.forecast.methodologyNote}</p>
            {Object.keys(summary.forecast.projectedAnnualByCurrencyMinor).length === 0 ? (
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Projected Monthly / Annual: ₦0.00 (no active subscriptions or contracts yet)
              </p>
            ) : (
              Object.entries(summary.forecast.projectedAnnualByCurrencyMinor).map(([cur, ann]) => (
                <p key={cur} className="font-semibold text-slate-900 dark:text-white">
                  {cur}: Monthly{' '}
                  {formatMoneyMinor(summary.forecast.projectedMonthlyByCurrencyMinor[cur] || 0, cur)} ·
                  Annual {formatMoneyMinor(ann, cur)}
                </p>
              ))
            )}
            <p className="text-[11px] text-slate-500 pt-1">{summary.dataTruthNote}</p>
          </div>
        </div>
      )}

      {subTab === 'channels' && (
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2 pr-3">#</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Model</th>
                <th className="py-2 pr-3">Commission %</th>
                <th className="py-2 pr-3">Requirements</th>
                <th className="py-2">Enabled</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((ch) => (
                <tr key={ch.id} className="border-b border-slate-100 dark:border-slate-800/60">
                  <td className="py-2 pr-3 font-bold">{String(ch.number).padStart(2, '0')}</td>
                  <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-white">{ch.name}</td>
                  <td className="py-2 pr-3 capitalize">{ch.billingModel}</td>
                  <td className="py-2 pr-3">{(ch.commissionBps / 100).toFixed(2)}%</td>
                  <td className="py-2 pr-3 text-[11px] text-slate-500">
                    {ch.requiresPaymentCredentials ? 'Keys' : 'Contract'}
                    {ch.requiresCommercialAgreement ? ' + Agreement' : ''}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/channels/${ch.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ enabled: !ch.enabled }),
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg font-bold text-[11px] ${
                        ch.enabled
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {ch.enabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {subTab === 'approvals' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Advertiser Accounts</h3>
            {records.advertisers.length === 0 ? (
              <p className="text-slate-500">No advertiser applications submitted yet.</p>
            ) : (
              records.advertisers.map((a) => (
                <div
                  key={a.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {a.businessName} ({a.status})
                    </p>
                    <p className="text-slate-500">
                      {a.contactEmail} · {a.industry} · {a.countryCode}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/advertisers/${a.id}/status`, {
                          method: 'POST',
                          body: JSON.stringify({ status: 'approved', isVerifiedAccount: true }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/advertisers/${a.id}/status`, {
                          method: 'POST',
                          body: JSON.stringify({ status: 'suspended' }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                    >
                      Suspend
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Campaigns Queue</h3>
            {records.campaigns.length === 0 ? (
              <p className="text-slate-500">No campaigns submitted yet.</p>
            ) : (
              records.campaigns.map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {c.title} · {c.sponsoredLabel} ({c.status})
                    </p>
                    <p className="text-slate-500">
                      {c.advertiserName} · Reports: {c.reportCount} ·{' '}
                      {formatMoneyMinor(c.budgetMinor, c.currency)}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/campaigns/${c.id}/status`, {
                          method: 'POST',
                          body: JSON.stringify({ status: 'active' }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      Approve Live
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/campaigns/${c.id}/status`, {
                          method: 'POST',
                          body: JSON.stringify({ status: 'suspended' }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-semibold"
                    >
                      Suspend
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'plans' && (
        <div className="space-y-4 text-xs">
          {/* Payment Provider Credentials Status */}
          <div className="grid sm:grid-cols-2 gap-3">
            {providers.map((p) => (
              <div
                key={p.id}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900 dark:text-white">{p.displayName}</span>
                  <span
                    className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                      p.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {p.configured ? p.mode : 'Unconfigured'}
                  </span>
                </div>
                <p className="text-slate-500">
                  Webhook Signature: {p.webhookConfigured ? 'Ready' : 'Missing env secret'}
                </p>
                {p.missingEnvVars.length > 0 && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Missing: {p.missingEnvVars.join(', ')}
                  </p>
                )}
              </div>
            ))}
          </div>

          {/* Global Regions */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Global Market Expansion &amp; Tax Settings
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {regions.map((r) => (
                <div
                  key={r.code}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1.5"
                >
                  <div className="flex justify-between items-center">
                    <span className="font-bold text-slate-900 dark:text-white">{r.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/regions/${r.code}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ enabled: !r.enabled }),
                        })
                      }
                      className={`px-2 py-0.5 rounded font-bold text-[10px] ${
                        r.enabled ? 'bg-emerald-600 text-white' : 'bg-slate-200 text-slate-700'
                      }`}
                    >
                      {r.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    {r.defaultCurrency} · {r.taxLabel}: {(r.taxRateBps / 100).toFixed(2)}%
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Subscription Plans */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Subscription Plans</h3>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {plans.map((p) => (
                <div
                  key={p.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex justify-between items-center gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{p.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {formatMoneyMinor(p.monthlyPriceMinor, p.currency)}/mo · {p.status.toUpperCase()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      adminFetch(`/api/admin/monetisation/plans/${p.id}`, {
                        method: 'PATCH',
                        body: JSON.stringify({
                          status: p.status === 'active' ? 'draft' : 'active',
                        }),
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg font-bold text-[11px] ${
                      p.status === 'active'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {p.status === 'active' ? 'Active' : 'Activate'}
                  </button>
                </div>
              ))}
            </div>
            <form onSubmit={handleCreatePlan} className="grid sm:grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <input
                required
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="New plan name"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <select
                value={planAudience}
                onChange={(e) => setPlanAudience(e.target.value as MonetisationAudience)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              >
                <option value="student">Student</option>
                <option value="premium_member">Premium Member</option>
                <option value="campus_ai">Campus AI</option>
                <option value="business">Business</option>
                <option value="employer">Employer</option>
                <option value="university">University</option>
                <option value="enterprise">Enterprise</option>
              </select>
              <select
                value={planChannel}
                onChange={(e) => setPlanChannel(e.target.value)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
              >
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    #{c.number} {c.name}
                  </option>
                ))}
              </select>
              <input
                value={planCurrency}
                onChange={(e) => setPlanCurrency(e.target.value.toUpperCase())}
                placeholder="Currency (NGN/USD)"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <input
                type="number"
                min="0"
                value={planMonthlyMajor}
                onChange={(e) => setPlanMonthlyMajor(e.target.value)}
                placeholder="Monthly price"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <input
                type="number"
                min="0"
                value={planAnnualMajor}
                onChange={(e) => setPlanAnnualMajor(e.target.value)}
                placeholder="Annual price"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
              />
              <button
                type="submit"
                className="sm:col-span-3 h-8 rounded-lg bg-[#1877F2] text-white font-semibold"
              >
                Add Draft Plan
              </button>
            </form>
          </div>
        </div>
      )}

      {subTab === 'contracts' && (
        <div className="space-y-4 text-xs">
          <form
            onSubmit={handleCreateContract}
            className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 grid sm:grid-cols-3 gap-2.5"
          >
            <h3 className="sm:col-span-3 text-sm font-bold text-slate-900 dark:text-white">
              Create University / Enterprise Contract
            </h3>
            <input
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Institution / organisation name"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <select
              value={orgType}
              onChange={(e) =>
                setOrgType(e.target.value as InstitutionalContract['organizationType'])
              }
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
            >
              <option value="university">University</option>
              <option value="education_body">Education Body</option>
              <option value="enterprise">Enterprise</option>
              <option value="brand_sponsor">Brand Sponsor</option>
            </select>
            <select
              value={contractChannel}
              onChange={(e) => setContractChannel(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
            >
              <option value="ch_01_university_licensing">Ch. 01 University Licensing</option>
              <option value="ch_02_brand_sponsorships">Ch. 02 Brand Sponsorships</option>
              <option value="ch_16_university_analytics">Ch. 16 University Analytics</option>
              <option value="ch_20_white_label_licensing">Ch. 20 White-Label Licensing</option>
            </select>
            <input
              required
              value={contactName}
              onChange={(e) => setContactName(e.target.value)}
              placeholder="Contact person"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <input
              required
              type="email"
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="Contact email"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <select
              value={contractUniId}
              onChange={(e) => setContractUniId(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
            >
              <option value="">Linked University (optional)</option>
              {universities.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
            <select
              value={contractRegion}
              onChange={(e) => setContractRegion(e.target.value as GlobalRegionCode)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
            >
              {regions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
            <input
              value={contractCurrency}
              onChange={(e) => setContractCurrency(e.target.value.toUpperCase())}
              placeholder="Currency"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <input
              type="number"
              min="0"
              value={contractValueMajor}
              onChange={(e) => setContractValueMajor(e.target.value)}
              placeholder="Annual value"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <input
              type="number"
              min="1"
              value={seatLimit}
              onChange={(e) => setSeatLimit(e.target.value)}
              placeholder="RBAC seat limit"
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            />
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={whiteLabel}
                onChange={(e) => setWhiteLabel(e.target.checked)}
              />
              <span>White-label enabled</span>
            </label>
            <button
              type="submit"
              className="h-8 rounded-lg bg-[#1877F2] text-white font-semibold"
            >
              Save Draft Contract
            </button>
          </form>

          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active &amp; Draft Contracts</h3>
            {records.contracts.length === 0 ? (
              <p className="text-slate-500">No contracts recorded yet.</p>
            ) : (
              records.contracts.map((c) => (
                <div
                  key={c.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {c.organizationName} ({c.status})
                    </p>
                    <p className="text-slate-500">
                      {formatMoneyMinor(c.annualValueMinor, c.currency)}/yr · Seats: {c.seatLimit} ·
                      Renewal: {c.renewalReminderDate}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/contracts/${c.id}`, {
                          method: 'PATCH',
                          body: JSON.stringify({ status: 'active' }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-semibold"
                    >
                      Mark Signed Active
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {subTab === 'ledger' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Transaction Ledger</h3>
            {records.transactions.length === 0 ? (
              <p className="text-slate-500">No verified transactions recorded yet.</p>
            ) : (
              records.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-wrap justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {tx.reference} · {tx.status.toUpperCase()}
                    </p>
                    <p className="text-slate-500">
                      {formatMoneyMinor(tx.amountMinor, tx.currency)} · {tx.provider} · {tx.description}
                    </p>
                  </div>
                  {tx.status === 'succeeded' && (
                    <button
                      type="button"
                      onClick={() =>
                        adminFetch(`/api/admin/monetisation/transactions/${tx.id}/refund`, {
                          method: 'POST',
                          body: JSON.stringify({ reason: 'Founder/Admin authorized refund' }),
                        })
                      }
                      className="px-2.5 py-1 rounded-lg border border-rose-300 text-rose-700 font-semibold"
                    >
                      Issue Refund
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Audit Trail</h3>
            {records.auditLogs.length === 0 ? (
              <p className="text-slate-500">No monetisation audit events recorded yet.</p>
            ) : (
              records.auditLogs.slice(0, 40).map((log) => (
                <div key={log.id} className="border-b border-slate-100 dark:border-slate-800/60 pb-1.5">
                  <span className="font-bold text-slate-900 dark:text-white">{log.action}</span> ·{' '}
                  <span className="text-slate-600 dark:text-slate-300">{log.summary}</span>
                  <span className="block text-[11px] text-slate-400">
                    {log.actorEmail} ({log.role}) · {log.createdAt}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
