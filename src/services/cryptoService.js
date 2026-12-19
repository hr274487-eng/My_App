import AsyncStorage from '@react-native-async-storage/async-storage';
import { x25519 } from '@noble/curves/ed25519';
import { gcm } from '@noble/ciphers/aes';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { pbkdf2 } from '@noble/hashes/pbkdf2';

const PRIV_KEY_PREFIX = '@myapp_e2ee_priv_';
const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function getCryptoRandomBytes(length) {
  const out = new Uint8Array(length);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(out);
    return out;
  }
  throw new Error('Secure random generator is unavailable.');
}

export function utf8ToBytes(str) {
  const s = String(str || '');
  const bytes = [];
  for (let i = 0; i < s.length; i += 1) {
    let code = s.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < s.length) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        const cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
        i += 1;
      } else {
        bytes.push(0xef, 0xbf, 0xbd);
      }
    } else {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
  }
  return new Uint8Array(bytes);
}

export function bytesToUtf8(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
    } else if ((b0 & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const cp = ((b0 & 0x1f) << 6) | (bytes[i + 1] & 0x3f);
      out += String.fromCharCode(cp);
      i += 2;
    } else if ((b0 & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const cp = ((b0 & 0x0f) << 12) | ((bytes[i + 1] & 0x3f) << 6) | (bytes[i + 2] & 0x3f);
      out += String.fromCharCode(cp);
      i += 3;
    } else if ((b0 & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const cp =
        ((b0 & 0x07) << 18) |
        ((bytes[i + 1] & 0x3f) << 12) |
        ((bytes[i + 2] & 0x3f) << 6) |
        (bytes[i + 3] & 0x3f);
      const adj = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adj >> 10), 0xdc00 + (adj & 0x3ff));
      i += 4;
    } else {
      out += '\ufffd';
      i += 1;
    }
  }
  return out;
}

export function bytesToBase64(bytes) {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;

    result += BASE64_CHARS[(triplet >> 18) & 0x3f];
    result += BASE64_CHARS[(triplet >> 12) & 0x3f];
    result += i + 1 < bytes.length ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '=';
    result += i + 2 < bytes.length ? BASE64_CHARS[triplet & 0x3f] : '=';
  }
  return result;
}

export function base64ToBytes(b64) {
  const clean = String(b64 || '').replace(/[^A-Za-z0-9+/=]/g, '');
  if (!clean.length) return new Uint8Array(0);
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const outLen = (clean.length * 3) / 4 - pad;
  const out = new Uint8Array(outLen);
  let p = 0;

  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_CHARS.indexOf(clean[i]);
    const c1 = BASE64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : BASE64_CHARS.indexOf(clean[i + 3]);
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

    if (p < outLen) out[p++] = (triplet >> 16) & 0xff;
    if (p < outLen) out[p++] = (triplet >> 8) & 0xff;
    if (p < outLen) out[p++] = triplet & 0xff;
  }
  return out;
}

export function generateKeyPair() {
  const privBytes = x25519.utils.randomPrivateKey();
  const pubBytes = x25519.getPublicKey(privBytes);
  return {
    privateKeyB64: bytesToBase64(privBytes),
    publicKeyB64: bytesToBase64(pubBytes),
  };
}

export async function saveLocalPrivateKey(userId, privateKeyB64) {
  if (!userId || !privateKeyB64) return;
  await AsyncStorage.setItem(`${PRIV_KEY_PREFIX}${userId}`, privateKeyB64);
}

export async function getLocalPrivateKey(userId) {
  if (!userId) return null;
  return AsyncStorage.getItem(`${PRIV_KEY_PREFIX}${userId}`);
}

export async function clearLocalPrivateKey(userId) {
  if (!userId) return;
  await AsyncStorage.removeItem(`${PRIV_KEY_PREFIX}${userId}`);
}

export function wrapPrivateKeyWithPin(privateKeyB64, pin) {
  const salt = getCryptoRandomBytes(16);
  const nonce = getCryptoRandomBytes(12);
  const wrapKey = pbkdf2(sha256, utf8ToBytes(pin), salt, { c: 10000, dkLen: 32 });
  const cipher = gcm(wrapKey, nonce).encrypt(utf8ToBytes(privateKeyB64));
  return {
    encryptedPrivateKey: `${bytesToBase64(nonce)}:${bytesToBase64(cipher)}`,
    keySalt: bytesToBase64(salt),
  };
}

