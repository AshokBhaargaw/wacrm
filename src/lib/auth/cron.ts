import { timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

function safeEquals(supplied: string, expected: string): boolean {
  const suppliedBuf = Buffer.from(supplied);
  const expectedBuf = Buffer.from(expected);
  return (
    suppliedBuf.length === expectedBuf.length &&
    timingSafeEqual(suppliedBuf, expectedBuf)
  );
}

/**
 * Authorize scheduled cron endpoints (`/api/tasks/cron`,
 * `/api/whatsapp/scheduled/cron`, `/api/automations/cron`, `/api/flows/cron`).
 *
 * Accepts either:
 * - `x-cron-secret: <AUTOMATION_CRON_SECRET>` (external cron / docs convention)
 * - `Authorization: Bearer <CRON_SECRET>` or `Bearer <AUTOMATION_CRON_SECRET>`
 *   (Vercel Cron sends `Authorization: Bearer $CRON_SECRET` automatically).
 *
 * Returns `null` when authorized, or a `NextResponse` (503/401) to return early.
 */
export function authorizeCronRequest(request: Request): NextResponse | null {
  const automationSecret = process.env.AUTOMATION_CRON_SECRET?.trim() || '';
  const vercelSecret = process.env.CRON_SECRET?.trim() || '';

  const configured = [automationSecret, vercelSecret].filter(Boolean);
  if (configured.length === 0) {
    return NextResponse.json({ error: 'cron not configured' }, { status: 503 });
  }

  const xCronSecret = request.headers.get('x-cron-secret') ?? '';
  if (
    xCronSecret &&
    automationSecret &&
    safeEquals(xCronSecret, automationSecret)
  ) {
    return null;
  }

  const authHeader = request.headers.get('authorization') ?? '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (bearerMatch) {
    const token = bearerMatch[1].trim();
    if (token && configured.some((secret) => safeEquals(token, secret))) {
      return null;
    }
  }

  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}
