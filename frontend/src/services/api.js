import axios from 'axios';

export const TOKEN_KEY = 'attendance_token';
export const USER_KEY = 'attendance_user';
// Default is the relative address /api: in development the Vite server proxies it to the backend, in production the backend
// serves the app itself. Either way the browser talks to ONE origin (no CORS). A full URL in VITE_API_URL still works.
export const API_BASE_URL = import.meta.env.VITE_API_URL || '/api';

const api = axios.create({ baseURL: API_BASE_URL, timeout: 20000 });

export const readToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };

api.interceptors.request.use((config) => {
  const token = readToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// One place decides what an expired / revoked session looks like: the AuthContext listens to these events.
api.interceptors.response.use(
  (res) => res,
  (error) => {
    const status = error.response?.status;
    const code = error.response?.data?.code;
    const url = error.config?.url || '';
    if (status === 401 && !url.includes('/auth/login')) window.dispatchEvent(new CustomEvent('auth:expired'));
    if (status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') window.dispatchEvent(new CustomEvent('auth:password-change-required'));
    return Promise.reject(error);
  },
);

export default api;
