export const COUNTRY_CODES = [
  { code: '+92', label: 'PK (+92)' },
  { code: '+1', label: 'US/CA (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+966', label: 'SA (+966)' },
  { code: '+91', label: 'IN (+91)' },
  { code: '+49', label: 'DE (+49)' },
  { code: '+61', label: 'AU (+61)' },
];

/**
 * Normalizes a country code + raw phone string into E.164 format (e.g. +923001234567).
 */
export function normalizePhoneNumber(countryCode, rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return '';

  // If user already entered full E.164 with '+'
  if (raw.startsWith('+')) {
    const digits = raw.replace(/[^\d]/g, '');
    return digits ? `+${digits}` : '';
  }

  const ccDigits = String(countryCode || '+92').replace(/[^\d]/g, '');
  let localDigits = raw.replace(/[^\d]/g, '');

  // Strip leading trunk zero (e.g., 0300... -> 300...)
  if (localDigits.startsWith('0')) {
    localDigits = localDigits.replace(/^0+/, '');
  }

  // Avoid doubling country code if user pasted it without '+'
  if (ccDigits && localDigits.startsWith(ccDigits) && localDigits.length > ccDigits.length + 6) {
    return `+${localDigits}`;
  }

  return localDigits ? `+${ccDigits}${localDigits}` : '';
}

export function isValidE164(phone) {
  return /^\+[1-9]\d{6,14}$/.test(String(phone || ''));
}

/**
 * Deterministic email alias for Supabase Auth password-based login without paid SMS OTP.
 * Real E.164 phone_number is stored in auth metadata and public.profiles.
 */
export function phoneToAuthEmail(e164Phone) {
  const digits = String(e164Phone || '').replace(/[^\d]/g, '');
  return `u${digits}@myapp.chat`;
}

export function getInitials(name) {
  if (!name) return '?';
  const parts = String(name).trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return String(name).slice(0, 2).toUpperCase();
}

export function formatMessageTime(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function formatChatListTime(isoStr) {
  if (!isoStr) return '';
  try {
    const d = new Date(isoStr);
    const now = new Date();
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();

    if (sameDay) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday =
      d.getFullYear() === yesterday.getFullYear() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getDate() === yesterday.getDate();

    if (isYesterday) return 'Yesterday';

    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

export function formatLastSeen(isOnline, lastSeenIso) {
  if (isOnline) return 'online';
  if (!lastSeenIso) return 'offline';
  try {
    const d = new Date(lastSeenIso);
    const now = new Date();
    const diffMin = Math.floor((now.getTime() - d.getTime()) / 60000);
    if (diffMin < 1) return 'last seen just now';
    if (diffMin < 60) return `last seen ${diffMin}m ago`;
    return `last seen ${formatChatListTime(lastSeenIso)} at ${formatMessageTime(lastSeenIso)}`;
  } catch {
    return 'offline';
  }
}
