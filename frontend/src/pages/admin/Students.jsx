import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Pencil, Plus, Power, Search, Users } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useForm } from '../../hooks/useForm.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, PageHeader, Pagination, Select, StatusBadge, Table, Toolbar } from '../../components/ui/index.jsx';
import { getErrorMessage } from '../../lib/errors.js';
import { classLabel, formatPhone } from '../../lib/format.js';
import { validateStudent } from '../../lib/validators.js';

const EMPTY = { name: '', classId: '', rollNumber: '', parentName: '', parentWhatsappNumber: '', guardianPhone: '' };

function StudentForm({ open, onClose, editing, classes, defaultClassId, onSaved }) {
  const toast = useToast();
  const form = useForm(EMPTY, validateStudent);
  const [key, setKey] = useState(null);
  const openKey = open ? (editing?.student_id ?? 'new') : null;
  if (openKey !== key) {
    setKey(openKey);
    if (open) form.reset(editing
      ? { name: editing.name, classId: editing.class_id, rollNumber: editing.roll_number ?? '', parentName: editing.parent_name || '', parentWhatsappNumber: editing.parent_whatsapp_number || '', guardianPhone: editing.guardian_phone || '' }
      : { ...EMPTY, classId: defaultClassId || '' });
  }
  const save = form.submit(async (v) => {
    const body = {
      name: v.name.trim(), classId: Number(v.classId), parentName: v.parentName.trim() || null,
      parentWhatsappNumber: v.parentWhatsappNumber.trim() || null, guardianPhone: v.guardianPhone.trim() || null,
    };
    if (String(v.rollNumber).trim()) body.rollNumber = Number(v.rollNumber);
    if (editing) { await adminApi.updateStudent(editing.student_id, body); toast.success('Student updated.'); } else { await adminApi.createStudent(body); toast.success('Student added.'); }
    onSaved(); onClose();
  });
  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit ${editing.name}` : 'Add student'} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={form.submitting} data-testid="save-student">{editing ? 'Save changes' : 'Add student'}</Button></>}>
      <form onSubmit={save} noValidate className="space-y-4">
        {form.formError && <Alert tone="error">{form.formError}</Alert>}
        <Input label="Student name" required {...form.bind('name')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Class" required {...form.bind('classId')}>
            <option value="">Select class…</option>
            {classes.map((c) => <option key={c.class_id} value={c.class_id}>{classLabel(c)}</option>)}
          </Select>
          <Input label="Roll number" inputMode="numeric" hint={editing ? undefined : 'Leave empty to assign the next number'} {...form.bind('rollNumber')} />
        </div>
        <Input label="Parent / guardian name" {...form.bind('parentName')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Parent WhatsApp number" placeholder="9876543210 or +919876543210" hint="Absence alerts go to this number" {...form.bind('parentWhatsappNumber')} />
          <Input label="Alternate phone" {...form.bind('guardianPhone')} />
        </div>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function Students() {
  const toast = useToast();
  const [params] = useSearchParams();
  const [search, setSearch] = useState('');
  const [classId, setClassId] = useState(params.get('classId') || '');
  const [status, setStatus] = useState('ACTIVE');
  const [page, setPage] = useState(1);
  const q = useDebounce(search);
  const state = useAsync(() => adminApi.students({ search: q, classId, status, page, pageSize: 25 }), [q, classId, status, page]);
  const classes = useAsync(() => adminApi.classes({}), []);
  const [editing, setEditing] = useState(undefined);
  const [toggling, setToggling] = useState(null);
  const [busy, setBusy] = useState(false);

  async function confirmToggle() {
    setBusy(true);
    try {
      const res = await adminApi.setStudentActive(toggling.student_id, toggling.status !== 'ACTIVE');
      toast.success(res.message || 'Student updated.');
      setToggling(null); state.reload({ silent: true });
    } catch (e) { toast.error(getErrorMessage(e)); setToggling(null); } finally { setBusy(false); }
  }
  const activeClasses = (classes.data?.classes || []).filter((c) => c.status === 'ACTIVE');
  const changeFilter = (setter) => (e) => { setter(e.target.value); setPage(1); };

  return (
    <>
      <PageHeader eyebrow="Administration" title="Students" subtitle="Add, edit and deactivate students. History is always kept." actions={<Button icon={Plus} onClick={() => setEditing(null)} data-testid="add-student">Add student</Button>} />
      <Card>
        <Toolbar>
          <div className="relative w-full sm:w-72"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Search students" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search name, parent or number" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" /></div>
          <div className="w-full sm:w-40"><Select aria-label="Class filter" value={classId} onChange={changeFilter(setClassId)}><option value="">All classes</option>{(classes.data?.classes || []).map((c) => <option key={c.class_id} value={c.class_id}>{classLabel(c)}</option>)}</Select></div>
          <div className="w-full sm:w-40"><Select aria-label="Status filter" value={status} onChange={changeFilter(setStatus)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></Select></div>
        </Toolbar>
        <Async state={state}>
          {(d) => (<>
            <Table caption="Students" rowKey={(r) => r.student_id}
              empty={<EmptyState icon={Users} title="No students found" message={search || classId ? 'Try a different search or filter.' : 'Add the first student to this school.'} />}
              columns={[
                { key: 'roll', header: 'Roll', render: (r) => r.roll_number },
                { key: 'name', header: 'Student', render: (r) => <Link className="font-semibold text-indigo-700 hover:underline" to={`/admin/students/${r.student_id}`}>{r.name}</Link> },
                { key: 'class', header: 'Class', render: (r) => classLabel(r) },
                { key: 'parent', header: 'Parent', render: (r) => r.parent_name || '-' },
                { key: 'phone', header: 'WhatsApp', render: (r) => (r.parent_whatsapp_number ? formatPhone(r.parent_whatsapp_number) : <Badge tone="amber">Missing</Badge>) },
                { key: 'status', header: 'Status', render: (r) => <StatusBadge status={r.status} /> },
                { key: 'actions', header: '', align: 'right', render: (r) => (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`} />
                    <Button size="sm" variant="ghost" icon={Power} onClick={() => setToggling(r)} aria-label={`${r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${r.name}`} />
                  </div>) },
              ]} rows={d.students} />
            <Pagination pagination={d.pagination} onPage={setPage} />
          </>)}
        </Async>
      </Card>
      <StudentForm open={editing !== undefined} onClose={() => setEditing(undefined)} editing={editing} classes={editing ? (classes.data?.classes || []) : activeClasses} defaultClassId={classId} onSaved={() => { state.reload({ silent: true }); }} />
      <ConfirmDialog open={!!toggling} onClose={() => setToggling(null)} onConfirm={confirmToggle} loading={busy} tone={toggling?.status === 'ACTIVE' ? 'danger' : 'primary'}
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} title={`${toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${toggling?.name ?? ''}?`}
        message={toggling?.status === 'ACTIVE' ? 'The student will no longer appear on class rosters. All attendance history is kept, and you can reactivate them later.' : 'The student will appear on the class roster again.'} />
    </>
  );
}
