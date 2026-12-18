import Link from 'next/link';
import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Page,
  PageHeader,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  buttonVariants,
} from '@munaxa/ui';

import { ProductMark } from '@/components/product-mark';
import { QuickAction } from '@/components/quick-action';
import { apiGet } from '@/lib/api';
import { daysUntil, longDate, shortApp } from '@/lib/home';
import { accessToken, operatorFrom } from '@/lib/session';
import type { SubscriptionSummary } from '@/lib/types';

import { extendTerm } from '../../actions';

export const metadata = { title: 'Own-server licences' };

/**
 * Every app that runs on a customer's own server, with when its licence ends, the one setup file
 * for their IT team, and Renew (a new licence for the same server). Activation codes, for a server
 * that asks for its licence itself, stay on their own page.
 */
export default async function OwnServerPage(): Promise<ReactNode> {
  const operator = operatorFrom((await accessToken()) ?? '');
  const canIssue = operator?.permissions.has('control:licences:issue') === true;
  const canWrite = operator?.permissions.has('control:subscriptions:write') === true;
  const rows = await apiGet<SubscriptionSummary[]>(
    '/admin/subscriptions?runsOn=OWN_SERVER&limit=200',
    '/own-server',
  );
  const live = rows.filter((s) => s.status !== 'CANCELLED');
  const now = new Date();
  return (
    <Page>
      <PageHeader
        title="Own-server licences"
        description="Apps that run on the customer's own server. Each needs a licence file, which comes in its setup file."
        actions={
          canIssue ? (
            <Link href="/activations" className={buttonVariants('outline')}>
              Paste an activation code
            </Link>
          ) : undefined
        }
      />
      <Card>
        <CardHeader>
          <CardTitle>Licences in use</CardTitle>
          <CardDescription>
            Soonest to end first. Renew makes a new licence for the same server; then download the
            setup file again and send it to their IT team.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {live.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No customer runs an app on their own server yet. Choose &quot;Their own server&quot;
              in New customer to add one.
            </p>
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Customer</TH>
                  <TH>Plan</TH>
                  <TH>Licence ends</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {live.map((s) => {
                  const ends = s.licences?.[0]?.expiresAt ?? s.expiresAt ?? s.trialEndsAt;
                  const days = daysUntil(ends, now);
                  const ended = ends !== null && new Date(ends) <= now;
                  const server = s.tenant?.installations?.find((i) => i.status === 'ACTIVE');
                  const who = `${s.tenant?.customer.name ?? ''}, ${shortApp(s.tenant?.product ?? '')}`;
                  return (
                    <TR key={s.id}>
                      <TD>
                        <span className="flex items-center gap-3">
                          <ProductMark product={s.tenant?.product ?? 'group'} size={32} />
                          <span>
                            <Link
                              href={`/customers/${s.tenant?.customerId ?? ''}`}
                              className="font-medium hover:underline"
                            >
                              {s.tenant?.customer.name}
                            </Link>
                            <span className="block text-xs text-muted-foreground">
                              {shortApp(s.tenant?.product ?? '')}
                              {server === undefined
                                ? ' · no server yet'
                                : ` · server …${server.installationRef.slice(-6)}`}
                            </span>
                          </span>
                        </span>
                      </TD>
                      <TD>{s.planVersion.plan.name}</TD>
                      <TD>
                        <span className="flex flex-wrap items-center gap-2">
                          {longDate(ends)}
                          {ended ? (
                            <Badge tone="danger">Ended</Badge>
                          ) : days <= 30 ? (
                            <Badge tone="warning">In {days} days</Badge>
                          ) : null}
                        </span>
                      </TD>
                      <TD>
                        <span className="flex flex-wrap justify-end gap-2">
                          {canIssue && server !== undefined && s.licences?.length !== 0 && (
                            <a
                              href={`/setup-files/${s.id}`}
                              className={buttonVariants('outline', 'sm')}
                            >
                              ⬇ Setup file
                            </a>
                          )}
                          {canWrite &&
                            canIssue &&
                            server !== undefined &&
                            s.status !== 'TRIAL' &&
                            s.status !== 'SUSPENDED' && (
                              <QuickAction
                                action={extendTerm}
                                label="Renew 1 year"
                                title={`Renew: ${who}`}
                                description="A new year from the end of the current licence, so renewing early loses nothing. A new licence is made for the same server."
                                hidden={{
                                  subscriptionId: s.id,
                                  version: s.version,
                                  event: 'RENEW',
                                  months: 12,
                                  installationRef: server.installationRef,
                                  back: '/own-server',
                                }}
                              />
                            )}
                        </span>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </Page>
  );
}
