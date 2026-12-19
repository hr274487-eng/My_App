import { getSupabase } from './supabase';
import { phoneToAuthEmail, isValidE164 } from '../utils/phone';
import {
  generateKeyPair,
  saveLocalPrivateKey,
  getLocalPrivateKey,
  clearLocalPrivateKey,
  wrapPrivateKeyWithPin,
  unwrapPrivateKeyWithPin,
} from './cryptoService';

export async function getCurrentSession() {
  const supabase = await getSupabase();
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  return data.session;
}

export async function registerWithPhone({ phoneNumber, pin, displayName, about }) {
  if (!isValidE164(phoneNumber)) {
    throw new Error('Please enter a valid phone number with country code.');
  }
  if (!pin || pin.length < 6) {
    throw new Error('Security PIN / Password must be at least 6 characters.');
  }
  const cleanName = (displayName || '').trim();
  if (!cleanName) {
    throw new Error('Please enter your display name.');
  }

  const supabase = await getSupabase();
  const email = phoneToAuthEmail(phoneNumber);

  const { data, error } = await supabase.auth.signUp({
    email,
    password: pin,
    options: {
      data: {
        phone_number: phoneNumber,
        display_name: cleanName,
      },
    },
  });

  if (error) {
    if (error.message?.toLowerCase().includes('already registered')) {
      throw new Error('This phone number is already registered. Please switch to Sign In.');
    }
    throw error;
  }

  if (!data.session || !data.user) {
    throw new Error(
      'Account created, but Supabase Email Confirmation is enabled. In Supabase Dashboard -> Authentication -> Providers -> Email, turn OFF "Confirm email", then Sign In.'
    );
  }

  const keyPair = generateKeyPair();
  const { encryptedPrivateKey, keySalt } = wrapPrivateKeyWithPin(keyPair.privateKeyB64, pin);
  await saveLocalPrivateKey(data.user.id, keyPair.privateKeyB64);

  const profilePayload = {
    id: data.user.id,
    phone_number: phoneNumber,
    display_name: cleanName,
    about: (about || '').trim() || 'Hey there! I am using MyApp.',
    public_key: keyPair.publicKeyB64,
    encrypted_private_key: encryptedPrivateKey,
    key_salt: keySalt,
    is_online: true,
    last_seen: new Date().toISOString(),
  };

  const { data: profile, error: profileErr } = await supabase
    .from('profiles')
    .upsert(profilePayload, { onConflict: 'id' })
    .select()
    .single();

  if (profileErr) {
    if (profileErr.message?.includes('duplicate key')) {
      throw new Error('This phone number is already linked to another account.');
    }
    throw profileErr;
  }

  return { session: data.session, profile, privateKey: keyPair.privateKeyB64 };
}

export async function signInWithPhone({ phoneNumber, pin }) {
  if (!isValidE164(phoneNumber)) {
    throw new Error('Please enter a valid phone number with country code.');
  }
  if (!pin || pin.length < 6) {
    throw new Error('Please enter your 6+ character PIN / password.');
  }

  const supabase = await getSupabase();
  const email = phoneToAuthEmail(phoneNumber);

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password: pin,
  });

  if (error) {
    throw new Error('Invalid phone number or PIN. Please check your credentials.');
  }

  // Ensure profile exists
  let profile = await fetchProfileById(data.user.id);
  let privateKey = await getLocalPrivateKey(data.user.id);

  if (!profile) {
    const meta = data.user.user_metadata || {};
    const keyPair = generateKeyPair();
    const { encryptedPrivateKey, keySalt } = wrapPrivateKeyWithPin(keyPair.privateKeyB64, pin);
    privateKey = keyPair.privateKeyB64;
    await saveLocalPrivateKey(data.user.id, privateKey);

    const { data: created, error: createErr } = await supabase
      .from('profiles')
      .upsert(
        {
          id: data.user.id,
          phone_number: meta.phone_number || phoneNumber,
          display_name: meta.display_name || phoneNumber,
          about: 'Hey there! I am using MyApp.',
          public_key: keyPair.publicKeyB64,
          encrypted_private_key: encryptedPrivateKey,
          key_salt: keySalt,
          is_online: true,
          last_seen: new Date().toISOString(),
        },
        { onConflict: 'id' }
      )
      .select()
      .single();
    if (createErr) throw createErr;
    profile = created;
  } else {
    // Restore private key from PIN-encrypted backup if signing in on a new device / after reinstall
    if (!privateKey && profile.encrypted_private_key && profile.key_salt) {
      try {
        privateKey = unwrapPrivateKeyWithPin(profile.encrypted_private_key, profile.key_salt, pin);
        if (privateKey) {
          await saveLocalPrivateKey(data.user.id, privateKey);
        }
      } catch {
        // Ignore unwrap failure and regenerate if needed below
      }
    }

    // Upgrade older pre-E2EE accounts automatically on first sign-in
    if (!profile.public_key || !privateKey) {
      const keyPair = generateKeyPair();
      const { encryptedPrivateKey, keySalt } = wrapPrivateKeyWithPin(keyPair.privateKeyB64, pin);
      privateKey = keyPair.privateKeyB64;
      await saveLocalPrivateKey(data.user.id, privateKey);
      profile = await updateMyProfile(data.user.id, {
        public_key: keyPair.publicKeyB64,
        encrypted_private_key: encryptedPrivateKey,
        key_salt: keySalt,
        is_online: true,
        last_seen: new Date().toISOString(),
      });
    } else {
      await setOnlineStatus(true);
    }
  }

  return { session: data.session, profile, privateKey };
}

export async function fetchProfileById(userId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', userId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function updateMyProfile(userId, updates) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('profiles')
    .update({
      ...updates,
      updated_at: new Date().toISOString(),
    })
    .eq('id', userId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function setOnlineStatus(isOnline) {
  try {
    const supabase = await getSupabase();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    await supabase
      .from('profiles')
      .update({
        is_online: !!isOnline,
        last_seen: new Date().toISOString(),
      })
      .eq('id', user.id);
  } catch {
    // Ignore transient network errors when backgrounding
  }
}

export async function loadLocalE2EEKey(userId) {
  return getLocalPrivateKey(userId);
}

export async function signOutUser(userId) {
  try {
    await setOnlineStatus(false);
    if (userId) {
      await clearLocalPrivateKey(userId);
    }
  } finally {
    const supabase = await getSupabase();
    await supabase.auth.signOut();
  }
}
