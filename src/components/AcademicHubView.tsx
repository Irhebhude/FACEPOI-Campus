import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  BadgeCheck,
  BookOpen,
  Download,
  ExternalLink,
  Flag,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { AcademicResource, UniversityRecord } from '../lib/types';
import { computeSha256, formatRelativeTime } from '../lib/mediaUtils';

interface AcademicHubViewProps {
  activeUniversity: UniversityRecord;
  resources: AcademicResource[];
  authUid: string | null;
  isAdmin: boolean;
  onOpenVerify: () => void;
  onCreateResource: (
    payload: Omit<AcademicResource, 'id' | 'contributorId' | 'contributorName' | 'verified' | 'downloads' | 'createdAt'>
  ) => Promise<void>;
  onIncrementDownload: (res: AcademicResource) => Promise<void>;
  onDeleteResource: (id: string) => Promise<void>;
  onReportResource: (res: AcademicResource, reason: string) => Promise<void>;
}

const LEVELS = ['All Levels', '100L', '200L', '300L', '400L', '500L', '600L', 'Postgraduate'];

export function AcademicHubView({
  activeUniversity,
  resources,
  authUid,
  isAdmin,
  onOpenVerify,
  onCreateResource,
  onIncrementDownload,
  onDeleteResource,
  onReportResource,
}: AcademicHubViewProps) {
  const [search, setSearch] = useState('');
  const [facultyFilter, setFacultyFilter] = useState('All Faculties');
  const [levelFilter, setLevelFilter] = useState('All Levels');
  const [showForm, setShowForm] = useState(false);

  const facultyOptions = useMemo(() => {
    if (activeUniversity.facultyDepartments?.length) {
      return activeUniversity.facultyDepartments.map((f) => f.name);
    }
    return activeUniversity.faculties;
  }, [activeUniversity]);

  const [faculty, setFaculty] = useState(facultyOptions[0] || '');
  const [department, setDepartment] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [resourceType, setResourceType] = useState<AcademicResource['resourceType']>('lecture_note');
  const [level, setLevel] = useState('200L');
  const [resourceUrl, setResourceUrl] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [fileSizeBytes, setFileSizeBytes] = useState<number | undefined>();
  const [fileChecksum, setFileChecksum] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const effectiveFaculty = facultyOptions.includes(faculty) ? faculty : facultyOptions[0] || '';
  const deptOptions = useMemo(() => {
    const match = activeUniversity.facultyDepartments?.find((f) => f.name === effectiveFaculty);
    return match?.departments?.length ? match.departments : [effectiveFaculty || 'General Studies'];
  }, [activeUniversity, effectiveFaculty]);
  const effectiveDept = deptOptions.includes(department) ? department : deptOptions[0] || '';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return resources
      .filter((r) => r.universityId === activeUniversity.id)
      .filter((r) => (facultyFilter === 'All Faculties' ? true : r.faculty === facultyFilter))
      .filter((r) => (levelFilter === 'All Levels' ? true : r.level === levelFilter))
      .filter(
        (r) =>
          !q ||
          r.title.toLowerCase().includes(q) ||
          r.courseCode.toLowerCase().includes(q) ||
          r.department.toLowerCase().includes(q)
      );
  }, [resources, activeUniversity.id, facultyFilter, levelFilter, search]);

  const handleFileMeta = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const checksum = await computeSha256(buffer);
    setFileName(file.name);
    setFileSizeBytes(file.size);
    setFileChecksum(checksum);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!authUid) {
      onOpenVerify();
      return;
    }
    if (!courseCode.trim() || title.trim().length < 3) {
      setFormError('Enter a valid course code and resource title.');
      return;
    }
    setSaving(true);
    try {
      await onCreateResource({
        universityId: activeUniversity.id,
        faculty: effectiveFaculty,
        department: effectiveDept,
        courseCode: courseCode.trim().toUpperCase(),
        title: title.trim(),
        description: description.trim() || undefined,
        resourceType,
        level,
        resourceUrl: resourceUrl.trim() || undefined,
        fileName,
        fileSizeBytes,
        fileChecksum,
      });
      setCourseCode('');
      setTitle('');
      setDescription('');
      setResourceUrl('');
      setFileName(undefined);
      setFileSizeBytes(undefined);
      setFileChecksum(undefined);
      setShowForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save academic resource.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-slate-900 dark:text-white">
            Academic Hub · {activeUniversity.shortName}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Lecture notes, past questions, study guides &amp; timetables indexed by verified faculties and departments.
          </p>
        </div>
        <button
          type="button"
          onClick={() => (authUid ? setShowForm((v) => !v) : onOpenVerify())}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold"
        >
          <Plus className="w-4 h-4" />
          Share Material
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <select
              value={effectiveFaculty}
              onChange={(e) => {
                setFaculty(e.target.value);
                setDepartment('');
              }}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              {facultyOptions.map((f) => (
                <option key={f} value={f}>{f}</option>
              ))}
            </select>
            <select
              value={effectiveDept}
              onChange={(e) => setDepartment(e.target.value)}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              {deptOptions.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              {LEVELS.filter((l) => l !== 'All Levels').map((lv) => (
                <option key={lv} value={lv}>{lv}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              value={courseCode}
              onChange={(e) => setCourseCode(e.target.value)}
              placeholder="Course Code (e.g. MTH 201)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Title of note or past question"
              className="sm:col-span-2 min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Brief syllabus topics or summary (optional)"
            className="w-full p-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select
              value={resourceType}
              onChange={(e) => setResourceType(e.target.value as AcademicResource['resourceType'])}
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            >
              <option value="lecture_note">Lecture Note</option>
              <option value="past_question">Past Question</option>
              <option value="study_guide">Study Guide</option>
              <option value="timetable">Timetable</option>
              <option value="exam_notice">Exam Notice</option>
            </select>
            <input
              type="url"
              value={resourceUrl}
              onChange={(e) => setResourceUrl(e.target.value)}
              placeholder="External link (https://… PDF or document URL)"
              className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="cursor-pointer text-xs text-slate-600 dark:text-slate-300 underline">
              {fileName ? `Checksum computed: ${fileName}` : 'Attach local file metadata (SHA-256 integrity hash)'}
              <input type="file" className="hidden" onChange={handleFileMeta} />
            </label>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="px-3 py-2 text-xs text-slate-500">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold">
                {saving ? 'Saving…' : 'Publish Resource'}
              </button>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Large document binary uploads are currently limited to external links. Metadata and SHA-256 integrity checksums are stored securely in your university hub.
          </p>
          {formError && <p className="text-xs text-red-600">{formError}</p>}
        </form>
      )}

      <div className="flex flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search course code, title, or department…"
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-xs text-slate-900 dark:text-white"
          />
        </div>
        <select
          value={facultyFilter}
          onChange={(e) => setFacultyFilter(e.target.value)}
          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-xs text-slate-900 dark:text-white"
        >
          <option value="All Faculties">All Faculties</option>
          {facultyOptions.map((f) => (
            <option key={f} value={f}>{f}</option>
          ))}
        </select>
        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value)}
          className="min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F1D33] text-xs text-slate-900 dark:text-white"
        >
          {LEVELS.map((lv) => (
            <option key={lv} value={lv}>{lv}</option>
          ))}
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white dark:bg-[#0F1D33] border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-8 text-center space-y-2">
          <BookOpen className="w-7 h-7 text-[#2563EB] mx-auto" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            No academic materials uploaded for this filter yet
          </h3>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Contribute the first verified lecture note, past question, or syllabus link for {activeUniversity.shortName}.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((res) => (
            <div
              key={res.id}
              className="bg-white dark:bg-[#0F1D33] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex flex-col justify-between gap-3"
            >
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#2563EB] dark:text-[#60A5FA]">{res.courseCode} · {res.level}</span>
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 capitalize">
                    {res.resourceType.replace('_', ' ')}
                  </span>
                </div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>{res.title}</span>
                  {res.verified && <BadgeCheck className="w-4 h-4 text-[#2563EB] shrink-0" />}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {res.faculty} · {res.department}
                </p>
                {res.description && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">{res.description}</p>
                )}
                {res.fileChecksum && (
                  <p className="text-[10px] font-mono text-slate-400 truncate">
                    SHA-256: {res.fileChecksum}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
                <span>By {res.contributorName} · {formatRelativeTime(res.createdAt)}</span>
                <div className="flex items-center gap-1">
                  {res.resourceUrl ? (
                    <a
                      href={res.resourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() => onIncrementDownload(res)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open ({res.downloads})
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onIncrementDownload(res)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-medium"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {res.downloads}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onReportResource(res, 'Copyright or accuracy review requested')}
                    title="Report copyright issue"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                  {authUid && (res.contributorId === authUid || isAdmin) && (
                    <button
                      type="button"
                      onClick={() => onDeleteResource(res.id)}
                      title="Delete resource"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
