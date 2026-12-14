import { afterEach, describe, expect, it } from 'vitest';
import { authorizeCronRequest } from './cron';

describe('authorizeCronRequest', () => {
  afterEach(() => {
    delete process.env.AUTOMATION_CRON_SECRET;
    delete process.env.CRON_SECRET;
  });

  it('returns 503 when neither secret is configured', () => {
    const res = authorizeCronRequest(new Request('http://localhost/api/tasks/cron'));
    expect(res?.status).toBe(503);
  });

  it('accepts x-cron-secret matching AUTOMATION_CRON_SECRET', () => {
    process.env.AUTOMATION_CRON_SECRET = 'auto-secret';
    const res = authorizeCronRequest(
      new Request('http://localhost/api/tasks/cron', {
        headers: { 'x-cron-secret': 'auto-secret' },
      }),
    );
    expect(res).toBeNull();
  });

  it('accepts Authorization: Bearer matching CRON_SECRET', () => {
    process.env.CRON_SECRET = 'vercel-cron-secret';
    const res = authorizeCronRequest(
      new Request('http://localhost/api/tasks/cron', {
        headers: { authorization: 'Bearer vercel-cron-secret' },
      }),
    );
    expect(res).toBeNull();
  });

  it('accepts Authorization: Bearer matching AUTOMATION_CRON_SECRET', () => {
    process.env.AUTOMATION_CRON_SECRET = 'auto-secret';
    const res = authorizeCronRequest(
      new Request('http://localhost/api/tasks/cron', {
        headers: { authorization: 'Bearer auto-secret' },
      }),
    );
    expect(res).toBeNull();
  });

  it('returns 401 when credentials do not match', () => {
    process.env.AUTOMATION_CRON_SECRET = 'auto-secret';
    process.env.CRON_SECRET = 'vercel-cron-secret';
    const res = authorizeCronRequest(
      new Request('http://localhost/api/tasks/cron', {
        headers: { authorization: 'Bearer wrong' },
      }),
    );
    expect(res?.status).toBe(401);
  });
});
