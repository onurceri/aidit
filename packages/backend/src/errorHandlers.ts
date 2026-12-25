import type { Request, Response, NextFunction } from 'express';

/** Client errors raised by Express and body-parser, keyed by the status they carry. */
const CLIENT_ERRORS: Record<number, { error: string; message: string }> = {
  400: { error: 'bad_request', message: 'The request could not be read' },
  413: { error: 'payload_too_large', message: 'Request body is too large' },
  415: { error: 'unsupported_media_type', message: 'Unsupported charset or content encoding' },
};

export function apiNotFound(_req: Request, res: Response): void {
  res.status(404).json({ error: 'not_found', message: 'Unknown API route' });
}

/**
 * Last-resort handler. Express's default one answers with an HTML page that
 * includes the stack trace and local file paths.
 */
export function errorHandler(err: unknown, req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const { status, statusCode, type } = (err ?? {}) as {
    status?: number;
    statusCode?: number;
    type?: string;
  };
  const code = status ?? statusCode ?? 500;

  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid_json', message: 'Request body is not valid JSON' });
  } else if (err instanceof URIError) {
    res.status(400).json({ error: 'invalid_uri', message: 'Malformed URL encoding' });
  } else if (code >= 400 && code < 500) {
    res.status(code).json(CLIENT_ERRORS[code] ?? CLIENT_ERRORS[400]);
  } else {
    console.error(`[server] ${req.method} ${req.path} failed:`, err);
    res.status(500).json({ error: 'internal_error', message: 'Internal server error' });
  }
}
