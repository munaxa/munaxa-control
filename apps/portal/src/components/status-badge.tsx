import type { ReactNode } from 'react';

import { Badge } from '@munaxa/ui';

import { statusTone, statusWord } from '@/lib/format';

/** A subscription's state in the one word list (Paid, Free trial, Payment late, Paused, Ended). */
export function StatusBadge({ status }: { status: string }): ReactNode {
  return <Badge tone={statusTone(status)}>{statusWord(status)}</Badge>;
}
