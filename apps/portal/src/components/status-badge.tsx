import type { ReactNode } from 'react';

import { Badge } from '@munaxa/ui';

import { statusTone } from '@/lib/format';

const LABEL: Readonly<Record<string, string>> = {
  TRIAL: 'Free trial',
  ACTIVE: 'Active',
  PAST_DUE: 'Payment overdue',
  GRACE_PERIOD: 'Grace period',
  EXPIRED: 'Ended',
  SUSPENDED: 'Suspended',
  CANCELLED: 'Cancelled',
};

export function StatusBadge({ status }: { status: string }): ReactNode {
  return <Badge tone={statusTone(status)}>{LABEL[status] ?? status}</Badge>;
}
