// The map of Live Traffic on Home: a picture that does not take the wheel, with the numbers under it.
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { TrafficMapCard } from '@/features/dashboard/traffic-map-card';
import { WidgetInfoContext } from '@/features/dashboard/widget-info';
import { widgets } from '@/features/dashboard/widgets';
import type * as Api from '@/features/traffic-flow/api';

const flow = (cc: string): unknown => ({
  id: cc,
  device: 'PC',
  deviceId: 'aa:bb',
  band: 'mlo',
  srcIp: '192.168.1.5',
  dstIp: '203.0.113.7',
  cc,
  country: '',
  org: 'Example',
  asn: '64500',
  proto: 'tcp',
  port: 443,
  service: 'HTTPS',
  category: 'web',
  inbound: false,
  bytesDown: 1000,
  bytesUp: 1000,
  downBps: 1000,
  upBps: 1000,
});
vi.mock('@/features/traffic-flow/api', async (importOriginal) => ({
  ...(await importOriginal<typeof Api>()),
  getTrafficSnapshot: () =>
    Promise.resolve({
      homeCc: 'DK',
      flows: ['AU', 'US', 'JP', 'BR', 'DE'].map(flow),
      probes: [],
      totalFlows: 51,
      totalCountries: 1,
      truncated: false,
    }),
}));

afterEach(async () => {
  await cleanup();
});

test('it fills its place, says how much there is, and leaves the wheel to the page', async () => {
  await page.viewport(900, 600);
  const def = widgets['traffic-map'];
  const screen = await render(
    <WidgetInfoContext value={{ title: def.title, icon: def.icon, size: def.sizes[0] }}>
      <div style={{ width: 620, height: 340 }}>
        <TrafficMapCard />
      </div>
    </WidgetInfoContext>,
  );
  await expect.element(screen.getByText('51 connections · 1 country')).toBeVisible();
  const canvas = document.querySelector('canvas');
  const box = canvas?.getBoundingClientRect();
  expect(box?.width).toBeGreaterThan(560);
  expect(box?.height).toBeGreaterThan(200);
  expect(document.elementFromPoint((box?.left ?? 0) + 100, (box?.top ?? 0) + 100)).not.toBe(canvas);
  await expect.element(screen.getByRole('link', { name: /Live Traffic/ })).toBeVisible();
});
