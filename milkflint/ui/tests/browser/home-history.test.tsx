// Home's graphs when a person opens another page and comes back.
import type { ReactElement } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { useDashboard } from '@/features/dashboard/use-dashboard';
import type * as Network from '@/lib/api/network';
import type * as StatsApi from '@/lib/api/stats';
import type * as System from '@/lib/api/system';
import type * as Uci from '@/lib/api/uci';
import type * as Wireless from '@/lib/api/wireless';

const MBIT = 125_000;
/** The router's counter goes on, whatever page is open: 8 Mbit/s. */
const started = Date.now();
const received = (): number => 1_000_000 + ((Date.now() - started) / 1000) * 8 * MBIT;
const router = vi.hoisted(() => ({ slow: false }));

vi.mock('@/lib/api/network', async (importOriginal) => ({
  ...(await importOriginal<typeof Network>()),
  getDevices: () => Promise.resolve({ wan: { type: 'network device', statistics: { rx_bytes: received(), tx_bytes: 5 } } }),
  getInterfaces: () => Promise.resolve([{ interface: 'wan', up: true, device: 'wan', l3_device: 'wan', proto: 'dhcp' }]),
  getLeases: () => Promise.resolve([]),
  getHostHints: () => Promise.resolve({}),
  getNeighbors: () => Promise.resolve([]),
  getBuiltinPorts: () => Promise.resolve([]),
}));
vi.mock('@/lib/api/stats', async (importOriginal) => ({
  ...(await importOriginal<typeof StatsApi>()),
  getStats: () => Promise.resolve({ cpu: [], temperatures: [], conntrack: { count: 1, max: 10 } }),
  getSqmStatus: () => Promise.resolve(undefined),
}));
vi.mock('@/lib/api/system', async (importOriginal) => ({
  ...(await importOriginal<typeof System>()),
  getBoard: () => Promise.resolve({ hostname: 'router' }),
  // the slow answer holds back the whole poll
  getInfo: () =>
    new Promise((done) => {
      setTimeout(
        () => {
          done({ localtime: 1, uptime: 1, load: [0, 0, 0], memory: { total: 10, free: 5, shared: 0, buffered: 0 } });
        },
        router.slow ? 1500 : 0,
      );
    }),
}));
vi.mock('@/lib/api/uci', async (importOriginal) => ({
  ...(await importOriginal<typeof Uci>()),
  getConfig: () => Promise.resolve([]),
}));
vi.mock('@/lib/api/wireless', async (importOriginal) => ({
  ...(await importOriginal<typeof Wireless>()),
  getWirelessStatus: () => Promise.resolve({}),
  getAccessPoints: () => Promise.resolve([]),
}));
vi.mock('@/features/clients/mesh', () => ({ getMeshLinks: () => Promise.resolve([]) }));

function Points(): ReactElement {
  const { data } = useDashboard();
  const speeds = (data?.history ?? []).map((s) => (s.wanDown === undefined ? '-' : String(Math.round(s.wanDown / 1e6))));
  return <p aria-label="points">{speeds.join(' ')}</p>;
}
const points = (): string[] =>
  page
    .getByLabelText('points')
    .element()
    .textContent.split(' ')
    .filter((p) => p !== '');
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

afterEach(async () => {
  await cleanup();
});

test('the points are still there after another page, at once, and the time away is filled in', { timeout: 30_000 }, async () => {
  await render(<Points />);
  await expect.poll(() => points().length, { timeout: 8000 }).toBe(3);
  await cleanup();
  await pause(7000);

  // it does not wait for the router
  router.slow = true;
  await render(<Points />);
  expect(points()).toHaveLength(3);

  await expect.poll(() => points().length, { timeout: 8000 }).toBeGreaterThanOrEqual(6);
  // the first point of all has nothing to compare with; each of the others has the speed of the line
  expect(points()[0]).toBe('-');
  // (a bit less for the one that the slow answer held back)
  for (const speed of points().slice(1)) expect(['7', '8']).toContain(speed);
});
