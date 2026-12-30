// The LAN page's answer: the router's own address, also where the config has it as a list.
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { LanPage } from '@/features/lan/page';
import type { Section } from '@/lib/api/uci';
import { section } from '../uci-fixture';

const router = vi.hoisted((): { lan: Record<string, string | string[]> } => ({ lan: {} }));

vi.mock('@/lib/api/uci', async (actual) => ({
  ...(await actual<object>()),
  getConfig: (config: string): Promise<Section[]> =>
    Promise.resolve(
      config === 'network'
        ? [section('interface', 'lan', { proto: 'static', ...router.lan })]
        : [section('dhcp', 'lan', { interface: 'lan', start: '100', limit: '150', leasetime: '12h' })],
    ),
}));

afterEach(async () => {
  await cleanup();
});

test.each([
  ['an option', { ipaddr: '10.0.5.1', netmask: '255.255.255.0' }],
  ['a list, as OpenWrt 25.12 writes it', { ipaddr: ['10.0.5.1/24'] }],
])('the router’s address is %s', async (_, lan) => {
  router.lan = lan;
  const screen = await render(
    <TooltipProvider>
      <LanPage />
    </TooltipProvider>,
  );
  await expect.element(screen.getByText('10.0.5.1', { exact: true })).toBeVisible();
  await expect.element(screen.getByText('10.0.5.100', { exact: true })).toBeVisible();
});
