import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { Verdict } from '@/components/charts/find-place';
import { TooltipProvider } from '@/components/ui/tooltip';
import type * as Api from '@/features/wifi-uplink/api';
import { WifiUplinkCard } from '@/features/wifi-uplink/card';
import type * as Wireless from '@/lib/api/wireless';
import type * as Ubus from '@/lib/ubus';

const router = vi.hoisted((): { data: unknown; login: Record<string, unknown>; asked: string[] } => ({
  data: undefined,
  login: {},
  asked: [],
}));
const stations = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/wireless', async (importOriginal) => ({
  ...(await importOriginal<typeof Wireless>()),
  getStations: stations,
}));
vi.mock('@/lib/ubus', async (importOriginal) => ({
  ...(await importOriginal<typeof Ubus>()),
  call: (object: string, method: string) => {
    if (object !== 'milkflint.wifilogin') return Promise.reject(new Error(object));
    if (method !== 'status') router.asked.push(method);
    if (method === 'open') router.login = { ...router.login, open: 600 };
    if (method === 'close') router.login = { ...router.login, open: 0 };
    return Promise.resolve(router.login);
  },
}));
vi.mock('@/features/wifi-uplink/api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  loadUplink: () => Promise.resolve(router.data),
}));

const saved = {
  section: 'milk_uplink',
  network: 'wwan',
  radio: 'radio0',
  ssid: 'Phone',
  security: 'psk2',
  key: 'phone-password',
  failover: true,
  enabled: true,
};
const wwan = (up: boolean, address?: string): unknown => ({
  interface: 'wwan',
  up,
  proto: 'dhcp',
  'ipv4-address': address === undefined ? [] : [{ address, mask: 24 }],
});
const lan = { interface: 'lan', up: true, proto: 'static', 'ipv4-address': [{ address: '192.168.1.1', mask: 24 }] };
const base = {
  configs: { wireless: [], network: [], firewall: [], mwan3: [], milkflint: [] },
  saved,
  radios: [{ name: 'radio0', band: '2g', enabled: true }],
  interfaces: [lan, wwan(false)],
  link: undefined as unknown,
  service: { installed: true, enabled: true, running: true },
};

beforeEach(() => {
  router.data = base;
  router.login = { state: 'online', ssid: 'Phone', url: null, vpn: false, open: 0 };
  router.asked = [];
});
afterEach(async () => {
  await cleanup();
});
const show = () =>
  render(
    <TooltipProvider>
      <WifiUplinkCard />
    </TooltipProvider>,
  );

test('away: it says so, also when the radio shows an address of its own', async () => {
  router.data = { ...base, link: { bssid: '42:00:00:00:00:00' } };
  const screen = await show();
  await expect.element(screen.getByText('Not joined')).toBeVisible();
  await expect.element(screen.getByText('Find a better place')).not.toBeInTheDocument();
  await expect.element(screen.getByText(/your own Wi-Fi goes on/)).toBeVisible();
});

test('a search reads only the joined radio, clears stale readings and stops', async () => {
  router.data = { ...base, ifname: 'sta0', link: { signal: -66 } };
  stations
    .mockReset()
    .mockResolvedValueOnce([{ mac: 'a', signal: -66 }])
    .mockRejectedValue(new Error('offline'));
  const screen = await show();
  await expect.element(screen.getByText('2.4 GHz')).toBeVisible();
  expect(stations).not.toHaveBeenCalled();
  await screen.getByRole('button', { name: 'Find a better place' }).click();
  await expect.element(screen.getByText('Good')).toBeVisible();
  expect(stations).toHaveBeenCalledWith('sta0', expect.any(AbortSignal));
  await expect.element(screen.getByText(/Can’t reach the router/), { timeout: 5000 }).toBeVisible();
  await expect.element(screen.getByText('Good')).not.toBeInTheDocument();
  await screen.getByRole('button', { name: 'Stop' }).click();
  const count = stations.mock.calls.length;
  await new Promise((done) => setTimeout(done, 1100));
  expect(stations).toHaveBeenCalledTimes(count);
});

test('a strong signal is good enough, also when another spot was better', async () => {
  const spot = { history: [], average: -52, best: -45, result: 'weaker' as const };
  const screen = await render(<Verdict place={spot} strong />);
  await expect.element(screen.getByText('Strong signal. You can stop here.')).toBeVisible();
  await screen.rerender(<Verdict place={spot} strong={false} />);
  await expect.element(screen.getByText(/Weaker here by 7 dB/)).toBeVisible();
});

test('a hidden tab pauses the search and an empty reply means lost Wi-Fi', async () => {
  router.data = { ...base, ifname: 'sta0', link: { signal: -66 } };
  stations.mockReset().mockResolvedValue([]);
  const screen = await show();
  await screen.getByRole('button', { name: 'Find a better place' }).click();
  await expect.element(screen.getByText(/Lost Wi-Fi/), { timeout: 5000 }).toBeVisible();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  try {
    document.dispatchEvent(new Event('visibilitychange'));
    const count = stations.mock.calls.length;
    await new Promise((done) => setTimeout(done, 1100));
    expect(stations).toHaveBeenCalledTimes(count);
  } finally {
    hidden.mockRestore();
  }
});

test('joined and without an address, then ready', async () => {
  router.data = { ...base, link: { bssid: '02:00:00:00:00:09', signal: -40 } };
  const first = await show();
  await expect.element(first.getByText('Waiting for an address')).toBeVisible();
  await cleanup();
  router.data = {
    ...base,
    interfaces: [lan, wwan(true, '10.77.0.50')],
    link: { bssid: '02:00:00:00:00:09', signal: -40 },
  };
  const second = await show();
  await expect.element(second.getByText('Ready')).toBeVisible();
  await expect.element(second.getByText(/10\.77\.0\.50/)).toBeVisible();
});

test('the same addresses on both sides are a warning', async () => {
  router.data = { ...base, interfaces: [lan, wwan(true, '192.168.1.77')], link: { signal: -40 } };
  const screen = await show();
  await expect.element(screen.getByText('Both networks use the same addresses')).toBeVisible();
});

test('a router without Wi-Fi has no card', async () => {
  router.data = { ...base, saved: undefined, radios: [] };
  const screen = await show();
  await new Promise((done) => setTimeout(done, 300));
  await expect.element(screen.getByText('Internet over Wi-Fi')).not.toBeInTheDocument();
});

test('a hotel that wants a login: one press, then its page', async () => {
  router.login = { state: 'login', ssid: 'Hotel', url: 'http://10.5.0.1/login', vpn: true, open: 0 };
  const screen = await show();
  await expect.element(screen.getByText('Hotel wants you to sign in first')).toBeVisible();
  await expect.element(screen.getByRole('link', { name: 'Send Through a VPN' })).toBeVisible();
  await screen.getByRole('button', { name: 'Sign in…' }).click();
  const page = screen.getByRole('link', { name: 'Open the sign-in page' });
  await expect.element(page).toHaveAttribute('href', 'http://10.5.0.1/login');
  await expect.element(screen.getByText(/10 minutes at most/)).toBeVisible();
  await screen.getByRole('button', { name: 'Stop' }).click();
  await expect.element(screen.getByRole('button', { name: 'Sign in…' })).toBeVisible();
  expect(router.asked).toEqual(['open', 'close']);
});

test('a network that lets everybody through says nothing about a login', async () => {
  const screen = await show();
  await expect.element(screen.getByText('Internet over Wi-Fi')).toBeVisible();
  await expect.element(screen.getByText(/sign in first/)).not.toBeInTheDocument();
});
