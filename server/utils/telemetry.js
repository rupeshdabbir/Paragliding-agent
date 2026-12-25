/**
 * Lightweight Structured Telemetry & Request Correlation IDs
 *
 * Attaches an `x-request-id` header to every Express request, logs compact
 * latency/status telemetry on finish, and exposes `logTelemetry(event, fields)`
 * for AI streaming, fallback cascades, and external API health diagnostics.
 */

import crypto from 'node:crypto';

export function createRequestId() {
    return crypto.randomBytes(4).toString('hex');
}

/**
 * Emit a structured single-line JSON telemetry log (easy to grep locally or ingest in prod).
 */
export function logTelemetry(event, fields = {}, level = 'info') {
    const record = {
        ts: new Date().toISOString(),
        level,
        event,
        ...fields,
    };
    const line = JSON.stringify(record);
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
}

/**
 * Express middleware that assigns a correlation ID and logs latency/status on completion.
 */
export function requestTelemetryMiddleware(req, res, next) {
    const reqId = String(req.headers['x-request-id'] || createRequestId()).slice(0, 32);
    req.reqId = reqId;
    res.setHeader('x-request-id', reqId);

    const startMs = Date.now();
    res.on('finish', () => {
        if (process.env.NODE_ENV === 'test') return;
        const durationMs = Date.now() - startMs;
        const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
        logTelemetry('http_request', {
            reqId,
            method: req.method,
            path: req.originalUrl?.split('?')[0] || req.path,
            status: res.statusCode,
            durationMs,
        }, level);
    });

    next();
}
