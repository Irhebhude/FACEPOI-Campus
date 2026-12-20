import { useMemo, useState, type FormEvent } from 'react';
import {
  Calendar,
  ExternalLink,
  MapPin,
  Plus,
  Trash2,
  Users,
} from 'lucide-react';
import type { CampusEventItem, UniversityRecord } from '../lib/types';

interface EventsViewProps {
  activeUniversity: UniversityRecord;
  events: CampusEventItem[];
  authUid: string | null;
  isAdmin: boolean;
  onOpenVerify: () => void;
  onCreateEvent: (
    payload: Omit<CampusEventItem, 'id' | 'authorId' | 'attendeeIds' | 'createdAt'>
  ) => Promise<void>;
  onToggleRsvp: (item: CampusEventItem) => Promise<void>;
  onDeleteEvent: (id: string) => Promise<void>;
}

const KINDS: { id: 'all' | CampusEventItem['kind']; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'event', label: 'Events' },
  { id: 'news', label: 'News' },
  { id: 'scholarship', label: 'Scholarships' },
  { id: 'internship', label: 'Internships' },
  { id: 'job', label: 'Jobs' },
  { id: 'lost_found', label: 'Lost & Found' },
];

export function EventsView({
  activeUniversity,
  events,
  authUid,
  isAdmin,
  onOpenVerify,
  onCreateEvent,
  onToggleRsvp,
  onDeleteEvent,
}: EventsViewProps) {
  const [kindFilter, setKindFilter] = useState<'all' | CampusEventItem['kind']>('all');
  const [showForm, setShowForm] = useState(false);

  const [kind, setKind] = useState<CampusEventItem['kind']>('event');
  const [title, setTitle] = useState('');
  const [summary, setSummary] = useState('');
  const [organizer, setOrganizer] = useState('');
  const [dateLabel, setDateLabel] = useState('');
  const [venue, setVenue] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [deadlineLabel, setDeadlineLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const filtered = useMemo(
    () =>
      events
        .filter((e) => e.universityId === activeUniversity.id)
        .filter((e) => (kindFilter === 'all' ? true : e.kind === kindFilter)),
    [events, activeUniversity.id, kindFilter]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (title.trim().length < 3 || summary.trim().length < 5) {
      setError('Enter a clear title and summary.');
      return;
    }
    setSaving(true);
    try {
      await onCreateEvent({
        universityId: activeUniversity.id,
        kind,
        title: title.trim(),
        summary: summary.trim(),
        organizer: organizer.trim() || `${activeUniversity.shortName} Student Entry`,
        dateLabel: dateLabel.trim() || 'Date TBD',
        venue: venue.trim() || activeUniversity.city,
        externalUrl: externalUrl.trim() || undefined,
        deadlineLabel: deadlineLabel.trim() || undefined,
        isOfficialAnnouncement: isAdmin && kind === 'news',
      });
      setTitle('');
      setSummary('');
      setOrganizer('');
      setDateLabel('');
      setVenue('');
      setExternalUrl('');
      setDeadlineLabel('');
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Events, News &amp; Opportunities · {activeUniversity.shortName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Student entries and verified advisories. Always confirm scholarship deadlines on the official sponsor portal.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (authUid ? setShowForm((v) => !v) : onOpenVerify())}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          Add Entry
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={kind}
              onChange={(e) => setKind(e.target.value as CampusEventItem['kind'])}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              {KINDS.filter((k) => k.id !== 'all').map((k) => (
                <option key={k.id} value={k.id}>{k.label}</option>
              ))}
            </select>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title"
              className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <textarea
            required
            rows={2}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            placeholder="Clear factual details…"
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              value={organizer}
              onChange={(e) => setOrganizer(e.target.value)}
              placeholder="Organizer / source"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={dateLabel}
              onChange={(e) => setDateLabel(e.target.value)}
              placeholder="Date & time"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Venue or portal"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="url"
              value={externalUrl}
              onChange={(e) => setExternalUrl(e.target.value)}
              placeholder="Official source URL (optional)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              value={deadlineLabel}
              onChange={(e) => setDeadlineLabel(e.target.value)}
              placeholder="Deadline note (optional)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setShowForm(false)} className="px-3 py-2 text-xs text-slate-500">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
              {saving ? 'Publishing…' : 'Publish'}
            </button>
          </div>
        </form>
      )}

      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            onClick={() => setKindFilter(k.id)}
            className={`shrink-0 px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
              kindFilter === k.id
                ? 'bg-[#07152E] dark:bg-[#2563EB] text-white'
                : 'bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            {k.label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2">
          <Calendar className="w-7 h-7 text-[#2563EB] mx-auto" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No live events or notices in this category yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Fake sample events have been removed. Share a verified campus seminar, scholarship link, or lost-and-found notice.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((ev) => {
            const attending = Boolean(authUid && ev.attendeeIds.includes(authUid));
            return (
              <article
                key={ev.id}
                className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wider text-[#2563EB]">
                      {ev.kind.replace('_', ' ')}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {ev.isOfficialAnnouncement ? 'Platform Advisory' : 'Student Entry'}
                    </span>
                  </div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white">{ev.title}</h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{ev.summary}</p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-slate-500 pt-1">
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />
                      {ev.dateLabel}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />
                      {ev.venue}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400">By {ev.organizer}</p>
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800 gap-2">
                  <button
                    type="button"
                    onClick={() => (authUid ? onToggleRsvp(ev) : onOpenVerify())}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      attending
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                    }`}
                  >
                    <Users className="w-3.5 h-3.5" />
                    {attending ? 'Going' : 'RSVP'} ({ev.attendeeIds.length})
                  </button>
                  <div className="flex items-center gap-1.5">
                    {ev.externalUrl && (
                      <a
                        href={ev.externalUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Source
                      </a>
                    )}
                    {authUid && (ev.authorId === authUid || isAdmin) && (
                      <button
                        type="button"
                        onClick={() => onDeleteEvent(ev.id)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                        title="Delete entry"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
