import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { getSupabaseConfig, saveSupabaseConfig } from '../config/supabaseConfig';
import { resetSupabaseClient } from '../services/supabase';

export default function SupabaseSetupModal({ visible, onClose, onSaved, theme }) {
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    getSupabaseConfig().then(cfg => {
      setUrl(cfg.configured ? cfg.url : '');
      setAnonKey(cfg.configured ? cfg.anonKey : '');
      setError('');
    });
  }, [visible]);

  const handleSave = async () => {
    setError('');
    const cleanUrl = url.trim().replace(/\/+$/, '');
    const cleanKey = anonKey.trim();

    if (!cleanUrl.startsWith('https://') || !cleanUrl.includes('.supabase.co')) {
      setError('Enter a valid Supabase Project URL (e.g. https://xyz.supabase.co).');
      return;
    }
    if (cleanKey.length < 20) {
      setError('Enter a valid Supabase Anon Public Key.');
      return;
    }

    try {
      setSaving(true);
      await saveSupabaseConfig(cleanUrl, cleanKey);
      resetSupabaseClient();
      setSaving(false);
      onSaved && onSaved();
      onClose && onClose();
    } catch (err) {
      setSaving(false);
      setError(err.message || 'Could not save Supabase configuration.');
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.textPrimary }]}>⚡ Connect Supabase Database</Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            Paste your Supabase Project URL and Anon Key (make sure you ran supabase-schema.sql first).
          </Text>

          <Text style={[styles.label, { color: theme.textSecondary }]}>Project URL</Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
            ]}
            value={url}
            onChangeText={setUrl}
            placeholder="https://your-project.supabase.co"
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={[styles.label, { color: theme.textSecondary }]}>Anon Public Key</Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
            ]}
            value={anonKey}
            onChangeText={setAnonKey}
            placeholder="eyJhbGciOiJIUzI1NiIs..."
            placeholderTextColor={theme.textMuted}
            autoCapitalize="none"
            autoCorrect={false}
          />

          {error ? <Text style={[styles.error, { color: theme.danger }]}>{error}</Text> : null}

          <View style={styles.btnRow}>
            <TouchableOpacity
              style={[styles.btnCancel, { borderColor: theme.border }]}
              onPress={onClose}
            >
              <Text style={[styles.btnCancelText, { color: theme.textSecondary }]}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.btnSave, { backgroundColor: theme.primary }]}
              onPress={handleSave}
              disabled={saving}
            >
              {saving ? (
                <ActivityIndicator color="#fff" size="small" />
              ) : (
                <Text style={styles.btnSaveText}>Save & Connect</Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 6,
  },
  subtitle: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 5,
    marginTop: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  error: {
    fontSize: 12.5,
    marginTop: 10,
  },
  btnRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: 18,
    gap: 10,
  },
  btnCancel: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  btnCancelText: {
    fontWeight: '600',
  },
  btnSave: {
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    minWidth: 130,
    alignItems: 'center',
  },
  btnSaveText: {
    color: '#ffffff',
    fontWeight: '700',
  },
});
