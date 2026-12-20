import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Page,
  PageHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  buttonVariants,
  cn,
} from '@munaxa/ui';

import { ProductMark } from '@/components/product-mark';
import { apiGet } from '@/lib/api';
import { CHIPS, appLine, isFilter } from '@/lib/customer-list';
import { shortApp } from '@/lib/home';
import { accessToken, operatorFrom } from '@/lib/session';
import type { CustomerList } from '@/lib/types';

export const metadata = { title: 'Customers' };

/**
 * Customers (owner pick "Build all seven", 20 Dec 2026): each customer with its apps and how each
 * stands, and chips that replace the old All subscriptions, Reports and Own-server licences pages.
 */
export default async function CustomersPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string; offset?: string; show?: string }>;
}): Promise<ReactNode> {
  const { search = '', offset = '0', show: asked } = await searchParams;
  const show = isFilter(asked) ? asked : undefined;
  const query = new URLSearchParams({
    limit: '50',
    offset,
    ...(search !== '' && { search }),
    ...(show !== undefined && { show }),
  });
  const [page, operator] = await Promise.all([
    apiGet<CustomerList>(`/admin/customers?${query.toString()}`, '/customers'),
    accessToken().then((t) => operatorFrom(t ?? '')),
  ]);
  const canIssue = operator?.permissions.has('control:licences:issue') === true;
  const next = page.offset + page.items.length;
  const now = new Date();
  const link = (params: Record<string, string | undefined>): string => {
    const q = new URLSearchParams(
      Object.entries(params).filter(
        (e): e is [string, string] => e[1] !== undefined && e[1] !== '',
      ),
    ).toString();
    return q === '' ? '/customers' : `/customers?${q}`;
  };

  return (
    <Page>
      <PageHeader
        title="Customers"
        description="The companies and schools you sell to, each app they use and how it stands."
        actions={
          <Link href="/customers/new" className={buttonVariants()}>
            New customer
          </Link>
        }
      />
      <form className="flex gap-2" role="search">
        {show !== undefined && <input type="hidden" name="show" value={show} />}
        <Input
          name="search"
          defaultValue={search}
          placeholder="Search customers"
          aria-label="Search customers"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
      </form>
      <nav aria-label="Show" className="flex flex-wrap gap-2">
        {[{ show: undefined, label: 'All' }, ...CHIPS].map((chip) => {
          const on = chip.show === show;
          const count = chip.show === undefined ? undefined : page.counts[chip.show];
          return (
            <Link
              key={chip.label}
              href={link({ search, show: chip.show })}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition-colors',
                on
                  ? 'border-primary bg-primary text-primary-foreground'
                  : 'border-border bg-card hover:bg-muted',
                count === 0 && !on && 'text-muted-foreground',
              )}
            >
              {chip.label}
              {count !== undefined && (
                <span className={cn('tabular-nums', !on && count > 0 && 'font-semibold')}>
                  {count}
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      {show === 'own-server' && canIssue && (
        <p className="text-sm text-muted-foreground">
          A server asking for its licence by itself shows an activation code:{' '}
          <Link href="/activations" className="underline">
            Paste an activation code
          </Link>
          .
        </p>
      )}
      <Card>
        <CardContent>
          {page.items.length === 0 ? (
            <EmptyState
              title="No customers found"
              description={
                search !== ''
                  ? 'Try another search.'
                  : show !== undefined
                    ? 'No customer is in this list right now.'
                    : 'Create the first customer.'
              }
            />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Customer</TH>
                  <TH>Apps</TH>
                </TR>
              </THead>
              <TBody>
                {page.items.map((c) => (
                  <TR key={c.id}>
                    <TD className="align-top">
                      <Link
                        href={`/customers/${c.id}`}
                        className="font-medium underline-offset-4 hover:underline"
                      >
                        {c.name}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {[c.country, c.contactEmail].filter(Boolean).join(' · ') || '—'}
                      </span>
                      {c.status === 'CLOSED' && (
                        <Badge tone="muted" className="mt-1">
                          Closed
                        </Badge>
                      )}
                    </TD>
                    <TD>
                      {c.apps.length === 0 ? (
                        <span className="text-sm text-muted-foreground">No apps yet</span>
                      ) : (
                        <ul className="flex flex-col gap-1.5">
                          {c.apps.map((app) => {
                            const line = appLine(app, now);
                            return (
                              <li
                                key={app.tenantLinkId}
                                className="flex items-center gap-2 text-sm"
                              >
                                <ProductMark product={app.product} size={22} />
                                <span className="w-14 font-medium">{shortApp(app.product)}</span>
                                <Badge tone={line.tone}>{line.word}</Badge>
                                {app.where === 'OWN_SERVER' && (
                                  <Badge tone="muted">Own server</Badge>
                                )}
                                {line.when !== '' && (
                                  <span className="text-muted-foreground">{line.when}</span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <p className="text-sm text-muted-foreground">
        {page.total} customer{page.total === 1 ? '' : 's'}
        {next < page.total && (
          <>
            {' · '}
            <Link href={link({ search, show, offset: String(next) })} className="underline">
              Next page
            </Link>
          </>
        )}
      </p>
    </Page>
  );
}
