import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Loader2,
  Mail,
  ShieldAlert,
  Trash2,
  Wrench,
} from 'lucide-react';
import type { SupportRequest } from '../lib/types';

interface SupportViewProps {
  onBack: () => void;
  onOpenPrivacy: () => void;
  authEmail: string | null;
  authUid: string | null;
  onSubmitSupportRequest?: (
    req: Omit<SupportRequest, 'id' | 'createdAt' | 'status'>
  ) => Promise<string>;
}

const SUPPORT_EMAIL = 'facepoicampus@gmail.com';

const FAQS = [
  {
    q: 'How do I get verified as a university student?',
    a: 'Sign in with Google (or verified email), open Verification, select your country and university (such as Ambrose Alli University, Ekpoma), enter your official matriculation number, faculty, department, and level, and optionally add an institutional email or student ID photo for advisory review. Duplicate matriculation numbers are automatically blocked.',
  },
  {
    q: 'Is FACEPOI CAMPUS officially owned or endorsed by AAU Ekpoma?',
    a: 'No. FACEPOI CAMPUS is an independent student platform founded by Prosper Ozoya Irhebhude. We do not claim official university partnership or endorsement unless explicitly authorized by an institution.',
  },
  {
    q: 'Why is my account marked Pending or Manual Review?',
    a: 'AI format checks and regex validation are advisory only and never auto-verify enrollment. An authorized administrator reviews queued requests to protect students from impersonation.',
  },
  {
    q: 'Is FACEPOI CAMPUS free to use?',
    a: 'Yes. FACEPOI CAMPUS operates under a permanent ₦0 infrastructure budget policy using legitimate free-tier services. Paid SMS gateways and paid subscriptions are disabled.',
  },
  {
    q: 'How do I delete my account and personal data?',
    a: `Use the Support Request form below and select "Account & Data Deletion Request", or email ${SUPPORT_EMAIL} from your registered email address.`,
  },
  {
    q: 'Why did Email/Password sign-in show a provider error?',
    a: 'If Email/Password sign-in is not yet toggled on in the Firebase Console, please use Google Sign-In while the administrator enables email/password authentication.',
  },
];

