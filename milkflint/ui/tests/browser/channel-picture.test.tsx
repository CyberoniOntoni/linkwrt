import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import { ChannelPicture } from '@/features/wifi/channel-picture';
import type { RadioForm } from '@/features/wifi/model';
import * as scan from '@/features/wifi-scan/api';

vi.mock('@/features/wifi-scan/api', { spy: true });
afterEach(async () => {
  await cleanup();
  vi.resetAllMocks();
});

const net = (bssid: string, channel: number, width: number, center: number, signal: number): scan.ScannedNetwork => ({
  bssid,
  ssid: bssid,
  mhz: 5000 + 5 * channel,
  band: '5g',
  channel,
  width,
  center,
  signal,
  standard: 'ax',
  security: { privacy: true },
  radio: 'phy0',
});

test('the network moves to the channel that is chosen, and the neighbors there are counted', async () => {
  vi.mocked(scan.getScan).mockResolvedValue({
    state: 'done',
    now: 1000,
    finished: 940,
    radios: [{ phy: 'phy0', ifname: 'phy0-ap1', band: '5g', mhz: 5180, error: null }],
    networks: [
      net('a', 44, 20, 5220, -60),
      net('b', 36, 80, 5210, -72),
      net('c', 100, 80, 5530, -55),
      net('own', 36, 80, 5210, -40),
    ],
  });
  vi.mocked(scan.loadRadios).mockResolvedValue([
    {
      radio: 'radio1',
      band: '5g',
      phy: 'phy0',
      ifname: 'phy0-ap1',
      online: true,
      auto: false,
      channel: 36,
      span: [5170, 5250],
      width: 80,
      country: 'DK',
      ssids: ['own'],
    },
  ]);
  const saved = { radio: 'radio1', band: '5g', channel: '36', width: '80' } as RadioForm;
  const screen = await render(<ChannelPicture form={saved} saved={saved} />);
  // the home's own access point is no neighbor
  await expect.element(screen.getByText(/2 neighbors use it too/)).toBeVisible();
  await screen.rerender(<ChannelPicture form={{ ...saved, channel: '149' }} saved={saved} />);
  await expect.element(screen.getByText(/No neighbor uses it/)).toBeVisible();
  await expect.element(screen.getByText('Preview')).toBeVisible();
  await screen.rerender(<ChannelPicture form={{ ...saved, channel: 'auto' }} saved={saved} />);
  await expect.element(screen.getByText(/Auto picks the quietest channel/)).toBeVisible();
});
