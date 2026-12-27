import { useState } from 'react';
import { CalendarDays, Pencil, Plus, Trash2 } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useForm } from '../../hooks/useForm.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, PageHeader, Table, Tabs } from '../../components/ui/index.jsx';
import { getErrorMessage } from '../../lib/errors.js';
import { formatDate, weekdayShort, todayInSchoolTz } from '../../lib/dates.js';
import { validateHoliday } from '../../lib/validators.js';

function HolidayForm({ open, onClose, editing, onSaved }) {
  const toast = useToast();
  const form = useForm({ date: '', name: '' }, validateHoliday);
  const [key, setKey] = useState(null);
  const openKey = open ? (editing?.holiday_id ?? 'new') : null;
  if (openKey !== key) { setKey(openKey); if (open) form.reset(editing ? { date: editing.holiday_date, name: editing.holiday_name } : { date: '', name: '' }); }
  const save = form.submit(async (v) => {
    const body = { date: v.date, name: v.name.trim() };
    const res = editing ? await adminApi.updateHoliday(editing.holiday_id, body) : await adminApi.createHoliday(body);
    toast.success(editing ? 'Holiday updated.' : 'Holiday added.');
    (res.warnings || []).forEach((w) => toast.warning(w.message, 10000));
    onSaved(); onClose();
  });
  return (
    <Modal open={open} onClose={onClose} title={editing ? 'Edit holiday' : 'Add holiday'} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={form.submitting} data-testid="save-holiday">{editing ? 'Save changes' : 'Add holiday'}</Button></>}>
      <form onSubmit={save} noValidate className="space-y-4">
        {form.formError && <Alert tone="error">{form.formError}</Alert>}
        <Input label="Date" type="date" required {...form.bind('date')} />
        <Input label="Holiday name" required placeholder="e.g. Diwali" {...form.bind('name')} />
        <p className="text-xs text-slate-500">Attendance cannot be recorded on holidays, by teachers or administrators.</p>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function Holidays() {
  const toast = useToast();
  const today = todayInSchoolTz();
  const [tab, setTab] = useState('upcoming');
  const state = useAsync(() => adminApi.holidays(tab === 'upcoming' ? { upcoming: true } : {}), [tab]);
  const [editing, setEditing] = useState(undefined);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try { await adminApi.deleteHoliday(deleting.holiday_id); toast.success('Holiday deleted.'); setDeleting(null); state.reload({ silent: true }); }
    catch (e) { toast.error(getErrorMessage(e)); setDeleting(null); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Holidays" subtitle="Days when school is closed and attendance is blocked" actions={<Button icon={Plus} onClick={() => setEditing(null)} data-testid="add-holiday">Add holiday</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'all', label: 'All holidays' }]} />
      <Card>
        <Async state={state}>
          {(d) => (
            <Table caption="Holidays" rowKey={(r) => r.holiday_id}
              empty={<EmptyState icon={CalendarDays} title={tab === 'upcoming' ? 'No upcoming holidays' : 'No holidays yet'} message="Add holidays so teachers cannot record attendance on closed days." />}
              columns={[
                { key: 'date', header: 'Date', render: (r) => <span className="font-semibold text-slate-800">{formatDate(r.holiday_date)}</span> },
                { key: 'day', header: 'Day', render: (r) => weekdayShort(r.holiday_date) },
                { key: 'name', header: 'Holiday', render: (r) => r.holiday_name },
                { key: 'when', header: '', render: (r) => (r.holiday_date === today ? <Badge tone="blue">Today</Badge> : r.holiday_date > today ? <Badge tone="slate">In {r.days_away} day{r.days_away === 1 ? '' : 's'}</Badge> : <Badge tone="slate">Past</Badge>) },
                { key: 'actions', header: '', align: 'right', render: (r) => (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)} aria-label={`Edit ${r.holiday_name}`} />
                    <Button size="sm" variant="ghost" icon={Trash2} className="text-rose-600" onClick={() => setDeleting(r)} aria-label={`Delete ${r.holiday_name}`} />
                  </div>) },
              ]} rows={d.holidays} />
          )}
        </Async>
      </Card>
      <HolidayForm open={editing !== undefined} onClose={() => setEditing(undefined)} editing={editing} onSaved={() => state.reload({ silent: true })} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} loading={busy} tone="danger" confirmLabel="Delete holiday" title="Delete this holiday?"
        message={deleting ? `${deleting.holiday_name} (${formatDate(deleting.holiday_date)}) will be removed and attendance can be recorded on that day again.` : ''} />
    </>
  );
}
