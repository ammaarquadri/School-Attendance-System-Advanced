import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import { ToastProvider } from './context/ToastContext.jsx';
import { SystemProvider, useSystem } from './context/SystemContext.jsx';
import Layout from './components/Layout.jsx';
import { Spinner } from './components/ui/index.jsx';
import { homeFor } from './lib/format.js';
import Login from './pages/Login.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import NotFound from './pages/NotFound.jsx';
import TeacherDashboard from './pages/teacher/TeacherDashboard.jsx';
import TeacherClasses from './pages/teacher/TeacherClasses.jsx';
import TakeAttendance from './pages/teacher/TakeAttendance.jsx';
import TeacherHistory from './pages/teacher/TeacherHistory.jsx';
import AdminDashboard from './pages/admin/AdminDashboard.jsx';
import Classes from './pages/admin/Classes.jsx';
import ClassDetail from './pages/admin/ClassDetail.jsx';
import Students from './pages/admin/Students.jsx';
import StudentDetail from './pages/admin/StudentDetail.jsx';
import Teachers from './pages/admin/Teachers.jsx';
import Holidays from './pages/admin/Holidays.jsx';
import Notifications from './pages/admin/Notifications.jsx';
import AuditTrail from './pages/admin/AuditTrail.jsx';

/** Requires a signed-in user; forces the password change screen when the account needs it (temporary password). */
function RequireAuth() {
  const { user, ready } = useAuth();
  const { loaded } = useSystem();
  const location = useLocation();
  if (!ready) return <Spinner label="Checking your session…" />;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  // wait for the first contact with the server: it tells us the school date, so no screen starts with a wrong "today"
  if (!loaded) return <Spinner label="Connecting to the server…" />;
  if (user.mustChangePassword && location.pathname !== '/account/password') return <Navigate to="/account/password" replace />;
  return <Outlet />;
}

function RequireRole({ role }) {
  const { user } = useAuth();
  return user.role === role ? <Outlet /> : <Navigate to={homeFor(user)} replace />;
}

function Home() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;
  return <Navigate to={user ? homeFor(user) : '/login'} replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <SystemProvider>
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route element={<RequireAuth />}>
                <Route element={<Layout />}>
                  <Route path="/account/password" element={<ChangePassword />} />
                  <Route element={<RequireRole role="ADMIN" />}>
                    <Route path="/admin" element={<AdminDashboard />} />
                    <Route path="/admin/classes" element={<Classes />} />
                    <Route path="/admin/classes/:id" element={<ClassDetail />} />
                    <Route path="/admin/students" element={<Students />} />
                    <Route path="/admin/students/:id" element={<StudentDetail />} />
                    <Route path="/admin/teachers" element={<Teachers />} />
                    <Route path="/admin/holidays" element={<Holidays />} />
                    <Route path="/admin/notifications" element={<Notifications />} />
                    <Route path="/admin/audit" element={<AuditTrail />} />
                  </Route>
                  <Route element={<RequireRole role="TEACHER" />}>
                    <Route path="/teacher" element={<TeacherDashboard />} />
                    <Route path="/teacher/classes" element={<TeacherClasses />} />
                    <Route path="/teacher/classes/:id" element={<TakeAttendance />} />
                    <Route path="/teacher/classes/:id/history" element={<TeacherHistory />} />
                  </Route>
                  <Route path="*" element={<NotFound />} />
                </Route>
              </Route>
              <Route path="/" element={<Home />} />
            </Routes>
          </SystemProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
