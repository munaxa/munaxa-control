import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';

import { ConsoleShell, type Destination } from '@/components/console-shell';
import { apiGet } from '@/lib/api';
import { accessToken, operatorFrom, signInPath } from '@/lib/session';

/** What an operator sees in the rail, from the permissions their token carries. */
const DESTINATIONS: readonly (Destination & { readonly requires: string | null })[] = [
  { href: '/', label: 'Home', icon: 'home', requires: 'control:subscriptions:read' },
  { href: '/customers', label: 'Customers', icon: 'customers', requires: 'control:customers:read' },
  {
    href: '/own-server',
    label: 'Own-server licences',
    icon: 'own-server',
    requires: 'control:subscriptions:read',
  },
  { href: '/plans', label: 'Plans and prices', icon: 'plans', requires: 'control:catalogue:read' },
  {
    href: '/deployments',
    label: 'App servers',
    icon: 'deployments',
    requires: 'control:catalogue:read',
  },
  {
    href: '/subscriptions',
    label: 'All subscriptions',
    icon: 'subscriptions',
    requires: 'control:subscriptions:read',
  },
  { href: '/reports', label: 'Reports', icon: 'reports', requires: 'control:subscriptions:read' },
  { href: '/audit', label: 'History', icon: 'audit', requires: 'control:audit:read' },
  { href: '/help', label: 'Help', icon: 'help', requires: null },
];

/** The count beside Home. A failure to read it never stops the page: the count is left off. */
async function needsYouCount(canRead: boolean): Promise<number> {
  if (!canRead) return 0;
  try {
    return (await apiGet<unknown[]>('/admin/reports/needs-you')).length;
  } catch {
    return 0;
  }
}

export default async function ConsoleLayout({
  children,
}: {
  children: ReactNode;
}): Promise<ReactNode> {
  // The middleware has already sent anyone without a session to sign in; this is the backstop.
  const token = await accessToken();
  if (token === undefined) redirect(signInPath('/'));
  const operator = operatorFrom(token);
  if (operator === null) redirect(signInPath('/'));
  const destinations = DESTINATIONS.filter(
    (d) => d.requires === null || operator.permissions.has(d.requires),
  ).map(({ requires: _r, ...d }) => d);

  const needsYou = await needsYouCount(operator.permissions.has('control:subscriptions:read'));

  return (
    <ConsoleShell destinations={destinations} operator={operator.subject} needsYou={needsYou}>
      {children}
    </ConsoleShell>
  );
}
