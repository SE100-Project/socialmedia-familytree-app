import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eventsApi, type EventView } from './events-api';

describe('events-api', () => {
  const requests: { url: string; method: string; body: unknown }[] = [];
  let respond: (url: URL) => unknown = () => ({});

  beforeEach(() => {
    vi.stubEnv('VITE_USE_MOCK', 'false');
    requests.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://localhost');
        requests.push({
          url: `${url.pathname.replace(/^\/api/, '')}${url.search}`,
          method: init?.method ?? 'GET',
          body: init?.body ? JSON.parse(String(init.body)) : undefined,
        });
        return new Response(JSON.stringify(respond(url)), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const item = (id: string) => ({ id }) as EventView;

  it('đi theo con trỏ tới hết, mỗi trang 100 kỳ', async () => {
    respond = (url) =>
      url.searchParams.get('cursor')
        ? { items: [item('c')], nextCursor: null }
        : { items: [item('a'), item('b')], nextCursor: 'b:2027-01-02' };
    const events = await eventsApi.listEvents({
      from: '2026-12-30',
      to: '2027-12-29',
      kind: 'LICH_GIO',
      includeCancelled: false,
    });
    expect(events.map((e) => e.id)).toEqual(['a', 'b', 'c']);
    expect(requests).toHaveLength(2);
    const first = new URL(requests[0].url, 'http://x').searchParams;
    expect(Object.fromEntries(first)).toEqual({
      from: '2026-12-30',
      to: '2027-12-29',
      kind: 'LICH_GIO',
      limit: '100',
    });
    expect(new URL(requests[1].url, 'http://x').searchParams.get('cursor')).toBe('b:2027-01-02');
  });

  it('con trỏ lặp lại thì dừng, không quay vòng', async () => {
    respond = () => ({ items: [item('a')], nextCursor: 'a:1' });
    await eventsApi.listEvents({ from: '2026-12-30', to: '2027-12-29' });
    expect(requests).toHaveLength(2);
  });

  it('hủy kèm lý do, đồng bộ theo chi', async () => {
    await eventsApi.cancelEvent('ev 1', 'Mưa bão');
    await eventsApi.cancelEvent('ev-2');
    await eventsApi.syncMemorials('chi-1');
    expect(requests.map(({ url, method, body }) => [method, url, body])).toEqual([
      ['POST', '/events/ev%201/cancel', { reason: 'Mưa bão' }],
      ['POST', '/events/ev-2/cancel', {}],
      ['POST', '/events/memorials/sync', { branchId: 'chi-1' }],
    ]);
  });
});
