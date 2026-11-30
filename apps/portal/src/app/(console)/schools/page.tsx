import { redirect } from 'next/navigation';

/**
 * Schools are customers like any other: a School tenant is added on the customer's page, next to
 * Docs and Work, and its subscription there too. This address only forwards old bookmarks.
 */
export default function SchoolsPage(): never {
  redirect('/customers');
}
