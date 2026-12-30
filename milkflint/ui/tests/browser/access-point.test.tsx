import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ModePage } from '@/features/mode/page';
import type * as Ubus from '@/lib/ubus';

type Obj = Record<string, unknown>;
const router = vi.hoisted((): { uplink: Obj | null } => ({ uplink: null }));

vi.mock('@/lib/ubus', async (importOriginal) => {
  const real = await importOriginal<typeof Ubus>();
  return {
    ...real,
    call: (object: string, method: string, _params: Obj, schema: { parse: (v: unknown) => unknown }) =>
      Promise.resolve().then(() => {
        if (`${object} ${method}` !== 'milkflint.mode status')
          throw new real.UbusError(object, method, real.UbusStatus.methodNotFound);
        return schema.parse({
          now: 1000,
          mode: 'router',
          switching: false,
          last: null,
          wan_port: 'eth1',
          lan: { proto: 'static', ipaddr: '192.168.1.1/24', dns: [] },
          lan_now: { up: true, ipaddr: '192.168.1.1', prefix: 24 },
          uplink: router.uplink,
          bridge_offload: false,
          bridge_offload_available: true,
        });
      }),
  };
});

afterEach(async () => {
  await cleanup();
});

const open = async (): Promise<Awaited<ReturnType<typeof render>>> => {
  const screen = await render(
    <TooltipProvider>
      <ModePage />
    </TooltipProvider>,
  );
  await screen.getByRole('radio', { name: /access point/i }).click();
  return screen;
};

test('without a main router on the WAN port, the page says so before the switch', async () => {
  router.uplink = null;
  const screen = await open();
  await expect.element(screen.getByText('No main router on the WAN port')).toBeVisible();
  await expect.element(screen.getByText(/goes back to router mode\s+at 192\.168\.1\.1 by itself/)).toBeVisible();
});

test('with a main router there, no warning', async () => {
  router.uplink = { up: true, ipaddr: '192.168.0.57', prefix: 24, gateway: '192.168.0.1' };
  const screen = await open();
  await expect.element(screen.getByText(/goes back to router mode\s+at 192\.168\.1\.1 by itself/)).toBeVisible();
  expect(screen.getByText('No main router on the WAN port').elements()).toHaveLength(0);
});

test('a main router with the same address: the page says that it can’t be opened after going back', async () => {
  router.uplink = { up: false, gateway: '192.168.1.1' };
  const screen = await open();
  await expect.element(screen.getByText(/the address of your main router/)).toBeVisible();
});
