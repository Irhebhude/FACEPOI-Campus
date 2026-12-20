import { ArrowLeft, Mail, ShieldCheck } from 'lucide-react';

interface PrivacyPolicyViewProps {
  onBack: () => void;
  onOpenSupport: () => void;
}

const CONTACT_EMAIL = 'facepoicampus@gmail.com';
const LAST_UPDATED = 'December 19, 2026';

export function PrivacyPolicyView({ onBack, onOpenSupport }: PrivacyPolicyViewProps) {
  return (
    <div className="max-w-3xl mx-auto space-y-6 pb-10">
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
          onClick={onOpenSupport}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F1D33] text-xs font-medium text-slate-700 dark:text-slate-200"
        >
          <Mail className="w-3.5 h-3.5" />
          Need Help? Contact Support
        </button>
      </div>

      <header className="gradient-campus-hero rounded-2xl p-6 text-white space-y-2 shadow-sm">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#00C2FF]">
          <ShieldCheck className="w-4 h-4" />
          <span>Public Legal Document · No Sign-In Required</span>
        </div>
        <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
          FACEPOI CAMPUS Privacy Policy
        </h1>
        <p className="text-sm text-white/80">
          ONE PLATFORM. EVERY CAMPUS. · Founder &amp; Brand Owner: Prosper Ozoya Irhebhude · Effective: {LAST_UPDATED}
        </p>
      </header>

      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-7 space-y-6 text-sm leading-relaxed text-slate-700 dark:text-slate-300">
        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            1. Information We Collect
          </h2>
          <p>
            When you register or interact with FACEPOI CAMPUS, we collect only the information needed to operate a safe, multi-university student community: your name, verified email address, chosen institution, faculty, department, academic level, optional profile biography, and any content you voluntarily create (posts, comments, stories, academic materials, marketplace listings, events, messages, and support inquiries). If you choose &ldquo;Continue with Google,&rdquo; we request only your basic Google account identity (name, verified email address, and profile photo) solely to authenticate you and initialize your FACEPOI Campus account — we do not access your Gmail, Drive, Contacts, Calendar, or other Google Workspace data.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            2. Matriculation Information
          </h2>
          <p>
            To protect students from impersonation and duplicate accounts, students may submit a university matriculation or student ID number. Matriculation numbers are stored exclusively inside your private user record (<code className="font-mono text-xs">/users/{'{userId}'}</code>) and are never displayed publicly on posts, profiles, or directories. We maintain a deterministic duplicate-prevention key linking one institution and matriculation number to a single account.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            3. Account Verification
          </h2>
          <p>
            FACEPOI CAMPUS operates as an independent multi-university student community and does not claim official institutional endorsement unless explicitly authorized. Verification status is determined through email confirmation, matriculation format validation, optional institutional email domain matching, duplicate checks, and authorized administrator review. Automated tools never auto-verify enrollment on their own.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            4. Uploaded Documents &amp; Media
          </h2>
          <p>
            If you upload a compressed student ID image for verification advisory, a post image, or an academic resource file, it is compressed before processing or storage. Verification images sent to the optional format-advisory endpoint are processed solely to generate an advisory summary for human review and are not published publicly. Never upload sensitive government IDs, passwords, banking PINs, or private records you do not wish to share with campus reviewers.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            5. Messages &amp; Social Content
          </h2>
          <p>
            Public posts, comments, academic notes, marketplace listings, and events are visible within the campus community according to your selected university scope. Direct messages are restricted to thread participants under server-enforced Cloud Firestore security rules. Please do not share confidential financial or safety credentials in campus chats or public listings.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            6. AI Data Processing
          </h2>
          <p>
            Optional study assistance and verification format-advisory features send only the prompt text or verification attachment you explicitly submit to configured server-side AI providers (such as Google Gemini or compatible free-tier adapters). AI outputs are advisory, clearly labeled, and never used to silently modify your enrollment or account status. Duplicate identical prompts may be briefly cached in server memory to conserve free-tier quotas.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            7. Third-Party Infrastructure Providers
          </h2>
          <p>
            FACEPOI CAMPUS runs on a ₦0 free-tier infrastructure architecture powered primarily by Google Firebase (Authentication and Cloud Firestore) and configured backend hosting. Additional external providers listed in the Resource Manager (for storage, email, search, caching, monitoring, or AI) receive data only when explicitly connected by an authorized administrator with verified credentials. We never sell student personal data to advertisers or data brokers.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            8. Data Retention
          </h2>
          <p>
            We retain account records, verification submissions, and published campus content for as long as your account remains active or as required to prevent fraud, resolve disputes, honor moderation audits, or comply with applicable laws. Server-side request caches and transient failover logs are stored briefly in memory and rotate automatically.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            9. Account &amp; Data Deletion
          </h2>
          <p>
            You may request permanent deletion of your FACEPOI CAMPUS account, private profile, matriculation lock, verification records, and associated personal data at any time through our public{' '}
            <button type="button" onClick={onOpenSupport} className="text-[#2563EB] font-semibold hover:underline">
              Support &amp; Deletion Request page
            </button>{' '}
            or by emailing{' '}
            <a href={`mailto:${CONTACT_EMAIL}?subject=Account%20and%20Data%20Deletion%20Request`} className="text-[#2563EB] font-semibold hover:underline">
              {CONTACT_EMAIL}
            </a>{' '}
            from your registered email address. Verified deletion requests are reviewed and processed manually by the platform administrator, with confirmation sent upon completion.
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            10. Student Privacy Rights
          </h2>
          <p>
            Subject to applicable data protection laws (including the Nigeria Data Protection Act where applicable), students have the right to access the personal data held about them, request correction of inaccurate academic or profile details, withdraw optional consent, object to improper processing, request deletion of personal records, and raise privacy concerns without retaliation.
          </p>
        </section>

        <section className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            11. Contact Information
          </h2>
          <p>
            For privacy questions, institutional concerns, takedown requests, or data protection inquiries, contact the FACEPOI CAMPUS administrator directly:
          </p>
          <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1 text-xs">
            <p className="font-bold text-slate-900 dark:text-white">FACEPOI CAMPUS — Data Privacy &amp; Administration</p>
            <p>Founder &amp; Brand Owner: Prosper Ozoya Irhebhude</p>
            <p>
              Email:{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} className="text-[#2563EB] font-semibold hover:underline">
                {CONTACT_EMAIL}
              </a>
            </p>
            <p>Primary Launch Community: Ambrose Alli University (AAU), Ekpoma, Edo State, Nigeria (Independent Student Platform)</p>
          </div>
        </section>
      </div>
    </div>
  );
}
