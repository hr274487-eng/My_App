import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { getSupabaseConfig } from '../config/supabaseConfig';

let clientInstance = null;
let cachedUrl = '';
let cachedKey = '';

export async function getSupabase() {
  const cfg = await getSupabaseConfig();
  if (!cfg.configured) {
    throw new Error('Supabase is not configured yet. Tap "Configure Supabase" to enter your Project URL and Anon Key.');
  }

  if (clientInstance && cachedUrl === cfg.url && cachedKey === cfg.anonKey) {
    return clientInstance;
  }

  cachedUrl = cfg.url;
  cachedKey = cfg.anonKey;
  clientInstance = createClient(cfg.url, cfg.anonKey, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false,
    },
  });

  return clientInstance;
}

export function resetSupabaseClient() {
  clientInstance = null;
  cachedUrl = '';
  cachedKey = '';
}
