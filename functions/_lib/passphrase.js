const PASSPHRASE = /^gc_[0-9a-f]{64}$/;
const encoder = new TextEncoder();

export const isPassphrase = value => PASSPHRASE.test(String(value || ''));

const hex = bytes => [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');

export function randomPassphrase() {
  return 'gc_' + hex(crypto.getRandomValues(new Uint8Array(32)));
}

/**
 * 用服务端密钥对提交编号做 HMAC，生成稳定口令。
 * 这样网络超时重试时还能拿回同一个口令，而服务端仍然只保存哈希。
 */
export async function derivePassphrase(submissionId, secret) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(String(secret)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`goodcorp:passphrase:${submissionId}`));
  return 'gc_' + hex(signature);
}

export async function passphraseFor(submissionId, env = {}) {
  const secret = String(env.PASS_SECRET || env.POW_SECRET || env.IP_SALT || '');
  if (!secret) return randomPassphrase();
  return derivePassphrase(submissionId, secret);
}

/** 口令本身是 256 位随机串，直接 SHA-256 存储即可。 */
export async function hashPassphrase(passphrase) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(passphrase)));
  return hex(digest);
}
