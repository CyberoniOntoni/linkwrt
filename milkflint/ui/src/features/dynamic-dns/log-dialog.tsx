import type { ReactElement } from 'react';
import { z } from 'zod';
import { FormSkeleton, LoadError } from '@/components/page-states';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { useLoad } from '@/hooks/use-load';
import { call } from '@/lib/ubus';

const reply = z.object({ lines: z.array(z.string()) });

function Lines({ name }: { name: string }): ReactElement {
  const { data, error, reload } = useLoad(() => call('milkflint.dynamic_dns', 'log', { name }, reply));
  if (data === undefined) return error === undefined ? <FormSkeleton /> : <LoadError error={error} retry={reload} />;
  if (data.lines.length === 0)
    return <p className="text-sm text-muted-foreground">Nothing yet. The log starts when the service runs for the first time.</p>;
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs whitespace-pre-wrap">
      {data.lines.join('\n')}
    </pre>
  );
}

export function LogDialog({ name, title, onClose }: { name: string; title: string; onClose: () => void }): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Log of {title}</DialogTitle>
          <DialogDescription>The newest lines are at the bottom. Passwords and tokens are taken out.</DialogDescription>
        </DialogHeader>
        <Lines name={name} />
      </DialogContent>
    </Dialog>
  );
}