export function SupportView({
  onBack,
  onOpenPrivacy,
  authEmail,
  authUid,
  onSubmitSupportRequest,
}: SupportViewProps) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [topic, setTopic] = useState<SupportRequest['topic']>('account');
  const [contactEmail, setContactEmail] = useState(authEmail || '');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ticketResult, setTicketResult] = useState<{ ticketId: string; persisted: string; note: string } | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setTicketResult(null);

    const emailToUse = (authEmail || contactEmail).trim();
    if (!emailToUse || !emailToUse.includes('@')) {
      setError('Enter a valid email address so the administrator can reply.');
      return;
    }
    if (subject.trim().length < 4 || message.trim().length < 10) {
      setError('Enter a concise subject (4+ characters) and description (10+ characters).');
      return;
    }

    setBusy(true);
    try {
      let persistedIn = 'backend support intake';
      let ticketId = '';

      if (authUid && authEmail && onSubmitSupportRequest) {
        const docId = await onSubmitSupportRequest({
          ownerId: authUid,
          contactEmail: emailToUse,
          topic,
          subject: subject.trim(),
          message: message.trim(),
        });
        ticketId = `FS-${docId.slice(0, 8).toUpperCase()}`;
        persistedIn = 'Firestore Admin Support Queue';
      }

      const res = await fetch('/api/support/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contactEmail: emailToUse,
          topic,
          subject: subject.trim(),
          message: message.trim(),
          ownerId: authUid || undefined,
        }),
      });
      const json = (await res.json()) as { received?: boolean; ticketId?: string; note?: string; error?: string };
      if (!res.ok && !ticketId) {
        setError(json.error || `Could not log request automatically. Please email ${SUPPORT_EMAIL} directly.`);
        return;
      }

      setTicketResult({
        ticketId: ticketId || json.ticketId || 'FP-LOGGED',
        persisted: persistedIn,
        note:
          json.note ||
          `Request recorded. You may also email ${SUPPORT_EMAIL} quoting your ticket ID for fastest follow-up.`,
      });
      setSubject('');
      setMessage('');
    } catch {
      setError(`Network issue submitting request. Please email ${SUPPORT_EMAIL} directly.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#2563EB] hover:underline"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to FACEPOI CAMPUS
        </button>
        <button
          type="button"
          onClick={onOpenPrivacy}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1D33] text-xs font-medium text-slate-700 dark:text-slate-200"
        >
          Privacy Policy
        </button>
      </div>

      <header className="gradient-campus-hero rounded-2xl p-6 text-white space-y-2 shadow-sm">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00C2FF]">
          <HelpCircle className="w-4 h-4" />
          <span>Public Help Center · No Sign-In Required</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          FACEPOI CAMPUS App Support
        </h1>
        <p className="text-sm text-white/80">
          Direct support, verification help, bug reporting, and account deletion requests ·{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`} className="underline text-[#00C2FF] font-semibold">
            {SUPPORT_EMAIL}
          </a>
        </p>
      </header>

      {/* Assistance Guides */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setTopic('account')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 hover:border-[#2563EB] transition-colors space-y-1.5"
        >
          <Mail className="w-5 h-5 text-[#2563EB]" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Account Assistance</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sign-in issues, email verification, profile corrections, or university switching.
          </p>
        </button>
        <button
          type="button"
          onClick={() => setTopic('verification')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 hover:border-[#2563EB] transition-colors space-y-1.5"
        >
          <ShieldAlert className="w-5 h-5 text-emerald-600" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Matriculation Verification</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Duplicate matric locks, rejected applications, missing departments, or ID format help.
          </p>
        </button>
        <button
          type="button"
          onClick={() => setTopic('deletion')}
          className="text-left p-4 rounded-2xl bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 hover:border-red-500 transition-colors space-y-1.5"
        >
          <Trash2 className="w-5 h-5 text-red-600" />
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">Account Deletion Request</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Request permanent removal of your account, matric lock, and personal records.
          </p>
        </button>
      </div>

      {/* Support / Report / Deletion Form */}
      <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#2563EB]" />
              Submit Support, Problem Report, or Deletion Request
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {authUid
                ? 'Signed in — your request will be queued directly in the admin Firestore Support Queue and logged on the server.'
                : 'Not signed in — your request will receive a ticket ID and direct administrator email backup.'}
            </p>
          </div>
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=FACEPOI%20CAMPUS%20Support`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-[#2563EB]"
          >
            <Mail className="w-3.5 h-3.5" />
            Email Admin Directly
          </a>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Request Topic</span>
              <select
                value={topic}
                onChange={(e) => setTopic(e.target.value as SupportRequest['topic'])}
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
              >
                <option value="account">Account Assistance</option>
                <option value="verification">Matriculation Verification Help</option>
                <option value="technical">Technical Support / Bug</option>
                <option value="report">Report a Problem / Abuse</option>
                <option value="deletion">Account &amp; Data Deletion Request</option>
                <option value="other">Other Inquiry</option>
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Your Contact Email</span>
              <input
                type="email"
                required
                value={authEmail || contactEmail}
                disabled={Boolean(authEmail)}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="student@example.com"
                className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white disabled:opacity-70"
              />
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Subject</span>
            <input
              type="text"
              required
              maxLength={160}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Brief summary (e.g., Unable to verify AAU matric number)"
              className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Details</span>
            <textarea
              required
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Include your university, department, and exact steps or issue details. Never include your password."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
            />
          </label>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}

          {ticketResult && (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200 space-y-1.5">
              <p className="font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Ticket Recorded: <code className="font-mono">{ticketResult.ticketId}</code> ({ticketResult.persisted})
              </p>
              <p>{ticketResult.note}</p>
              <a
                href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`[${ticketResult.ticketId}] ${topic}`)}`}
                className="inline-block underline font-semibold"
              >
                Open email backup to {SUPPORT_EMAIL}
              </a>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold disabled:opacity-50"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Submit Support Request
          </button>
        </form>
      </section>

      {/* FAQ Accordion */}
      <section className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-3">
        <h2 className="text-base font-bold text-slate-900 dark:text-white">
          Frequently Asked Questions
        </h2>
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {FAQS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="py-3">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full flex items-center justify-between gap-3 text-left text-sm font-semibold text-slate-900 dark:text-white"
                >
                  <span>{item.q}</span>
                  {isOpen ? <ChevronUp className="w-4 h-4 shrink-0 text-[#2563EB]" /> : <ChevronDown className="w-4 h-4 shrink-0 text-slate-400" />}
                </button>
                {isOpen && (
                  <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
