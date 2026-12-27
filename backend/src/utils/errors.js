// Every expected failure in the API is an ApiError. The error handler turns it into
//   { "error": "<human message>", "code": "<MACHINE_CODE>", "details": { ... } }
// ("error" stays a plain string so the existing frontend keeps working.)
export class ApiError extends Error {
  constructor(status, code, message, details, headers) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details) => new ApiError(400, code, message, details);
export const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') => new ApiError(401, code, message);
export const forbidden = (message = 'You do not have permission to do this', code = 'FORBIDDEN', details) => new ApiError(403, code, message, details);
export const notFound = (message = 'Not found', code = 'NOT_FOUND') => new ApiError(404, code, message);
export const conflict = (message, code = 'CONFLICT', details) => new ApiError(409, code, message, details);

/** Express 4 does not catch rejected promises; this wrapper forwards them to the error handler. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
