/** Turns anything thrown by axios into text a school administrator can act on. */
export function getErrorMessage(err, fallback = 'Something went wrong. Please try again.') {
  if (!err) return fallback;
  if (err.response) {
    const data = err.response.data;
    if (data && typeof data.error === 'string') return data.error;
    if (err.response.status >= 500) return 'The server had a problem. Please try again in a moment.';
    return fallback;
  }
  if (err.code === 'ECONNABORTED') return 'The server took too long to respond. Please try again.';
  if (err.request || err.message === 'Network Error') return 'Cannot reach the server. Check that the backend is running and your connection is working.';
  return err.message || fallback;
}

export const getErrorCode = (err) => err?.response?.data?.code ?? null;
export const getStatus = (err) => err?.response?.status ?? null;

/** Field-level messages from a 400 VALIDATION_ERROR: { fieldName: message } */
export function getFieldErrors(err) {
  const fields = err?.response?.data?.details?.fields;
  return fields && typeof fields === 'object' ? fields : {};
}

export const retryAfterSeconds = (err) => {
  // the backend repeats the wait in the body because browsers hide Retry-After from cross-origin pages
  const n = Number(err?.response?.data?.details?.retryAfterSeconds ?? err?.response?.headers?.['retry-after']);
  return Number.isFinite(n) ? n : null;
};
