// Export and Import of the port forwards, for a new router or a fresh start.
import { DownloadIcon, UploadIcon } from 'lucide-react';
import { type ReactElement, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { Change } from '@/lib/api/uci';
import { saveFile, today } from '@/lib/save-file';
import type { FirewallData } from '../firewall/api';
import { isInternetForward } from '../firewall/model';
import { exportForwards, importChanges, parseForwards, planForwards, type PlanRow } from './transfer';

const LIMIT = 1_000_000;

export function TransferButtons({
  data,
  busy,
  onApply,
}: {
  data: FirewallData;
  busy: boolean;
  onApply: (changes: Change[]) => void;
}): ReactElement {
  const picker = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<PlanRow[]>();
  const [error, setError] = useState<string>();
  const fresh = rows?.filter((r) => r.kind === 'new').length ?? 0;
  const same = rows?.filter((r) => r.kind === 'same').length ?? 0;
  const close = (): void => {
    setRows(undefined);
    setError(undefined);
  };
  const read = async (file: File): Promise<void> => {
    const entries = file.size > LIMIT ? undefined : parseForwards(await file.text().catch(() => ''));
    if (entries === undefined) setError('This is not a file from Export on this page.');
    else if (entries.length === 0) setError('There are no port forwards in this file.');
    else setRows(planForwards(entries, data));
  };
  return (
    <>
      <Button
        variant="outline"
        disabled={!data.cfg.redirects.some((r) => isInternetForward(r, data.cfg))}
        onClick={() => {
          saveFile(`port-forwards-${today()}.json`, exportForwards(data));
        }}
      >
        <DownloadIcon /> Export
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => picker.current?.click()}>
        <UploadIcon /> Import
      </Button>
      <input
        ref={picker}
        type="file"
        accept=".json,application/json"
        aria-label="File with port forwards"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file !== undefined) void read(file);
        }}
      />
      <Dialog
        open={rows !== undefined || error !== undefined}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Import port forwards</DialogTitle>
            <DialogDescription>
              {error ??
                `${String(fresh)} new${same > 0 ? `, ${String(same)} already here` : ''}. Import only a file you trust: each one opens a port to the internet.`}
            </DialogDescription>
          </DialogHeader>
          {rows !== undefined && (
            <ul className="flex max-h-72 flex-col divide-y overflow-auto rounded-lg border text-sm">
              {rows.map((r, i) => (
                <li key={String(i)} className="flex flex-col gap-0.5 px-3 py-2">
                  <span className="font-medium break-words">{r.entry.name === '' ? 'No name' : r.entry.name}</span>
                  <span className="font-mono text-xs break-words text-muted-foreground">
                    {r.entry.proto.replace(' ', '/')} {r.entry.every_port ? 'every port' : r.entry.port} → {r.entry.to}
                    {r.entry.to_port === '' || r.entry.to_port === r.entry.port ? '' : ` ${r.entry.to_port}`}
                    {r.entry.enabled ? '' : ' · off'}
                  </span>
                  {r.kind !== 'new' && (
                    <span className="text-xs text-muted-foreground">
                      {r.kind === 'same' ? 'Already here' : `Left out: ${r.why ?? ''}`}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              Cancel
            </Button>
            {rows !== undefined && (
              <Button
                disabled={busy || fresh === 0}
                onClick={() => {
                  onApply(importChanges(rows, data));
                  close();
                }}
              >
                Import {fresh > 0 ? String(fresh) : ''}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
