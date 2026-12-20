'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import {
  AppShell,
  AppShellProvider,
  type NavigationGroup,
  type RenderNavigationLink,
  Sidebar,
  SidebarCollapseToggle,
  SidebarNav,
  SidebarTrigger,
  TopBar,
  UserMenu,
} from '@munaxa/ui';
import { Building2, CircleHelp, House, Layers, ScrollText, Settings } from '@munaxa/icons';

import { ProductMark } from './product-mark';

export interface Destination {
  readonly href: string;
  readonly label: string;
  readonly icon: 'home' | 'customers' | 'plans' | 'audit' | 'settings' | 'help';
}

/**
 * Six places (owner pick "Build all seven", 20 Dec 2026): the daily three, then the rest under
 * More. All subscriptions, Reports and Own-server licences became chips on Customers.
 */
const GROUPS: readonly { id: string; title?: string; hrefs: readonly string[] }[] = [
  { id: 'daily', hrefs: ['/', '/customers', '/plans'] },
  { id: 'more', title: 'More', hrefs: ['/audit', '/deployments', '/help'] },
];

const ICONS = {
  home: <House aria-hidden />,
  customers: <Building2 aria-hidden />,
  plans: <Layers aria-hidden />,
  audit: <ScrollText aria-hidden />,
  settings: <Settings aria-hidden />,
  help: <CircleHelp aria-hidden />,
} as const;

const renderLink: RenderNavigationLink = ({ href, className, children, ...rest }) => (
  <Link href={href} className={className} {...rest}>
    {children}
  </Link>
);

/**
 * The console frame: the platform's `AppShell`, `Sidebar` and `TopBar`, nothing drawn here.
 * The destinations are decided on the server from the operator's permissions; the API still
 * refuses anything the operator does not hold.
 */
export function ConsoleShell({
  destinations,
  operator,
  needsYou,
  children,
}: {
  destinations: readonly Destination[];
  operator: string;
  /** How many things on Home need the operator: shown as a count beside Home. */
  needsYou: number;
  children: ReactNode;
}): ReactNode {
  const pathname = usePathname();
  const groups: NavigationGroup[] = GROUPS.map((group) => ({
    id: group.id,
    ...(group.title !== undefined && { title: group.title }),
    items: destinations
      .filter((d) => group.hrefs.includes(d.href))
      .map((d) => ({
        id: d.href,
        href: d.href,
        label: d.label,
        icon: ICONS[d.icon],
        active: d.href === '/' ? pathname === '/' : pathname.startsWith(d.href),
        ...(d.href === '/' &&
          needsYou > 0 && {
            badge: (
              <span className="control-count" aria-label={`${needsYou} need you`}>
                {needsYou}
              </span>
            ),
          }),
      })),
  })).filter((group) => group.items.length > 0);

  return (
    <AppShellProvider>
      <AppShell
        sidebar={
          <Sidebar
            variant="flush"
            className="control-rail"
            brand={(collapsed) => (
              <Link href="/" className="flex items-center gap-2.5" aria-label="Munaxa Control">
                <ProductMark product="group" size={collapsed ? 32 : 36} />
                {!collapsed && (
                  <span className="text-lg font-semibold">
                    Munaxa <span className="font-normal opacity-70">Control</span>
                  </span>
                )}
              </Link>
            )}
          >
            <SidebarNav
              groups={groups}
              label="Control plane"
              renderLink={renderLink}
              variant="indicator"
            />
          </Sidebar>
        }
        topBar={
          <TopBar
            actions={
              <form action="/api/auth/logout" method="post">
                <UserMenu
                  name={operator}
                  description="Munaxa Group"
                  actions={[
                    {
                      // One account can belong to several organisations (Identity ADR-0010):
                      // Identity's own page lists them and moves the session.
                      id: 'switch-organisation',
                      label: 'Switch organisation',
                      onSelect: () => {
                        window.location.assign(
                          `/api/auth/organisations?returnTo=${encodeURIComponent(window.location.pathname)}`,
                        );
                      },
                    },
                    {
                      id: 'sign-out',
                      label: 'Sign out',
                      destructive: true,
                      onSelect: () => {
                        (
                          document.getElementById('sign-out-form') as HTMLFormElement | null
                        )?.requestSubmit();
                      },
                    },
                  ]}
                />
              </form>
            }
          >
            <SidebarTrigger />
            <SidebarCollapseToggle />
          </TopBar>
        }
      >
        {children}
        {/* Identity ends the session; the portal holds nothing to clear. */}
        <form id="sign-out-form" action="/api/auth/logout" method="post" hidden />
      </AppShell>
    </AppShellProvider>
  );
}
