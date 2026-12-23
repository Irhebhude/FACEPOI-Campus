import { useEffect, useState, type FormEvent } from 'react';
import {
  applyActionCode,
  checkActionCode,
  confirmPasswordReset,
  verifyPasswordResetCode,
} from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { auth } from '../lib/firebase';
import {
  MISSING_PRODUCTION_ORIGIN_ERROR,
  formatEmailAuthError,
  isSafeContinueUrl,
  resolveProductionAppOrigin,
  validateNewPassword,
  type FirebaseActionLinkParams,
} from '../lib/persistenceHelpers';
import { FacepoiLogo } from './Logo';

interface ResetPasswordPageProps {
  action: FirebaseActionLinkParams;
  onRequestResetEmail: (email: string) => Promise<void>;
  onGoToSignIn: (email?: string) => void;
  onGoHome: () => void;
}

type PageStatus =
  | 'verifying'
  | 'ready'
  | 'submitting'
  | 'success'
  | 'email_verified'
  | 'email_recovered'
  | 'request_link'
  | 'error';

export function ResetPasswordPage({
  action,
  onRequestResetEmail,
  onGoToSignIn,
  onGoHome,
}: ResetPasswordPageProps) {
  const [status, setStatus] = useState<PageStatus>('verifying');
  const [accountEmail, setAccountEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errorTitle, setErrorTitle] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Inline resend / request-new-link state
  const [resendEmail, setResendEmail] = useState('');
  const [resendBusy, setResendBusy] = useState(false);
  const [resendNotice, setResendNotice] = useState('');
  const [resendError, setResendError] = useState('');
  const [resendFallbackWarning, setResendFallbackWarning] = useState('');

  const activeOobCode = action.oobCode;
  const activeMode = action.mode;
  const activeApiKey = action.apiKey;
  const productionOrigin = resolveProductionAppOrigin(
    import.meta.env.VITE_PUBLIC_APP_ORIGIN as string | undefined
  );
  const isOriginConfigured = Boolean(productionOrigin);

  useEffect(() => {
    let active = true;
    setErrorTitle('');
    setErrorMsg('');
    setNewPassword('');
    setConfirmPassword('');
    setResendNotice('');
    setResendError('');
    setResendFallbackWarning('');

    // Verify apiKey matches this FACEPOI CAMPUS Firebase project when provided by Firebase
    if (activeApiKey && firebaseConfig.apiKey && activeApiKey !== firebaseConfig.apiKey) {
      setErrorTitle('Wrong Firebase Project Link');
      setErrorMsg(
        'This email action link was issued for a different Firebase project configuration and cannot be processed here. Request a fresh link from FACEPOI CAMPUS.'
      );
      setStatus('error');
      return () => {
        active = false;
      };
    }

    if (activeMode === 'verifyEmail' && activeOobCode) {
      setStatus('verifying');
      applyActionCode(auth, activeOobCode)
        .then(() => {
          if (!active) return;
          setStatus('email_verified');
        })
        .catch((err) => {
          if (!active) return;
          const formatted = formatEmailAuthError(err);
          const isCodeErr =
            formatted.code === 'auth/expired-action-code' ||
            formatted.code === 'auth/invalid-action-code';
          setErrorTitle(
            isCodeErr
              ? formatted.code === 'auth/expired-action-code'
                ? 'Verification Link Expired'
                : 'Invalid or Used Verification Link'
              : formatted.title
          );
          setErrorMsg(
            isCodeErr
              ? 'This email verification link is invalid, expired, or has already been used. Sign in and request a new verification email.'
              : formatted.message
          );
          setStatus('error');
        });
      return () => {
        active = false;
      };
    }

    if (activeMode === 'recoverEmail' && activeOobCode) {
      setStatus('verifying');
      let restoredEmail = '';
      checkActionCode(auth, activeOobCode)
        .then((info) => {
          restoredEmail = info.data.email || '';
          return applyActionCode(auth, activeOobCode);
        })
        .then(() => {
          if (!active) return;
          setAccountEmail(restoredEmail);
          setResendEmail(restoredEmail);
          setStatus('email_recovered');
        })
        .catch((err) => {
          if (!active) return;
          const formatted = formatEmailAuthError(err);
          const isCodeErr =
            formatted.code === 'auth/expired-action-code' ||
            formatted.code === 'auth/invalid-action-code';
          setErrorTitle(
            isCodeErr
              ? formatted.code === 'auth/expired-action-code'
                ? 'Recovery Link Expired'
                : 'Invalid or Used Recovery Link'
              : formatted.title
          );
          setErrorMsg(
            isCodeErr
              ? 'This email recovery link is invalid, expired, or has already been used. Contact facepoicampus@gmail.com if you still need help recovering your account.'
              : formatted.message
          );
          setStatus('error');
        });
      return () => {
        active = false;
      };
    }

    if (activeMode === 'resetPassword' && activeOobCode) {
      setStatus('verifying');
      verifyPasswordResetCode(auth, activeOobCode)
        .then((email) => {
          if (!active) return;
          setAccountEmail(email || '');
          setResendEmail(email || '');
          setStatus('ready');
        })
        .catch((err) => {
          if (!active) return;
          const formatted = formatEmailAuthError(err);
          setErrorTitle(formatted.title);
          setErrorMsg(formatted.message);
          setStatus('error');
        });
      return () => {
        active = false;
      };
    }

    if (activeMode === 'invalid') {
      setErrorTitle('Invalid or Incomplete Action Link');
      setErrorMsg(
        'This account action link is incomplete, malformed, or missing its one-time security code. Request a fresh link below.'
      );
      setStatus('error');
      return () => {
        active = false;
      };
    }

    // No code provided (user navigated straight to /auth/action or /reset-password)
    setStatus('request_link');
    return () => {
      active = false;
    };
  }, [activeMode, activeOobCode, activeApiKey]);

  const hasLength = newPassword.length >= 6;
  const hasRecommended = newPassword.length >= 8;
  const hasMixedCase = /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword);
  const hasNumberOrSymbol = /\d/.test(newPassword) || /[^A-Za-z0-9]/.test(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  const strengthScore =
    (hasLength ? 1 : 0) +
    (hasRecommended ? 1 : 0) +
    (hasMixedCase ? 1 : 0) +
    (hasNumberOrSymbol ? 1 : 0);

  const strengthLabel =
    strengthScore <= 1 ? 'Weak' : strengthScore === 2 ? 'Fair' : strengthScore === 3 ? 'Good' : 'Strong';
  const strengthColor =
    strengthScore <= 1
      ? 'bg-red-500'
      : strengthScore === 2
        ? 'bg-amber-500'
        : strengthScore === 3
          ? 'bg-blue-500'
          : 'bg-emerald-500';

  const handleConfirmSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (status === 'submitting' || !activeOobCode) return;
    setErrorMsg('');

    const check = validateNewPassword(newPassword, confirmPassword);
    if (!check.ok) {
      setErrorMsg(check.error);
      return;
    }

    setStatus('submitting');
    try {
      await confirmPasswordReset(auth, activeOobCode, newPassword);
      setNewPassword('');
      setConfirmPassword('');
      setStatus('success');
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      if (
        formatted.code === 'auth/expired-action-code' ||
        formatted.code === 'auth/invalid-action-code'
      ) {
        setErrorTitle(formatted.title);
        setErrorMsg(formatted.message);
        setStatus('error');
      } else {
        setErrorMsg(formatted.message);
        setStatus('ready');
      }
    }
  };

  const handleRequestSubmit = async (e: FormEvent, emailOverride?: string) => {
    e.preventDefault();
    if (resendBusy) return;
    setResendError('');
    setResendNotice('');
    setResendFallbackWarning('');

    const clean = (emailOverride ?? resendEmail).trim();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setResendError('Enter a valid registered email address.');
      return;
    }

    setResendBusy(true);
    try {
      await onRequestResetEmail(clean);
      setResendNotice(
        `If an account exists for ${clean}, a password reset link has been sent. Check your inbox and spam folder, then open the latest email.`
      );
    } catch (err) {
      const formatted = formatEmailAuthError(err);
      setResendError(formatted.message);
    } finally {
      setResendBusy(false);
    }
  };

  const safeContinueTarget =
    typeof window !== 'undefined' &&
    isSafeContinueUrl(action.continueUrl, window.location.origin, productionOrigin)
      ? action.continueUrl
      : undefined;

  const continueAfterAction = () => {
    if (
      safeContinueTarget &&
      !safeContinueTarget.includes('/auth/action') &&
      !safeContinueTarget.includes('/reset-password')
    ) {
      window.location.assign(safeContinueTarget);
      return;
    }
    onGoHome();
  };

  return (
    <div className="min-h-screen bg-[#F0F2F5] dark:bg-[#0B1220] text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Branded Top Bar */}
      <header className="w-full border-b border-slate-200/80 dark:border-slate-800/80 bg-white/95 dark:bg-[#111827]/95 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={onGoHome}
            className="flex items-center gap-2.5 focus:outline-none group"
            aria-label="Return to FACEPOI CAMPUS home"
          >
            <FacepoiLogo compact />
            <div className="text-left leading-tight">
              <div className="text-sm font-black tracking-tight text-slate-900 dark:text-white group-hover:text-[#1877F2] transition-colors">
                FACEPOI <span className="text-[#1877F2]">CAMPUS</span>
              </div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Account Security &amp; Recovery
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onGoToSignIn(accountEmail || undefined)}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Return to Login</span>
          </button>
        </div>
      </header>

      {/* Main Content Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#141C2B] border border-slate-200 dark:border-slate-800 shadow-xl p-6 sm:p-8 space-y-6">
          {/* Card Header */}
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-[#1877F2] flex items-center justify-center mx-auto border border-blue-100 dark:border-blue-900/60">
              {status === 'success' || status === 'email_verified' || status === 'email_recovered' ? (
                <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
              ) : status === 'error' ? (
                <AlertCircle className="w-6 h-6 text-red-600 dark:text-red-400" />
              ) : activeMode === 'verifyEmail' ? (
                <Mail className="w-6 h-6" />
              ) : activeMode === 'recoverEmail' ? (
                <ShieldAlert className="w-6 h-6" />
              ) : (
                <KeyRound className="w-6 h-6" />
              )}
            </div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
              {status === 'email_verified'
                ? 'Email Verified'
                : status === 'email_recovered'
                  ? 'Email Address Restored'
                  : activeMode === 'verifyEmail' && status === 'verifying'
                    ? 'Verify Your Email'
                    : activeMode === 'recoverEmail' && status === 'verifying'
                      ? 'Recovering Your Email'
                      : status === 'success'
                        ? 'Password Reset Complete'
                        : status === 'request_link'
                          ? 'Reset Your Password'
                          : status === 'error'
                            ? errorTitle || 'Action Link Problem'
                            : 'Create a New Password'}
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {accountEmail &&
              (status === 'ready' ||
                status === 'submitting' ||
                status === 'success' ||
                status === 'email_recovered') ? (
                <>
                  Account:{' '}
                  <strong className="text-slate-700 dark:text-slate-200 break-all">
                    {accountEmail}
                  </strong>
                </>
              ) : (
                'Secured by FACEPOI CAMPUS & Firebase Authentication'
              )}
            </p>
          </div>

          {/* Verifying */}
          {status === 'verifying' && (
            <div className="py-10 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-7 h-7 text-[#1877F2] animate-spin" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {activeMode === 'verifyEmail'
                  ? 'Confirming your email verification link with Firebase…'
                  : activeMode === 'recoverEmail'
                    ? 'Restoring your previous email address with Firebase…'
                    : 'Verifying your password reset link with Firebase…'}
              </p>
            </div>
          )}

          {/* Reset Form */}
          {(status === 'ready' || status === 'submitting') && (
            <form onSubmit={handleConfirmSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="page-new-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="page-new-password"
                    type={showNew ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Enter a strong new password"
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew((v) => !v)}
                    aria-label={showNew ? 'Hide new password' : 'Show new password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5"
                  >
                    {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {newPassword.length > 0 && (
                  <div className="space-y-1 pt-1">
                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-200 ${strengthColor}`}
                        style={{ width: `${Math.max(20, strengthScore * 25)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Password strength:{' '}
                      <strong className="text-slate-700 dark:text-slate-200">{strengthLabel}</strong>
                    </p>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="page-confirm-password"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    id="page-confirm-password"
                    type={showConfirm ? 'text' : 'password'}
                    required
                    minLength={6}
                    maxLength={128}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="w-full h-11 pl-3.5 pr-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((v) => !v)}
                    aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1.5"
                  >
                    {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Requirements Checklist */}
              <ul className="rounded-xl bg-slate-50 dark:bg-[#0F172A]/80 border border-slate-200/80 dark:border-slate-800 p-3 space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400">
                <li className={hasLength ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                  {hasLength ? '✓' : '•'} At least 6 characters (required)
                </li>
                <li className={hasRecommended ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                  {hasRecommended ? '✓' : '•'} 8 or more characters (recommended)
                </li>
                <li className={hasNumberOrSymbol ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                  {hasNumberOrSymbol ? '✓' : '•'} Includes a number or symbol (recommended)
                </li>
                <li className={passwordsMatch ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
                  {passwordsMatch ? '✓' : '•'} Both passwords match
                </li>
              </ul>

              {errorMsg && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={status === 'submitting'}
                className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
              >
                {status === 'submitting' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Lock className="w-4 h-4" />
                )}
                <span>{status === 'submitting' ? 'Resetting Password…' : 'Reset Password'}</span>
              </button>
            </form>
          )}

          {/* Password Reset Success */}
          {status === 'success' && (
            <div className="space-y-4 text-center">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/70 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 leading-relaxed">
                Your FACEPOI CAMPUS password has been updated securely in Firebase Authentication.
                Your old password will no longer work.
              </div>
              <button
                type="button"
                onClick={() => onGoToSignIn(accountEmail || undefined)}
                className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold transition-colors"
              >
                Return to Login
              </button>
              <button
                type="button"
                onClick={continueAfterAction}
                className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
              >
                Continue to FACEPOI CAMPUS
              </button>
            </div>
          )}

          {/* Email Verified Success */}
          {status === 'email_verified' && (
            <div className="space-y-4 text-center">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/70 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 leading-relaxed">
                Your email address has been verified successfully. You can now continue using
                FACEPOI CAMPUS.
              </div>
              <button
                type="button"
                onClick={continueAfterAction}
                className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold transition-colors"
              >
                Continue to FACEPOI CAMPUS
              </button>
              <button
                type="button"
                onClick={() => onGoToSignIn(accountEmail || undefined)}
                className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
              >
                Return to Login
              </button>
            </div>
          )}

          {/* Email Recovered Success */}
          {status === 'email_recovered' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/70 text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 leading-relaxed">
                Your sign-in email has been reverted
                {accountEmail ? ` to ${accountEmail}` : ''}. If you did not authorize the change,
                reset your password immediately below.
              </div>

              {accountEmail && (
                <button
                  type="button"
                  disabled={resendBusy}
                  onClick={(e) => void handleRequestSubmit(e, accountEmail)}
                  className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                >
                  {resendBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Send Password Reset Link</span>
                </button>
              )}

              {resendNotice && (
                <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
                  {resendNotice}
                </div>
              )}

              {resendFallbackWarning && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  {resendFallbackWarning}
                </div>
              )}

              {resendError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                >
                  {resendError}
                </div>
              )}

              <button
                type="button"
                onClick={() => onGoToSignIn(accountEmail || undefined)}
                className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
              >
                Return to Login
              </button>
            </div>
          )}

          {/* Error / Request New Link State */}
          {(status === 'error' || status === 'request_link') && (
            <div className="space-y-4">
              {status === 'error' && errorMsg && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/70 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-200"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">{errorMsg}</p>
                </div>
              )}

              {!isOriginConfigured && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  {MISSING_PRODUCTION_ORIGIN_ERROR}
                </div>
              )}

              <form onSubmit={(e) => void handleRequestSubmit(e)} className="space-y-3 pt-1">
                <div className="space-y-1.5">
                  <label
                    htmlFor="page-resend-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {status === 'error' ? 'Request a fresh reset link' : 'Registered Email Address'}
                  </label>
                  <input
                    id="page-resend-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={resendEmail}
                    onChange={(e) => setResendEmail(e.target.value)}
                    placeholder="student@university.edu.ng"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
                  />
                </div>

                {resendNotice && (
                  <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-200 leading-relaxed">
                    {resendNotice}
                  </div>
                )}

                {resendFallbackWarning && (
                  <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    {resendFallbackWarning}
                  </div>
                )}

                {resendError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                  >
                    {resendError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={resendBusy || !isOriginConfigured}
                  className="w-full h-11 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors"
                >
                  {resendBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>
                    {!isOriginConfigured
                      ? 'Production Domain Required'
                      : resendBusy
                        ? 'Sending Reset Link…'
                        : 'Send Password Reset Link'}
                  </span>
                </button>
              </form>

              <button
                type="button"
                onClick={() => onGoToSignIn(resendEmail || undefined)}
                className="w-full h-10 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition-colors"
              >
                Return to Login
              </button>
            </div>
          )}

          {/* Security Footer */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center gap-2 text-[11px] text-slate-400 dark:text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-[#1877F2]" />
            <span>One-time encrypted action link · Passwords never stored in plain text</span>
          </div>
        </div>
      </main>
    </div>
  );
}
