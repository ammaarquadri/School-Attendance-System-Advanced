import { useState } from 'react';
import { KeyRound, Pencil, Plus, Power, Search, UserCog } from 'lucide-react';
import { adminApi } from '../../services/endpoints.js';
import { useAsync } from '../../hooks/useAsync.js';
import { useDebounce } from '../../hooks/useDebounce.js';
import { useForm } from '../../hooks/useForm.js';
import { useToast } from '../../context/ToastContext.jsx';
import { Alert, Async, Badge, Button, Card, ConfirmDialog, EmptyState, Input, Modal, PageHeader, Select, StatusBadge, Table, Toolbar } from '../../components/ui/index.jsx';
import { getErrorMessage } from '../../lib/errors.js';
import { classLabel, formatPhone } from '../../lib/format.js';
import { formatDateTime } from '../../lib/dates.js';
import { validateName, validatePassword, validatePhone, validateUsername } from '../../lib/validators.js';

function TeacherForm({ open, onClose, editing, classes, onSaved }) {
  const toast = useToast();
  const validate = (v) => (editing
    ? { name: validateName(v.name), mobileNumber: validatePhone(v.mobileNumber, { label: 'Mobile number' }) }
    : { username: validateUsername(v.username), name: validateName(v.name), password: validatePassword(v.password, { username: v.username }), mobileNumber: validatePhone(v.mobileNumber, { label: 'Mobile number' }) });
  const form = useForm({ username: '', name: '', password: '', mobileNumber: '', classIds: [] }, validate);
  const [key, setKey] = useState(null);
  const openKey = open ? (editing?.teacher_id ?? 'new') : null;
  if (openKey !== key) {
    setKey(openKey);
    if (open) form.reset(editing ? { username: editing.username, name: editing.name, password: '', mobileNumber: editing.mobile_number || '', classIds: [] } : { username: '', name: '', password: '', mobileNumber: '', classIds: [] });
  }
  const toggleClass = (id) => form.set('classIds', form.values.classIds.includes(id) ? form.values.classIds.filter((x) => x !== id) : [...form.values.classIds, id]);

  const save = form.submit(async (v) => {
    if (editing) { await adminApi.updateTeacher(editing.teacher_id, { name: v.name.trim(), mobileNumber: v.mobileNumber.trim() || null }); toast.success('Teacher updated.'); } else {
      await adminApi.createTeacher({ username: v.username.trim(), name: v.name.trim(), password: v.password, mobileNumber: v.mobileNumber.trim() || null, classIds: v.classIds });
      toast.success('Teacher account created. They must change the temporary password at first login.');
    }
    onSaved(); onClose();
  });

  return (
    <Modal open={open} onClose={onClose} title={editing ? `Edit ${editing.name}` : 'Add teacher'} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={form.submitting} data-testid="save-teacher">{editing ? 'Save changes' : 'Create account'}</Button></>}>
      <form onSubmit={save} noValidate className="space-y-4">
        {form.formError && <Alert tone="error">{form.formError}</Alert>}
        <Input label="Full name" required {...form.bind('name')} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Username" required disabled={!!editing} autoCapitalize="none" hint={editing ? 'Usernames cannot be changed' : 'Lowercase letters, numbers, dot, dash, underscore'} {...form.bind('username')} />
          <Input label="Mobile number" placeholder="Optional" {...form.bind('mobileNumber')} />
        </div>
        {!editing && <Input label="Temporary password" required type="text" autoComplete="off" hint="The teacher must replace it at first login. Share it securely." {...form.bind('password')} />}
        {!editing && classes.length > 0 && (
          <fieldset><legend className="mb-1.5 text-xs font-semibold text-slate-600">Assign classes (optional)</legend>
            <div className="flex flex-wrap gap-2">{classes.map((c) => (
              <label key={c.class_id} className={`cursor-pointer rounded-xl border px-3 py-2 text-sm font-medium ${form.values.classIds.includes(c.class_id) ? 'border-indigo-500 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-600'}`}>
                <input type="checkbox" className="sr-only" checked={form.values.classIds.includes(c.class_id)} onChange={() => toggleClass(c.class_id)} />{classLabel(c)}{c.teacher_name ? ` · ${c.teacher_name}` : ''}
              </label>))}</div>
            <p className="mt-1 text-xs text-slate-500">Selecting a class that already has a teacher reassigns it.</p>
          </fieldset>)}
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

function ResetPassword({ teacher, onClose }) {
  const toast = useToast();
  const form = useForm({ newPassword: '' }, (v) => ({ newPassword: validatePassword(v.newPassword, { username: teacher?.username }) }));
  const [key, setKey] = useState(null);
  if ((teacher?.teacher_id ?? null) !== key) { setKey(teacher?.teacher_id ?? null); form.reset({ newPassword: '' }); }
  const save = form.submit(async (v) => { await adminApi.resetTeacherPassword(teacher.teacher_id, v.newPassword); toast.success(`Password reset for ${teacher.name}. They must change it at next login.`); onClose(); });
  return (
    <Modal open={!!teacher} onClose={onClose} title={`Reset password for ${teacher?.name ?? ''}`} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={form.submitting} data-testid="confirm-reset">Reset password</Button></>}>
      <form onSubmit={save} noValidate className="space-y-3">
        {form.formError && <Alert tone="error">{form.formError}</Alert>}
        <Input label="New temporary password" type="text" autoComplete="off" hint="The teacher will be asked to change it at next login." {...form.bind('newPassword')} />
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

export default function Teachers() {
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const q = useDebounce(search);
  const state = useAsync(() => adminApi.teachers({ search: q, status }), [q, status]);
  const classes = useAsync(() => adminApi.classes({ status: 'ACTIVE' }), []);
  const [editing, setEditing] = useState(undefined);
  const [resetting, setResetting] = useState(null);
  const [toggling, setToggling] = useState(null);
  const [busy, setBusy] = useState(false);

  async function confirmToggle() {
    setBusy(true);
    try {
      const { teacher } = await adminApi.setTeacherActive(toggling.teacher_id, toggling.status !== 'ACTIVE');
      if (teacher.warning) toast.warning(teacher.warning, 9000); else toast.success(`${teacher.name} is now ${teacher.status.toLowerCase()}.`);
      setToggling(null); state.reload({ silent: true });
    } catch (e) { toast.error(getErrorMessage(e)); setToggling(null); } finally { setBusy(false); }
  }

  return (
    <>
      <PageHeader eyebrow="Administration" title="Teachers" subtitle="Create teacher accounts and manage access" actions={<Button icon={Plus} onClick={() => setEditing(null)} data-testid="add-teacher">Add teacher</Button>} />
      <Card>
        <Toolbar>
          <div className="relative w-full sm:w-72"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" /><input aria-label="Search teachers" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or username" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-indigo-400 focus:ring-4 focus:ring-indigo-100" /></div>
          <div className="w-full sm:w-44"><Select aria-label="Status filter" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></Select></div>
        </Toolbar>
        <Async state={state}>
          {(d) => (
            <Table caption="Teachers" rowKey={(r) => r.teacher_id}
              empty={<EmptyState icon={UserCog} title="No teachers found" message="Add a teacher so classes can be assigned." />}
              columns={[
                { key: 'name', header: 'Teacher', render: (r) => <div><p className="font-semibold text-slate-800">{r.name}</p><p className="text-xs text-slate-500">@{r.username}</p></div> },
                { key: 'mobile', header: 'Mobile', render: (r) => formatPhone(r.mobile_number) },
                { key: 'classes', header: 'Classes', render: (r) => (r.classes.length ? <span className="flex flex-wrap gap-1">{r.classes.map((c) => <Badge key={c.class_id} tone={c.status === 'ACTIVE' ? 'indigo' : 'slate'}>{classLabel(c)}</Badge>)}</span> : <span className="text-slate-400">None</span>) },
                { key: 'login', header: 'Last login', render: (r) => (r.last_login_at ? formatDateTime(r.last_login_at) : 'Never') },
                { key: 'status', header: 'Status', render: (r) => <span className="inline-flex items-center gap-1"><StatusBadge status={r.status} />{r.must_change_password && <Badge tone="amber" title="Still using a temporary password">Temp password</Badge>}</span> },
                { key: 'actions', header: '', align: 'right', render: (r) => (
                  <div className="flex justify-end gap-1">
                    <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`} />
                    <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => setResetting(r)} aria-label={`Reset password for ${r.name}`} />
                    <Button size="sm" variant="ghost" icon={Power} onClick={() => setToggling(r)} aria-label={`${r.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${r.name}`} />
                  </div>) },
              ]} rows={d.teachers} />
          )}
        </Async>
      </Card>
      <TeacherForm open={editing !== undefined} onClose={() => setEditing(undefined)} editing={editing} classes={classes.data?.classes || []} onSaved={() => { state.reload({ silent: true }); classes.reload({ silent: true }); }} />
      <ResetPassword teacher={resetting} onClose={() => setResetting(null)} />
      <ConfirmDialog open={!!toggling} onClose={() => setToggling(null)} onConfirm={confirmToggle} loading={busy} tone={toggling?.status === 'ACTIVE' ? 'danger' : 'primary'}
        confirmLabel={toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} title={`${toggling?.status === 'ACTIVE' ? 'Deactivate' : 'Activate'} ${toggling?.name ?? ''}?`}
        message={toggling?.status === 'ACTIVE' ? 'They will be signed out immediately and cannot log in. Reassign their classes so attendance can still be taken.' : 'They will be able to log in again.'} />
    </>
  );
}
