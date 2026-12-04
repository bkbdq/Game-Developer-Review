const PASSPHRASE = /^gc_[0-9a-f]{64}$/;
const encoder = new TextEncoder();

export const isPassphrase = value => PASSPHRASE.test(String(value || ''));

const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** 与问卷提交端保持一致：口令本身是 256 位随机串，直接 SHA-256 存储。 */
export async function hashPassphrase(passphrase) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(passphrase)));
  return hex(digest);
}
