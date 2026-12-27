import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, History } from 'lucide-react';
import { teacherApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { Async, Card, EmptyState, Input, Pagination, StatusBadge, PageHeader, Table, Toolbar, Button } from '../../components/ui/index.jsx';
import { formatDate, formatDateTime, todayInSchoolTz, addDays } from '../../lib/dates.js';
import { percent } from '../../lib/format.js';

export default function TeacherHistory() {
  const { id } = useParams();
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const today = todayInSchoolTz();
  const state = useAsync(() => teacherApi.history(id, { page, pageSize: 20, from, to }), [id, page, from, to]);

  return (
    <>
      <Link to="/teacher/classes" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={14} /> My classes</Link>
      <PageHeader eyebrow="Teacher" title="Attendance history" subtitle="Days you have submitted for this class" />
      <Card>
        <Toolbar>
          <div className="w-full sm:w-44"><Input label="From" type="date" max={today} value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></div>
          <div className="w-full sm:w-44"><Input label="To" type="date" max={today} value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></div>
          <Button variant="ghost" onClick={() => { setFrom(addDays(today, -30)); setTo(today); setPage(1); }}>Last 30 days</Button>
          {(from || to) && <Button variant="ghost" onClick={() => { setFrom(''); setTo(''); setPage(1); }}>Clear</Button>}
        </Toolbar>
        <Async state={state}>
          {(d) => (
            <>
              <Table caption="Attendance history" rowKey={(r) => r.attendance_date}
                empty={<EmptyState icon={History} title="No submissions found" message="Days you submit will appear here." />}
                columns={[
                  { key: 'date', header: 'Date', render: (r) => <Link className="font-semibold text-indigo-600 hover:underline" to={`/teacher/classes/${id}?date=${r.attendance_date}`}>{formatDate(r.attendance_date)}</Link> },
                  { key: 'present', header: 'Present', render: (r) => r.present },
                  { key: 'absent', header: 'Absent', render: (r) => r.absent },
                  { key: 'rate', header: 'Rate', render: (r) => percent(r.present + r.absent ? Math.round((r.present * 1000) / (r.present + r.absent)) / 10 : null) },
                  { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                  { key: 'at', header: 'Submitted', render: (r) => formatDateTime(r.submitted_at) },
                ]}
                rows={d.history} />
              <Pagination pagination={d.pagination} onPage={setPage} />
            </>
          )}
        </Async>
      </Card>
    </>
  );
}
