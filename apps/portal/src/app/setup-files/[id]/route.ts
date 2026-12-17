import { NextResponse } from 'next/server';

import { apiDownload } from '@/lib/api';

/**
 * The one setup file for an app on the customer's own server (a ZIP: the licence, the settings to
 * paste and a short README), streamed from the API to the operator's browser. It carries no
 * secret, but it is bearer material for one server, so it is never cached.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse('Not found', { status: 404 });
  const upstream = await apiDownload(`/admin/subscriptions/${id}/setup-file`);
  if (!upstream.ok)
    return new NextResponse('The setup file could not be downloaded.', {
      status: upstream.status,
    });
  return new NextResponse(await upstream.arrayBuffer(), {
    status: 200,
    headers: {
      'content-type': 'application/zip',
      'content-disposition':
        upstream.headers.get('content-disposition') ??
        `attachment; filename="munaxa-setup-${id}.zip"`,
      'cache-control': 'no-store',
    },
  });
}
