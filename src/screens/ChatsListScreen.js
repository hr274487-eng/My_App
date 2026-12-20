import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import Avatar from '../components/Avatar';
import {
  markMessagesDelivered,
  syncConversationsLocalFirst,
} from '../services/chatService';
import { getLocalConversations } from '../services/localDb';
import { getSupabase } from '../services/supabase';
import { formatChatListTime } from '../utils/phone';

export default function ChatsListScreen({
  navigation,
  currentUser,
  myPrivateKey,
  soundEnabled,
  theme,
}) {
  const [conversations, setConversations] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState('');

  const loadConversations = useCallback(
    async (isPull = false) => {
      if (!currentUser?.id) return;
      if (isPull) setRefreshing(true);
      setSyncError('');
      try {
        try {
          const cached = await getLocalConversations(currentUser.id);
          if (cached.length > 0) {
            setConversations(cached);
            setLoading(false);
          }
        } catch {
          // Local cache unavailable; continue with remote sync
        }

        await markMessagesDelivered();
        const syncedList = await syncConversationsLocalFirst(currentUser.id, myPrivateKey);
        setConversations(syncedList);
      } catch (err) {
        console.warn('Failed to load conversations:', err.message);
        setSyncError(err?.message || 'Unable to sync chats from Supabase.');
      } finally {
        setLoading(false);
        if (isPull) setRefreshing(false);
      }
    },
    [currentUser?.id, myPrivateKey]
  );

  useEffect(() => {
    loadConversations(false);
    const unsubFocus = navigation.addListener('focus', () => {
      loadConversations(false);
    });
    return unsubFocus;
  }, [navigation, loadConversations]);

  // Realtime subscription for incoming messages and conversation updates
  useEffect(() => {
    if (!currentUser?.id) return undefined;
    let channel = null;
    let active = true;

    getSupabase()
      .then(supabase => {
        if (!active) return;
        channel = supabase
          .channel(`chats-list:${currentUser.id}`)
          .on(
            'postgres_changes',
            { event: 'INSERT', schema: 'public', table: 'messages' },
            () => {
              loadConversations(false);
            }
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'conversations' },
            () => {
              loadConversations(false);
            }
          )
          .on(
            'postgres_changes',
            { event: 'UPDATE', schema: 'public', table: 'profiles' },
            () => {
              loadConversations(false);
            }
          )
          .subscribe();
      })
      .catch(() => {});

    return () => {
      active = false;
      if (channel) {
        getSupabase()
          .then(sb => sb.removeChannel(channel))
          .catch(() => {});
      }
    };
  }, [currentUser?.id, loadConversations]);

  const filtered = conversations.filter(c => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const name = (c.peer?.display_name || c.group_name || '').toLowerCase();
    const phone = (c.peer?.phone_number || '').toLowerCase();
    const lastMsg = (c._decryptedPreview || '').toLowerCase();
    return name.includes(q) || phone.includes(q) || lastMsg.includes(q);
  });

  const renderItem = ({ item }) => {
    const peer = item.peer || {};
    const title = peer.display_name || peer.phone_number || 'Unknown User';
    const isLastMine = item.last_message_sender_id === currentUser?.id;

    return (
      <TouchableOpacity
        style={[styles.chatRow, { borderBottomColor: theme.border }]}
        activeOpacity={0.75}
        onPress={() =>
          navigation.navigate('ChatRoom', {
            conversationId: item.id,
            peer,
          })
        }
      >
        <Avatar
          name={title}
          uri={peer.avatar_url}
          size={52}
          showOnline
          isOnline={!!peer.is_online}
          theme={theme}
        />

        <View style={styles.chatBody}>
          <View style={styles.topLine}>
            <Text style={[styles.chatName, { color: theme.textPrimary }]} numberOfLines={1}>
              {title}
            </Text>
            <Text
              style={[
                styles.chatTime,
                { color: item.unreadCount > 0 ? theme.unreadBadge : theme.textMuted },
              ]}
            >
              {formatChatListTime(item.last_message_at)}
            </Text>
          </View>

          <View style={styles.bottomLine}>
            <Text style={[styles.lastMessage, { color: theme.textSecondary }]} numberOfLines={1}>
              {item._decryptedPreview
                ? `${isLastMine ? 'You: ' : ''}${item._decryptedPreview}`
                : `🔒 Tap to chat with ${peer.phone_number || title}`}
            </Text>

            {item.unreadCount > 0 ? (
              <View style={[styles.unreadBadge, { backgroundColor: theme.unreadBadge }]}>
                <Text style={[styles.unreadText, { color: theme.unreadText }]}>
                  {item.unreadCount > 99 ? '99+' : item.unreadCount}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {/* Search Bar */}
      <View style={[styles.searchWrap, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <TextInput
          style={[
            styles.searchInput,
            { backgroundColor: theme.inputBg, color: theme.textPrimary },
          ]}
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search chats or phone numbers..."
          placeholderTextColor={theme.textMuted}
        />
      </View>

      {syncError ? (
        <View style={{ backgroundColor: theme.dangerLight, paddingHorizontal: 14, paddingVertical: 8 }}>
          <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '600' }}>
            ⚠️ {syncError}
          </Text>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={item => item.id}
          renderItem={renderItem}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadConversations(true)}
              tintColor={theme.primary}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <Text style={styles.emptyIcon}>💬</Text>
              <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>No Chats Yet</Text>
              <Text style={[styles.emptySub, { color: theme.textSecondary }]}>
                Tap the green button below to find registered friends by their phone number and start chatting.
              </Text>
            </View>
          }
        />
      )}

      {/* New Chat FAB */}
      <TouchableOpacity
        style={[styles.fab, { backgroundColor: theme.primaryAccent }]}
        activeOpacity={0.85}
        onPress={() => navigation.navigate('FindUsers')}
      >
        <Text style={styles.fabIcon}>💬</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  searchWrap: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  searchInput: {
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 8,
    fontSize: 14,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chatBody: {
    flex: 1,
    marginLeft: 12,
  },
  topLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  chatName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    marginRight: 8,
  },
  chatTime: {
    fontSize: 12,
    fontWeight: '500',
  },
  bottomLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  lastMessage: {
    flex: 1,
    fontSize: 13.5,
    marginRight: 8,
  },
  unreadBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: {
    fontSize: 11,
    fontWeight: '800',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingTop: 90,
  },
  emptyIcon: { fontSize: 48, marginBottom: 12 },
  emptyTitle: { fontSize: 18, fontWeight: '700', marginBottom: 6 },
  emptySub: { fontSize: 13.5, textAlign: 'center', lineHeight: 20 },
  fab: {
    position: 'absolute',
    right: 18,
    bottom: 20,
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
  },
  fabIcon: { fontSize: 24 },
});
