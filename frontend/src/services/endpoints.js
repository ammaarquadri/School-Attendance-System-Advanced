// Every backend call the UI makes, in one place. Each returns the response body (not the axios response).
import api from './api.js';

const get = async (url, params) => (await api.get(url, { params: clean(params) })).data;
const send = async (method, url, body) => (await api[method](url, body)).data;
// drop empty filters so they are not sent as "?search="
const clean = (p) => (p ? Object.fromEntries(Object.entries(p).filter(([, v]) => v !== '' && v != null)) : undefined);

export const authApi = {
  login: (username, password) => send('post', '/auth/login', { username, password }),
  me: () => get('/auth/me'),
  logout: () => send('post', '/auth/logout', {}),
  logoutAll: () => send('post', '/auth/logout-all', {}),
  changePassword: (currentPassword, newPassword) => send('post', '/auth/change-password', { currentPassword, newPassword }),
};

export const systemApi = {
  health: async () => (await api.get('/health')).data,
  holidayCheck: (date) => get('/holidays/check', { date }),
};

export const teacherApi = {
  dashboard: () => get('/teacher/dashboard'),
  classView: (id, date) => get(`/teacher/classes/${id}/attendance`, { date }),
  submit: (id, date, attendance) => send('post', `/teacher/classes/${id}/attendance`, { date, attendance }),
  history: (id, params) => get(`/teacher/classes/${id}/history`, params),
};

export const adminApi = {
  dashboard: (date) => get('/admin/dashboard', { date }),

  classes: (params) => get('/admin/classes', params),
  classDetail: (id) => get(`/admin/classes/${id}`),
  createClass: (body) => send('post', '/admin/classes', body),
  updateClass: (id, body) => send('put', `/admin/classes/${id}`, body),
  deleteClass: (id) => send('delete', `/admin/classes/${id}`),
  classAttendance: (id, date) => get(`/admin/classes/${id}/attendance`, { date }),
  saveAttendance: (id, body) => send('post', `/admin/classes/${id}/attendance`, body),
  classHistory: (id, params) => get(`/admin/classes/${id}/history`, params),

  students: (params) => get('/admin/students', params),
  student: (id) => get(`/admin/students/${id}`),
  createStudent: (body) => send('post', '/admin/students', body),
  updateStudent: (id, body) => send('put', `/admin/students/${id}`, body),
  setStudentActive: (id, active) => send('patch', `/admin/students/${id}/${active ? 'activate' : 'deactivate'}`),
  studentAttendance: (id, params) => get(`/admin/students/${id}/attendance`, params),

  teachers: (params) => get('/admin/teachers', params),
  createTeacher: (body) => send('post', '/admin/teachers', body),
  updateTeacher: (id, body) => send('put', `/admin/teachers/${id}`, body),
  setTeacherActive: (id, active) => send('patch', `/admin/teachers/${id}/${active ? 'activate' : 'deactivate'}`),
  resetTeacherPassword: (id, newPassword) => send('post', `/admin/teachers/${id}/reset-password`, { newPassword }),

  holidays: (params) => get('/admin/holidays', params),
  createHoliday: (body) => send('post', '/admin/holidays', body),
  updateHoliday: (id, body) => send('put', `/admin/holidays/${id}`, body),
  deleteHoliday: (id) => send('delete', `/admin/holidays/${id}`),

  notifications: (params) => get('/admin/notifications', params),
  retryNotification: (id) => send('post', `/admin/notifications/${id}/retry`),

  attendanceAudit: (params) => get('/admin/attendance-audit', params),
  auditLog: (params) => get('/admin/audit-log', params),
};
