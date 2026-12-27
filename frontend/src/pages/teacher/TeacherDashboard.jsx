import { Link } from 'react-router-dom';
import { BookOpen, CheckCircle2, Clock, Users, PartyPopper, ArrowRight, UserCheck, UserX } from 'lucide-react';
import { teacherApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert, Async, Button, Card, EmptyState, PageHeader, PageSkeleton, StatCard, StatusBadge } from '../../components/ui/index.jsx';
import { formatDate, formatLongDate, formatDateTime, schoolNow, SCHOOL_TIMEZONE } from '../../lib/dates.js';
import { classLabel, percent } from '../../lib/format.js';

function greeting(name) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: SCHOOL_TIMEZONE, hour: 'numeric', hour12: false }).format(schoolNow())) % 24;
  const part = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return `${part}, ${name}`;
}

export function ClassCard({ c, today }) {
  const done = c.status === 'COMPLETED';
  return (
    <Card className="flex flex-col p-5" data-testid="class-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Class</p>
          <h3 className="text-2xl font-extrabold tracking-tight text-slate-900">{classLabel(c)}</h3>
          {c.room && <p className="text-xs text-slate-500">Room {c.room}</p>}
        </div>
        <StatusBadge status={c.status} />
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
        <div className="rounded-xl bg-slate-50 py-2"><dt className="text-[11px] text-slate-500">Students</dt><dd className="font-bold text-slate-800">{c.total}</dd></div>
        <div className="rounded-xl bg-emerald-50 py-2"><dt className="text-[11px] text-emerald-700">Present</dt><dd className="font-bold text-emerald-800">{done ? c.present : '-'}</dd></div>
        <div className="rounded-xl bg-rose-50 py-2"><dt className="text-[11px] text-rose-700">Absent</dt><dd className="font-bold text-rose-800">{done ? c.absent : '-'}</dd></div>
      </dl>
      {done && c.submitted_at && <p className="mt-3 text-xs text-slate-500">Submitted {formatDateTime(c.submitted_at)}{c.overridden ? ' · corrected by admin' : ''}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Link to={`/teacher/classes/${c.class_id}`} className="flex-1">
          <Button className="w-full" variant={done || c.status === 'HOLIDAY' ? 'secondary' : 'primary'} icon={done ? CheckCircle2 : ArrowRight}>
            {done ? 'View attendance' : c.status === 'HOLIDAY' ? 'View' : 'Take attendance'}
          </Button>
        </Link>
        <Link to={`/teacher/classes/${c.class_id}/history`}><Button variant="ghost">History</Button></Link>
      </div>
    </Card>
  );
}

export default function TeacherDashboard() {
  const { user } = useAuth();
  const state = useAsync(() => teacherApi.dashboard(), []);

  return (
    <>
      <PageHeader eyebrow="Teacher dashboard" title={greeting(state.data?.teacher?.name || user.fullName || user.username)} subtitle={state.data ? formatLongDate(state.data.date) : ' '} />
      <Async state={state} skeleton={<PageSkeleton rows={2} />}>
        {(d) => (
          <div className="space-y-6">
            {d.isHoliday && <Alert tone="info" title={`Today is a school holiday: ${d.holiday.holiday_name}`} data-testid="holiday-banner"><span className="inline-flex items-center gap-2"><PartyPopper size={16} />Attendance cannot be recorded today.</span></Alert>}
            {!d.isHoliday && d.stats.pending > 0 && <Alert tone="warning" data-testid="pending-banner">You have {d.stats.pending} {d.stats.pending === 1 ? 'class' : 'classes'} waiting for today's attendance.</Alert>}
            {!d.isHoliday && d.stats.assigned_classes > 0 && d.stats.pending === 0 && <Alert tone="success">All your classes are done for today. Thank you!</Alert>}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="My classes" value={d.stats.assigned_classes} icon={BookOpen} />
              <StatCard label="Pending today" value={d.stats.pending} icon={Clock} tone="amber" />
              <StatCard label="Completed today" value={d.stats.completed} icon={CheckCircle2} tone="green" />
              <StatCard label="My students" value={d.stats.total_students} icon={Users} tone="blue" />
            </div>
            {d.stats.completed > 0 && (
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard label="Present today" value={d.stats.present} icon={UserCheck} tone="green" />
                <StatCard label="Absent today" value={d.stats.absent} icon={UserX} tone="red" />
                <StatCard label="Attendance rate" value={percent(d.stats.attendance_percentage)} hint="Of completed classes" />
              </div>
            )}

            <section>
              <h2 className="mb-3 text-lg font-bold text-slate-900">Today's classes</h2>
              {d.classes.length === 0
                ? <Card><EmptyState icon={BookOpen} title="No classes assigned yet" message="Ask the school administrator to assign a class to you." /></Card>
                : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{d.classes.map((c) => <ClassCard key={c.class_id} c={c} today={d.date} />)}</div>}
            </section>

            {d.upcomingHolidays.length > 0 && (
              <Card className="p-5">
                <h2 className="mb-3 font-bold text-slate-900">Upcoming holidays</h2>
                <ul className="divide-y divide-slate-100 text-sm">
                  {d.upcomingHolidays.map((h) => <li key={h.holiday_date} className="flex justify-between py-2"><span className="text-slate-700">{h.holiday_name}</span><span className="text-slate-500">{formatDate(h.holiday_date)}</span></li>)}
                </ul>
              </Card>
            )}
          </div>
        )}
      </Async>
    </>
  );
}
