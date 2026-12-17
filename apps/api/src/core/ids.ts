import { randomBytes, randomUUID } from 'node:crypto';

/** Identifiers this service mints. UUIDv4: nothing here orders by id. */
export const newId = (): string => randomUUID();

/**
 * A UUIDv7 (time-ordered), for an identifier a product keeps as its own tenant id: Munaxa Work
 * accepts only v7 tenant ids (its bootstrap refuses a v4), so a tenant Control names up front for a
 * customer's own server is a v7.
 */
export function newTimeOrderedId(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
