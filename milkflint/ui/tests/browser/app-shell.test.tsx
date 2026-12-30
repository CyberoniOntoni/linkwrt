// The frame around every page, for a keyboard and for a screen reader (LinkUI issue 16).
import 'virtual:milkflint-themes.css';
import '@/styles.css';
import { afterEach, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { ApplyStatus } from '@/components/apply-status';
import { AppShell } from '@/components/layout/app-shell';
import { LoadError } from '@/components/page-states';
import { TooltipProvider } from '@/components/ui/tooltip';
import type * as Ubus from '@/lib/ubus';

vi.mock('@/lib/ubus', async (importOriginal) => ({
  ...(await importOriginal<typeof Ubus>()),
  call: () => new Promise(() => undefined),
  exec: () => new Promise(() => undefined),
}));

afterEach(cleanup);

const shell = (title: string, saved = false): React.ReactElement => (
  <TooltipProvider>
    <AppShell route="dns" title={title}>
      <h1>{title}</h1>
      {saved && <ApplyStatus state={{ phase: 'done', nothingChanged: false }} />}
    </AppShell>
  </TooltipProvider>
);

test('a new page and the result of a save are read out, from a region that was there before', async () => {
  await page.viewport(1280, 800);
  const screen = await render(shell('DNS'));
  const region = screen.container.querySelector('[role=status][aria-live=polite]');
  expect(region?.textContent).toBe('');
  await screen.rerender(shell('Firewall'));
  await vi.waitFor(() => {
    expect(region?.textContent).toBe('Firewall');
  });
  await screen.rerender(shell('Firewall', true));
  await vi.waitFor(() => {
    expect(region?.textContent).toBe('Saved and applied');
  });
});

test('a page that could not load is read out, after its name', async () => {
  await page.viewport(1280, 800);
  const screen = await render(
    <TooltipProvider>
      <AppShell route="dns" title="DNS">
        <LoadError error={new Error('The router did not answer.')} retry={() => undefined} />
      </AppShell>
    </TooltipProvider>,
  );
  const region = screen.container.querySelector('[role=status][aria-live=polite]');
  await vi.waitFor(
    () => {
      expect(region?.textContent).toContain('The router did not answer.');
    },
    { timeout: 4000 },
  );
});

test('the search works while the menu is closed, with the button and with Ctrl+K', async () => {
  await page.viewport(700, 800);
  await render(shell('DNS'));
  await userEvent.keyboard('{Control>}k{/Control}');
  await expect.element(page.getByRole('combobox', { name: 'Find a page' })).toHaveFocus();
  await userEvent.keyboard('{Escape}');
  await expect.element(page.getByRole('combobox', { name: 'Find a page' })).not.toBeInTheDocument();
  await page.getByRole('button', { name: 'Find a page' }).click();
  await expect.element(page.getByRole('combobox', { name: 'Find a page' })).toHaveFocus();
});

test('the menu of a phone opens without the search in focus, so no keyboard covers it', async () => {
  await page.viewport(375, 812);
  await render(shell('DNS'));
  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog', { name: 'Menu' });
  await expect.element(menu).toHaveFocus();
  // the keyboard still walks through it, and Escape closes it
  await userEvent.keyboard('{Tab}');
  expect(menu.element().contains(document.activeElement)).toBe(true);
  await userEvent.keyboard('{Escape}');
  await expect.element(menu).not.toBeInTheDocument();
  await expect.element(page.getByRole('button', { name: 'Open menu' })).toHaveFocus();
});

test('one can skip the menu', async () => {
  await page.viewport(1280, 800);
  const screen = await render(shell('DNS'));
  await userEvent.keyboard('{Tab}');
  await expect.element(page.getByRole('button', { name: 'Skip to content' })).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  expect(document.activeElement).toBe(screen.container.querySelector('main'));
});
