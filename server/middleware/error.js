import { isProd } from '../config/env.js';

export const notFound = (req, res) => res.status(404).json({ message: `Route not found: ${req.method} ${req.originalUrl.split('?')[0]}` });

export function errorHandler(err, req, res, _next) {
  let status = err.status || err.statusCode || 500;
  let message = err.message || 'Server error';
  if (err.name === 'CastError') { status = 400; message = 'Invalid identifier or value'; }
  else if (err.name === 'ValidationError') { status = 400; message = Object.values(err.errors || {}).map((e) => e.message).join('; ') || 'Validation failed'; }
  else if (err.code === 11000) {
    status = 409;
    const key = Object.keys(err.keyPattern || err.keyValue || {})[0];
    message = key === 'email' ? 'Email already registered' : key === 'prefix' ? 'Restaurant prefix already in use' : key === 'complaintId' ? 'Complaint ID already exists' : key === 'officerCode' ? 'Officer code already in use' : 'A record with this unique value already exists';
  } else if (err.type === 'entity.parse.failed') { status = 400; message = 'Malformed JSON body'; }
  else if (err.type === 'entity.too.large') { status = 413; message = 'Request body too large'; }
  else if (err.name === 'MulterError') { status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400; message = err.code === 'LIMIT_FILE_SIZE' ? 'Image is larger than 5 MB' : `Upload error: ${err.message}`; }
  if (status >= 500) {
    if (process.env.NODE_ENV !== 'test') console.error(isProd() ? `[error] ${err.message}` : err);
    if (isProd()) message = 'Internal server error';
  }
  const body = { message };
  if (err.extra && Object.keys(err.extra).length) Object.assign(body, err.extra);
  res.status(status).json(body);
}
