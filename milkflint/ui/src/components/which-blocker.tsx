// AdGuard Home, Content Filtering and banIP next to each other: what each is
// for, what checks first, and that they can all be on. The same on the three
// pages (issue 104).
import type { ReactElement } from 'react';
import { MoreSettings } from '@/components/more-settings';
import { Card } from '@/components/ui/card';
import { href } from '@/lib/router';

const BLOCKERS = [
  {
    id: 'adguardhome',
    name: 'AdGuard Home',
    use: 'Ads and trackers',
    how: 'Checks the name of a site when a device looks it up. Start with this one.',
  },
  {
    id: 'content-filtering',
    name: 'Content Filtering',
    use: 'Malware, phishing, adult sites and apps',
    how: 'Adds rules to AdGuard Home, for everyone or per person. It needs AdGuard Home to be on.',
  },
  {
    id: 'banip',
    name: 'banIP',
    use: 'Known attackers and whole countries',
    how: 'Checks the address of each new connection at the firewall. It does not block ads.',
  },
] as const;

export function WhichBlocker({ here }: { here: (typeof BLOCKERS)[number]['id'] }): ReactElement {
  return (
    <Card className="gap-0 px-5 py-0">
      <MoreSettings title="AdGuard Home, Content Filtering or banIP?" className="border-t-0">
        <div className="flex flex-col gap-4 py-4 text-sm">
          <ul className="grid gap-x-6 gap-y-3 md:grid-cols-3">
            {BLOCKERS.map((b) => (
              <li key={b.id} className="flex flex-col gap-0.5">
                {b.id === here ? (
                  <span className="font-medium">{b.name}</span>
                ) : (
                  <a href={href(b.id)} className="w-fit font-medium link underline-offset-4">
                    {b.name}
                  </a>
                )}
                <span>{b.use}</span>
                <span className="text-xs text-muted-foreground">{b.how}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-1.5">
            <h3 className="font-medium">With all three on</h3>
            <ol className="flex max-w-4xl list-decimal flex-col gap-1 pl-5 text-muted-foreground">
              <li>A device looks up a site. AdGuard Home checks the name, with the rules of Content Filtering.</li>
              <li>If the name is allowed, the device connects. banIP checks the address.</li>
            </ol>
          </div>
          <p className="max-w-4xl text-muted-foreground">
            They work well together. A site opens only when both checks allow it, so allow it where it was blocked: AdGuard Home’s
            live log and banIP’s Activity tab show that. Start with few lists. More lists use more memory and block more sites by
            mistake.
          </p>
        </div>
      </MoreSettings>
    </Card>
  );
}
