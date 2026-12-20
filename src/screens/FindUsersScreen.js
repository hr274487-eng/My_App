import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import Avatar from '../components/Avatar';
import {
  findUsersByPhoneOrName,
  findExactUserByPhone,
  getOrCreateDirectChat,
} from '../services/chatService';
import { upsertLocalConversations } from '../services/localDb';
import { COUNTRY_CODES, normalizePhoneNumber, formatLastSeen } from '../utils/phone';

export default function FindUsersScreen({ navigation, currentUser, theme }) {
  const [countryCode, setCountryCode] = useState('+92');
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openingId, setOpeningId] = useState(null);

  const loadDirectory = useCallback(
    async text => {
      if (!currentUser?.id) return;
      try {
        setLoading(true);
        const list = await findUsersByPhoneOrName(text, currentUser.id);
        setUsers(list);
      } catch (err) {
        console.warn('Search failed:', err.message);
      } finally {
        setLoading(false);
      }
    },
    [currentUser?.id]
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      loadDirectory(query);
    }, 250);
    return () => clearTimeout(timer);
  }, [query, loadDirectory]);

  const handleStartChat = async peer => {
    try {
      setOpeningId(peer.id);
      const convId = await getOrCreateDirectChat(peer.id);
      await upsertLocalConversations(
        [
          {
            id: convId,
            peer,
            is_group: false,
            last_message_text: '',
            last_message_at: new Date().toISOString(),
            unreadCount: 0,
          },
        ],
        currentUser.id
      ).catch(() => {});
      setOpeningId(null);
      navigation.navigate('ChatRoom', {
        conversationId: convId,
        peer,
      });
    } catch (err) {
      setOpeningId(null);
      Alert.alert('Chat Error', err.message || 'Unable to start chat.');
    }
  };

  const handleQuickPhoneLookup = async () => {
    const normalized = normalizePhoneNumber(countryCode, query);
    if (!normalized) {
      Alert.alert('Enter Phone Number', 'Type a registered phone number to find an account.');
      return;
    }

    try {
      setLoading(true);
      const match = await findExactUserByPhone(normalized, currentUser.id);
      setLoading(false);
      if (match) {
        await handleStartChat(match);
      } else {
        Alert.alert(
          'Account Not Found',
          `No registered account matches ${normalized}. Ask your friend to register with their phone number first.`
        );
      }
    } catch (err) {
      setLoading(false);
      Alert.alert('Lookup Error', err.message || 'Search failed.');
    }
  };

  const renderUser = ({ item }) => (
    <TouchableOpacity
      style={[styles.userRow, { borderBottomColor: theme.border }]}
      onPress={() => handleStartChat(item)}
      disabled={openingId === item.id}
      activeOpacity={0.75}
    >
      <Avatar
        name={item.display_name}
        uri={item.avatar_url}
        size={48}
        showOnline
        isOnline={!!item.is_online}
        theme={theme}
      />

      <View style={styles.userInfo}>
        <Text style={[styles.userName, { color: theme.textPrimary }]} numberOfLines={1}>
          {item.display_name}
        </Text>
        <Text style={[styles.userPhone, { color: theme.primaryAccent }]} numberOfLines={1}>
          {item.phone_number}
        </Text>
        <Text style={[styles.userAbout, { color: theme.textMuted }]} numberOfLines={1}>
          {item.about || formatLastSeen(item.is_online, item.last_seen)}
        </Text>
      </View>

      {openingId === item.id ? (
        <ActivityIndicator color={theme.primary} />
      ) : (
        <View style={[styles.chatPill, { backgroundColor: theme.primaryLight }]}>
          <Text style={[styles.chatPillText, { color: theme.primary }]}>Chat</Text>
        </View>
      )}
    </TouchableOpacity>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {/* Phone Lookup Box */}
      <View style={[styles.searchPanel, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <Text style={[styles.panelTitle, { color: theme.textSecondary }]}>
          Find a Registered User by Phone Number or Name
        </Text>

        {/* Country Code Chips */}
        <View style={styles.ccRow}>
          {COUNTRY_CODES.slice(0, 5).map(cc => (
            <TouchableOpacity
              key={cc.code}
              style={[
                styles.ccChip,
                {
                  backgroundColor: countryCode === cc.code ? theme.primary : theme.inputBg,
                },
              ]}
              onPress={() => setCountryCode(cc.code)}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: '700',
                  color: countryCode === cc.code ? '#ffffff' : theme.textSecondary,
                }}
              >
                {cc.code}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.inputRow}>
          <TextInput
            style={[
              styles.searchInput,
              { backgroundColor: theme.inputBg, color: theme.textPrimary, borderColor: theme.border },
            ]}
            value={query}
            onChangeText={setQuery}
            placeholder="Phone (e.g. 3001234567) or name..."
            placeholderTextColor={theme.textMuted}
          />
          <TouchableOpacity
            style={[styles.findBtn, { backgroundColor: theme.primary }]}
            onPress={handleQuickPhoneLookup}
          >
            <Text style={styles.findBtnText}>Chat</Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={users}
          keyExtractor={item => item.id}
          renderItem={renderUser}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>🔍</Text>
              <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                No Registered Accounts Found
              </Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Try searching by a full or partial phone number (e.g. +923001234567).
              </Text>
            </View>
          }
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  searchPanel: {
    padding: 12,
    borderBottomWidth: 1,
  },
  panelTitle: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 8,
  },
  ccRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  ccChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
  },
  findBtn: {
    borderRadius: 10,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  findBtnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 14,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  userInfo: {
    flex: 1,
    marginLeft: 12,
    marginRight: 8,
  },
  userName: { fontSize: 15.5, fontWeight: '700' },
  userPhone: { fontSize: 12.5, fontWeight: '600', marginTop: 1 },
  userAbout: { fontSize: 12, marginTop: 2 },
  chatPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 16,
  },
  chatPillText: { fontSize: 13, fontWeight: '700' },
  emptyBox: {
    alignItems: 'center',
    paddingHorizontal: 32,
    paddingTop: 70,
  },
  emptyIcon: { fontSize: 40, marginBottom: 10 },
  emptyTitle: { fontSize: 16.5, fontWeight: '700', marginBottom: 6 },
  emptySub: { fontSize: 13, textAlign: 'center', lineHeight: 19 },
});
