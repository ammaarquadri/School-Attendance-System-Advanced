import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CalendarCheck } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { Async, Badge, Button, Card, EmptyState, Input, PageHeader, Pagination, Skeleton, StatCard, StatusBadge, Table, Toolbar } from '../../components/ui/index.jsx';
import { formatDate, formatDateTime, todayInSchoolTz } from '../../lib/dates.js';
import { classLabel, formatPhone, percent } from '../../lib/format.js';

export default function StudentDetail() {
  const { id } = useParams();
  const today = todayInSchoolTz();
  const student = useAsync(() => adminApi.student(id), [id]);
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const history = useAsync(() => adminApi.studentAttendance(id, { page, pageSize: 20, from, to }), [id, page, from, to]);

  return (
    <>
      <Link to="/admin/students" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> Students</Link>
      <Async state={student} skeleton={<Skeleton className="h-32" />}>
        {({ student: s }) => (
          <>
            <PageHeader eyebrow={`Class ${classLabel(s)} · Roll ${s.roll_number}`} title={s.name} subtitle={`Parent: ${s.parent_name || '-'} · WhatsApp: ${formatPhone(s.parent_whatsapp_number)}`} actions={<StatusBadge status={s.status} />} />
            <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Days recorded" value={s.attendance_summary.days_recorded} />
              <StatCard label="Present" value={s.attendance_summary.present} tone="green" />
              <StatCard label="Absent" value={s.attendance_summary.absent} tone="red" />
              <StatCard label="Attendance rate" value={percent(s.attendance_summary.attendance_percentage)} tone="blue" />
            </div>
            {!s.parent_whatsapp_number && <Badge tone="amber" className="mb-4">No parent WhatsApp number - absence alerts will fail until one is added</Badge>}
          </>
        )}
      </Async>
      <Card>
        <Toolbar>
          <div className="w-full sm:w-44"><Input label="From" type="date" max={today} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></div>
          <div className="w-full sm:w-44"><Input label="To" type="date" max={today} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></div>
          {(from || to) && <Button variant="ghost" onClick={() => { setFrom(''); setTo(''); setPage(1); }}>Clear</Button>}
        </Toolbar>
        <Async state={history}>
          {(d) => (<>
            <Table caption="Attendance history" rowKey={(r) => r.attendance_id}
              empty={<EmptyState icon={CalendarCheck} title="No attendance recorded" />}
              columns={[
                { key: 'date', header: 'Date', render: (r) => formatDate(r.attendance_date) },
                { key: 'class', header: 'Class', render: (r) => classLabel(r) },
                { key: 'status', header: 'Status', render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge status={r.status} />{r.correction_flag && <Badge tone="indigo">Corrected</Badge>}</span> },
                { key: 'by', header: 'Marked by', render: (r) => r.marked_by },
                { key: 'n', header: 'Parent alert', render: (r) => (r.notification_status ? <StatusBadge status={r.notification_status} /> : '-') },
              ]} rows={d.attendance} />
            <Pagination pagination={d.pagination} onPage={setPage} />
          </>)}
        </Async>
      </Card>
    </>
  );
}
