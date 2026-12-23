import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileText,
  GraduationCap,
  Info,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type {
  DepartmentRuleRecord,
  StudentCategory,
  StudentProfile,
  UniversityRecord,
  VerificationSubmission,
} from '../lib/types';
import {
  buildCrossFieldConsistencyCheck,
  buildIdentityKey,
  determineInitialVerificationStatus,
  getSupportedAdmissionYears,
  matchesInstitutionalDomain,
  STUDENT_CATEGORY_LABELS,
  validateMatricForDepartment,
} from '../lib/verificationEngine';
import { compressImageToDataUrl } from '../lib/mediaUtils';
import {
  formatGoogleAuthError,
  isRunningInIframe,
  isVerifiedFirstPartyProxyHost,
  setSessionProxyOverride,
  type FormattedGoogleAuthError,
} from '../lib/authUtils';
import { isProxyAuthActive, readRememberMePreference } from '../lib/firebase';
import { formatEmailAuthError } from '../lib/persistenceHelpers';

interface AuthVerifyModalProps {
  open: boolean;
  onClose: () => void;
  universities: UniversityRecord[];
  activeUniversity: UniversityRecord;
  departmentRulesByUniversity?: Record<string, DepartmentRuleRecord[]>;
  onSelectUniversityId?: (universityId: string) => void;
  profile: StudentProfile | null;
  authUid: string | null;
  authEmail: string | null;
  emailVerified?: boolean;
  onSignInGoogle: (preferredMode?: 'popup' | 'redirect') => Promise<void>;
  externalGoogleAuthError?: FormattedGoogleAuthError | null;
  onClearExternalGoogleAuthError?: () => void;
  onEmailAuth: (
    mode: 'signin' | 'signup',
    email: string,
    password: string,
    fullName?: string,
    options?: {
      rememberMe?: boolean;
      universityId?: string;
      faculty?: string;
      department?: string;
      level?: string;
      matricNumber?: string;
    }
  ) => Promise<void>;
  onPasswordReset?: (email: string) => Promise<void>;
  onResendVerificationEmail?: () => Promise<void>;
  onReloadUser?: () => Promise<void>;
  onCheckDuplicateIdentity: (identityKey: string) => Promise<boolean>;
  onSubmitVerification: (
    submission: Omit<VerificationSubmission, 'id' | 'submittedAt'>
  ) => Promise<{ status?: string; reviewNote?: string } | void>;
  onOpenPrivacy?: () => void;
  onOpenSupport?: () => void;
  initialAuthTab?: 'google' | 'email';
  initialEmailMode?: 'signup' | 'signin' | 'forgot';
  initialEmail?: string;
}

const LEVELS = ['100L', '200L', '300L', '400L', '500L', '600L', 'Postgraduate', 'Graduated / Alumni', 'Former Student'];
const STUDENT_CATEGORIES: StudentCategory[] = [
  'current_student',
  'graduate_alumni',
  'postgraduate',
  'former_student',
];

