import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { UsbModemCard } from '@/features/modem/card';
import type * as Uci from '@/lib/api/uci';
import type { Change } from '@/lib/api/uci';
import type * as Ubus from '@/lib/ubus';

type Obj = Record<string, unknown>;
interface Router {
  status: Obj;
  configs: Record<string, Obj>;
  interfaces: unknown[];
  running: boolean;
  staged: unknown[];
  controls: unknown[];
  restart: Obj | Promise<Obj>;
}
const router = vi.hoisted((): Router => ({
  status: {},
  configs: {},
  interfaces: [],
  running: false,
  staged: [],
  controls: [],
  restart: {},
}));

vi.mock('@/lib/ubus', async (importOriginal) => {
  const real = await importOriginal<typeof Ubus>();
  return {
    ...real,
    call: (
      object: string,
      method: string,
      params: Obj,
      schema: { parse: (v: unknown) => unknown },
      options?: { signal?: AbortSignal },
    ) => {
      const reply = (): unknown => {
        switch (`${object} ${method}`) {
          case 'milkflint.modem status':
            return router.status;
          case 'milkflint.modem signal':
            if (params['live'] === true) {
              router.controls.push('live');
              return router.status['live'] ?? {};
            }
            if (router.status['signal'] === false) throw new Error('No answer');
            return router.status['signal'] ?? {};
          case 'milkflint.modem iphone':
            router.controls.push(params['on'] === true ? 'pair' : 'unpair');
            router.status = { ...router.status, pairing: params['on'] === true ? 'on' : 'off' };
            return { ok: true };
          case 'milkflint.modem restart_usb':
            router.controls.push('restart');
            return router.restart;
          case 'uci get':
            return { values: router.configs[String(params['config'])] ?? {} };
          case 'network.interface dump':
            return { interface: router.interfaces };
          case 'milkflint.mwan3 service':
            return { installed: true, enabled: router.running, running: router.running };
          case 'mwan3 status':
            return { policies: { ipv4: { backup: [{ interface: 'modem', percent: 100 }] } } };
          case 'milkflint.mwan3 control':
            router.controls.push(params['action']);
            return { ok: true };
          default:
            throw new real.UbusError(object, method, real.UbusStatus.methodNotFound);
        }
      };
      if (params['live'] === true && router.status['live'] === 'hang')
        return new Promise((_, reject) => options?.signal?.addEventListener('abort', reject));
      return Promise.resolve()
        .then(reply)
        .then((v) => schema.parse(v));
    },
  };
});

vi.mock('@/lib/api/uci', async (importOriginal) => ({
  ...(await importOriginal<typeof Uci>()),
  stage: (changes: readonly Change[]) => {
    router.staged.push(...changes);
    return Promise.resolve();
  },
  applyUnchecked: () => Promise.resolve(true),
  applyWithRollback: () => Promise.resolve(true),
  confirm: () => Promise.resolve(),
  firewallError: () => Promise.resolve(undefined),
}));

const phone = { netdev: 'usb0', proto: 'dhcp', control: '', maker: 'Google', product: 'Pixel 9', usb_id: '18d1:4eeb' };
const stick = {
  netdev: 'wwan0',
  proto: 'qmi',
  control: '/dev/cdc-wdm0',
  maker: 'Quectel',
  product: 'EG25-G',
  usb_id: '2c7c:0125',
};

const lan = { interface: 'lan', up: true, proto: 'static', 'ipv4-address': [{ address: '192.168.8.1', mask: 24 }] };

beforeEach(() => {
  router.status = { devices: [phone], iphone: false, pairing: 'off', dialers: { qmi: true, mbim: true } };
  router.configs = {
    network: { wan: { '.type': 'interface', '.name': 'wan', proto: 'dhcp', device: 'wan' } },
    firewall: { wan: { '.type': 'zone', '.name': 'wan', name: 'wan', network: ['wan'] } },
    mwan3: {},
  };
  router.interfaces = [lan];
  router.running = false;
  router.staged = [];
  router.controls = [];
});

afterEach(async () => {
  await cleanup();
});

