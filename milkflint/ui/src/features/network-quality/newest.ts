// The probe's newest samples for a page that shows only the last one: the status call can give a whole
// hour, so ask by the router's own clock for the last minute.
import { getStatus, type Status } from './api';

/** The router's clock against this device's, in seconds. */
let ahead: number | undefined;

export async function getNewest(): Promise<Status | undefined> {
  try {
    if (ahead === undefined) {
      const at = Date.now() / 1000;
      // nothing is newer than this: it only tells the time
      ahead = (await getStatus(Number.MAX_SAFE_INTEGER)).now - at;
    }
    const status = await getStatus(Math.floor(Date.now() / 1000 + ahead - 60));
    ahead = status.now - Date.now() / 1000;
    return status;
  } catch {
    return undefined;
  }
}
