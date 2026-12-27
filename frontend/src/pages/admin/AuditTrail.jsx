import { useState } from 'react';
import { History, ScrollText } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { Async, Button, Card, EmptyState, Input, PageHeader, Pagination, Select, StatusBadge, Table, Tabs, Toolbar } from '../../components/ui/index.jsx';
import { classLabel } from '../../lib/format.js';
import { formatDate, formatDateTime, todayInSchoolTz } from '../../lib/dates.js';

const ENTITIES = ['class', 'student', 'teacher', 'holiday', 'user'];

function AttendanceChanges() {
  const today = todayInSchoolTz();
  const [page, setPage] = useState(1);
  const [classId, setClassId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const classes = useAsync(() => adminApi.classes({}), []);
  const state = useAsync(() => adminApi.attendanceAudit({ page, pageSize: 25, classId, from, to }), [page, classId, from, to]);
  const f = (setter) => (e) => { setter(e.target.value); setPage(1); };
  return (
    <Card>
      <Toolbar>
        <div className="w-full sm:w-40"><Select aria-label="Class" value={classId} onChange={f(setClassId)}><option value="">All classes</option>{(classes.data?.classes || []).map((c) => <option key={c.class_id} value={c.class_id}>{classLabel(c)}</option>)}</Select></div>
        <div className="w-full sm:w-40"><Input aria-label="From date" type="date" max={today} value={from} onChange={f(setFrom)} /></div>
        <div className="w-full sm:w-40"><Input aria-label="To date" type="date" max={today} value={to} onChange={f(setTo)} /></div>
        {(classId || from || to) && <Button variant="ghost" onClick={() => { setClassId(''); setFrom(''); setTo(''); setPage(1); }}>Clear</Button>}
      </Toolbar>
      <Async state={state}>
        {(d) => (<>
          <Table caption="Attendance changes" rowKey={(r) => r.audit_id}
            empty={<EmptyState icon={History} title="No corrections recorded" message="Every administrator correction to attendance is listed here, with its reason." />}
            columns={[
              { key: 'when', header: 'Changed', render: (r) => formatDateTime(r.changed_at) },
              { key: 'student', header: 'Student', render: (r) => <div><p className="font-semibold text-slate-800">{r.student_name}</p><p className="text-xs text-slate-500">Class {classLabel(r)} · {formatDate(r.attendance_date)}</p></div> },
              { key: 'change', header: 'Change', render: (r) => <span className="inline-flex items-center gap-1">{r.old_status ? <StatusBadge status={r.old_status} /> : <StatusBadge status="CREATE" />} → <StatusBadge status={r.new_status} /></span> },
              { key: 'by', header: 'By', render: (r) => r.changed_by },
              { key: 'reason', header: 'Reason', cellClass: 'whitespace-normal min-w-[220px]', render: (r) => r.reason },
            ]} rows={d.audit} />
          <Pagination pagination={d.pagination} onPage={setPage} />
        </>)}
      </Async>
    </Card>
  );
}

const summarise = (details) => {
  if (!details || typeof details !== 'object') return '';
  return Object.entries(details).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' · ');
};

function SystemLog() {
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState('');
  const state = useAsync(() => adminApi.auditLog({ page, pageSize: 25, entityType }), [page, entityType]);
  return (
    <Card>
      <Toolbar><div className="w-full sm:w-44"><Select aria-label="Record type" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }}><option value="">All record types</option>{ENTITIES.map((e) => <option key={e} value={e}>{e}</option>)}</Select></div></Toolbar>
      <Async state={state}>
        {(d) => (<>
          <Table caption="System log" rowKey={(r) => r.audit_id}
            empty={<EmptyState icon={ScrollText} title="No entries" />}
            columns={[
              { key: 'when', header: 'When', render: (r) => formatDateTime(r.created_at) },
              { key: 'actor', header: 'By', render: (r) => r.actor || 'System' },
              { key: 'action', header: 'Action', render: (r) => <span className="font-semibold text-slate-800">{r.action.replaceAll('_', ' ').toLowerCase()}</span> },
              { key: 'entity', header: 'Record', render: (r) => `${r.entity_type} #${r.entity_id ?? '-'}` },
              { key: 'details', header: 'Details', cellClass: 'whitespace-normal max-w-md text-xs text-slate-500', render: (r) => summarise(r.details) },
            ]} rows={d.audit} />
          <Pagination pagination={d.pagination} onPage={setPage} />
        </>)}
      </Async>
    </Card>
  );
}

export default function AuditTrail() {
  const [tab, setTab] = useState('attendance');
  return (
    <>
      <PageHeader eyebrow="Administration" title="Audit trail" subtitle="A permanent record of corrections and management changes. It cannot be edited or deleted." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'attendance', label: 'Attendance corrections' }, { value: 'system', label: 'System log' }]} />
      {tab === 'attendance' ? <AttendanceChanges /> : <SystemLog />}
    </>
  );
}