export function AuthVerifyModal({
  open,
  onClose,
  universities,
  activeUniversity,
  departmentRulesByUniversity = {},
  onSelectUniversityId,
  profile,
  authUid,
  authEmail,
  emailVerified = false,
  onSignInGoogle,
  externalGoogleAuthError = null,
  onClearExternalGoogleAuthError,
  onEmailAuth,
  onPasswordReset,
  onResendVerificationEmail,
  onReloadUser,
  onCheckDuplicateIdentity,
  onSubmitVerification,
  onOpenPrivacy,
  onOpenSupport,
  initialAuthTab,
  initialEmailMode,
  initialEmail,
}: AuthVerifyModalProps) {
  const [authTab, setAuthTab] = useState<'google' | 'email'>(initialAuthTab || 'google');
  const [emailMode, setEmailMode] = useState<'signup' | 'signin' | 'forgot'>(initialEmailMode || 'signup');
  const [emailInput, setEmailInput] = useState(initialEmail || '');

  useEffect(() => {
    if (!open) return;
    if (initialAuthTab) setAuthTab(initialAuthTab);
    if (initialEmailMode) setEmailMode(initialEmailMode);
    if (initialEmail) setEmailInput(initialEmail);
    setAuthError('');
    setAuthNotice('');
  }, [open, initialAuthTab, initialEmailMode, initialEmail]);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState<boolean>(() => readRememberMePreference());
  const [fullNameAuth, setFullNameAuth] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [googleErrorDetail, setGoogleErrorDetail] = useState<FormattedGoogleAuthError | null>(null);
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
  const inIframe = isRunningInIframe();
  const activeGoogleError = googleErrorDetail || externalGoogleAuthError;

  const [country, setCountry] = useState(activeUniversity.country);
  const [universityId, setUniversityId] = useState(activeUniversity.id);
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [matricNumber, setMatricNumber] = useState(profile?.matricNumber || '');
  const [faculty, setFaculty] = useState('');
  const [department, setDepartment] = useState('');
  const [level, setLevel] = useState(profile?.level || '100L');
  const [studentCategory, setStudentCategory] = useState<StudentCategory>(
    profile?.studentCategory || 'current_student'
  );
  const [admissionYearInput, setAdmissionYearInput] = useState<string>(
    profile?.admissionYear ? String(profile.admissionYear) : ''
  );
  const [institutionalEmail, setInstitutionalEmail] = useState('');
  const [evidenceMethod, setEvidenceMethod] = useState<VerificationSubmission['evidenceMethod']>('manual_review');
  const [idFileBase64, setIdFileBase64] = useState<string | null>(null);
  const [idMimeType, setIdMimeType] = useState<'image/jpeg' | 'image/png' | 'image/webp' | null>(null);
  const [idFileName, setIdFileName] = useState<string>('');
  const [aiAdvisory, setAiAdvisory] = useState<string>('');
  const [advisoryLoading, setAdvisoryLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const countries = useMemo(
    () => Array.from(new Set(universities.map((u) => u.country))).sort(),
    [universities]
  );

  const filteredUniversities = useMemo(
    () => universities.filter((u) => u.country === country),
    [universities, country]
  );

  const selectedUniversity = useMemo(
    () =>
      universities.find((u) => u.id === universityId) ||
      filteredUniversities[0] ||
      activeUniversity,
    [universities, universityId, filteredUniversities, activeUniversity]
  );

  const universityRules = useMemo(
    () =>
      (departmentRulesByUniversity[selectedUniversity.id] || []).filter(
        (r) => r.universityId === selectedUniversity.id && r.active !== false
      ),
    [departmentRulesByUniversity, selectedUniversity.id]
  );

  const facultyOptions = useMemo(() => {
    if (universityRules.length > 0) {
      return Array.from(new Set(universityRules.map((r) => r.facultyName))).sort();
    }
    if (selectedUniversity.facultyDepartments?.length) {
      return selectedUniversity.facultyDepartments.map((f) => f.name);
    }
    return selectedUniversity.faculties;
  }, [universityRules, selectedUniversity]);

  const effectiveFaculty = facultyOptions.includes(faculty) ? faculty : facultyOptions[0] || '';

  const departmentOptions = useMemo(() => {
    if (universityRules.length > 0) {
      const rank = (status: DepartmentRuleRecord['codeStatus']) => {
        if (status === 'confirmed') return 0;
        if (status === 'documented_historical') return 1;
        if (status === 'alternative_historical') return 2;
        if (status === 'historical_only') return 3;
        if (status === 'no_independent_code') return 4;
        return 5;
      };
      const fromRules = universityRules
        .filter((r) => r.facultyName === effectiveFaculty)
        .sort((a, b) => rank(a.codeStatus) - rank(b.codeStatus) || a.departmentName.localeCompare(b.departmentName))
        .map((r) => r.departmentName);
      if (fromRules.length > 0) return fromRules;
    }
    const matched = selectedUniversity.facultyDepartments?.find((f) => f.name === effectiveFaculty);
    if (matched && matched.departments.length > 0) return matched.departments;
    return [effectiveFaculty || 'General Studies'];
  }, [universityRules, selectedUniversity, effectiveFaculty]);

  const effectiveDepartment = departmentOptions.includes(department)
    ? department
    : departmentOptions[0] || '';

  const selectedDepartmentRule = useMemo(
    () =>
      universityRules.find(
        (r) => r.facultyName === effectiveFaculty && r.departmentName === effectiveDepartment
      ) || null,
    [universityRules, effectiveFaculty, effectiveDepartment]
  );

  const admissionYearOptions = useMemo(() => getSupportedAdmissionYears(), []);
  const parsedAdmissionYear = admissionYearInput ? Number(admissionYearInput) : undefined;

  const matricValidation = useMemo(
    () =>
      validateMatricForDepartment({
        rawMatric: matricNumber,
        university: selectedUniversity,
        departmentRule: selectedDepartmentRule,
        studentCategory,
        admissionYear: parsedAdmissionYear,
      }),
    [matricNumber, selectedUniversity, selectedDepartmentRule, studentCategory, parsedAdmissionYear]
  );

  const crossFieldChecks = useMemo(
    () =>
      buildCrossFieldConsistencyCheck({
        university: selectedUniversity,
        faculty: effectiveFaculty,
        department: effectiveDepartment,
        matricNumber,
        departmentRule: selectedDepartmentRule,
      }),
    [selectedUniversity, effectiveFaculty, effectiveDepartment, matricNumber, selectedDepartmentRule]
  );

  const domainMatches = institutionalEmail
    ? matchesInstitutionalDomain(institutionalEmail, selectedUniversity.domain)
    : false;

  if (!open) return null;

  const handleGoogleSignIn = async (mode: 'popup' | 'redirect' = 'popup') => {
    setAuthError('');
    setGoogleErrorDetail(null);
    onClearExternalGoogleAuthError?.();
    setAuthBusy(true);
    try {
      await onSignInGoogle(mode);
    } catch (err) {
      const formatted = formatGoogleAuthError(
        err,
        typeof window !== 'undefined' ? window.location.hostname : '',
        inIframe
      );
      setGoogleErrorDetail(formatted);
      setAuthError(formatted.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError('');
    setAuthNotice('');
    const cleanEmail = emailInput.trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setAuthError('Enter a valid email address.');
      return;
    }

    if (emailMode === 'forgot') {
      if (!onPasswordReset) {
        setAuthError('Password reset is unavailable right now.');
        return;
      }
      setAuthBusy(true);
      try {
        await onPasswordReset(cleanEmail);
        setAuthNotice(
          `If an account exists for ${cleanEmail}, a password reset link has been sent. Check your inbox and spam folder, open the latest link, and set your new password.`
        );
      } catch (err) {
        const formatted = formatEmailAuthError(err);
        setAuthError(formatted.message);
      } finally {
        setAuthBusy(false);
      }
      return;
    }

    if (passwordInput.length < 6) {
      setAuthError('Password must be at least 6 characters long.');
      return;
    }
    if (emailMode === 'signup') {
      if (fullNameAuth.trim().length < 2) {
        setAuthError('Enter your full legal name.');
        return;
      }
      if (confirmPasswordInput && confirmPasswordInput !== passwordInput) {
        setAuthError('Passwords do not match. Please re-enter them carefully.');
        return;
      }
    }

    setAuthBusy(true);
    try {
      await onEmailAuth(
        emailMode,
        cleanEmail,
        passwordInput,
        fullNameAuth.trim() || undefined,
        {
          rememberMe,
          universityId: selectedUniversity.id,
          faculty: effectiveFaculty || undefined,
          department: effectiveDepartment || undefined,
          level,
          matricNumber: matricNumber.trim() || undefined,
        }
      );
      if (emailMode === 'signup' && fullNameAuth.trim() && !fullName.trim()) {
        setFullName(fullNameAuth.trim());
      }
      setPasswordInput('');
      setConfirmPasswordInput('');
      if (emailMode === 'signup') {
        setAuthNotice(
          'Account created! Verify your email using the link sent to your inbox, then complete your student identity verification below.'
        );
      }
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      setAuthError(formatted.message);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSubmitError('');
    try {
      const { dataUrl } = await compressImageToDataUrl(file, 1024, 300_000);
      const [meta, base64] = dataUrl.split(',');
      const mime = meta.includes('webp')
        ? 'image/webp'
        : meta.includes('png')
          ? 'image/png'
          : 'image/jpeg';
      setIdFileBase64(base64);
      setIdMimeType(mime);
      setIdFileName(file.name);
      setEvidenceMethod('student_id_document');
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not process ID image.');
    }
  };

  const handleRunAdvisory = async () => {
    setAdvisoryLoading(true);
    setAiAdvisory('');
    setSubmitError('');
    try {
      const res = await fetch('/api/ai/verify-document', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          universityName: selectedUniversity.name,
          matricNumber: matricNumber.trim() || 'PENDING',
          matricPattern: selectedUniversity.matricPattern,
          fullName: fullName.trim() || 'Applicant',
          faculty: effectiveFaculty || undefined,
          department: effectiveDepartment || undefined,
          departmentCodeStatus: selectedDepartmentRule?.codeStatus,
          departmentRulePattern: selectedDepartmentRule?.pattern || undefined,
          facultyPrefix: selectedDepartmentRule?.facultyPrefix || undefined,
          deptCode: selectedDepartmentRule?.deptCode || undefined,
          studentCategory,
          admissionYear: parsedAdmissionYear,
          sourceNote: selectedDepartmentRule?.sourceNote || undefined,
          institutionalEmail: institutionalEmail.trim() || undefined,
          imageBase64: idFileBase64 || undefined,
          mimeType: idMimeType || undefined,
        }),
      });
      const data = (await res.json()) as {
        advisory?: { formatAssessment: string; anomaliesDetected: string[]; advisorySummary: string };
        error?: string;
      };
      if (!res.ok) {
        setSubmitError(data.error || 'FACEPOI Campus AI document check is temporarily unavailable. Manual review remains available.');
      } else if (data.advisory) {
        const flags = data.advisory.anomaliesDetected?.length
          ? ` Flags: ${data.advisory.anomaliesDetected.join('; ')}.`
          : '';
        setAiAdvisory(`${data.advisory.formatAssessment} ${data.advisory.advisorySummary}${flags}`);
      }
    } catch {
      setSubmitError('FACEPOI Campus AI document check is temporarily unavailable. Manual review remains available.');
    } finally {
      setAdvisoryLoading(false);
    }
  };

  const handleVerifySubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSubmitSuccess('');
    if (!authUid || !authEmail) {
      setSubmitError('Sign in first so your verification submission is securely bound to your account.');
      return;
    }
    if (fullName.trim().length < 2) {
      setSubmitError('Enter your full official name as shown on your student record.');
      return;
    }
    if (!matricNumber.trim()) {
      setSubmitError(`Enter your ${selectedUniversity.shortName} matriculation / student ID number.`);
      return;
    }

    const identityKey = buildIdentityKey(selectedUniversity.id, matricNumber);
    setSubmitting(true);
    try {
      const hasDuplicate = await onCheckDuplicateIdentity(identityKey);
      const effectiveYear =
        parsedAdmissionYear ??
        (matricValidation.parsed?.admissionYear ? Number(matricValidation.parsed.admissionYear) : undefined);
      const decision = determineInitialVerificationStatus({
        university: selectedUniversity,
        matricValid: matricValidation.formatMatchesRule,
        formatStatus: matricValidation.formatStatus,
        institutionalEmail: institutionalEmail.trim() || undefined,
        hasDuplicateIdentity: hasDuplicate,
        studentCategory,
        admissionYear: effectiveYear,
      });

      if (hasDuplicate) {
        setSubmitError(decision.rationale);
        setSubmitting(false);
        return;
      }

      const result = await onSubmitVerification({
        ownerId: authUid,
        fullName: fullName.trim(),
        email: authEmail,
        universityId: selectedUniversity.id,
        country,
        faculty: effectiveFaculty,
        department: effectiveDepartment,
        level,
        studentCategory,
        ...(effectiveYear ? { admissionYear: effectiveYear } : {}),
        matricNumber: matricValidation.normalized,
        evidenceMethod,
        institutionalEmail: institutionalEmail.trim() || undefined,
        aiAdvisoryNote: aiAdvisory || undefined,
        formatValidationStatus: matricValidation.formatStatus,
        matchedRuleLabel: matricValidation.ruleLabel,
        status: decision.status,
        reviewNote: decision.rationale,
        identityKey,
      });
      const finalStatus = (result && typeof result === 'object' && 'status' in result && result.status)
        ? String(result.status)
        : decision.status;
      const finalNote = (result && typeof result === 'object' && 'reviewNote' in result && result.reviewNote)
        ? String(result.reviewNote)
        : decision.rationale;
      if (finalStatus === 'verified') {
        setSubmitSuccess(`Verified automatically! ${finalNote}`);
      } else {
        setSubmitSuccess(`Submitted (${finalStatus.replace(/_/g, ' ')}). ${finalNote}`);
      }
    } catch (err: any) {
      const msg = err instanceof Error ? err.message : String(err || '');
      if (msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied')) {
        setSubmitSuccess(
          'Submitted (manual review). Automatic checks saved your request in the administrator verification queue — you will be notified automatically once reviewed.'
        );
      } else {
        setSubmitError(msg || 'Failed to submit verification request.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-[#0B1730] border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl">
        <div className="sticky top-0 z-10 flex items-center justify-between px-5 py-4 gradient-campus-hero text-white border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#00C2FF]" />
            <div>
              <h2 className="text-base font-bold leading-tight">
                Universal Student Verification &amp; Sign In
              </h2>
              <p className="text-[11px] text-white/75">
                Multi-university identity protection · One student, one verified matriculation record
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close verification modal"
            className="p-2 rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {!authUid ? (
            <section className="space-y-4">
              <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
                <button
                  type="button"
                  onClick={() => setAuthTab('google')}
                  className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    authTab === 'google'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Google Sign-In
                </button>
                <button
                  type="button"
                  onClick={() => setAuthTab('email')}
                  className={`px-3.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    authTab === 'email'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Email &amp; Password
                </button>
              </div>

              {authTab === 'google' ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    <img
                      src="/facepoi-campus-logo-120.png"
                      alt="FACEPOI Campus"
                      className="w-10 h-10 rounded-xl shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                        FACEPOI Campus
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Verified student sign-in · Support: facepoicampus@gmail.com
                      </p>
                    </div>
                  </div>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    Continue securely with Google to unlock posting, messaging, marketplace listings, and universal student verification. Verified email is automatically confirmed.
                  </p>
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void handleGoogleSignIn('popup')}
                    className="w-full min-h-[44px] flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#07152E] dark:bg-white text-white dark:text-[#07152E] font-semibold text-sm hover:opacity-90 disabled:opacity-60 transition-opacity"
                  >
                    {authBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                    Continue with Google
                  </button>
                  {!inIframe && (
                    <button
                      type="button"
                      disabled={authBusy}
                      onClick={() => void handleGoogleSignIn('redirect')}
                      className="w-full py-1.5 text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline disabled:opacity-50"
                    >
                      Popup blocked or on mobile? Sign in with redirect instead
                    </button>
                  )}
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 text-center">
                    By continuing, you agree to the{' '}
                    {onOpenPrivacy ? (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenPrivacy();
                        }}
                        className="text-[#2563EB] font-semibold hover:underline"
                      >
                        Privacy Policy
                      </button>
                    ) : (
                      <a href="/privacy-policy" className="text-[#2563EB] font-semibold hover:underline">
                        Privacy Policy
                      </a>
                    )}
                    {' · '}
                    {onOpenSupport ? (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSupport();
                        }}
                        className="text-[#2563EB] font-semibold hover:underline"
                      >
                        App Support
                      </button>
                    ) : (
                      <a href="/support" className="text-[#2563EB] font-semibold hover:underline">
                        App Support
                      </a>
                    )}
                  </p>
                </div>
              ) : (
                <form onSubmit={handleEmailSubmit} className="space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('signup');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        emailMode === 'signup'
                          ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                          : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Create account
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('signin');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        emailMode === 'signin'
                          ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                          : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEmailMode('forgot');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        emailMode === 'forgot'
                          ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                          : 'text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      Forgot password?
                    </button>
                  </div>

                  {emailMode === 'signup' && (
                    <input
                      type="text"
                      required
                      placeholder="Full legal name"
                      autoComplete="name"
                      value={fullNameAuth}
                      onChange={(e) => setFullNameAuth(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                    />
                  )}

                  <input
                    type="email"
                    required
                    placeholder="Email address"
                    autoComplete="email"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                  />

                  {emailMode !== 'forgot' && (
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete={emailMode === 'signup' ? 'new-password' : 'current-password'}
                        placeholder="Password (min 6 characters)"
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  )}

                  {emailMode === 'signup' && (
                    <div className="relative">
                      <input
                        type={showConfirmPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        placeholder="Confirm password"
                        value={confirmPasswordInput}
                        onChange={(e) => setConfirmPasswordInput(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                      >
                        {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  )}

                  {emailMode !== 'forgot' && (
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rememberMe}
                          onChange={(e) => setRememberMe(e.target.checked)}
                          className="w-4 h-4 rounded border-slate-300 text-[#2563EB] focus:ring-[#2563EB]"
                        />
                        Keep me signed in
                      </label>
                      {emailMode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => {
                            setEmailMode('forgot');
                            setAuthError('');
                            setAuthNotice('');
                          }}
                          className="text-xs font-medium text-[#2563EB] dark:text-[#60A5FA] hover:underline"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                  )}

                  {emailMode === 'forgot' && (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Enter the email address registered to your account and we will send a secure password reset link via Firebase Authentication.
                    </p>
                  )}

                  {authNotice && (
                    <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200">
                      {authNotice}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={authBusy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm transition-colors disabled:opacity-60"
                  >
                    {authBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                    {authBusy
                      ? 'Please wait…'
                      : emailMode === 'signup'
                        ? 'Create Account'
                        : emailMode === 'forgot'
                          ? 'Send Password Reset Link'
                          : 'Sign In'}
                  </button>
                  {emailMode === 'signup' && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      After creating your account, verify your email and complete your university, faculty, department, and matriculation verification below. Student identity is never auto-verified without official evidence.
                    </p>
                  )}
                </form>
              )}

              {(activeGoogleError && authTab === 'google') ? (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-800 dark:text-red-200 space-y-2.5"
                >
                  <p className="font-semibold">{activeGoogleError.title}</p>
                  <p className="leading-relaxed text-red-700 dark:text-red-300">{activeGoogleError.message}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {activeGoogleError.domainToAuthorize && (
                      <button
                        type="button"
                        onClick={() => {
                          if (typeof navigator !== 'undefined' && navigator.clipboard && activeGoogleError.domainToAuthorize) {
                            void navigator.clipboard.writeText(activeGoogleError.domainToAuthorize);
                            setCopiedDomain(true);
                            setTimeout(() => setCopiedDomain(false), 2000);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-[11px] font-semibold text-red-700 dark:text-red-200 hover:bg-red-100/60 dark:hover:bg-red-900/40"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedDomain ? 'Copied!' : `Copy domain: ${activeGoogleError.domainToAuthorize}`}
                      </button>
                    )}
                    {activeGoogleError.canTryRedirect && (
                      <button
                        type="button"
                        disabled={authBusy}
                        onClick={() => void handleGoogleSignIn('redirect')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold disabled:opacity-50"
                      >
                        Try Redirect Sign-In
                      </button>
                    )}
                    {inIframe && typeof window !== 'undefined' && (
                      <a
                        href={window.location.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold"
                      >
                        Open in New Tab
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAuthTab('email');
                        setAuthError('');
                        setGoogleErrorDetail(null);
                        onClearExternalGoogleAuthError?.();
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-[11px] font-semibold text-red-700 dark:text-red-200 hover:bg-red-100/60 dark:hover:bg-red-900/40"
                    >
                      Use Email &amp; Password
                    </button>
                    {typeof window !== 'undefined' && isVerifiedFirstPartyProxyHost(window.location.hostname) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSessionProxyOverride(!isProxyAuthActive);
                          window.location.reload();
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 text-[11px] font-semibold text-red-700 dark:text-red-200 hover:bg-red-100/60 dark:hover:bg-red-900/40"
                      >
                        {isProxyAuthActive ? 'Use Standard Google Popup' : 'Retry via Same-Origin Proxy'}
                      </button>
                    )}
                  </div>
                </div>
              ) : authError ? (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                >
                  {authError}
                </div>
              ) : null}
            </section>
          ) : emailVerified ? (
            <div className="flex items-center gap-2.5 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>
                Signed in as <strong>{authEmail}</strong> (Verified email)
                {profile ? ` · Current status: ${profile.verificationStatus.replace('_', ' ')}` : ''}
              </span>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 font-medium">
                  <Info className="w-4 h-4 text-amber-600 shrink-0" />
                  <span className="truncate">Signed in as <strong>{authEmail}</strong></span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onResendVerificationEmail && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await onResendVerificationEmail();
                          setResendNotice('Verification link resent to your email.');
                        } catch (err: any) {
                          setSubmitError(err?.message || 'Could not resend email.');
                        }
                      }}
                      className="text-xs text-blue-600 dark:text-blue-400 font-semibold underline hover:opacity-80"
                    >
                      Resend link
                    </button>
                  )}
                  {onReloadUser && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await onReloadUser();
                        } catch {}
                      }}
                      className="text-xs text-slate-600 dark:text-slate-400 underline hover:opacity-80"
                    >
                      Check verified
                    </button>
                  )}
                </div>
              </div>
              {resendNotice && (
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                  {resendNotice}
                </p>
              )}
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                You can submit your student ID for review right now — submission is accepted immediately.
              </p>
            </div>
          )}

          <form onSubmit={handleVerifySubmit} className="space-y-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <GraduationCap className="w-4 h-4 text-[#2563EB]" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Student Identity &amp; Matriculation Verification
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Country</span>
                <select
                  value={country}
                  onChange={(e) => {
                    const nextCountry = e.target.value;
                    setCountry(nextCountry);
                    const first = universities.find((u) => u.country === nextCountry);
                    if (first) {
                      setUniversityId(first.id);
                      onSelectUniversityId?.(first.id);
                    }
                    setFaculty('');
                    setDepartment('');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {countries.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">University</span>
                <select
                  value={selectedUniversity.id}
                  onChange={(e) => {
                    setUniversityId(e.target.value);
                    onSelectUniversityId?.(e.target.value);
                    setFaculty('');
                    setDepartment('');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {filteredUniversities.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name} ({u.shortName})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {selectedUniversity.sourceNote && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedUniversity.sourceNote} Partnership status: <span className="font-semibold">Independent Community</span> (no official institutional endorsement claimed).
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Full Name</span>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Surname Firstname Othername"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Matriculation / Student ID
                </span>
                <input
                  type="text"
                  required
                  value={matricNumber}
                  onChange={(e) => setMatricNumber(e.target.value)}
                  placeholder={`Example: ${selectedDepartmentRule?.example || selectedUniversity.matricExample}`}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-mono text-slate-900 dark:text-white"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Faculty</span>
                <select
                  value={effectiveFaculty}
                  onChange={(e) => {
                    setFaculty(e.target.value);
                    setDepartment('');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {facultyOptions.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Department</span>
                <select
                  value={effectiveDepartment}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {departmentOptions.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Academic Level</span>
                <select
                  value={level}
                  onChange={(e) => setLevel(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {LEVELS.map((lv) => (
                    <option key={lv} value={lv}>{lv}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Student Category</span>
                <select
                  value={studentCategory}
                  onChange={(e) => {
                    const next = e.target.value as StudentCategory;
                    setStudentCategory(next);
                    if (next === 'graduate_alumni') setLevel('Graduated / Alumni');
                    else if (next === 'former_student') setLevel('Former Student');
                    else if (next === 'postgraduate') setLevel('Postgraduate');
                    else if (level === 'Graduated / Alumni' || level === 'Former Student') setLevel('100L');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  {STUDENT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{STUDENT_CATEGORY_LABELS[cat]}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Admission Year (All Years Supported)
                </span>
                <select
                  value={admissionYearInput}
                  onChange={(e) => setAdmissionYearInput(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                >
                  <option value="">Auto-detect / select year (1950–{admissionYearOptions[0]})</option>
                  {admissionYearOptions.map((yr) => (
                    <option key={yr} value={String(yr)}>{yr}</option>
                  ))}
                </select>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  Historical, current &amp; future cohorts accepted automatically without rejecting older admission years.
                </span>
              </label>
            </div>

            {/* Distinct Format Validation vs Identity Verification Panel */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 p-3.5 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  Selected Department Rule: {effectiveDepartment || effectiveFaculty}
                </span>
                {selectedDepartmentRule?.codeStatus === 'confirmed' ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    Department prefix recognized. · Confirmed: {selectedDepartmentRule.facultyPrefix}/{selectedDepartmentRule.deptCode}
                  </span>
                ) : selectedDepartmentRule?.codeStatus === 'documented_historical' ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300">
                    Documented historical prefix · {selectedDepartmentRule.facultyPrefix}/{selectedDepartmentRule.deptCode}
                  </span>
                ) : selectedDepartmentRule?.codeStatus === 'alternative_historical' ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
                    Alternative historical prefix · {selectedDepartmentRule.facultyPrefix}/{selectedDepartmentRule.deptCode}
                  </span>
                ) : selectedDepartmentRule?.codeStatus === 'historical_only' ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-100 text-violet-800 dark:bg-violet-950/60 dark:text-violet-300">
                    Documented Historical Rule
                  </span>
                ) : selectedDepartmentRule?.codeStatus === 'no_independent_code' ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                    No Independent Code Assigned
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    Official Code Pending Verification.
                  </span>
                )}
              </div>

              {selectedDepartmentRule?.codeStatus === 'confirmed' && selectedDepartmentRule.example && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  <strong>Department prefix recognized.</strong> Confirmed current format:{' '}
                  <code className="font-mono font-semibold">{selectedDepartmentRule.example}</code>
                  {selectedDepartmentRule.serialDigits > 0 && ` (${selectedDepartmentRule.serialDigits}-digit serial; supports 2- & 4-digit years)`}
                  {selectedDepartmentRule.verifiedAt && ` · Verified ${selectedDepartmentRule.verifiedAt}`}
                  {selectedDepartmentRule.verificationSourceUrl && (
                    <>
                      {' · '}
                      <a
                        href={selectedDepartmentRule.verificationSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#2563EB] hover:underline"
                      >
                        Source
                      </a>
                    </>
                  )}
                </p>
              )}
              {(selectedDepartmentRule?.codeStatus === 'documented_historical' ||
                selectedDepartmentRule?.codeStatus === 'alternative_historical') && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  <strong>Department prefix recognized.</strong>{' '}
                  {selectedDepartmentRule.codeStatus === 'alternative_historical'
                    ? 'Alternative historical format (e.g., legacy Faculty of Natural Sciences prefix): '
                    : 'Documented historical format: '}
                  <code className="font-mono font-semibold">{selectedDepartmentRule.example}</code>
                  {selectedDepartmentRule.applicableYears ? ` · ${selectedDepartmentRule.applicableYears}` : ''}
                  {selectedDepartmentRule.historicalPatterns?.length ? (
                    <>
                      {' · Also accepts '}
                      <code className="font-mono">
                        {selectedDepartmentRule.historicalPatterns.map((h) => h.example).join(', ')}
                      </code>
                    </>
                  ) : null}
                  {selectedDepartmentRule.verificationSourceUrl && (
                    <>
                      {' · '}
                      <a
                        href={selectedDepartmentRule.verificationSourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#2563EB] hover:underline"
                      >
                        Official source
                      </a>
                    </>
                  )}
                  . Matching this prefix does <em>not</em> prove enrollment — your submission proceeds to identity review.
                </p>
              )}
              {selectedDepartmentRule?.codeStatus === 'no_independent_code' && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {effectiveDepartment} does not have an independently assigned department code in this directory. You may continue registration — your identity verification will be marked pending manual review.
                </p>
              )}
              {(selectedDepartmentRule?.codeStatus === 'unconfirmed' || !selectedDepartmentRule) && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  <strong>Official Code Pending Verification.</strong>{' '}
                  {selectedDepartmentRule?.facultyPrefix
                    ? `Faculty prefix ${selectedDepartmentRule.facultyPrefix} is documented; the department code for ${effectiveDepartment} still requires research/official confirmation (we never invent codes). `
                    : `No official department code is confirmed yet for ${effectiveDepartment}. `}
                  You can still complete registration — your submission will be marked <em>pending manual verification</em>, never invalid.
                </p>
              )}

              {matricNumber.trim() && (
                <div
                  className={`p-2.5 rounded-lg border space-y-1.5 ${
                    matricValidation.formatMatchesRule
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-900 dark:text-emerald-200'
                      : matricValidation.formatStatus === 'historical_verification_required'
                        ? 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-900 text-indigo-900 dark:text-indigo-200'
                        : matricValidation.formatStatus === 'unconfirmed_department_code' ||
                            matricValidation.formatStatus === 'no_independent_code'
                          ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-900 text-blue-900 dark:text-blue-200'
                          : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <p className="font-semibold">
                    {matricValidation.formatStatus === 'historical_verification_required'
                      ? 'Historical student record — verification required.'
                      : matricValidation.formatStatus === 'matched_historical_rule'
                        ? 'Historical matriculation format recognized — identity verification required.'
                        : matricValidation.formatStatus === 'mismatch'
                          ? 'No matching rule — submit for authorized review.'
                          : `Format Check: ${matricValidation.formatStatus.replace(/_/g, ' ')}`}
                  </p>
                  <p className="text-[11px]">{matricValidation.reason}</p>
                  {matricValidation.parsed && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5 text-[10px] font-mono">
                      {matricValidation.parsed.facultyPrefix && (
                        <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70">
                          Faculty: <strong>{matricValidation.parsed.facultyPrefix}</strong>
                        </span>
                      )}
                      {matricValidation.parsed.deptCode && (
                        <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70">
                          Dept: <strong>{matricValidation.parsed.deptCode}</strong>
                        </span>
                      )}
                      {matricValidation.parsed.admissionYear && (
                        <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70">
                          Year: <strong>{matricValidation.parsed.admissionYear}</strong>
                        </span>
                      )}
                      {matricValidation.parsed.serialNumber && (
                        <span className="px-2 py-0.5 rounded bg-white/80 dark:bg-slate-900/70">
                          Serial: <strong>{matricValidation.parsed.serialNumber}</strong>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {matricNumber.trim() && (
                <ul className="space-y-1 pt-1 text-[11px]">
                  {crossFieldChecks
                    .filter((item) => item.field !== 'identity_disclaimer')
                    .map((item) => (
                      <li
                        key={item.field}
                        className={`flex items-start gap-1.5 ${
                          item.status === 'pass'
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : item.status === 'warning'
                              ? 'text-amber-700 dark:text-amber-300'
                              : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <span className="font-bold shrink-0">
                          {item.status === 'pass' ? '✓' : item.status === 'warning' ? '!' : '•'}
                        </span>
                        <span>{item.message}</span>
                      </li>
                    ))}
                </ul>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                <strong>Format Validation ≠ Identity Verification:</strong> Passing a format check only confirms structure. Official student identity requires manual administrator review or verified university records, and duplicate matriculation numbers within the same university are automatically blocked.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Institutional Email (Optional supporting evidence)
                </span>
                <input
                  type="email"
                  value={institutionalEmail}
                  onChange={(e) => setInstitutionalEmail(e.target.value)}
                  placeholder={`name@${selectedUniversity.domain}`}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-white"
                />
                {institutionalEmail.trim() && (
                  <span className={`block text-[11px] ${domainMatches ? 'text-emerald-600' : 'text-slate-500'}`}>
                    {domainMatches
                      ? `Matches @${selectedUniversity.domain} domain.`
                      : `Does not match @${selectedUniversity.domain}.`}
                  </span>
                )}
              </label>

              <div className="space-y-1">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Student ID Photo (Optional FACEPOI Campus AI check)
                </span>
                <label className="min-h-[44px] flex items-center gap-2 px-3 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900 text-xs text-slate-600 dark:text-slate-300">
                  <Upload className="w-4 h-4 shrink-0" />
                  <span className="truncate">{idFileName || 'Upload compressed ID image'}</span>
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={handleFileChange} />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={advisoryLoading}
                onClick={handleRunAdvisory}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-medium hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
              >
                {advisoryLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                Run FACEPOI Campus AI Check
              </button>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Advisory only — never auto-verifies enrollment.
              </span>
            </div>

            {aiAdvisory && (
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300">
                <strong className="text-slate-900 dark:text-white">FACEPOI Campus AI Note:</strong> {aiAdvisory}
              </div>
            )}

            {submitError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                {submitError}
              </div>
            )}
            {submitSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
                {submitSuccess}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !authUid}
              className="w-full min-h-[46px] rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold text-sm transition-colors disabled:opacity-50"
            >
              {submitting ? 'Checking identity index & submitting…' : 'Submit for Authorized Review'}
            </button>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
              <a
                href="/privacy-policy"
                onClick={(e) => {
                  if (onOpenPrivacy) {
                    e.preventDefault();
                    onClose();
                    onOpenPrivacy();
                  }
                }}
                className="text-[#2563EB] hover:underline font-medium"
              >
                Privacy Policy
              </a>
              <span>·</span>
              <a
                href="/support"
                onClick={(e) => {
                  if (onOpenSupport) {
                    e.preventDefault();
                    onClose();
                    onOpenSupport();
                  }
                }}
                className="text-[#2563EB] hover:underline font-medium"
              >
                App Support &amp; Deletion Requests
              </a>
              <span>·</span>
              <a href="mailto:facepoicampus@gmail.com" className="hover:underline">
                facepoicampus@gmail.com
              </a>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
