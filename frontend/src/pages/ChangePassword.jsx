import { useNavigate } from 'react-router-dom';
import { KeyRound } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useForm } from '../hooks/useForm.js';
import { authApi } from '../services/endpoints.js';
import { Alert, Button, Card, Input, PageHeader } from '../components/ui/index.jsx';
import { homeFor } from '../lib/format.js';
import { required, validatePassword } from '../lib/validators.js';

export default function ChangePassword() {
  const { user, markPasswordChanged } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const forced = user.mustChangePassword;

  const form = useForm({ currentPassword: '', newPassword: '', confirm: '' }, (v) => ({
    currentPassword: required(v.currentPassword, 'Current password'),
    newPassword: validatePassword(v.newPassword, { username: user.username })
      || (v.newPassword === v.currentPassword ? 'The new password must be different from the current one' : ''),
    confirm: v.confirm !== v.newPassword ? 'Passwords do not match' : '',
  }));

  const onSubmit = form.submit(async (v) => {
    await authApi.changePassword(v.currentPassword, v.newPassword);
    markPasswordChanged();
    toast.success('Password changed.');
    form.reset({ currentPassword: '', newPassword: '', confirm: '' });
    navigate(homeFor(user), { replace: true });
  });

  return (
    <div className="mx-auto max-w-lg">
      <PageHeader eyebrow="Account" title="Change password" subtitle={`Signed in as ${user.username}`} />
      {forced && <Alert tone="warning" title="You must choose a new password" className="mb-4" data-testid="forced-change">Your account uses a temporary password. Set your own password to continue.</Alert>}
      <Card className="p-6">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {form.formError && <Alert tone="error">{form.formError}</Alert>}
          <Input label="Current password" type="password" autoComplete="current-password" {...form.bind('currentPassword')} />
          <Input label="New password" type="password" autoComplete="new-password" hint="At least 8 characters, with a letter and a number." {...form.bind('newPassword')} />
          <Input label="Confirm new password" type="password" autoComplete="new-password" {...form.bind('confirm')} />
          <Button type="submit" icon={KeyRound} loading={form.submitting}>Update password</Button>
        </form>
      </Card>
    </div>
  );
}
