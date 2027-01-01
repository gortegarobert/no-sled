const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
export const randomToken = (bytes = 32) => b64(crypto.getRandomValues(new Uint8Array(bytes)));

async function derive(secret: string, info: string, usage: 'seal' | 'sign') {
  if (!secret || secret.length < 32) throw new Error('SESSION_KEY must be at least 32 characters');
  const base = await crypto.subtle.importKey('raw', enc.encode(secret), 'HKDF', false, ['deriveKey']);
  const params = { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('no-sled'), info: enc.encode(info) };
  return usage === 'seal'
    ? crypto.subtle.deriveKey(params, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    : crypto.subtle.deriveKey(params, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
}
/** AES-256-GCM. The purpose is bound in, so one cookie can never be replayed as another. */
export async function seal(secret: string, purpose: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(purpose) }, await derive(secret, purpose, 'seal'), enc.encode(JSON.stringify(value))));
  return `${b64(iv)}.${b64(ct)}`;
}
export async function open<T>(secret: string, purpose: string, token: string): Promise<T | null> {
  try {
    const [iv, ct] = token.split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!), additionalData: enc.encode(purpose) }, await derive(secret, purpose, 'seal'), unb64(ct!));
    return JSON.parse(dec.decode(pt)) as T;
  } catch { return null; }
}
/** A keyed one-way tag. Each purpose has its own key, so tags of different purposes cannot be linked. */
export async function tag(secret: string, purpose: string, text: string, bytes: number): Promise<string> {
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', await derive(secret, purpose, 'sign'), enc.encode(text)));
  return b64(mac.slice(0, bytes));
}
/** A stable tag that lets the browser check "same account" without learning the Hevy user id. */
export const accountTag = (secret: string, userId: string) => tag(secret, 'account', userId, 12);
export function sameText(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) d |= x[i]! ^ (y[i % (y.length || 1)] ?? 0);
  return d === 0;
}
