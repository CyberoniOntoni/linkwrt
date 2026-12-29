// The packages that a page of LinkUI can install on someone's own OpenWrt (features/packages/rpcd.uc, NEED).
import { z } from 'zod';
import { ADDON } from '@/lib/product';
import { call } from '@/lib/ubus';

export type NeedPage =
  | 'adguardhome'
  | 'banip'
  | 'data-statistics'
  | 'dns'
  | 'dynamic-dns'
  | 'iphone'
  | 'mwan3'
  | 'speed-limit'
  | 'sqm'
  | 'tailscale'
  | 'upnp'
  | 'wireguard'
  | 'zram';

/** Are the packages of a page there? LinkWRT's image has them all. */
export async function packagesThere(page: NeedPage, addon = ADDON): Promise<boolean> {
  if (!addon) return true;
  return (await call('milkflint.packages', 'need_there', { page }, z.object({ there: z.boolean() }))).there;
}
