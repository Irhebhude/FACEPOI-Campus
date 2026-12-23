import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bell,
  Camera,
  Check,
  Clock,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Lock,
  LogOut,
  MailCheck,
  MessageSquare,
  Moon,
  Radio,
  School,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  User as UserIcon,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  DeviceTokenRegistration,
  NotificationPreferences,
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { SafeImage } from './SafeImage';
import { ImageCropperModal } from './ImageCropperModal';
import { ImageLightbox } from './ImageLightbox';
import { FounderBadge } from './FounderBadge';
import { isFounderOwnerAccount } from '../lib/founderUtils';
import {
  DEFAULT_PRESENCE_PRIVACY,
  type PresencePrivacySettings,
  type PresenceVisibilityScope,
} from '../lib/presenceUtils';
import { formatEmailAuthError } from '../lib/persistenceHelpers';

interface SettingsViewProps {
  profile: StudentProfile | null;
  activeUniversity: UniversityRecord;
  onUpdateProfile: (updated: {
    fullName: string;
    age?: number;
    birthYear?: number;
    birthDate?: string;
    bio?: string;
    avatarDataUrl?: string;
    avatarUrl?: string;
    coverDataUrl?: string;
    coverUrl?: string;
    faculty?: string;
    department?: string;
    level?: string;
    matricNumber?: string;
  }) => Promise<void>;
  onOpenVerify: () => void;
  notificationPreferences?: NotificationPreferences;
  onUpdateNotificationPreferences?: (prefs: Partial<NotificationPreferences>) => Promise<void>;
  deviceTokens?: DeviceTokenRegistration[];
  onRemoveDeviceToken?: (token: string) => Promise<void>;
  onRequestPushPermission?: () => Promise<boolean>;
  pushPermissionStatus?: NotificationPermission | 'unsupported';
  onTestChime?: () => void;
  initialTab?: 'profile' | 'notifications';
  presencePrivacy?: PresencePrivacySettings;
  onUpdatePresencePrivacy?: (patch: Partial<PresencePrivacySettings>) => Promise<void>;
  authEmail?: string | null;
  emailVerified?: boolean;
  authProviders?: string[];
  onResendVerificationEmail?: () => Promise<void>;
  onReloadUser?: () => Promise<void>;
  onLinkEmailPassword?: (password: string, emailOverride?: string) => Promise<void>;
  onPasswordReset?: (email: string) => Promise<void>;
  onSignOut?: () => Promise<void>;
}

