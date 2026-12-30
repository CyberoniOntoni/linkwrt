// Export and Import of the port forwards, and the last update and log of Dynamic DNS (issue 108).
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DynamicDnsPage } from '@/features/dynamic-dns/page';
import type { FirewallData } from '@/features/firewall/api';
import { TransferButtons } from '@/features/port-forwards/transfer-buttons';
import type { Change } from '@/lib/api/uci';

vi.mock('@/lib/ubus', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  call: (_object: string, method: string) =>
    Promise.resolve(
      method === 'log'
        ? { lines: ['120000 : update started', '120001 : update successful'] }
        : {
            services: [
              { '.name': 'home', enabled: '1', domain: 'home.example.net', service_name: 'duckdns.org', password_set: true },
            ],
            installed: true,
            last: { home: { age: 7300, address: '203.0.113.7' } },
          },
    ),
}));

afterEach(cleanup);

const data = {
  cfg: {
    zones: [
      { name: 'lan', networks: ['lan'], masq: false },
      { name: 'wan', networks: ['wan'], masq: true },
    ],
    redirects: [],
  },
  routerIp: '192.168.1.1',
  networks: [{ name: 'lan', zone: 'lan', ipv4: { address: '192.168.1.1', prefix: 24 } }],
  devices: [],
  sections: [],
} as unknown as FirewallData;

test('an import shows what it adds and what it leaves out, before it saves', async () => {
  const saved = vi.fn<(changes: Change[]) => void>();
  const screen = await render(
    <TooltipProvider>
      <TransferButtons data={data} busy={false} onApply={saved} />
    </TooltipProvider>,
  );
  await expect.element(screen.getByRole('button', { name: 'Export' })).toBeDisabled();
  const file = new File(
    [
      JSON.stringify({
        port_forwards: [
          { name: 'Plex', proto: 'tcp', port: '32400', to: '192.168.1.20' },
          { name: 'Everything', to: '192.168.1.20', every_port: true },
        ],
      }),
    ],
    'port-forwards.json',
  );
  await userEvent.upload(screen.getByLabelText('File with port forwards'), file);
  await expect.element(page.getByText('Left out: Opens every port. Add it by hand.')).toBeVisible();
  expect(saved).not.toHaveBeenCalled();
  await page.getByRole('button', { name: 'Import 1' }).click();
  expect(saved.mock.calls[0]?.[0]).toMatchObject([{ op: 'add', type: 'redirect', values: { src_dport: '32400' } }]);
});

test('another file says so', async () => {
  const screen = await render(
    <TooltipProvider>
      <TransferButtons data={data} busy={false} onApply={() => undefined} />
    </TooltipProvider>,
  );
  await userEvent.upload(screen.getByLabelText('File with port forwards'), new File(['config redirect'], 'firewall'));
  await expect.element(page.getByText('This is not a file from Export on this page.')).toBeVisible();
});

test('Dynamic DNS says when it sent the address, and shows its log', async () => {
  const screen = await render(
    <TooltipProvider>
      <DynamicDnsPage />
    </TooltipProvider>,
  );
  await vi.waitFor(() => {
    expect(document.body.innerText).toContain('Last update 2 h ago · 203.0.113.7');
  });
  await screen.getByRole('button', { name: 'Log', exact: true }).click();
  await vi.waitFor(() => {
    expect(document.querySelector('pre')?.innerText).toContain('update successful');
  });
});
