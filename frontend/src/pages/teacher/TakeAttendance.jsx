import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, Lock, PartyPopper, Search, Send, UserCheck, UserX, History } from 'lucide-react';
import { teacherApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useSystem } from '../../context/SystemContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '../../components/ui/index.jsx';
import { SimulationNotice } from '../../components/ModeBadge.jsx';
import { getErrorCode, getErrorMessage } from '../../lib/errors.js';
import { classLabel, cx, plural } from '../../lib/format.js';
import { formatDate, formatDateTime, formatLongDate } from '../../lib/dates.js';

const REASONS = {
  ALREADY_SUBMITTED: 'Attendance for this class has already been submitted.',
  HOLIDAY: 'This day is a school holiday, so attendance cannot be recorded.',
  CLASS_INACTIVE: 'This class is inactive.',
  FUTURE_DATE: 'Attendance cannot be recorded for a future date.',
  PAST_DATE: 'Past dates are locked for teachers. Ask the administrator to correct a past day.',
  NO_STUDENTS: 'This class has no active students yet.',
};

function StudentRow({ s, status, onToggle, readOnly }) {
  const absent = status === 'ABSENT';
  return (
    <li className={cx('flex items-center gap-3 px-4 py-3 transition', absent ? 'bg-rose-50/60' : '')} data-testid="student-row" data-student={s.student_id} data-status={status}>
      <span className="w-8 shrink-0 text-right text-sm font-semibold tabular-nums text-slate-500">{s.roll_number}</span>
      <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{s.name}</span>
      {readOnly
        ? <StatusBadge status={status} />
        : (
          <button type="button" onClick={() => onToggle(s.student_id)} aria-pressed={absent} aria-label={`${s.name}: ${status}. Tap to change`}
            className={cx('min-w-[104px] rounded-full px-4 py-2 text-xs font-bold transition focus:outline-none focus-visible:ring-4', absent ? 'bg-rose-600 text-white focus-visible:ring-rose-200' : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 focus-visible:ring-emerald-200')}>
            {absent ? 'ABSENT' : 'PRESENT'}
          </button>
        )}
    </li>
  );
}

export default function TakeAttendance() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const date = params.get('date') || undefined; // only used to look at an earlier day (read-only for teachers)
  const toast = useToast();
  const { mode } = useSystem();
  const state = useAsync(() => teacherApi.classView(id, date), [id, date]);
  const [marks, setMarks] = useState({});
  const [search, setSearch] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);
  const view = state.data;

  // (re)initialise the marks from what the server says: default PRESENT, or the saved statuses
  useEffect(() => {
    if (!view) return;
    setMarks(Object.fromEntries(view.students.map((s) => [s.student_id, s.status])));
  }, [view]);

  const readOnly = !!view && !view.canSubmit;
  const absentList = useMemo(() => (view ? view.students.filter((s) => marks[s.student_id] === 'ABSENT') : []), [view, marks]);
  const absentCount = absentList.length;
  const total = view?.students.length ?? 0;
  const filtered = useMemo(() => (view ? view.students.filter((s) => `${s.name} ${s.roll_number}`.toLowerCase().includes(search.trim().toLowerCase())) : []), [view, search]);

  const toggle = (sid) => setMarks((m) => ({ ...m, [sid]: m[sid] === 'ABSENT' ? 'PRESENT' : 'ABSENT' }));
  const setAll = (status) => setMarks(Object.fromEntries(view.students.map((s) => [s.student_id, status])));

  async function submit() {
    setSaving(true);
    try {
      const attendance = view.students.map((s) => ({ studentId: s.student_id, status: marks[s.student_id] }));
      const r = await teacherApi.submit(id, view.date, attendance);
      setResult(r);
      toast.success(`Attendance submitted: ${r.present} present, ${r.absent} absent.`);
      setConfirm(false);
      await state.reload({ silent: true });
    } catch (e) {
      setConfirm(false);
      const code = getErrorCode(e);
      toast.error(getErrorMessage(e));
      if (['ALREADY_SUBMITTED', 'HOLIDAY', 'INCOMPLETE_ROSTER', 'STUDENT_NOT_IN_CLASS', 'PAST_DATE_LOCKED', 'FUTURE_DATE'].includes(code)) await state.reload({ silent: true });
    } finally { setSaving(false); }
  }

  const title = view ? `Class ${classLabel(view.class)}` : 'Attendance';
  return (
    <>
      <Link to="/teacher" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> Back to dashboard</Link>
      <PageHeader eyebrow="Attendance" title={title} subtitle={view ? formatLongDate(view.date) : ' '}
        actions={view && <Link to={`/teacher/classes/${id}/history`}><Button variant="secondary" icon={History}>History</Button></Link>} />
      <Async state={state} skeleton={<div className="space-y-3"><Skeleton className="h-16" />{[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14" />)}</div>}>
        {(v) => (
          <div className="space-y-4">
            {v.holiday && <Alert tone="info" title={`School holiday: ${v.holiday.holiday_name}`} data-testid="holiday-banner"><span className="inline-flex items-center gap-2"><PartyPopper size={16} />Attendance cannot be recorded on this day.</span></Alert>}
            {v.submitted && (
              <Alert tone="success" title="Attendance submitted" data-testid="submitted-banner">
                Recorded by {v.session?.submitted_by} on {formatDateTime(v.session?.submitted_at)}.
                {v.session?.status === 'OVERRIDDEN' && ' An administrator has corrected this day.'}
                {' '}It is locked; contact the administrator if something is wrong.
              </Alert>
            )}
            {!v.canSubmit && !v.submitted && !v.holiday && <Alert tone="warning" data-testid="cannot-submit">{REASONS[v.cannotSubmitReason] || 'Attendance cannot be submitted right now.'}</Alert>}
            {result && (
              <Alert tone="success" title="Submission summary" data-testid="submit-result">
                {result.present} present · {result.absent} absent. Absence alerts for parents: {result.notifications.queued} created, {result.notifications.sent} sent, {result.notifications.failed} failed
                {result.notifications.mode === 'SIMULATED' ? ' (SIMULATED - no real WhatsApp messages were sent).' : '.'}
                {result.notifications.failed > 0 && ' Failed alerts (for example a missing parent number) can be retried by the administrator.'}
              </Alert>
            )}

            {v.students.length === 0
              ? <Card><EmptyState title="No students in this class" message="Ask the administrator to add students first." /></Card>
              : (
                <Card>
                  <div className="flex flex-col gap-3 border-b border-slate-100 p-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex flex-wrap items-center gap-2" data-testid="counters">
                      <Badge tone="slate">{plural(total, 'student')}</Badge>
                      {(!readOnly || v.submitted) && <>
                        <Badge tone="green" data-testid="present-count"><UserCheck size={12} /> {total - absentCount} present</Badge>
                        <Badge tone="red" data-testid="absent-count"><UserX size={12} /> {absentCount} absent</Badge></>}
                      {!readOnly && <span className="text-xs text-slate-500">Everyone starts as present. Tap a name to mark absent.</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative"><Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find student" aria-label="Find student" className="w-40 rounded-xl border border-slate-200 py-2 pl-8 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" /></div>
                      {!readOnly && <><Button variant="secondary" size="sm" onClick={() => setAll('PRESENT')}>All present</Button><Button variant="secondary" size="sm" onClick={() => setAll('ABSENT')}>All absent</Button></>}
                    </div>
                  </div>
                  <ul className="divide-y divide-slate-100" aria-label="Students">
                    {filtered.map((s) => <StudentRow key={s.student_id} s={s} status={readOnly && !v.submitted ? 'PENDING' : (marks[s.student_id] ?? s.status)} onToggle={toggle} readOnly={readOnly} />)}
                    {filtered.length === 0 && <li className="p-6 text-center text-sm text-slate-500">No student matches "{search}".</li>}
                  </ul>
                  {!readOnly && (
                    <div className="sticky bottom-0 flex flex-col gap-3 rounded-b-2xl border-t border-slate-100 bg-white/95 p-4 backdrop-blur sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-sm text-slate-600"><strong className="text-slate-900">{absentCount}</strong> absent of {total}. {absentCount > 0 && (mode === 'simulated' ? 'Parents will get a SIMULATED alert.' : 'Parents will be notified on WhatsApp.')}</p>
                      <Button icon={Send} onClick={() => setConfirm(true)} data-testid="submit-attendance">Submit attendance</Button>
                    </div>
                  )}
                  {readOnly && v.submitted && <div className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-xs text-slate-500"><Lock size={12} /> Read only</div>}
                </Card>
              )}
          </div>
        )}
      </Async>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={submit} loading={saving} title="Submit attendance?" confirmLabel="Yes, submit">
        <p className="text-sm text-slate-600">You are about to submit attendance for <strong>{view && classLabel(view.class)}</strong> on <strong>{view && formatDate(view.date)}</strong>. It cannot be changed afterwards except by an administrator.</p>
        <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">
          <p><strong>{total - absentCount}</strong> present · <strong>{absentCount}</strong> absent</p>
          {absentCount > 0 && <ul className="mt-2 list-inside list-disc text-rose-700" data-testid="absent-list">{absentList.map((s) => <li key={s.student_id}>{s.name}</li>)}</ul>}
        </div>
        {absentCount > 0 && <p className="mt-3 text-xs text-slate-500">{mode === 'simulated' ? 'WhatsApp is in SIMULATION mode: alerts are recorded but nothing is sent to parents.' : 'A WhatsApp message will be sent to each absent student\'s parent.'}</p>}
      </ConfirmDialog>
    </>
  );
}
