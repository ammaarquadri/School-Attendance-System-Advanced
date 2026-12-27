import { useEffect, useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, PartyPopper, Pencil, Save, X, History as HistoryIcon, ShieldCheck } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useToast } from '../../context/ToastContext.jsx';
import { useSystem } from '../../context/SystemContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Pagination, PageHeader, Skeleton, StatusBadge, Table, Tabs, Textarea } from '../../components/ui/index.jsx';
import { getErrorCode, getErrorMessage } from '../../lib/errors.js';
import { classLabel, cx, formatPhone, percent } from '../../lib/format.js';
import { addDays, formatDate, formatDateTime, formatLongDate, isValidIsoDate, todayInSchoolTz } from '../../lib/dates.js';
import { validateOverrideReason } from '../../lib/validators.js';

function AttendanceTab({ classId, date, setDate, today, classInactive }) {
  const toast = useToast();
  const { simulated } = useSystem();
  const state = useAsync(() => adminApi.classAttendance(classId, date), [classId, date]);
  const view = state.data;
  const [editing, setEditing] = useState(false);
  const [marks, setMarks] = useState({});
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState(null);

  // Before anyone has submitted, everybody starts as PRESENT. After a submission, students keep their recorded
  // status; a student with no record yet (joined later) stays PENDING until the admin marks them.
  const initialMarks = (v) => Object.fromEntries(v.students.map((s) => [s.student_id, v.submitted ? s.status : 'PRESENT']));
  useEffect(() => {
    if (!view) return;
    setMarks(initialMarks(view));
    setEditing(false); setReason(''); setReasonError('');
  }, [view]);
  useEffect(() => { setResult(null); }, [date]);

  const changes = useMemo(() => (view && view.submitted ? view.students.filter((s) => marks[s.student_id] !== s.status) : []), [view, marks]);
  const canEdit = !!view && !view.holiday && date <= today && !classInactive && view.students.length > 0;
  const firstSubmission = !!view && !view.submitted;
  const nothingToSave = !!view && view.submitted && changes.length === 0;

  const toggle = (sid) => setMarks((m) => ({ ...m, [sid]: m[sid] === 'PRESENT' ? 'ABSENT' : 'PRESENT' })); // PENDING -> PRESENT -> ABSENT -> PRESENT

  function askConfirm() {
    const err = validateOverrideReason(reason);
    setReasonError(err);
    if (!err) setConfirm(true);
  }
  async function save() {
    setSaving(true);
    try {
      const r = await adminApi.saveAttendance(classId, { date, reason: reason.trim(), attendance: view.students.filter((s) => marks[s.student_id] !== 'PENDING').map((s) => ({ studentId: s.student_id, status: marks[s.student_id] })) });
      setResult(r); setConfirm(false);
      toast.success(firstSubmission ? 'Attendance recorded.' : `Attendance corrected (${r.overridden} changed).`);
      await state.reload({ silent: true });
    } catch (e) {
      setConfirm(false); toast.error(getErrorMessage(e));
      if (['HOLIDAY', 'INCOMPLETE_ROSTER', 'CONCURRENT_SUBMISSION', 'STUDENT_INACTIVE', 'STUDENT_NOT_IN_CLASS'].includes(getErrorCode(e))) await state.reload({ silent: true });
    } finally { setSaving(false); }
  }

  return (
    <div className="space-y-4">
      <Card className="flex flex-wrap items-end gap-3 p-4">
        <div className="w-full sm:w-48"><Input label="Date" type="date" max={today} value={date} onChange={(e) => isValidIsoDate(e.target.value) && setDate(e.target.value)} /></div>
        <Button variant="ghost" onClick={() => setDate(addDays(date, -1))}>Previous day</Button>
        <Button variant="ghost" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}>Next day</Button>
        {date !== today && <Button variant="secondary" onClick={() => setDate(today)}>Today</Button>}
        <p className="ml-auto text-sm text-slate-500">{formatLongDate(date)}</p>
      </Card>

      <Async state={state} skeleton={<div className="space-y-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-14" />)}</div>}>
        {(v) => (
          <>
            {v.holiday && <Alert tone="info" title={`School holiday: ${v.holiday.holiday_name}`} data-testid="holiday-banner"><span className="inline-flex items-center gap-2"><PartyPopper size={16} />Attendance cannot be recorded on a holiday.</span></Alert>}
            {classInactive && <Alert tone="warning">This class is inactive. Reactivate it to record attendance.</Alert>}
            {v.submitted
              ? <Alert tone="success" title={v.session.status === 'OVERRIDDEN' ? 'Submitted and corrected' : 'Submitted'} data-testid="session-info">Submitted by {v.session.submitted_by} on {formatDateTime(v.session.submitted_at)}.{v.session.last_modified_by && ` Last corrected by ${v.session.last_modified_by}.`}</Alert>
              : !v.holiday && date <= today && <Alert tone="warning" data-testid="not-submitted">No attendance was recorded for this class on {formatDate(date)}. {canEdit && 'You can record it now as an administrator.'}</Alert>}
            {result && (
              <Alert tone="success" title="Saved" data-testid="save-result">
                {result.present} present · {result.absent} absent. {result.overridden} corrected, {result.created} added. Notifications: {result.notifications.created} created, {result.notifications.revived} re-queued, {result.notifications.cancelled} cancelled, {result.notifications.sent} sent, {result.notifications.failed} failed{result.notifications.mode === 'SIMULATED' ? ' (SIMULATED)' : ''}.
                {result.notifications.alreadySentCannotRecall > 0 && ` ${result.notifications.alreadySentCannotRecall} alert(s) had already been sent and cannot be recalled.`}
              </Alert>
            )}

            <Card>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <Badge tone="slate">{v.students.length} students</Badge>
                  {(v.submitted || editing) && <><Badge tone="green">{v.students.filter((s) => marks[s.student_id] === 'PRESENT').length} present</Badge><Badge tone="red">{v.students.filter((s) => marks[s.student_id] === 'ABSENT').length} absent</Badge></>}
                </div>
                {canEdit && !editing && <Button icon={Pencil} onClick={() => setEditing(true)} data-testid="start-edit">{firstSubmission ? 'Record attendance' : 'Correct attendance'}</Button>}
                {editing && <Button variant="ghost" icon={X} onClick={() => { setEditing(false); setReason(''); setReasonError(''); setMarks(initialMarks(v)); }}>Cancel</Button>}
              </div>
              {v.students.length === 0 ? <EmptyState title="No students on this day" /> : (
                <ul className="divide-y divide-slate-100" aria-label="Students">
                  {v.students.map((s) => {
                    const current = marks[s.student_id] ?? s.status;
                    const dirty = v.submitted && current !== s.status;
                    return (
                      <li key={s.student_id} className={cx('flex items-center gap-3 px-4 py-3', dirty && 'bg-indigo-50/60')} data-testid="admin-student-row" data-status={current}>
                        <span className="w-8 text-right text-sm font-semibold tabular-nums text-slate-500">{s.roll_number}</span>
                        <span className="min-w-0 flex-1 truncate font-medium text-slate-800">{s.name}{s.student_status === 'INACTIVE' && <Badge tone="slate" className="ml-2">Inactive</Badge>}</span>
                        {s.corrected && <Badge tone="indigo">Corrected</Badge>}
                        {editing
                          ? <button type="button" onClick={() => toggle(s.student_id)} aria-pressed={current === 'ABSENT'} aria-label={`${s.name}: ${current}. Tap to change`} className={cx('min-w-[104px] rounded-full px-4 py-2 text-xs font-bold transition', current === 'ABSENT' ? 'bg-rose-600 text-white' : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200')}>{current}</button>
                          : <StatusBadge status={s.status} />}
                      </li>);
                  })}
                </ul>
              )}
              {editing && (
                <div className="space-y-3 border-t border-slate-100 p-4">
                  <Textarea label="Reason for this change" required value={reason} onChange={(e) => { setReason(e.target.value); setReasonError(''); }} error={reasonError} hint="Recorded permanently in the audit trail." placeholder="e.g. Parent confirmed the child was present" data-testid="override-reason" />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm text-slate-600">{firstSubmission ? 'This will create the attendance record for the whole class.' : `${changes.length} ${changes.length === 1 ? 'change' : 'changes'} to save.`}</p>
                    <Button icon={Save} onClick={askConfirm} disabled={nothingToSave} data-testid="save-attendance">Save</Button>
                  </div>
                </div>
              )}
            </Card>

            {v.changes.length > 0 && (
              <Card>
                <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3"><ShieldCheck size={16} className="text-indigo-600" /><h3 className="font-bold text-slate-900">Change log for {formatDate(date)}</h3></div>
                <Table caption="Change log" rowKey={(r) => r.audit_id} rows={v.changes}
                  columns={[
                    { key: 'when', header: 'When', render: (r) => formatDateTime(r.changed_at) },
                    { key: 'student', header: 'Student', render: (r) => r.student_name },
                    { key: 'change', header: 'Change', render: (r) => <span className="inline-flex items-center gap-1">{r.old_status ? <StatusBadge status={r.old_status} /> : <Badge tone="slate">none</Badge>} → <StatusBadge status={r.new_status} /></span> },
                    { key: 'by', header: 'By', render: (r) => r.changed_by },
                    { key: 'reason', header: 'Reason', cellClass: 'whitespace-normal min-w-[200px]', render: (r) => r.reason },
                  ]} />
              </Card>
            )}
          </>
        )}
      </Async>

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={save} loading={saving} confirmLabel="Save changes" title={firstSubmission ? 'Record attendance?' : 'Save corrections?'}>
        <p className="text-sm text-slate-600">Date: <strong>{formatDate(date)}</strong>. {firstSubmission ? 'Attendance will be recorded for every student in the class.' : <>You are changing <strong>{changes.length}</strong> {changes.length === 1 ? 'student' : 'students'}:</>}</p>
        {!firstSubmission && <ul className="mt-2 list-inside list-disc text-sm text-slate-700">{changes.map((s) => <li key={s.student_id}>{s.name}: {s.status} → <strong>{marks[s.student_id]}</strong></li>)}</ul>}
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-600"><strong>Reason:</strong> {reason.trim()}</p>
        <p className="mt-3 text-xs text-slate-500">Parents' WhatsApp alerts follow the corrected status: a new absence creates an alert, and a not-yet-sent alert is cancelled when a student becomes present. {simulated ? 'Mode: SIMULATED - nothing is really sent.' : ''}</p>
      </ConfirmDialog>
    </div>
  );
}

