import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Calendar,
  MapPin,
  ShoppingBag,
  Sparkles,
} from 'lucide-react';
import type {
  AcademicResource,
  CampusEventItem,
  MarketplaceListing,
  NavSection,
  StudentProfile,
  UniversityRecord,
} from '../lib/types';
import { PRIMARY_ADMIN_EMAIL } from '../lib/firebase';
import { MEDIA_ASSETS } from '../data/seedData';
import { SafeImage } from './SafeImage';

interface RightRailProps {
  activeUniversity: UniversityRecord;
  universities: UniversityRecord[];
  onSelectUniversity: (id: string) => void;
  events: CampusEventItem[];
  listings: MarketplaceListing[];
  resources: AcademicResource[];
  lowBandwidth: boolean;
  profile: StudentProfile | null;
  onOpenVerify: () => void;
  onNavigate: (section: NavSection) => void;
}

function formatNgn(amount: number): string {
  return `₦${Number(amount || 0).toLocaleString('en-NG')}`;
}

export function RightRail({
  activeUniversity,
  universities,
  onSelectUniversity,
  events,
  listings,
  resources,
  lowBandwidth,
  profile,
  onOpenVerify,
  onNavigate,
}: RightRailProps) {
  const campusEvents = events
    .filter((e) => e.universityId === activeUniversity.id)
    .slice(0, 3);
  const displayEvents = campusEvents.length > 0 ? campusEvents : events.slice(0, 3);

  const campusListings = listings
    .filter((l) => l.universityId === activeUniversity.id && l.status === 'active')
    .slice(0, 3);
  const displayListings =
    campusListings.length > 0
      ? campusListings
      : listings.filter((l) => l.status === 'active').slice(0, 3);

  const campusResources = resources.filter((r) => r.universityId === activeUniversity.id);
  const displayResources = (campusResources.length > 0 ? campusResources : resources).slice(0, 2);

  return (
    <aside className="hidden xl:flex flex-col w-[300px] shrink-0 sticky top-14 h-[calc(100vh-3.5rem)] overflow-y-auto no-scrollbar py-4 pr-3 space-y-4">
      {/* Active Campus Card */}
      <section className="fb-card rounded-2xl overflow-hidden">
        <div className="relative h-24 gradient-campus-hero">
          {!lowBandwidth && (
            <img
              src={MEDIA_ASSETS.heroCampus}
              alt={activeUniversity.name}
              className="w-full h-full object-cover opacity-45 mix-blend-luminosity"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#07152E] via-[#07152E]/50 to-transparent" />
          <div className="absolute bottom-2.5 inset-x-3 text-white">
            <p className="text-[11px] font-medium text-sky-300 flex items-center gap-1">
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate">
                {activeUniversity.city}, {activeUniversity.country}
              </span>
            </p>
            <h2 className="text-sm font-bold leading-snug truncate">{activeUniversity.name}</h2>
          </div>
        </div>
        <div className="p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
            <select
              aria-label="Switch active campus"
              value={activeUniversity.id}
              onChange={(e) => onSelectUniversity(e.target.value)}
              className="flex-1 min-w-0 h-8 px-2 rounded-lg bg-[#F0F2F5] dark:bg-[#1C2638] text-xs font-medium text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#1877F2]/40"
            >
              {universities.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.shortName} · {u.country}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={onOpenVerify}
              className="h-8 px-2.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <BadgeCheck className="w-3.5 h-3.5" />
              <span>{profile?.verificationStatus === 'verified' ? 'Verified' : 'Verify'}</span>
            </button>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            {activeUniversity.faculties.length} faculties · {activeUniversity.partnershipStatus.replace('_', ' ')}
          </p>
        </div>
      </section>

      {/* FACEPOI Campus AI Quick Launch */}
      <section className="fb-card rounded-2xl p-3.5 space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl gradient-ai-accent text-white flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[13px] font-bold text-slate-900 dark:text-white leading-tight">
              FACEPOI Campus AI
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              Study notes, past questions &amp; planning
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('ai')}
          className="w-full h-9 px-3 rounded-xl bg-[#F0F2F5] dark:bg-[#1C2638] hover:bg-slate-200/80 dark:hover:bg-[#253249] text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center justify-between transition-colors"
        >
          <span>Ask FACEPOI Campus AI…</span>
          <ArrowRight className="w-3.5 h-3.5 text-[#1877F2]" />
        </button>
      </section>

      {/* Upcoming Events & News (Live Firestore Only) */}
      <section className="space-y-2 pt-1">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5" />
            <span>Events &amp; Notices</span>
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('events')}
            className="text-xs font-medium text-[#1877F2] hover:underline"
          >
            See all
          </button>
        </div>

        {displayEvents.length === 0 ? (
          <div className="fb-card rounded-xl p-3 text-xs text-slate-500 dark:text-slate-400">
            No live events posted yet for {activeUniversity.shortName}.
          </div>
        ) : (
          <div className="space-y-1.5">
            {displayEvents.map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => onNavigate('events')}
                className="w-full text-left p-2.5 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors flex items-start gap-2.5"
              >
                <div className="w-9 h-9 rounded-lg bg-[#1877F2]/10 text-[#1877F2] flex items-center justify-center shrink-0">
                  <Calendar className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate leading-snug">
                    {ev.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                    {ev.dateLabel} · {ev.venue}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <hr className="border-slate-200 dark:border-slate-800/80" />

      {/* Marketplace Highlights (Live Firestore Only) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Marketplace Picks</span>
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('marketplace')}
            className="text-xs font-medium text-[#1877F2] hover:underline"
          >
            Browse
          </button>
        </div>

        {displayListings.length === 0 ? (
          <div className="fb-card rounded-xl p-3 text-xs text-slate-500 dark:text-slate-400">
            No active listings yet. Student sellers post directly here.
          </div>
        ) : (
          <div className="space-y-1.5">
            {displayListings.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate('marketplace')}
                className="w-full text-left p-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors flex items-center gap-2.5"
              >
                <div className="w-11 h-11 rounded-lg overflow-hidden bg-slate-200 dark:bg-slate-800 shrink-0 flex items-center justify-center">
                  {item.imageDataUrl && !lowBandwidth ? (
                    <SafeImage
                      src={item.imageDataUrl}
                      alt={item.title}
                      lowBandwidth={lowBandwidth}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ShoppingBag className="w-4 h-4 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                    {item.title}
                  </p>
                  <p className="text-xs font-semibold text-[#1877F2] tabular-nums">
                    {formatNgn(item.priceNgn)}
                    {item.priceUnit ? (
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        {' '}
                        {item.priceUnit}
                      </span>
                    ) : null}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>

      <hr className="border-slate-200 dark:border-slate-800/80" />

      {/* Study Hub Snapshot (Live Firestore Only) */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-[13px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5" />
            <span>Academic Hub</span>
          </h3>
          <button
            type="button"
            onClick={() => onNavigate('academics')}
            className="text-xs font-medium text-[#1877F2] hover:underline"
          >
            Open
          </button>
        </div>

        {displayResources.length === 0 ? (
          <div className="fb-card rounded-xl p-3 text-xs text-slate-500 dark:text-slate-400">
            No study notes or past questions uploaded yet.
          </div>
        ) : (
          <div className="space-y-1.5">
            {displayResources.map((res) => (
              <button
                key={res.id}
                type="button"
                onClick={() => onNavigate('academics')}
                className="w-full text-left px-2.5 py-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors"
              >
                <p className="text-[13px] font-semibold text-slate-900 dark:text-white truncate">
                  {res.courseCode} · {res.title}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                  {res.level} · {res.downloads} downloads
                </p>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Quiet Facebook-style Footer Links */}
      <footer className="px-1 pt-2 text-[11px] text-slate-500 dark:text-slate-400 space-y-1.5 leading-relaxed">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <button
            type="button"
            onClick={() => onNavigate('privacy')}
            className="hover:underline"
          >
            Privacy Policy
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => onNavigate('support')}
            className="hover:underline"
          >
            Support
          </button>
          <span>·</span>
          <a href={`mailto:${PRIMARY_ADMIN_EMAIL}`} className="hover:underline">
            Contact
          </a>
        </div>
        <p className="text-slate-400 dark:text-slate-500">
          FACEPOI Campus · © {new Date().getFullYear()}
        </p>
      </footer>
    </aside>
  );
}
