import { Link } from 'react-router-dom';
import { Users, UserCog, BookOpen, UserCheck, UserX, Percent, CheckCircle2, Clock, RefreshCw, PartyPopper, ArrowRight } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useState } from 'react';
import { Alert, Async, Badge, Button, Card, EmptyState, Input, PageHeader, PageSkeleton, StatCard, StatusBadge, Table } from '../../components/ui/index.jsx';
import { SimulationNotice } from '../../components/ModeBadge.jsx';
import { formatDate, formatDateTime, formatLongDate, todayInSchoolTz, weekdayShort } from '../../lib/dates.js';
import { classLabel, percent } from '../../lib/format.js';

function TrendChart({ data }) {
  if (!data.length) return <EmptyState title="No attendance recorded yet" message="The chart appears after the first class submits attendance." />;
  const max = Math.max(...data.map((d) => d.present + d.absent), 1);
  return (
    <div className="flex h-44 items-end gap-3 px-2" role="img" aria-label="Attendance for the last recorded school days">
      {data.map((d) => {
        const total = d.present + d.absent;
        return (
          <div key={d.date} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${formatDate(d.date)}: ${d.present} present, ${d.absent} absent (${percent(d.attendance_percentage)})`}>
            <span className="text-[11px] font-semibold text-slate-600">{percent(d.attendance_percentage)}</span>
            <div className="flex w-full max-w-[44px] flex-1 flex-col justify-end overflow-hidden rounded-lg bg-slate-100" style={{ minHeight: 4 }}>
              <div className="w-full bg-rose-400" style={{ height: `${(d.absent / max) * 100}%` }} />
              <div className="w-full bg-emerald-500" style={{ height: `${(d.present / max) * 100}%` }} />
            </div>
            <span className="text-[11px] text-slate-500">{weekdayShort(d.date)} {d.date.slice(8)}</span>
            <span className="sr-only">{total} students</span>
          </div>
        );
      })}
    </div>
  );
}

export default function AdminDashboard() {
  const today = todayInSchoolTz();
  const [date, setDate] = useState(today);
  const state = useAsync(() => adminApi.dashboard(date), [date]);

  return (
    <>
      <PageHeader eyebrow="Administration" title="Dashboard" subtitle={formatLongDate(date)}
        actions={<>
          <div className="w-44"><Input aria-label="Dashboard date" type="date" max={today} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>
          {date !== today && <Button variant="secondary" onClick={() => setDate(today)}>Today</Button>}
          <Button variant="secondary" icon={RefreshCw} onClick={() => state.reload()} loading={state.loading && !!state.data}>Refresh</Button>
        </>} />
      <Async state={state} skeleton={<PageSkeleton rows={3} />}>
        {(d) => (
          <div className="space-y-6">
            <SimulationNotice />
            {d.isHoliday && <Alert tone="info" title={`School holiday: ${d.holiday.holiday_name}`} data-testid="holiday-banner"><span className="inline-flex items-center gap-2"><PartyPopper size={16} />No attendance is expected on this day.</span></Alert>}
            {!d.isToday && <Alert tone="info">You are viewing {formatDate(d.date)}. Figures show what was recorded on that day.</Alert>}

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Active students" value={d.totals.total_students} icon={Users} />
              <StatCard label="Active teachers" value={d.totals.total_teachers} icon={UserCog} tone="blue" />
              <StatCard label="Active classes" value={d.totals.total_classes} icon={BookOpen} tone="amber" />
              <StatCard label="Attendance rate" value={percent(d.totals.attendance_percentage)} hint={d.totals.marked_students ? `${d.totals.marked_students} students marked` : 'Nothing recorded yet'} icon={Percent} tone="green" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Present" value={d.totals.present} icon={UserCheck} tone="green" />
              <StatCard label="Absent" value={d.totals.absent} icon={UserX} tone="red" />
              <StatCard label="Classes completed" value={d.completedClasses} icon={CheckCircle2} tone="green" />
              <StatCard label="Classes pending" value={d.pendingClasses} icon={Clock} tone="amber" />
            </div>

            <Card>
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4"><h2 className="font-bold text-slate-900">Classes on {formatDate(d.date)}</h2><Link to="/admin/classes" className="text-sm font-semibold text-indigo-600 hover:underline">Manage classes</Link></div>
              <Table caption="Class status" rowKey={(r) => r.class_id}
                empty={<EmptyState icon={BookOpen} title="No active classes" message="Create a class to get started." action={<Link to="/admin/classes"><Button>Add a class</Button></Link>} />}
                columns={[
                  { key: 'class', header: 'Class', render: (r) => <span className="font-bold text-slate-900">{classLabel(r)}</span> },
                  { key: 'teacher', header: 'Teacher', render: (r) => r.teacher_name || <Badge tone="amber">Unassigned</Badge> },
                  { key: 'students', header: 'Students', render: (r) => r.total },
                  { key: 'present', header: 'Present', render: (r) => (r.status === 'COMPLETED' ? r.present : '-') },
                  { key: 'absent', header: 'Absent', render: (r) => (r.status === 'COMPLETED' ? r.absent : '-') },
                  { key: 'status', header: 'Status', render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge status={r.status} />{r.overridden && <Badge tone="indigo">Corrected</Badge>}</span> },
                  { key: 'go', header: '', align: 'right', render: (r) => <Link className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-600 hover:underline" to={`/admin/classes/${r.class_id}?date=${d.date}`}>Open <ArrowRight size={14} /></Link> },
                ]} rows={d.classes} />
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
              <Card className="p-5"><h2 className="mb-4 font-bold text-slate-900">Recent school days</h2><TrendChart data={d.trend} />
                <div className="mt-3 flex gap-4 text-xs text-slate-500"><span className="inline-flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />Present</span><span className="inline-flex items-center gap-1"><i className="h-2.5 w-2.5 rounded-sm bg-rose-400" />Absent</span></div></Card>
              <Card className="p-5">
                <div className="mb-3 flex items-center justify-between"><h2 className="font-bold text-slate-900">Recent notifications</h2><Link to="/admin/notifications" className="text-sm font-semibold text-indigo-600 hover:underline">View all</Link></div>
                {d.recentNotifications.length === 0 ? <EmptyState title="No notifications yet" message="Absence alerts appear here." /> : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {d.recentNotifications.map((n) => (
                      <li key={n.notification_id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0"><p className="truncate font-medium text-slate-800">{n.student_name}</p><p className="text-xs text-slate-500">Class {classLabel(n)} · {formatDateTime(n.created_at)}</p></div>
                        <div className="flex shrink-0 items-center gap-1"><StatusBadge status={n.status} />{n.provider === 'simulated' && <Badge tone="amber">SIM</Badge>}</div>
                      </li>))}
                  </ul>)}
              </Card>
            </div>

            <Card className="p-5">
              <h2 className="mb-3 font-bold text-slate-900">Recent activity</h2>
              {d.recentActivity.length === 0 ? <EmptyState title="No activity yet" /> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {d.recentActivity.map((a, i) => (
                    <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span className="text-slate-700"><StatusBadge status={a.type === 'SUBMISSION' ? 'COMPLETED' : 'OVERRIDDEN'} /> <strong>{a.actor}</strong> {a.type === 'SUBMISSION' ? 'submitted' : 'corrected'} class {classLabel(a)} for {formatDate(a.date)}{a.detail ? ` (${a.detail})` : ''}</span>
                      <span className="text-xs text-slate-500">{formatDateTime(a.at)}</span>
                    </li>))}
                </ul>)}
            </Card>
          </div>
        )}
      </Async>
    </>
  );
}
