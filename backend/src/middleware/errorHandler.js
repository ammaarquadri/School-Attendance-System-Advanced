import crypto from 'node:crypto';
import { ApiError } from '../utils/errors.js';

export function requestId(req, res, next) {
  req.id = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.id);
  next();
}

export function notFoundHandler(req, res, next) {
  next(new ApiError(404, 'ROUTE_NOT_FOUND', 'Route not found'));
}

// Translates low-level (database / parser) errors into safe, structured responses.
// Internal messages, SQL and constraint names are NEVER sent to the client.
function translate(err) {
  if (err instanceof ApiError) return err;

  if (err.type === 'entity.parse.failed') return new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON');
  if (err.type === 'entity.too.large') return new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
  if (err.type === 'charset.unsupported' || err.type === 'encoding.unsupported') return new ApiError(415, 'UNSUPPORTED_ENCODING', 'Unsupported character encoding');

  switch (err.code) {
    case '23505': return new ApiError(409, 'CONFLICT', 'This record conflicts with an existing one');
    case '23503': return new ApiError(409, 'REFERENCE_CONFLICT', 'This record is referenced by, or refers to, data that does not allow the change');
    case '23502':
    case '23514': return new ApiError(400, 'INVALID_DATA', 'The data violates a rule of the system');
    case '22021': case '22P05': case '22P02': case '22007': case '22008': case '22003': case '22001':
      return new ApiError(400, 'INVALID_INPUT', 'One or more values are invalid');
    case 'P0001':
      if (err.hint === 'HOLIDAY_BLOCKED') return new ApiError(409, 'HOLIDAY', 'Attendance cannot be recorded on a school holiday');
      return new ApiError(409, 'RULE_VIOLATION', 'The change is not allowed');
    case '40001': case '40P01': return new ApiError(503, 'RETRY', 'The system was busy; please try again');
    default: return null;
  }
}

export function errorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  const { log } = req.app.locals.ctx;
  const api = translate(err);
  if (!api) {
    log.error(`[${req.id}] ${req.method} ${req.originalUrl} -> unhandled error:`, err);
    return res.status(500).json({ error: 'Something went wrong on our side. Please try again.', code: 'INTERNAL_ERROR', requestId: req.id });
  }
  if (api.status >= 500) log.error(`[${req.id}] ${req.method} ${req.originalUrl}:`, err);
  if (api.headers) for (const [k, v] of Object.entries(api.headers)) res.setHeader(k, v);
  const body = { error: api.message, code: api.code };
  if (api.details !== undefined) body.details = api.details;
  if (api.status >= 500) body.requestId = req.id;
  return res.status(api.status).json(body);
}
