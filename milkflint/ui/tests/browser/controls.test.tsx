// Fan & Lights: the switch on the side, the lights, and what the router refuses.
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { ControlsPage } from '@/features/controls/page';
import * as api from '@/features/controls/api';

const state: api.Controls = {
  fan: { own: [40, 85, 115], temps: [40, 85, 115], level: 0, rpm: 0 },
  lights: { on: true, connection: null },
  switch: { action: null, swap: false, side: 'pressed', on: null },
  choices: { vpn: true, guest: false, wifi: true, lights: true },
};
vi.mock('@/features/controls/api', { spy: true });
afterEach(() => {
  vi.resetAllMocks();
});

test('the switch gets a job, and the page says what moving it does', async () => {
  const now = structuredClone(state);
  vi.mocked(api.getControls).mockImplementation(() => Promise.resolve(structuredClone(now)));
  vi.mocked(api.setSwitch).mockImplementation((action, swap) => {
    now.switch = { action, swap, side: 'pressed', on: true };
    return Promise.resolve(structuredClone(now));
  });
  const screen = await render(<ControlsPage />);
  await expect.element(screen.getByText('Moving the switch does nothing now.')).toBeVisible();
  await screen.getByRole('combobox', { name: 'It turns on and off' }).click();
  await expect
    .element(screen.getByRole('option', { name: 'Guest Wi-Fi (add a guest network first)' }))
    .toHaveAttribute('aria-disabled', 'true');
  await screen.getByRole('option', { name: 'VPN', exact: true }).click();
  await expect.element(screen.getByText('The switch is at On. Move it to turn the VPN off.')).toBeVisible();
  await screen.getByRole('button', { name: 'Swap the two sides' }).click();
  await expect.element(screen.getByText('The switch is at Off. Move it to turn the VPN on.')).toBeVisible();
  expect(vi.mocked(api.setSwitch).mock.calls).toEqual([
    ['vpn', false],
    ['vpn', true],
  ]);
});

test('a refusal is shown, and the lights stay as they were', async () => {
  vi.mocked(api.getControls).mockResolvedValue(state);
  vi.mocked(api.setLights).mockRejectedValue(new Error('The router could not save this.'));
  const screen = await render(<ControlsPage />);
  await expect.element(screen.getByText('Show the connection status')).not.toBeInTheDocument();
  await screen.getByRole('switch', { name: 'Lights on the router' }).click();
  await expect.element(screen.getByText('The router could not save this.')).toBeVisible();
  await expect.element(screen.getByRole('switch', { name: 'Lights on the router' })).toBeChecked();
});

test('the lights can show the connection even when they are off for the night', async () => {
  const now = { ...state, lights: { on: false, connection: false } };
  vi.mocked(api.getControls).mockImplementation(() => Promise.resolve(structuredClone(now)));
  vi.mocked(api.setConnection).mockImplementation((on) => {
    now.lights.connection = on;
    return Promise.resolve(structuredClone(now));
  });
  const screen = await render(<ControlsPage />);
  const choice = screen.getByRole('switch', { name: 'Show the connection status' });
  await expect.element(choice).not.toBeChecked();
  const legend = screen.getByRole('list', { name: 'Connection status' });
  await expect.element(legend).toBeVisible();
  const rows = Array.from(legend.element().querySelectorAll('li'));
  const look = rows.map((row) => getComputedStyle(row.querySelector('span') ?? row));
  expect(rows.map((row) => row.textContent)).toEqual([
    'White – Internet without the VPN',
    'Blue – Internet through the VPN',
    'Blinking white – No Internet',
    'Blinking blue – The VPN doesn’t answer',
  ]);
  const colors = ['rgb(255, 255, 255)', 'oklch(0.585 0.2 262)'];
  expect(look.map((dot) => dot.backgroundColor)).toEqual([...colors, ...colors]);
  const blink = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'none' : 'mf-fade-in';
  expect(look.map((dot) => dot.animationName)).toEqual(['none', 'none', blink, blink]);
  await choice.click();
  await expect.element(choice).toBeChecked();
  await expect.element(screen.getByRole('switch', { name: 'Lights on the router' })).not.toBeChecked();
  expect(vi.mocked(api.setConnection).mock.calls).toEqual([[true]]);
});

test('a router with only a fan shows only that', async () => {
  vi.mocked(api.getControls).mockResolvedValue({ ...state, lights: null, switch: null });
  const screen = await render(<ControlsPage />);
  await expect.element(screen.getByText('Low from 40 °C · Medium from 85 °C · High from 115 °C')).toBeVisible();
  await expect.element(screen.getByText('Switch on the side')).not.toBeInTheDocument();
});
