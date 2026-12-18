import React from 'react';
import { Text, StyleSheet } from 'react-native';

export default function StatusTicks({ status, pending, theme }) {
  if (pending) {
    return <Text style={[styles.tick, { color: theme.tickDefault }]}>🕒</Text>;
  }
  if (status === 'read') {
    return <Text style={[styles.tick, { color: theme.tickRead }]}>✓✓</Text>;
  }
  if (status === 'delivered') {
    return <Text style={[styles.tick, { color: theme.tickDefault }]}>✓✓</Text>;
  }
  return <Text style={[styles.tick, { color: theme.tickDefault }]}>✓</Text>;
}

const styles = StyleSheet.create({
  tick: {
    fontSize: 11,
    fontWeight: '700',
    marginLeft: 4,
  },
});
