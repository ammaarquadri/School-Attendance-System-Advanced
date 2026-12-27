import { useState } from 'react';
import { Bell, ChevronDown, ChevronUp, RotateCw, Search } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Async, Badge, Button, Card, EmptyState, Input, PageHeader, Pagination, Select, StatusBadge, Table, Toolbar } from '../../components/ui/index.jsx';
import { SimulationNotice } from '../../components/ModeBadge.jsx';
import { getErrorMessage } from '../../lib/errors.js';
import { classLabel, cx, formatPhone } from '../../lib/format.js';
import { formatDate, formatDateTime, todayInSchoolTz } from '../../lib/dates.js';

const STATUSES = ['QUEUED', 'SENT', 'FAILED', 'CANCELLED'];

export default function Notifications() {
  const toast = useToast();
  const today = todayInSchoolTz();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [classId, setClassId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const [retrying, setRetrying] = useState(null);
  const q = useDebounce(search);
  const state = useAsync(() => adminApi.notifications({ search: q, status, classId, from, to, page, pageSize: 25 }), [q, status, classId, from, to, page]);
  const classes = useAsync(() => adminApi.classes({}), []);
  const f = (setter) => (e) => { setter(e.target.value); setPage(1); };

  async function retry(n) {
    setRetrying(n.notification_id);
    try {
      const r = await adminApi.retryNotification(n.notification_id);
      if (r.outcome === 'sent') toast.success(r.mode.simulated ? 'Marked as sent (SIMULATED - nothing was really sent).' : 'Message sent.');
      else if (r.outcome === 'cancelled') toast.info('Cancelled: the student is no longer marked absent.');
      else toast.error(r.notification.failure_reason || 'Sending failed again.');
      state.reload({ silent: true });
    } catch (e) { toast.error(getErrorMessage(e)); state.reload({ silent: true }); } finally { setRetrying(null); }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="WhatsApp notifications" subtitle="Absence alerts to parents" />
      <SimulationNotice className="mb-5" />
      <Async state={state}>
        {(d) => (
          <>
            <div className="mb-4 flex flex-wrap gap-2" data-testid="status-counts">
              {STATUSES.map((s) => (
                <button key={s} type="button" onClick={() => { setStatus(status === s ? '' : s); setPage(1); }} className={cx('rounded-xl border px-4 py-2 text-left transition', status === s ? 'border-indigo-400 bg-indigo-50' : 'border-slate-200 bg-white hover:bg-slate-50')}>
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{s}</p><p className="text-xl font-extrabold text-slate-900">{d.statusCounts[s] ?? 0}</p>
                </button>))}
            </div>
            <Card>
              <Toolbar>
                <div className="relative w-full sm:w-64"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Search notifications" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Student, number or text" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" /></div>
                <div className="w-full sm:w-36"><Select aria-label="Status" value={status} onChange={f(setStatus)}><option value="">All statuses</option>{STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></div>
                <div className="w-full sm:w-36"><Select aria-label="Class" value={classId} onChange={f(setClassId)}><option value="">All classes</option>{(classes.data?.classes || []).map((c) => <option key={c.class_id} value={c.class_id}>{classLabel(c)}</option>)}</Select></div>
                <div className="w-full sm:w-40"><Input aria-label="From date" type="date" max={today} value={from} onChange={f(setFrom)} /></div>
                <div className="w-full sm:w-40"><Input aria-label="To date" type="date" max={today} value={to} onChange={f(setTo)} /></div>
              </Toolbar>
              <Table caption="Notifications" rowKey={(r) => r.notification_id}
                empty={<EmptyState icon={Bell} title="No notifications found" message={status || q || from || to || classId ? 'Try clearing the filters.' : 'Alerts are created when a student is marked absent.'} />}
                columns={[
                  { key: 'student', header: 'Student', render: (r) => <div><p className="font-semibold text-slate-800">{r.student_name}</p><p className="text-xs text-slate-500">Class {classLabel(r)}</p></div> },
                  { key: 'date', header: 'Absent on', render: (r) => formatDate(r.attendance_date) },
                  { key: 'to', header: 'Sent to', render: (r) => (r.parent_number ? formatPhone(r.parent_number) : <Badge tone="amber">No number</Badge>) },
                  { key: 'status', header: 'Status', render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge status={r.status} />{r.provider === 'simulated' && <Badge tone="amber" title="Simulated: not a real WhatsApp message">SIM</Badge>}</span> },
                  { key: 'att', header: 'Attempts', render: (r) => r.attempts },
                  { key: 'when', header: 'Last update', render: (r) => formatDateTime(r.sent_at || r.last_attempt_at || r.created_at) },
                  { key: 'actions', header: '', align: 'right', render: (r) => (
                    <div className="flex justify-end gap-1">
                      {r.status === 'FAILED' && <Button size="sm" variant="secondary" icon={RotateCw} loading={retrying === r.notification_id} onClick={() => retry(r)} data-testid={`retry-${r.notification_id}`}>Retry</Button>}
                      <Button size="sm" variant="ghost" onClick={() => setOpen(open === r.notification_id ? null : r.notification_id)} aria-label="Details" aria-expanded={open === r.notification_id}>{open === r.notification_id ? <ChevronUp size={14} /> : <ChevronDown size={14} />}</Button>
                    </div>) },
                ]} rows={d.notifications} />
              {open && d.notifications.filter((n) => n.notification_id === open).map((n) => (
                <div key={n.notification_id} className="border-t border-slate-100 bg-slate-50 px-5 py-4 text-sm" data-testid="notification-details">
                  <p className="font-semibold text-slate-700">Message</p><p className="mt-1 text-slate-600">{n.message}</p>
                  {n.failure_reason && <p className="mt-3 text-rose-700"><strong>Reason:</strong> {n.failure_reason}</p>}
                  <p className="mt-3 text-xs text-slate-500">Provider: {n.provider}{n.provider_message_id ? ` · id ${n.provider_message_id}` : ''} · created {formatDateTime(n.created_at)}</p>
                </div>))}
              <Pagination pagination={d.pagination} onPage={setPage} />
            </Card>
          </>
        )}
      </Async>
    </>
  );
}
