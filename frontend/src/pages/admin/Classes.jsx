import { useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, Pencil, Plus, Search, Trash2, Power } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useForm } from '../../hooks/useForm.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, PageHeader, Select, StatusBadge, Table, Toolbar } from '../../components/ui/index.jsx';
import { getErrorMessage } from '../../lib/errors.js';
import { validateClass } from '../../lib/validators.js';
import { classLabel } from '../../lib/format.js';

function ClassForm({ open, onClose, editing, teachers, onSaved }) {
  const toast = useToast();
  const initial = { standard: '', division: '', academicYear: '', room: '', assignedTeacherId: '', status: 'ACTIVE' };
  const form = useForm(initial, validateClass);
  const [key, setKey] = useState(null);
  // load values when the dialog opens for a different class
  const openKey = open ? (editing?.class_id ?? 'new') : null;
  if (openKey !== key) {
    setKey(openKey);
    if (open) form.reset(editing ? { standard: editing.standard, division: editing.division, academicYear: editing.academic_year || '', room: editing.room || '', assignedTeacherId: editing.assigned_teacher_id ?? '', status: editing.status } : initial);
  }

  const save = form.submit(async (v) => {
    const body = { standard: v.standard.trim(), division: v.division.trim(), room: v.room.trim() || null, assignedTeacherId: v.assignedTeacherId ? Number(v.assignedTeacherId) : null };
    if (v.academicYear.trim()) body.academicYear = v.academicYear.trim();
    if (editing) { body.status = v.status; await adminApi.updateClass(editing.class_id, body); toast.success('Class updated.'); } else { await adminApi.createClass(body); toast.success('Class created.'); }
    onSaved(); onClose();
  });

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit class ${classLabel(editing)}` : 'Add class'}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={form.submitting} data-testid="save-class">{editing ? 'Save changes' : 'Create class'}</Button></>}>
      <form onSubmit={save} noValidate className="space-y-4">
        {form.formError && <Alert tone="error">{form.formError}</Alert>}
        <div className="grid grid-cols-2 gap-4">
          <Input label="Standard" required placeholder="e.g. 5" {...form.bind('standard')} />
          <Input label="Division" required placeholder="e.g. A" {...form.bind('division')} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Input label="Academic year" placeholder="2026-2027" hint="Leave empty for the current year" {...form.bind('academicYear')} />
          <Input label="Room" placeholder="Optional" {...form.bind('room')} />
        </div>
        <Select label="Class teacher" {...form.bind('assignedTeacherId')}>
          <option value="">Unassigned</option>
          {editing?.assigned_teacher_id && !teachers.some((t) => t.teacher_id === editing.assigned_teacher_id) && <option value={editing.assigned_teacher_id}>{editing.teacher_name} (inactive)</option>}
          {teachers.map((t) => <option key={t.teacher_id} value={t.teacher_id}>{t.name}</option>)}
        </Select>
        {editing && <Select label="Status" {...form.bind('status')}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></Select>}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function Classes() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const q = useDebounce(search);
  const state = useAsync(() => adminApi.classes({ search: q, status }), [q, status]);
  const teachers = useAsync(() => adminApi.teachers({ status: 'ACTIVE' }), []);
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);

  async function toggleStatus(c) {
    try {
      await adminApi.updateClass(c.class_id, { standard: c.standard, division: c.division, academicYear: c.academic_year, room: c.room, assignedTeacherId: c.assigned_teacher_id, status: c.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' });
      toast.success(`Class ${classLabel(c)} ${c.status === 'ACTIVE' ? 'deactivated' : 'activated'}.`);
      state.reload({ silent: true });
    } catch (e) { toast.error(getErrorMessage(e)); }
  }
  async function remove() {
    setBusy(true);
    try { await adminApi.deleteClass(deleting.class_id); toast.success(`Class ${classLabel(deleting)} deleted.`); setDeleting(null); state.reload({ silent: true }); }
    catch (e) { toast.error(getErrorMessage(e)); setDeleting(null); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Classes" subtitle="Create classes and assign class teachers" actions={<Button icon={Plus} onClick={() => setEditing(null)} data-testid="add-class">Add class</Button>} />
      <Card>
        <Toolbar>
          <div className="relative w-full sm:w-72"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Search classes" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search class or teacher" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" /></div>
          <div className="w-full sm:w-44"><Select aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></Select></div>
        </Toolbar>
        <Async state={state}>
          {(d) => (
            <Table caption="Classes" rowKey={(r) => r.class_id}
              empty={<EmptyState icon={BookOpen} title="No classes found" message={search || status ? 'Try a different search or filter.' : 'Add your first class to begin.'} />}
              columns={[
                { key: 'class', header: 'Class', render: (r) => <Link className="font-bold text-indigo-700 hover:underline" to={`/admin/classes/${r.class_id}`}>{classLabel(r)}</Link> },
                { key: 'year', header: 'Year', render: (r) => r.academic_year },
                { key: 'room', header: 'Room', render: (r) => r.room || '-' },
                { key: 'teacher', header: 'Class teacher', render: (r) => r.teacher_name || <Badge tone="amber">Unassigned</Badge> },
                { key: 'students', header: 'Students', render: (r) => <>{r.active_students}{r.inactive_students > 0 && <span className="text-xs text-slate-500"> (+{r.inactive_students} inactive)</span>}</> },
                { key: 'today', header: 'Today', render: (r) => (r.status === 'ACTIVE' ? <StatusBadge status={r.submitted_today ? 'COMPLETED' : 'PENDING'} /> : '-') },
                { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                { key: 'actions', header: '', align: 'right', render: (r) => (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)} aria-label={`Edit ${classLabel(r)}`} />
                    <Button size="sm" variant="ghost" icon={Power} onClick={() => toggleStatus(r)} aria-label={`${r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${classLabel(r)}`} />
                    <Button size="sm" variant="ghost" icon={Trash2} className="text-rose-600" onClick={() => setDeleting(r)} aria-label={`Delete ${classLabel(r)}`} />
                  </div>) },
              ]} rows={d.classes} />
          )}
        </Async>
      </Card>
      <ClassForm open={editing !== undefined} onClose={() => setEditing(undefined)} editing={editing} teachers={teachers.data?.teachers || []} onSaved={() => state.reload({ silent: true })} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} loading={busy} tone="danger" confirmLabel="Delete class" title={`Delete class ${deleting ? classLabel(deleting) : ''}?`}
        message="Only classes with no students and no attendance history can be deleted. Otherwise deactivate the class instead - history is always kept." />
    </>
  );
}
