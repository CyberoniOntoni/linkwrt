// Live Traffic opens with the view and the refresh rate that were chosen last.
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import type * as Api from '@/features/traffic-flow/api';
import { TrafficFlowPage } from '@/features/traffic-flow/page';

vi.mock('@/features/traffic-flow/api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  getTrafficSnapshot: () =>
    Promise.resolve({
      ts: 1,
      geoSource: 'none',
      geoFetch: '',
      homeCc: 'DK',
      wan: { device: 'eth1', downMbps: 0, upMbps: 0, latencyMs: null },
      cpu: { total: 1, cores: [1] },
      sqm: { enabled: false, delayMs: 0, drops: 0, backlogBytes: 0, downMbps: 0, upMbps: 0 },
      offload: false,
      totalFlows: 0,
      matchedFlows: 0,
      truncated: false,
      totalCountries: 0,
      categories: { web: 0, quic: 0, gaming: 0, dns: 0, vpn: 0, other: 0 },
      countries: [],
      asns: [],
      tcpPorts: [],
      udpPorts: [],
      devices: [],
      flows: [],
      probes: [],
    }),
}));

afterEach(async () => {
  await cleanup();
  localStorage.removeItem('milkflint.traffic.view');
  localStorage.removeItem('milkflint.traffic.refresh');
});

test('the chosen view is there again', async () => {
  const first = await render(<TrafficFlowPage />);
  await expect.element(first.getByRole('radio', { name: 'Globe + Flow' })).toBeChecked();
  await first.getByRole('radio', { name: '2D Map' }).click();
  await first.getByRole('radio', { name: '5s' }).click();
  await cleanup();
  const again = await render(<TrafficFlowPage />);
  await expect.element(again.getByRole('radio', { name: '2D Map' })).toBeChecked();
  await expect.element(again.getByRole('radio', { name: '5s', exact: true })).toBeChecked();
});

test('a value that nobody knows gives the usual view', async () => {
  localStorage.setItem('milkflint.traffic.view', 'cube');
  const screen = await render(<TrafficFlowPage />);
  await expect.element(screen.getByRole('radio', { name: 'Globe + Flow' })).toBeChecked();
});