export function unwrapPrivateKeyWithPin(encryptedPrivateKey, keySalt, pin) {
  if (!encryptedPrivateKey || !keySalt || !pin) return null;
  const parts = String(encryptedPrivateKey).split(':');
  if (parts.length !== 2) return null;
  const nonce = base64ToBytes(parts[0]);
  const cipher = base64ToBytes(parts[1]);
  const salt = base64ToBytes(keySalt);
  const wrapKey = pbkdf2(sha256, utf8ToBytes(pin), salt, { c: 10000, dkLen: 32 });
  const plainBytes = gcm(wrapKey, nonce).decrypt(cipher);
  return bytesToUtf8(plainBytes);
}

export function deriveChatKey(myPrivateKeyB64, peerPublicKeyB64, conversationId) {
  const myPriv = base64ToBytes(myPrivateKeyB64);
  const peerPub = base64ToBytes(peerPublicKeyB64);
  const shared = x25519.getSharedSecret(myPriv, peerPub);
  return hkdf(
    sha256,
    shared,
    utf8ToBytes(conversationId),
    utf8ToBytes('myapp-chat-e2ee-v1'),
    32
  );
}

export function encryptChatPayload({ payloadObj, myPrivateKeyB64, peerPublicKeyB64, conversationId }) {
  const chatKey = deriveChatKey(myPrivateKeyB64, peerPublicKeyB64, conversationId);
  const nonce = getCryptoRandomBytes(12);
  const aad = utf8ToBytes(conversationId);
  const plainBytes = utf8ToBytes(JSON.stringify(payloadObj));
  const cipherBytes = gcm(chatKey, nonce, aad).encrypt(plainBytes);
  return {
    contentB64: bytesToBase64(cipherBytes),
    nonceB64: bytesToBase64(nonce),
  };
}

export function decryptChatPayload({
  contentB64,
  nonceB64,
  myPrivateKeyB64,
  peerPublicKeyB64,
  conversationId,
}) {
  const chatKey = deriveChatKey(myPrivateKeyB64, peerPublicKeyB64, conversationId);
  const nonce = base64ToBytes(nonceB64);
  const cipherBytes = base64ToBytes(contentB64);
  const aad = utf8ToBytes(conversationId);
  const plainBytes = gcm(chatKey, nonce, aad).decrypt(cipherBytes);
  return JSON.parse(bytesToUtf8(plainBytes));
}

export function encryptMediaBytes(plainBytes) {
  const mediaKey = getCryptoRandomBytes(32);
  const mediaNonce = getCryptoRandomBytes(12);
  const encryptedBytes = gcm(mediaKey, mediaNonce).encrypt(plainBytes);
  const digest = sha256(encryptedBytes);
  return {
    encryptedBytes,
    mediaKeyB64: bytesToBase64(mediaKey),
    mediaNonceB64: bytesToBase64(mediaNonce),
    sha256B64: bytesToBase64(digest),
  };
}

export function decryptMediaBytes({
  encryptedBytes,
  mediaKeyB64,
  mediaNonceB64,
  expectedSha256B64,
}) {
  if (expectedSha256B64) {
    const actualHash = bytesToBase64(sha256(encryptedBytes));
    if (actualHash !== expectedSha256B64) {
      throw new Error('Encrypted media integrity check failed.');
    }
  }
  const mediaKey = base64ToBytes(mediaKeyB64);
  const mediaNonce = base64ToBytes(mediaNonceB64);
  return gcm(mediaKey, mediaNonce).decrypt(encryptedBytes);
}

export function computeSafetyNumber(pubKeyA, pubKeyB) {
  if (!pubKeyA || !pubKeyB) return null;
  const sorted = [String(pubKeyA), String(pubKeyB)].sort();
  const digest = sha256(utf8ToBytes(`${sorted[0]}|${sorted[1]}`));
  const blocks = [];
  for (let i = 0; i < 24; i += 2) {
    const val = ((digest[i] << 8) | digest[i + 1]) % 100000;
    blocks.push(String(val).padStart(5, '0'));
  }
  return `${blocks.slice(0, 6).join(' ')}\n${blocks.slice(6, 12).join(' ')}`;
}
