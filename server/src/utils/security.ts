import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCallback);
const SCRYPT_BYTES = 64;

export function normalizeVisitorName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US');
}

export async function hashPin(pin: string, salt = randomBytes(16).toString('hex')): Promise<{ salt: string; hash: string }> {
  const derived = await scrypt(pin, salt, SCRYPT_BYTES) as Buffer;
  return { salt, hash: derived.toString('hex') };
}

export async function verifyPin(pin: string, salt: string, expectedHex: string): Promise<boolean> {
  const actual = await scrypt(pin, salt, SCRYPT_BYTES) as Buffer;
  const expected = Buffer.from(expectedHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

export function createRevocationToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRevocationToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function safeHashEquals(actualHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
