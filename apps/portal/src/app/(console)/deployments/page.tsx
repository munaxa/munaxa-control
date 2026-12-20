import type { ReactNode } from 'react';

import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Field,
  Input,
  Page,
  PageHeader,
  Select,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@munaxa/ui';

import { ActionForm } from '@/components/action-form';
import { apiGet } from '@/lib/api';
import { formatDateTime, productName } from '@/lib/format';
import type { Deployment } from '@/lib/types';

import { createDeployment, issueCredential, revokeCredential } from '../../actions';

export const metadata = { title: 'Settings' };

export default async function DeploymentsPage(): Promise<ReactNode> {
  const deployments = await apiGet<Deployment[]>('/admin/deployments', '/deployments');
  return (
    <Page>
      <PageHeader
        title="Settings: app servers"
        description="Set up once per app, then left alone: each running copy of Docs, Work or School on AWS (for example docs-nonprod), and the key it uses to ask Control what each customer may use. You don't need this page to add customers."
      />
      {deployments.map((d) => (
        <Card key={d.id}>
          <CardHeader>
            <CardTitle>
              {productName(d.product)}, {d.name}
            </CardTitle>
            <CardDescription>
              {d._count.tenants} customer app{d._count.tenants === 1 ? '' : 's'}
              {d.delivery !== null && (
                <>
                  {' · '}new credentials go straight to AWS secret{' '}
                  <span className="font-mono">{d.delivery.secretName}</span>
                </>
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Table>
              <THead>
                <TR>
                  <TH>Key</TH>
                  <TH>Created</TH>
                  <TH>Last used</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {d.credentials.map((c) => (
                  <TR key={c.id}>
                    <TD>
                      {c.label}{' '}
                      <span className="font-mono text-muted-foreground">{c.id.slice(0, 8)}</span>
                    </TD>
                    <TD>{formatDateTime(c.createdAt)}</TD>
                    <TD>{formatDateTime(c.lastUsedAt)}</TD>
                    <TD>
                      {c.revokedAt === null ? (
                        <Badge tone="success">In use</Badge>
                      ) : (
                        <Badge tone="muted">Withdrawn</Badge>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <ActionForm action={issueCredential} submitLabel="Make a new key" tone="outline">
              <input type="hidden" name="deploymentId" value={d.id} />
              <Field
                label="Label"
                htmlFor={`label-${d.id}`}
                hint={
                  d.delivery === null
                    ? 'Where it will be configured, e.g. eu-prod api.'
                    : 'Stored in AWS for you; it is not shown.'
                }
                required
              >
                <Input id={`label-${d.id}`} name="label" required maxLength={100} />
              </Field>
            </ActionForm>
            {d.credentials.some((c) => c.revokedAt === null) && (
              <ActionForm
                action={revokeCredential}
                submitLabel="Withdraw a key"
                tone="destructive"
                confirm="Withdraw this key? The app server is refused from its next request."
              >
                <Field label="Key" htmlFor={`revoke-${d.id}`} required>
                  <Select id={`revoke-${d.id}`} name="credentialId" required>
                    {d.credentials
                      .filter((c) => c.revokedAt === null)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label} ({c.id.slice(0, 8)})
                        </option>
                      ))}
                  </Select>
                </Field>
              </ActionForm>
            )}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>New app server</CardTitle>
        </CardHeader>
        <CardContent>
          <ActionForm action={createDeployment} submitLabel="Add app server">
            <Field label="App" htmlFor="product" required>
              <Select id="product" name="product" required>
                <option value="school">Munaxa School</option>
                <option value="work">Munaxa Work</option>
                <option value="docs">Munaxa Docs</option>
              </Select>
            </Field>
            <Field label="Name" htmlFor="name" hint="Lowercase, e.g. docs-eu-prod" required>
              <Input id="name" name="name" required pattern="[a-z0-9][a-z0-9\-]+" maxLength={63} />
            </Field>
          </ActionForm>
        </CardContent>
      </Card>
    </Page>
  );
}
