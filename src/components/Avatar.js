import React from 'react';
import { View, Text, Image, StyleSheet } from 'react-native';
import { getInitials } from '../utils/phone';

const PALETTE = ['#00a884', '#2563eb', '#7c3aed', '#db2777', '#d97706', '#059669', '#0284c7'];

function pickColor(seed) {
  const s = String(seed || 'U');
  let hash = 0;
  for (let i = 0; i < s.length; i += 1) {
    hash = (hash * 31 + s.charCodeAt(i)) % PALETTE.length;
  }
  return PALETTE[Math.abs(hash) % PALETTE.length];
}

export default function Avatar({ name, uri, size = 48, showOnline = false, isOnline = false, theme }) {
  const bg = pickColor(name);
  const fontSize = Math.max(13, Math.round(size * 0.38));
  const dotSize = Math.max(10, Math.round(size * 0.25));

  return (
    <View style={{ width: size, height: size, position: 'relative' }}>
      {uri ? (
        <Image
          source={{ uri }}
          style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg }}
        />
      ) : (
        <View
          style={[
            styles.circle,
            { width: size, height: size, borderRadius: size / 2, backgroundColor: bg },
          ]}
        >
          <Text style={[styles.initials, { fontSize }]}>{getInitials(name)}</Text>
        </View>
      )}
      {showOnline && isOnline ? (
        <View
          style={[
            styles.onlineDot,
            {
              width: dotSize,
              height: dotSize,
              borderRadius: dotSize / 2,
              backgroundColor: theme?.online || '#25d366',
              borderColor: theme?.surface || '#ffffff',
            },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: '#ffffff',
    fontWeight: '700',
  },
  onlineDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    borderWidth: 2,
  },
});
