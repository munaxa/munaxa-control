import Link from 'next/link';
import type { ReactNode } from 'react';

import { Card, CardContent, Page, PageHeader, Table, TBody, TD, TH, THead, TR } from '@munaxa/ui';

import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { historySentence } from '@/lib/history';
import type { AuditEvent } from '@/lib/types';

export const metadata = { title: 'History' };

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ before?: string; customerId?: string }>;
}): Promise<ReactNode> {
  const { before, customerId } = await searchParams;
  // One customer's history, from its page; only an identifier is passed on, never free text.
  const forCustomer =
    customerId !== undefined && /^[0-9a-f-]{36}$/i.test(customerId) ? customerId : undefined;
  const filter = forCustomer === undefined ? '' : `&customerId=${forCustomer}`;
  const events = await apiGet<AuditEvent[]>(
    `/admin/audit?limit=100${filter}${before !== undefined ? `&before=${encodeURIComponent(before)}` : ''}`,
    '/audit',
  );
  const last = events.at(-1);
  return (
    <Page>
      <PageHeader
        title="History"
        description="Everything done in Control, newest first. Nothing here can be edited or removed."
      />
      <Card>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>When</TH>
                <TH>Who</TH>
                <TH>What happened</TH>
                <TH>Detail</TH>
              </TR>
            </THead>
            <TBody>
              {events.map((e) => (
                <TR key={e.id}>
                  <TD className="whitespace-nowrap">{formatDateTime(e.at)}</TD>
                  <TD>{e.actor}</TD>
                  <TD>{historySentence(e)}</TD>
                  <TD className="font-mono text-xs">{JSON.stringify(e.payload)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
      {events.length === 100 && last !== undefined && (
        <Link href={`/audit?before=${last.id}${filter}`} className="underline">
          Older
        </Link>
      )}
    </Page>
  );
}