const card = () =>
  render(
    <TooltipProvider>
      <UsbModemCard />
    </TooltipProvider>,
  );

test('a phone becomes the backup without typing anything, and Multi-WAN is turned on', async () => {
  const screen = await card();
  await expect.element(screen.getByText('Google Pixel 9')).toBeVisible();
  await screen.getByRole('button', { name: 'Use as backup…' }).click();
  await expect.element(screen.getByLabelText('APN')).not.toBeInTheDocument();
  await screen.getByRole('button', { name: 'Use as backup', exact: true }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(router.staged).toContainEqual({
    op: 'set',
    config: 'firewall',
    section: 'wan',
    values: { network: ['wan', 'modem'] },
  });
  expect(router.controls).toEqual(['enable']);
});

test('the mobile network, even when the modem has let its data session go idle', async () => {
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
  };
  router.interfaces = [{ interface: 'modem', up: true, proto: 'dhcp' }];
  router.status = {
    ...router.status,
    devices: [{ ...phone, maker: 'Huawei', product: 'E8372', usb_id: '12d1:0001' }],
    signal: {
      age: 1,
      check: { age: 61, ok: true },
      reading: {
        generation: '2G',
        network: 'EDGE',
        dbm: -103,
        operator: '<b>Mobile</b>',
        roaming: true,
        bytes: 327155712,
        connected: false,
      },
    },
  };
  const screen = await card();
  await expect.element(screen.getByText('Ready')).toBeVisible();
  await expect.element(screen.getByText(/checked 1 min ago/)).toBeVisible();
  await expect.element(screen.getByText('EDGE')).toBeVisible();
  await expect.element(screen.getByText('Weak')).toBeVisible();
  await expect.element(screen.getByText('−103 dBm')).toBeVisible();
  await expect.element(screen.getByText('<b>Mobile</b>')).toBeVisible();
  await expect.element(screen.getByText('Roaming')).toBeVisible();
  await expect.element(screen.getByText('312 MB')).toBeVisible();
  await expect.element(screen.getByText('No active data session')).toBeVisible();
  await expect.element(screen.getByText('Weak 2G signal. Try the modem closer to a window.')).toBeVisible();
  await expect.element(screen.getByText('The modem may be slow')).toBeVisible();
});

test('only a search asks for live readings, and it stays open without an answer', async () => {
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
  };
  router.interfaces = [{ interface: 'modem', up: true, proto: 'dhcp' }];
  router.status['signal'] = { age: 57, reading: { generation: '4G', dbm: -108 } };
  router.status['live'] = { sample: { generation: '4G', dbm: -96, sinr: 11, time: 10, age: 0 } };
  const screen = await card();
  const find = screen.getByRole('button', { name: 'Find a better place' });
  await expect.element(find).toBeVisible();
  expect(router.controls).toEqual([]);
  await find.click();
  await expect.element(screen.getByText(/4G, SINR 11/)).toBeVisible();
  await expect.element(screen.getByText('Good')).toBeVisible();
  router.status['live'] = { sample: { generation: '3G', dbm: -97, time: 11, age: 0 } };
  await expect.element(screen.getByText('Now on 3G. Look for a spot with 4G.')).toBeVisible();
  await expect.element(screen.getByText('Fair')).toBeVisible();
  router.status['live'] = {};
  await expect.element(screen.getByText('Waiting for a signal.'), { timeout: 5000 }).toBeVisible();
  // the reading of the card is over a minute old by now
  router.status['live'] = 'hang';
  await expect.element(screen.getByText(/Can’t reach the router/), { timeout: 6000 }).toBeVisible();
  await screen.getByRole('button', { name: 'Stop' }).click();
  const count = router.controls.length;
  await new Promise((done) => setTimeout(done, 1100));
  expect(router.controls).toHaveLength(count);
});

test('a reading expires even when the next call fails', async () => {
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
  };
  router.status = {
    ...router.status,
    devices: [{ ...phone, usb_id: '12d1:0001' }],
    signal: { age: 48, reading: { generation: '4G', network: 'LTE', dbm: -113, sinr: 5 } },
  };
  const screen = await card();
  await expect.element(screen.getByText('−113 dBm, SINR 5')).toBeVisible();
  router.status['signal'] = false;
  await expect.element(screen.getByText('LTE'), { timeout: 15_000 }).not.toBeInTheDocument();
});