function HistoryTab({ classId, onOpenDate }) {
  const [page, setPage] = useState(1);
  const state = useAsync(() => adminApi.classHistory(classId, { page, pageSize: 20 }), [classId, page]);
  return (
    <Card>
      <Async state={state}>
        {(d) => (<>
          <Table caption="Class history" rowKey={(r) => r.attendance_date} onRowClick={(r) => onOpenDate(r.attendance_date)}
            empty={<EmptyState icon={HistoryIcon} title="No attendance yet" message="Days appear here after attendance is submitted." />}
            columns={[
              { key: 'date', header: 'Date', render: (r) => <span className="font-semibold text-indigo-700">{formatDate(r.attendance_date)}</span> },
              { key: 'present', header: 'Present', render: (r) => r.present },
              { key: 'absent', header: 'Absent', render: (r) => r.absent },
              { key: 'rate', header: 'Rate', render: (r) => percent(r.present + r.absent ? Math.round((r.present * 1000) / (r.present + r.absent)) / 10 : null) },
              { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
              { key: 'by', header: 'Submitted by', render: (r) => r.submitted_by },
              { key: 'at', header: 'Submitted', render: (r) => formatDateTime(r.submitted_at) },
            ]} rows={d.history} />
          <Pagination pagination={d.pagination} onPage={setPage} />
        </>)}
      </Async>
    </Card>
  );
}

export default function ClassDetail() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const today = todayInSchoolTz();
  const dateParam = params.get('date');
  const date = isValidIsoDate(dateParam) && dateParam <= today ? dateParam : today;
  const [tab, setTab] = useState('attendance');
  const cls = useAsync(() => adminApi.classDetail(id), [id]);
  const setDate = (d) => setParams({ date: d }, { replace: true });
  const c = cls.data?.class;

  return (
    <>
      <Link to="/admin/classes" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> Classes</Link>
      <Async state={cls} skeleton={<Skeleton className="h-24" />}>
        {(d) => (
          <>
            <PageHeader eyebrow="Class" title={`Class ${classLabel(d.class)}`}
              subtitle={`${d.class.academic_year} · ${d.class.teacher_name ? `Teacher: ${d.class.teacher_name}` : 'No teacher assigned'}${d.class.room ? ` · Room ${d.class.room}` : ''}`}
              actions={<StatusBadge status={d.class.status} />} />
            <Tabs value={tab} onChange={setTab} tabs={[{ value: 'attendance', label: 'Attendance' }, { value: 'history', label: 'History' }, { value: 'students', label: `Students (${d.class.students.length})` }]} />
            {tab === 'attendance' && <AttendanceTab classId={id} date={date} setDate={setDate} today={today} classInactive={d.class.status !== 'ACTIVE'} />}
            {tab === 'history' && <HistoryTab classId={id} onOpenDate={(dt) => { setDate(dt); setTab('attendance'); }} />}
            {tab === 'students' && (
              <Card>
                <Table caption="Students" rowKey={(r) => r.student_id}
                  empty={<EmptyState title="No students yet" action={<Link to={`/admin/students?classId=${id}`}><Button>Add students</Button></Link>} />}
                  columns={[
                    { key: 'roll', header: 'Roll', render: (r) => r.roll_number },
                    { key: 'name', header: 'Name', render: (r) => <Link className="font-semibold text-indigo-700 hover:underline" to={`/admin/students/${r.student_id}`}>{r.name}</Link> },
                    { key: 'parent', header: 'Parent', render: (r) => r.parent_name || '-' },
                    { key: 'phone', header: 'WhatsApp', render: (r) => (r.parent_whatsapp_number ? formatPhone(r.parent_whatsapp_number) : <Badge tone="amber">Missing</Badge>) },
                    { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                  ]} rows={d.class.students} />
              </Card>
            )}
          </>
        )}
      </Async>
    </>
  );
}
