import { redirect } from 'next/navigation';

/** Now a chip on Customers (owner pick "Build all seven", 20 Dec 2026); old links still land. */
export default function Moved(): never {
  redirect('/customers?show=own-server');
}