test('a running Multi-WAN is not started again', async () => {
  router.running = true;
  const screen = await card();
  await screen.getByRole('button', { name: 'Use as backup…' }).click();
  await screen.getByRole('button', { name: 'Use as backup', exact: true }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(router.staged.length).toBeGreaterThan(0);
  expect(router.controls).toEqual([]);
});

test('a QMI modem needs its APN first', async () => {
  router.status = { ...router.status, devices: [stick] };
  const screen = await card();
  await screen.getByRole('button', { name: 'Use as backup…' }).click();
  const save = screen.getByRole('button', { name: 'Use as backup', exact: true });
  await expect.element(save).toBeDisabled();
  await screen.getByLabelText('APN').fill('internet');
  await expect.element(save).toBeEnabled();
  await screen.getByLabelText('SIM PIN').fill('12');
  await expect.element(screen.getByText('A SIM PIN has 4 to 8 digits.')).toBeVisible();
  await expect.element(save).toBeDisabled();
});

test('a refusal stays in the dialog and changes nothing', async () => {
  router.configs['firewall'] = {};
  const screen = await card();
  await screen.getByRole('button', { name: 'Use as backup…' }).click();
  await screen.getByRole('button', { name: 'Use as backup', exact: true }).click();
  await expect.element(screen.getByText(/no internet \(wan\) zone/)).toBeVisible();
  expect(router.staged).toEqual([]);
});

for (const [signal, badge] of [
  [{ check: { age: 1, ok: true } }, 'Ready'],
  [{ check: { age: 1, ok: false } }, 'No internet'],
  [{ check: { age: 181, ok: false } }, 'Not checked'],
  [{ main: true }, 'In use'],
] as const) {
  test(`a phone without signal readings can show ${badge}`, async () => {
    router.configs['network'] = {
      modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
    };
    router.interfaces = [{ interface: 'modem', up: true, proto: 'dhcp' }];
    router.status['signal'] = signal;
    const screen = await card();
    await expect.element(screen.getByText(badge)).toBeVisible();
    await expect.element(screen.getByRole('button', { name: 'Find a better place' })).not.toBeInTheDocument();
  });
}

test('Multi-WAN can be using the phone even when the kernel prefers the WAN', async () => {
  router.running = true;
  router.configs['mwan3'] = {
    default: { '.type': 'rule', '.name': 'default', dest_ip: '0.0.0.0/0', use_policy: 'backup' },
  };
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
  };
  router.interfaces = [{ interface: 'modem', up: true, proto: 'dhcp' }];
  router.status['signal'] = { main: false, check: { age: 1, ok: true } };
  const screen = await card();
  await expect.element(screen.getByText('In use')).toBeVisible();
});

test('an address alone, a clash with the home network, and removal', async () => {
  router.configs['network'] = {
    ...router.configs['network'],
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' },
  };
  router.interfaces = [
    lan,
    { interface: 'modem', up: true, proto: 'dhcp', 'ipv4-address': [{ address: '192.168.8.100', mask: 24 }] },
  ];
  const screen = await card();
  await expect.element(screen.getByText('Not checked')).toBeVisible();
  await expect.element(screen.getByText(/Address 192\.168\.8\.100\/24/)).toBeVisible();
  await expect.element(screen.getByText('Same address range as your own network')).toBeVisible();
  await screen.getByRole('button', { name: 'Remove…' }).click();
  await screen.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  expect(router.staged).toEqual([{ op: 'delete', config: 'network', section: 'modem' }]);
});

test('a modem that came back under another name can take over the settings', async () => {
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'eth3', metric: '20' },
  };
  const screen = await card();
  await expect.element(screen.getByText('Not plugged in')).toBeVisible();
  await expect.element(screen.getByRole('button', { name: 'Use this one instead…' })).toBeVisible();
});

