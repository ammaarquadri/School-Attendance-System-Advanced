import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { GraduationCap, Eye, EyeOff, LogIn } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useForm } from '../hooks/useForm.js';
import { Alert, Button, Input } from '../components/ui/index.jsx';
import { homeFor } from '../lib/format.js';
import { getErrorCode, retryAfterSeconds } from '../lib/errors.js';
import { required } from '../lib/validators.js';
import { Credit } from '../components/Credit.jsx';

export default function Login() {
  const { user, ready, login, notice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [show, setShow] = useState(false);

  // Fields start empty: there are no prefilled credentials in the form.
  const form = useForm({ username: '', password: '' }, (v) => ({
    username: required(v.username, 'Username'),
    password: required(v.password, 'Password'),
  }));

  if (ready && user) return <Navigate to={homeFor(user)} replace />;

  const onSubmit = form.submit(async ({ username, password }) => {
    try {
      const u = await login(username.trim(), password);
      const dest = location.state?.from && location.state.from.startsWith(u.role === 'ADMIN' ? '/admin' : '/teacher') ? location.state.from : homeFor(u);
      navigate(u.mustChangePassword ? '/account/password' : dest, { replace: true });
    } catch (e) {
      if (getErrorCode(e) === 'TOO_MANY_ATTEMPTS') {
        const s = retryAfterSeconds(e);
        e.response.data.error = `Too many failed attempts. Please wait ${s ? `${Math.ceil(s / 60)} minute(s)` : 'a few minutes'} and try again.`;
      }
      throw e;
    }
  });

  return (
    <div className="flex min-h-screen flex-col bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900">
    <main className="flex flex-1 items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center text-white">
          <div className="mb-4 rounded-2xl bg-indigo-500 p-3 shadow-lg shadow-indigo-900/40"><GraduationCap size={30} /></div>
          <h1 className="text-3xl font-extrabold tracking-tight">Attendly</h1>
          <p className="mt-1 text-sm text-indigo-200">School attendance management</p>
        </div>
        <form onSubmit={onSubmit} noValidate className="space-y-5 rounded-2xl bg-white p-7 shadow-2xl" aria-label="Sign in">
          <div><h2 className="text-xl font-bold text-slate-900">Sign in</h2><p className="mt-1 text-sm text-slate-500">Use the username and password given by your school.</p></div>
          {notice && <Alert tone="info" data-testid="session-notice">{notice}</Alert>}
          {form.formError && <Alert tone="error" data-testid="login-error">{form.formError}</Alert>}
          <Input label="Username" autoComplete="username" autoCapitalize="none" autoFocus {...form.bind('username')} />
          <div className="relative">
            <Input label="Password" type={show ? 'text' : 'password'} autoComplete="current-password" {...form.bind('password')} />
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} className="absolute right-3 top-8 text-slate-400 hover:text-slate-600">{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
          </div>
          <Button type="submit" className="w-full" icon={LogIn} loading={form.submitting}>Sign in</Button>
        </form>
      </div>
    </main>
    <Credit tone="dark" />
    </div>
  );
}
