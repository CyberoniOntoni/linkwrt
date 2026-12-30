// The Internet page, its Wi-Fi card, and Operating Mode, while another line stands in for the WAN port.
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { InternetPage } from '@/features/internet/page';
import { ModePage } from '@/features/mode/page';
import type * as Ubus from '@/lib/ubus';

type Obj = Record<string, unknown>;
const router = vi.hoisted((): { up: string[]; used: string | undefined } => ({ up: [], used: undefined }));

vi.mock('@/lib/ubus', async (importOriginal) => {
  const real = await importOriginal<typeof Ubus>();
  const line = (name: string, device: string, n: number): Obj => ({
    interface: name,
    proto: 'dhcp',
    device,
    metric: n,
    up: router.up.includes(name),
    ...(router.up.includes(name) && {
      'ipv4-address': [{ address: `192.0.${String(n)}.2`, mask: 24 }],
      route: [{ target: '0.0.0.0', mask: 0, nexthop: `192.0.${String(n)}.1` }],
    }),
  });
  const configs: Record<string, Obj> = {
    network: { wan: { '.type': 'interface', '.name': 'wan', proto: 'dhcp', device: 'wan' } },
    wireless: {
      radio0: { '.type': 'wifi-device', '.name': 'radio0', band: '2g' },
      uplink: { '.type': 'wifi-iface', '.name': 'uplink', mode: 'sta', device: 'radio0', network: 'wwan', ssid: 'Phone' },
    },
    mwan3: { all: { '.type': 'rule', '.name': 'all', dest_ip: '0.0.0.0/0', use_policy: 'backup' } },
  };
  const reply = (method: string, params: Obj): unknown => {
    switch (method) {
      case 'network.interface dump':
        return {
          interface: [line('wan', 'wan', 10), line('wan2', 'lan1', 20), line('modem', 'usb0', 30), line('wwan', 'sta0', 40)],
        };
      case 'network.device status':
        return { wan: { carrier: router.up.includes('wan') } };
      case 'uci get':
        return { values: configs[String(params['config'])] ?? {} };
      case 'milkflint.mwan3 service':
        return { installed: true, enabled: true, running: router.used !== undefined };
      case 'mwan3 status':
        return { policies: { ipv4: { backup: [{ interface: router.used, percent: 100 }] } } };
      case 'milkflint.mode status':
        return {
          now: 1,
          mode: 'router',
          switching: false,
          bridge_offload: false,
          bridge_offload_available: false,
          lan: { proto: 'static', dns: [] },
          uplink: router.up.includes('wan')
            ? { up: true, ipaddr: '192.0.10.2', prefix: 24, gateway: '192.0.10.1' }
            : { up: false },
        };
      default:
        return undefined;
    }
  };
  return {
    ...real,
    call: async (object: string, method: string, params: Obj, schema: { parse: (v: unknown) => unknown }) => {
      const answer = await Promise.resolve(reply(`${object} ${method}`, params));
      if (answer === undefined) throw new real.UbusError(object, method, real.UbusStatus.methodNotFound);
      return schema.parse(answer);
    },
  };
});

afterEach(() => cleanup());

test.each([
  {
    up: ['wan', 'wwan'],
    text: 'Automatic (DHCP), through the WAN port.',
    title: 'Internet (WAN port)',
    at: '192.0.10.2',
    card: 'Ready',
  },
  {
    up: ['wwan'],
    text: 'Through Wi-Fi. The WAN port is not connected.',
    title: 'Internet (through Wi-Fi)',
    at: '192.0.40.2',
    card: 'In use',
  },
  {
    up: ['modem', 'wwan'],
    text: 'Through the USB modem or phone. The WAN port is not connected.',
    title: 'Internet (through the USB modem or phone)',
    at: '192.0.30.2',
    card: 'Ready',
  },
  {
    up: ['wan2'],
    text: 'Through the second port. The WAN port is not connected.',
    title: 'Internet (through the second port)',
    at: '192.0.20.2',
    card: 'Not joined',
  },
  // Multi-WAN left a line that has an address and no internet
  {
    up: ['wan', 'wwan'],
    used: 'wwan',
    text: 'Automatic (DHCP), through the WAN port.',
    title: 'Internet (WAN port)',
    at: '192.0.10.2',
    card: 'In use',
  },
  {
    up: [],
    text: 'Check the WAN cable, and the connection settings below.',
    title: 'Internet (WAN port)',
    at: undefined,
    card: 'Not joined',
  },
])('$up, Multi-WAN $used: $text', async ({ up, used, text, title, at, card }) => {
  Object.assign(router, { up, used });
  const screen = await render(
    <TooltipProvider>
      <InternetPage />
      <ModePage />
    </TooltipProvider>,
  );
  await expect.element(screen.getByText(text)).toBeVisible();
  await expect.element(screen.getByText(title, { exact: true })).toBeVisible();
  await expect.element(screen.getByText(card, { exact: true })).toBeVisible();
  if (at === undefined) await expect.element(screen.getByText('No address on it yet.')).toBeVisible();
  else await expect.element(screen.getByText(`${at}/24`, { exact: true })).toHaveLength(2);
});