test('why a SIM does not connect, and an iPhone', async () => {
  router.status = { ...router.status, devices: [stick], iphone: true };
  router.configs['network'] = {
    modem: { '.type': 'interface', '.name': 'modem', proto: 'qmi', device: '/dev/cdc-wdm0', apn: 'internet' },
  };
  router.interfaces = [lan, { interface: 'modem', up: false, proto: 'qmi', errors: [{ code: 'PUK_NEEDED' }] }];
  const screen = await card();
  await expect.element(screen.getByText(/Unlock it in a phone with its PUK code/)).toBeVisible();
  await expect.element(screen.getByText('An iPhone is connected')).toBeVisible();
});

test('an iPhone: the router pairs with it only after a tap, and says what to do on the phone', async () => {
  router.status = { ...router.status, devices: [], iphone: true };
  const screen = await card();
  await expect.element(screen.getByText(/asks you to trust the router/)).toBeVisible();
  expect(router.controls).toEqual([]);
  await screen.getByRole('button', { name: 'Use this iPhone' }).click();
  await expect.element(screen.getByText(/tap Trust/)).toBeVisible();
  expect(router.controls).toEqual(['pair']);
  router.status = {
    ...router.status,
    devices: [{ ...phone, netdev: 'eth4', maker: 'Apple Inc.', product: 'iPhone', usb_id: '05ac:12a8' }],
  };
  await expect.element(screen.getByRole('button', { name: 'Use as backup…' }), { timeout: 12_000 }).toBeVisible();
  await screen.getByRole('button', { name: 'Stop using iPhones' }).click();
  await expect.element(screen.getByRole('button', { name: 'Use this iPhone' })).toBeVisible();
  expect(router.controls).toEqual(['pair', 'unpair']);
});

const saved = { modem: { '.type': 'interface', '.name': 'modem', proto: 'dhcp', device: 'usb0', metric: '20' } };

test('a modem that hangs can be restarted, also when it is gone from the port', async () => {
  router.configs['network'] = saved;
  router.status = { ...router.status, devices: [], restart_usb: true };
  router.restart = { ok: false, error: 'A USB disk is in use.' };
  const screen = await card();
  await screen.getByRole('button', { name: 'Restart…' }).click();
  await expect.element(screen.getByText(/Connections through the modem drop/)).toBeVisible();
  await expect.element(screen.getByText(/Android phone/)).toBeVisible();
  expect(router.controls).toEqual([]);
  await screen.getByRole('button', { name: 'Restart USB port' }).click();
  await expect.element(screen.getByText('A USB disk is in use.')).toBeVisible();
  router.restart = { ok: true };
  await screen.getByRole('button', { name: 'Restart USB port' }).click();
  await expect.element(screen.getByText(/The USB port is restarting/)).toBeVisible();
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument();
  await expect.element(screen.getByRole('button', { name: 'Restart…' })).toBeDisabled();
});

test('a restart that failed after Cancel is not in the next question', async () => {
  router.configs['network'] = saved;
  router.status = { ...router.status, restart_usb: true };
  const answer = Promise.withResolvers<Obj>();
  router.restart = answer.promise;
  const screen = await card();
  await screen.getByRole('button', { name: 'Restart…' }).click();
  await screen.getByRole('button', { name: 'Restart USB port' }).click();
  await screen.getByRole('button', { name: 'Cancel' }).click();
  answer.resolve({ ok: false, error: 'A USB disk is in use.' });
  await new Promise((done) => setTimeout(done, 100));
  await screen.getByRole('button', { name: 'Restart…' }).click();
  await expect.element(screen.getByRole('dialog')).toBeVisible();
  await expect.element(screen.getByText('A USB disk is in use.')).not.toBeInTheDocument();
});

test('no restart on a router that can’t cut the power of the port', async () => {
  router.configs['network'] = saved;
  router.status = { ...router.status, restart_usb: false };
  const screen = await card();
  await expect.element(screen.getByRole('button', { name: 'Remove…' })).toBeVisible();
  await expect.element(screen.getByRole('button', { name: 'Restart…' })).not.toBeInTheDocument();
});