export function SettingsView({
  profile,
  activeUniversity,
  onUpdateProfile,
  onOpenVerify,
  notificationPreferences,
  onUpdateNotificationPreferences,
  deviceTokens = [],
  onRemoveDeviceToken,
  onRequestPushPermission,
  pushPermissionStatus = 'default',
  onTestChime,
  initialTab = 'profile',
  presencePrivacy,
  onUpdatePresencePrivacy,
  authEmail = null,
  emailVerified = false,
  authProviders = [],
  onResendVerificationEmail,
  onReloadUser,
  onLinkEmailPassword,
  onPasswordReset,
  onSignOut,
}: SettingsViewProps) {
  const [activeTab, setActiveTab] = useState<'profile' | 'notifications'>(initialTab);
  const [privacyMsg, setPrivacyMsg] = useState(false);
  const [linkPassword, setLinkPassword] = useState('');
  const [linkConfirmPassword, setLinkConfirmPassword] = useState('');
  const [showLinkPassword, setShowLinkPassword] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [securityError, setSecurityError] = useState('');
  const [securitySuccess, setSecuritySuccess] = useState('');
  const activePrivacy = presencePrivacy || DEFAULT_PRESENCE_PRIVACY;
  const hasPasswordProvider = authProviders.includes('password');
  const hasGoogleProvider = authProviders.includes('google.com');

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Profile form state synced live when profile loads/changes
  const [fullName, setFullName] = useState(profile?.fullName || '');
  const [age, setAge] = useState<string>(profile?.age ? String(profile.age) : '');
  const [birthYear, setBirthYear] = useState<string>(profile?.birthYear ? String(profile.birthYear) : '');
  const [birthDate, setBirthDate] = useState(profile?.birthDate || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [avatarUrl, setAvatarUrl] = useState<string>(profile?.avatarUrl || profile?.avatarDataUrl || '');
  const [coverUrl, setCoverUrl] = useState<string>(profile?.coverUrl || profile?.coverDataUrl || '');
  const [faculty, setFaculty] = useState(profile?.faculty || activeUniversity.faculties[0] || '');
  const [department, setDepartment] = useState(profile?.department || '');
  const [level, setLevel] = useState(profile?.level || '100 Level');
  const [matricNumber, setMatricNumber] = useState(profile?.matricNumber || '');
  const [saving, setSaving] = useState(false);
  const [profileSuccessMsg, setProfileSuccessMsg] = useState(false);
  const [profileErrorMsg, setProfileErrorMsg] = useState('');

  // Cropper & Lightbox modals
  const [cropMode, setCropMode] = useState<'avatar' | 'cover' | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!profile) return;
    setFullName(profile.fullName || '');
    setAge(profile.age ? String(profile.age) : '');
    setBirthYear(profile.birthYear ? String(profile.birthYear) : '');
    setBirthDate(profile.birthDate || '');
    setBio(profile.bio || '');
    setAvatarUrl(profile.avatarUrl || profile.avatarDataUrl || '');
    setCoverUrl(profile.coverUrl || profile.coverDataUrl || '');
    setFaculty(profile.faculty || activeUniversity.faculties[0] || '');
    setDepartment(profile.department || '');
    setLevel(profile.level || '100 Level');
    setMatricNumber(profile.matricNumber || '');
  }, [profile, activeUniversity.faculties]);

  // Notification preferences state
  const [prefs, setPrefs] = useState<Partial<NotificationPreferences>>(
    notificationPreferences || {
      messages: true,
      messageReactions: true,
      messageMentions: true,
      likes: true,
      comments: true,
      replies: true,
      shares: true,
      followers: true,
      followRequests: true,
      mentions: true,
      tags: true,
      campusAnnouncements: true,
      academicAnnouncements: true,
      campusEvents: true,
      aiAlerts: true,
      securityAlerts: true,
      inAppPopups: true,
      pushNotifications: true,
      soundEnabled: true,
      vibrationEnabled: true,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      messagePreview: 'full',
    }
  );
  const [prefsSuccessMsg, setPrefsSuccessMsg] = useState(false);

  useEffect(() => {
    if (notificationPreferences) {
      setPrefs(notificationPreferences);
    }
  }, [notificationPreferences]);

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) {
      onOpenVerify();
      return;
    }
    setSaving(true);
    setProfileSuccessMsg(false);
    setProfileErrorMsg('');
    try {
      await onUpdateProfile({
        fullName: fullName.trim() || profile.fullName,
        age: age ? Number(age) : undefined,
        birthYear: birthYear ? Number(birthYear) : undefined,
        birthDate: birthDate.trim() || undefined,
        bio: bio.trim(),
        avatarDataUrl: avatarUrl,
        avatarUrl,
        coverDataUrl: coverUrl,
        coverUrl,
        faculty: faculty.trim(),
        department: department.trim(),
        level: level.trim(),
        matricNumber: matricNumber.trim(),
      });
      setProfileSuccessMsg(true);
      setTimeout(() => setProfileSuccessMsg(false), 3500);
    } catch (err) {
      setProfileErrorMsg(err instanceof Error ? err.message : 'Unable to save settings right now.');
    } finally {
      setSaving(false);
    }
  };

  const handleRemovePhoto = async (target: 'avatar' | 'cover') => {
    if (!profile) return;
    if (target === 'avatar') setAvatarUrl('');
    else setCoverUrl('');
    setProfileErrorMsg('');
    try {
      await onUpdateProfile({
        fullName: fullName.trim() || profile.fullName,
        age: age ? Number(age) : undefined,
        birthYear: birthYear ? Number(birthYear) : undefined,
        birthDate: birthDate.trim() || undefined,
        bio: bio.trim(),
        avatarDataUrl: target === 'avatar' ? '' : avatarUrl,
        avatarUrl: target === 'avatar' ? '' : avatarUrl,
        coverDataUrl: target === 'cover' ? '' : coverUrl,
        coverUrl: target === 'cover' ? '' : coverUrl,
        faculty: faculty.trim(),
        department: department.trim(),
        level: level.trim(),
        matricNumber: matricNumber.trim(),
      });
      setProfileSuccessMsg(true);
      setTimeout(() => setProfileSuccessMsg(false), 2500);
    } catch (err) {
      setProfileErrorMsg(err instanceof Error ? err.message : 'Could not remove photo.');
    }
  };

  const handleTogglePref = async (key: keyof NotificationPreferences) => {
    if (key === 'securityAlerts') return;
    const prev = prefs;
    const updatedVal = !prefs[key];
    const updated = { ...prefs, [key]: updatedVal };
    setPrefs(updated);
    setProfileErrorMsg('');
    if (onUpdateNotificationPreferences) {
      try {
        await onUpdateNotificationPreferences(updated);
        setPrefsSuccessMsg(true);
        setTimeout(() => setPrefsSuccessMsg(false), 2500);
      } catch (err) {
        setPrefs(prev);
        setProfileErrorMsg(
          err instanceof Error ? err.message : 'Could not save notification preference.'
        );
      }
    }
  };

  const handlePreviewPrivacy = async (mode: 'full' | 'sender_only' | 'hidden') => {
    const prev = prefs;
    const updated = { ...prefs, messagePreview: mode };
    setPrefs(updated);
    if (onUpdateNotificationPreferences) {
      try {
        await onUpdateNotificationPreferences(updated);
      } catch (err) {
        setPrefs(prev);
        setProfileErrorMsg(
          err instanceof Error ? err.message : 'Could not save preview privacy setting.'
        );
      }
    }
  };

  const handleQuietHoursChange = async (start: string, end: string) => {
    const prev = prefs;
    const updated = { ...prefs, quietHoursStart: start, quietHoursEnd: end };
    setPrefs(updated);
    if (onUpdateNotificationPreferences) {
      try {
        await onUpdateNotificationPreferences(updated);
      } catch (err) {
        setPrefs(prev);
        setProfileErrorMsg(
          err instanceof Error ? err.message : 'Could not save quiet hours.'
        );
      }
    }
  };

  if (!profile) {
    return (
      <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-3">
        <UserIcon className="w-10 h-10 text-[#1877F2] mx-auto" />
        <h2 className="text-base font-bold text-slate-900 dark:text-white">Account Settings &amp; Profile</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
          Sign in and verify your student ID to manage your personal settings, age, birth date, profile photo, cover photo, and notification alerts.
        </p>
        <button
          type="button"
          onClick={onOpenVerify}
          className="px-5 py-2.5 rounded-xl bg-[#1877F2] text-white text-sm font-semibold hover:bg-blue-600 transition-colors"
        >
          Sign In / Verify ID
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-3xl mx-auto space-y-4 pb-12">
      {/* Top Tab Switcher */}
      <div className="flex items-center gap-2 p-1.5 rounded-2xl bg-slate-100 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('profile')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'profile'
              ? 'bg-white dark:bg-[#141C2B] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <UserIcon className="w-4 h-4 text-[#1877F2]" />
          <span>Student Profile &amp; Identity</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('notifications')}
          className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold transition-all ${
            activeTab === 'notifications'
              ? 'bg-white dark:bg-[#141C2B] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Bell className="w-4 h-4 text-[#1877F2]" />
          <span>Notification &amp; Alert Preferences</span>
        </button>
      </div>

      {activeTab === 'profile' ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 shadow-sm space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <UserIcon className="w-5 h-5 text-[#1877F2]" />
                <span>Student Account &amp; Profile Settings</span>
                {isFounderOwnerAccount(profile) && <FounderBadge size="sm" />}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Customize your profile photo, cover banner, age, birth year, birth date, and academic identity across {activeUniversity.name}.
              </p>
            </div>
          </div>

          {isFounderOwnerAccount(profile) && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/25 border border-red-200 dark:border-red-900/60 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-0.5 min-w-0">
                <p className="font-bold text-red-900 dark:text-red-200 flex items-center gap-2 flex-wrap">
                  <span>{profile?.fullName}</span>
                  <FounderBadge size="xs" />
                </p>
                <p className="text-red-800/80 dark:text-red-300/80">
                  Official platform role: <strong>Founder, Owner and Developer · FACEPOI CAMPUS</strong>. This protected role cannot be removed or modified through profile edits, and your matriculation number and email are kept private from public profiles and search results.
                </p>
              </div>
            </div>
          )}

          {profileSuccessMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" />
              <span>Profile and settings updated successfully! Synced everywhere on campus.</span>
            </div>
          )}

          {profileErrorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{profileErrorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSaveProfile} className="space-y-6">
            {/* Profile Photo + Cover Photo Management */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Profile Avatar Card */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => avatarUrl && setLightbox({ src: avatarUrl, alt: fullName || 'Profile Photo' })}
                  className="relative w-16 h-16 rounded-full overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 border-2 border-[#1877F2]"
                >
                  {avatarUrl ? (
                    <SafeImage src={avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 font-bold text-lg">
                      {fullName.charAt(0) || 'S'}
                    </div>
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Profile Photo</p>
                  <p className="text-[11px] text-slate-500">Upload, capture via camera &amp; crop (1:1).</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCropMode('avatar')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#1877F2] whitespace-nowrap shrink-0"
                    >
                      <Camera className="w-3.5 h-3.5 text-[#1877F2]" />
                      <span>{avatarUrl ? 'Change' : 'Upload / Camera'}</span>
                    </button>
                    {avatarUrl && (
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto('avatar')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap shrink-0"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Cover Photo Card */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => coverUrl && setLightbox({ src: coverUrl, alt: 'Cover Photo' })}
                  className="relative w-24 h-16 rounded-xl overflow-hidden bg-gradient-to-br from-[#07152E] to-[#1877F2] shrink-0 border border-slate-300 dark:border-slate-700"
                >
                  {coverUrl ? (
                    <SafeImage src={coverUrl} alt="Cover preview" className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-white/70">
                      <ImageIcon className="w-5 h-5" />
                    </div>
                  )}
                </button>
                <div className="flex-1 min-w-0 space-y-1.5">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">Cover Photo</p>
                  <p className="text-[11px] text-slate-500">Wide banner for your profile (16:9).</p>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setCropMode('cover')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-[#1877F2] whitespace-nowrap shrink-0"
                    >
                      <ImageIcon className="w-3.5 h-3.5 text-[#1877F2]" />
                      <span>{coverUrl ? 'Change' : 'Set Cover'}</span>
                    </button>
                    {coverUrl && (
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto('cover')}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/30 whitespace-nowrap shrink-0"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Full Name</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Matriculation Number</label>
                <input
                  type="text"
                  value={matricNumber}
                  onChange={(e) => setMatricNumber(e.target.value)}
                  placeholder="e.g. FMS/BAF/23/12345"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Age</label>
                <input
                  type="number"
                  min={15}
                  max={99}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="e.g. 21"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Birth Year</label>
                <input
                  type="number"
                  min={1950}
                  max={2015}
                  value={birthYear}
                  onChange={(e) => setBirthYear(e.target.value)}
                  placeholder="e.g. 2004"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Date of Birth</label>
                <input
                  type="date"
                  value={birthDate}
                  onChange={(e) => setBirthDate(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Academic Level</label>
                <select
                  value={level}
                  onChange={(e) => setLevel(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="100 Level">100 Level</option>
                  <option value="200 Level">200 Level</option>
                  <option value="300 Level">300 Level</option>
                  <option value="400 Level">400 Level</option>
                  <option value="500 Level">500 Level</option>
                  <option value="600 Level">600 Level (Medical)</option>
                  <option value="Postgraduate">Postgraduate</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Faculty</label>
                <select
                  value={faculty}
                  onChange={(e) => setFaculty(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {activeUniversity.faculties.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-900 dark:text-white">Department</label>
                <input
                  type="text"
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. Banking and Finance"
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-900 dark:text-white">Campus Bio</label>
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Write a short bio about your studies, interests, or study groups…"
                className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>Verification Status: <strong className="uppercase">{profile.verificationStatus}</strong></span>
              </div>
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-2.5 rounded-xl bg-[#1877F2] text-white text-xs font-bold hover:bg-blue-600 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving Changes…' : 'Save Profile Settings'}
              </button>
            </div>
          </form>

          {/* Account & Sign-In Security */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-[#1877F2]" />
                  Account &amp; Sign-In Security
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Manage your connected login methods, email verification, and password access without losing your profile or history.
                </p>
              </div>
              {onSignOut && (
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-1">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Primary Email</p>
                <p className="font-semibold text-slate-900 dark:text-white truncate">{authEmail || profile.email}</p>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      emailVerified
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                    }`}
                  >
                    <MailCheck className="w-3 h-3" />
                    {emailVerified ? 'Verified' : 'Unverified'}
                  </span>
                  {!emailVerified && onResendVerificationEmail && (
                    <button
                      type="button"
                      disabled={securityBusy}
                      onClick={async () => {
                        setSecurityError('');
                        setSecuritySuccess('');
                        setSecurityBusy(true);
                        try {
                          await onResendVerificationEmail();
                          setSecuritySuccess('Verification email sent. Check your inbox and spam folder.');
                        } catch (err) {
                          setSecurityError(formatEmailAuthError(err).message);
                        } finally {
                          setSecurityBusy(false);
                        }
                      }}
                      className="text-[11px] font-semibold text-[#1877F2] hover:underline disabled:opacity-50"
                    >
                      Resend link
                    </button>
                  )}
                  {!emailVerified && onReloadUser && (
                    <button
                      type="button"
                      disabled={securityBusy}
                      onClick={async () => {
                        setSecurityBusy(true);
                        try {
                          await onReloadUser();
                        } finally {
                          setSecurityBusy(false);
                        }
                      }}
                      className="text-[11px] text-slate-600 dark:text-slate-300 underline disabled:opacity-50"
                    >
                      Refresh
                    </button>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 space-y-1">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Connected Sign-In Methods</p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {hasGoogleProvider && (
                    <span className="px-2 py-0.5 rounded-md bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-200 text-[11px] font-semibold">
                      Google
                    </span>
                  )}
                  {hasPasswordProvider && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200 text-[11px] font-semibold">
                      Email &amp; Password
                    </span>
                  )}
                  {!hasGoogleProvider && !hasPasswordProvider && (
                    <span className="text-slate-500">Standard session</span>
                  )}
                </div>
                {hasPasswordProvider && onPasswordReset && (authEmail || profile.email) && (
                  <button
                    type="button"
                    disabled={securityBusy}
                    onClick={async () => {
                      setSecurityError('');
                      setSecuritySuccess('');
                      setSecurityBusy(true);
                      try {
                        await onPasswordReset(authEmail || profile.email);
                        setSecuritySuccess('Password reset email sent. Follow the link to update your password.');
                      } catch (err) {
                        setSecurityError(formatEmailAuthError(err).message);
                      } finally {
                        setSecurityBusy(false);
                      }
                    }}
                    className="inline-block pt-1 text-[11px] font-semibold text-[#1877F2] hover:underline disabled:opacity-50"
                  >
                    Send password reset email
                  </button>
                )}
              </div>
            </div>

            {!hasPasswordProvider && onLinkEmailPassword && (authEmail || profile.email) && (
              <div className="p-3.5 rounded-xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200/80 dark:border-blue-900/50 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Add Email &amp; Password Login to This Account
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  Your existing Google account, posts, chats, verification status, and role stay untouched. Adding a password lets you sign in with <strong>{authEmail || profile.email}</strong> even if Google popups are blocked.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="relative">
                    <input
                      type={showLinkPassword ? 'text' : 'password'}
                      minLength={6}
                      placeholder="New password (min 6 chars)"
                      value={linkPassword}
                      onChange={(e) => setLinkPassword(e.target.value)}
                      className="w-full min-h-[38px] pl-3 pr-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLinkPassword((v) => !v)}
                      aria-label={showLinkPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                    >
                      {showLinkPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <input
                    type={showLinkPassword ? 'text' : 'password'}
                    minLength={6}
                    placeholder="Confirm new password"
                    value={linkConfirmPassword}
                    onChange={(e) => setLinkConfirmPassword(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <button
                  type="button"
                  disabled={securityBusy}
                  onClick={async () => {
                    setSecurityError('');
                    setSecuritySuccess('');
                    if (linkPassword.length < 6) {
                      setSecurityError('Password must be at least 6 characters.');
                      return;
                    }
                    if (linkPassword !== linkConfirmPassword) {
                      setSecurityError('Passwords do not match.');
                      return;
                    }
                    setSecurityBusy(true);
                    try {
                      await onLinkEmailPassword(linkPassword, authEmail || profile.email);
                      setLinkPassword('');
                      setLinkConfirmPassword('');
                      setSecuritySuccess(
                        'Email & Password login is now linked to your account. You can sign in with either Google or Email & Password.'
                      );
                    } catch (err) {
                      setSecurityError(formatEmailAuthError(err).message);
                    } finally {
                      setSecurityBusy(false);
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-[#1877F2] hover:bg-blue-600 text-white text-xs font-bold disabled:opacity-50"
                >
                  {securityBusy ? 'Linking…' : 'Link Email & Password Login'}
                </button>
              </div>
            )}

            {securitySuccess && (
              <div className="p-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-800 dark:text-emerald-200">
                {securitySuccess}
              </div>
            )}
            {securityError && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                {securityError}
              </div>
            )}
          </div>

          {/* Active Status & Presence Privacy */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-0.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      activePrivacy.activeStatusEnabled ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  Active Status &amp; Privacy
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Control your green online dot, red offline indicator, and last active time across Messaging, Stories, Search, and Profiles.
                </p>
              </div>
              <button
                type="button"
                aria-label="Toggle active status"
                onClick={async () => {
                  if (!onUpdatePresencePrivacy) return;
                  await onUpdatePresencePrivacy({
                    activeStatusEnabled: !activePrivacy.activeStatusEnabled,
                  });
                  setPrivacyMsg(true);
                  setTimeout(() => setPrivacyMsg(false), 2500);
                }}
                className={`w-11 h-6 rounded-full p-1 transition-colors shrink-0 ${
                  activePrivacy.activeStatusEnabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <div
                  className={`w-4 h-4 rounded-full bg-white transition-transform ${
                    activePrivacy.activeStatusEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {privacyMsg && (
              <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                Active status privacy updated live across all sessions.
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
              <label className="space-y-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Who can see when you&apos;re online
                </span>
                <select
                  value={activePrivacy.onlineVisibility}
                  disabled={!activePrivacy.activeStatusEnabled}
                  onChange={async (e) => {
                    if (!onUpdatePresencePrivacy) return;
                    await onUpdatePresencePrivacy({
                      onlineVisibility: e.target.value as PresenceVisibilityScope,
                    });
                    setPrivacyMsg(true);
                    setTimeout(() => setPrivacyMsg(false), 2500);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white disabled:opacity-50"
                >
                  <option value="everyone">Everyone on FACEPOI Campus</option>
                  <option value="followers">Followers &amp; Connections</option>
                  <option value="contacts">Message Contacts Only</option>
                  <option value="nobody">Nobody (Always Grey / Hidden)</option>
                </select>
              </label>

              <label className="space-y-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  Who can see your last active time
                </span>
                <select
                  value={activePrivacy.lastActiveVisibility}
                  disabled={!activePrivacy.activeStatusEnabled}
                  onChange={async (e) => {
                    if (!onUpdatePresencePrivacy) return;
                    await onUpdatePresencePrivacy({
                      lastActiveVisibility: e.target.value as PresenceVisibilityScope,
                    });
                    setPrivacyMsg(true);
                    setTimeout(() => setPrivacyMsg(false), 2500);
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white disabled:opacity-50"
                >
                  <option value="everyone">Everyone on FACEPOI Campus</option>
                  <option value="followers">Followers &amp; Connections</option>
                  <option value="contacts">Message Contacts Only</option>
                  <option value="nobody">Nobody (Hide Last Active)</option>
                </select>
              </label>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Online
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> Offline
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-400" /> Hidden / Unavailable
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                · Blocked users can never see your online status or last active time.
              </span>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {prefsSuccessMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 text-xs flex items-center gap-2 font-medium">
              <Check className="w-4 h-4 shrink-0 text-emerald-600" />
              Notification preferences saved and active!
            </div>
          )}

          {/* Section 1: Delivery Channels */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-[#1877F2] flex items-center justify-center">
                <Radio className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Delivery Channels &amp; Feedback</h3>
                <p className="text-[11px] text-slate-500">Configure how and where notifications appear.</p>
              </div>
            </div>

            <div className="space-y-3 pt-2">
              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">In-App Floating Pop-Ups</p>
                  <p className="text-[11px] text-slate-500">Show instant floating alerts when using the app.</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleTogglePref('inAppPopups')}
                  className={`w-11 h-6 rounded-full p-1 transition-colors ${prefs.inAppPopups ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${prefs.inAppPopups ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">Web &amp; Android Push Notifications</p>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-semibold">
                      {pushPermissionStatus === 'granted' ? 'Allowed' : pushPermissionStatus === 'denied' ? 'Blocked' : 'Requires Permission'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500">Receive alerts even when the browser or app tab is closed.</p>
                </div>
                <div className="flex items-center gap-2">
                  {pushPermissionStatus !== 'granted' && onRequestPushPermission && (
                    <button
                      type="button"
                      onClick={onRequestPushPermission}
                      className="px-2.5 py-1 rounded-lg bg-[#1877F2] text-white text-[11px] font-semibold hover:bg-blue-600 transition-colors"
                    >
                      Enable Push
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTogglePref('pushNotifications')}
                    className={`w-11 h-6 rounded-full p-1 transition-colors ${prefs.pushNotifications ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-4 h-4 rounded-full bg-white transition-transform ${prefs.pushNotifications ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-blue-500" />
                    Notification Audio Chime
                  </p>
                  <p className="text-[11px] text-slate-500">Play a pleasant sound when an in-app notification arrives.</p>
                </div>
                <div className="flex items-center gap-2">
                  {onTestChime && (
                    <button
                      type="button"
                      onClick={onTestChime}
                      className="text-[11px] text-blue-600 dark:text-blue-400 font-medium underline hover:opacity-80"
                    >
                      Test sound
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleTogglePref('soundEnabled')}
                    className={`w-11 h-6 rounded-full p-1 transition-colors ${prefs.soundEnabled ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
                  >
                    <div className={`w-4 h-4 rounded-full bg-white transition-transform ${prefs.soundEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Smartphone className="w-3.5 h-3.5 text-purple-500" />
                    Vibration Feedback
                  </p>
                  <p className="text-[11px] text-slate-500">Vibrate supported Android and mobile devices on alert.</p>
                </div>
                <button
                  type="button"
                  onClick={() => handleTogglePref('vibrationEnabled')}
                  className={`w-11 h-6 rounded-full p-1 transition-colors ${prefs.vibrationEnabled ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
                >
                  <div className={`w-4 h-4 rounded-full bg-white transition-transform ${prefs.vibrationEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                </button>
              </div>
            </div>
          </div>

          {/* Section 2: Messaging Notifications */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-blue-500/10 text-[#1877F2] flex items-center justify-center">
                <MessageSquare className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Messaging &amp; Peer Chats</h3>
                <p className="text-[11px] text-slate-500">Control direct messages, group chats, and reactions.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <button
                type="button"
                onClick={() => handleTogglePref('messages')}
                className={`p-3 rounded-xl border text-left transition-colors ${prefs.messages ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20' : 'border-slate-200 dark:border-slate-800'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">New Messages</span>
                  <Check className={`w-3.5 h-3.5 ${prefs.messages ? 'text-[#1877F2]' : 'text-transparent'}`} />
                </div>
                <p className="text-[10px] text-slate-500 mt-1">Direct and group chats</p>
              </button>

              <button
                type="button"
                onClick={() => handleTogglePref('messageReactions')}
                className={`p-3 rounded-xl border text-left transition-colors ${prefs.messageReactions ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20' : 'border-slate-200 dark:border-slate-800'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Reactions</span>
                  <Check className={`w-3.5 h-3.5 ${prefs.messageReactions ? 'text-[#1877F2]' : 'text-transparent'}`} />
                </div>
                <p className="text-[10px] text-slate-500 mt-1">Emoji reactions on messages</p>
              </button>

              <button
                type="button"
                onClick={() => handleTogglePref('messageMentions')}
                className={`p-3 rounded-xl border text-left transition-colors ${prefs.messageMentions ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/20' : 'border-slate-200 dark:border-slate-800'}`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Group Mentions</span>
                  <Check className={`w-3.5 h-3.5 ${prefs.messageMentions ? 'text-[#1877F2]' : 'text-transparent'}`} />
                </div>
                <p className="text-[10px] text-slate-500 mt-1">When someone tags @you</p>
              </button>
            </div>

            <div className="pt-2">
              <label className="text-xs font-bold text-slate-900 dark:text-white mb-1.5 flex items-center gap-1.5">
                <Eye className="w-3.5 h-3.5 text-slate-500" />
                Message Preview Privacy in Notifications
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {[
                  { id: 'full', label: 'Full Preview', desc: 'Sender & message content' },
                  { id: 'sender_only', label: 'Sender Only', desc: 'Hide message content' },
                  { id: 'hidden', label: 'Hidden', desc: '"You have a new message"' },
                ].map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => handlePreviewPrivacy(mode.id as 'full' | 'sender_only' | 'hidden')}
                    className={`p-2.5 rounded-xl border text-left transition-colors ${prefs.messagePreview === mode.id ? 'border-[#1877F2] bg-blue-50/40 dark:bg-blue-950/20' : 'border-slate-200 dark:border-slate-800'}`}
                  >
                    <p className="text-xs font-bold text-slate-900 dark:text-white">{mode.label}</p>
                    <p className="text-[10px] text-slate-500">{mode.desc}</p>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Section 3: Social Activity & Campus Alerts */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-500 flex items-center justify-center">
                <School className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Social Activity &amp; Campus Updates</h3>
                <p className="text-[11px] text-slate-500">Likes, comments, followers, faculty updates, and Campus AI alerts.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              {[
                { key: 'likes', label: 'Likes & Reactions', desc: 'When someone likes your posts or comments' },
                { key: 'comments', label: 'Comments & Discussions', desc: 'When someone comments on your post' },
                { key: 'replies', label: 'Comment Replies', desc: 'When someone replies directly to your comment' },
                { key: 'shares', label: 'Shares & Reposts', desc: 'When a peer shares your post with the campus' },
                { key: 'followers', label: 'New Followers', desc: 'When another student starts following you' },
                { key: 'followRequests', label: 'Follow Requests', desc: 'Private profile connection requests' },
                { key: 'mentions', label: 'Mentions & Tags', desc: 'When tagged in a post or story' },
                { key: 'campusAnnouncements', label: 'Campus Announcements', desc: 'University and faculty public notices' },
                { key: 'academicAnnouncements', label: 'Academic Hub Notices', desc: 'New study notes, timetables & past questions' },
                { key: 'campusEvents', label: 'Events & Notices', desc: 'Upcoming campus conferences, rallies & fairs' },
                { key: 'aiAlerts', label: 'FACEPOI Campus AI Alerts', desc: 'Completed AI research, notes & study plans' },
              ].map((item) => {
                const isEnabled = prefs[item.key as keyof NotificationPreferences];
                return (
                  <div
                    key={item.key}
                    onClick={() => handleTogglePref(item.key as keyof NotificationPreferences)}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 cursor-pointer hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="pr-2">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{item.label}</p>
                      <p className="text-[10px] text-slate-500">{item.desc}</p>
                    </div>
                    <button
                      type="button"
                      className={`w-9 h-5 rounded-full p-0.5 transition-colors shrink-0 ${isEnabled ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
                    >
                      <div className={`w-4 h-4 rounded-full bg-white transition-transform ${isEnabled ? 'translate-x-4' : 'translate-x-0'}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 4: Quiet Hours */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-indigo-500/10 text-indigo-500 flex items-center justify-center">
                  <Moon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">Quiet Hours</h3>
                  <p className="text-[11px] text-slate-500">Mute sound and vibration during study or sleeping hours.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleTogglePref('quietHoursEnabled')}
                className={`w-11 h-6 rounded-full p-1 transition-colors ${prefs.quietHoursEnabled ? 'bg-[#1877F2]' : 'bg-slate-300 dark:bg-slate-700'}`}
              >
                <div className={`w-4 h-4 rounded-full bg-white transition-transform ${prefs.quietHoursEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>

            {prefs.quietHoursEnabled && (
              <div className="grid grid-cols-2 gap-4 p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800">
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={prefs.quietHoursStart || '22:00'}
                    onChange={(e) => handleQuietHoursChange(e.target.value, prefs.quietHoursEnd || '07:00')}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                    <Clock className="w-3 h-3 text-slate-400" />
                    End Time
                  </label>
                  <input
                    type="time"
                    value={prefs.quietHoursEnd || '07:00'}
                    onChange={(e) => handleQuietHoursChange(prefs.quietHoursStart || '22:00', e.target.value)}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Section 5: Account Security Alerts */}
          <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800/60 flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  Critical Security Alerts &amp; Sign-In Warnings
                </h4>
                <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-200/80 dark:bg-amber-900/60 text-amber-900 dark:text-amber-200 font-bold flex items-center gap-1">
                  <Lock className="w-2.5 h-2.5" />
                  Always Active
                </span>
              </div>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                To guarantee account security, alerts for unusual sign-ins, new devices, and password changes cannot be disabled by ordinary social switches.
              </p>
            </div>
          </div>

          {/* Section 6: Registered Devices */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-500/10 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Registered Push Devices</h3>
                <p className="text-[11px] text-slate-500">Devices authorized to receive background and closed-app notifications.</p>
              </div>
            </div>

            {deviceTokens.length === 0 ? (
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-900 text-center text-xs text-slate-500">
                No external devices registered yet. Click &quot;Enable Push&quot; above to register this browser or Android device.
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                {deviceTokens.map((d) => (
                  <div
                    key={d.token}
                    className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <div>
                      <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                        <span>{d.deviceName || `${d.platform.toUpperCase()} Client`}</span>
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold">
                          Active
                        </span>
                      </div>
                      <p className="text-[10px] text-slate-500 truncate max-w-sm mt-0.5">
                        Registered: {new Date(d.registeredAt).toLocaleDateString()} · Token: {d.token.slice(0, 16)}…
                      </p>
                    </div>
                    {onRemoveDeviceToken && (
                      <button
                        type="button"
                        onClick={() => onRemoveDeviceToken(d.token)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                        title="Remove device"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 7: Muted Users & Conversations */}
          <div className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-500/10 text-slate-600 dark:text-slate-300 flex items-center justify-center">
                <VolumeX className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Muted Conversations &amp; Peers</h3>
                <p className="text-[11px] text-slate-500">
                  Mute noisy group chats from Messages or unmute accounts here anytime.
                </p>
              </div>
            </div>

            {(prefs.mutedThreadIds?.length || 0) === 0 && (prefs.mutedUserIds?.length || 0) === 0 ? (
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900 text-xs text-slate-500 text-center">
                No muted conversations or users right now.
              </div>
            ) : (
              <div className="space-y-2">
                {(prefs.mutedThreadIds || []).map((threadId) => (
                  <div
                    key={threadId}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      Muted conversation: <code className="text-[11px]">{threadId}</code>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = (prefs.mutedThreadIds || []).filter((id) => id !== threadId);
                        const updated = { ...prefs, mutedThreadIds: next };
                        setPrefs(updated);
                        if (onUpdateNotificationPreferences) await onUpdateNotificationPreferences({ mutedThreadIds: next });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-[#1877F2]"
                    >
                      Unmute
                    </button>
                  </div>
                ))}
                {(prefs.mutedUserIds || []).map((uid) => (
                  <div
                    key={uid}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-slate-100 dark:border-slate-800 text-xs"
                  >
                    <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                      Muted user: <code className="text-[11px]">{uid}</code>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const next = (prefs.mutedUserIds || []).filter((id) => id !== uid);
                        const updated = { ...prefs, mutedUserIds: next };
                        setPrefs(updated);
                        if (onUpdateNotificationPreferences) await onUpdateNotificationPreferences({ mutedUserIds: next });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-[11px] font-semibold text-[#1877F2]"
                    >
                      Unmute
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Profile & Cover Photo Cropper + Camera Modal */}
      {cropMode && (
        <ImageCropperModal
          open={Boolean(cropMode)}
          mode={cropMode}
          ownerId={profile.ownerId}
          onClose={() => setCropMode(null)}
          onUploaded={async (uploadedUrl) => {
            if (cropMode === 'avatar') {
              setAvatarUrl(uploadedUrl);
              await onUpdateProfile({
                fullName: fullName.trim() || profile.fullName,
                avatarDataUrl: uploadedUrl,
                avatarUrl: uploadedUrl,
              });
            } else {
              setCoverUrl(uploadedUrl);
              await onUpdateProfile({
                fullName: fullName.trim() || profile.fullName,
                coverDataUrl: uploadedUrl,
                coverUrl: uploadedUrl,
              });
            }
            setCropMode(null);
            setProfileSuccessMsg(true);
            setTimeout(() => setProfileSuccessMsg(false), 3000);
          }}
        />
      )}

      <ImageLightbox
        src={lightbox?.src || null}
        alt={lightbox?.alt}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
