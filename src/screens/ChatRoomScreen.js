import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Modal,
  Image,
  Alert,
  Share,
} from 'react-native';
import { launchImageLibrary } from 'react-native-image-picker';
import Avatar from '../components/Avatar';
import ChatBubble from '../components/ChatBubble';
import {
  fetchMessages,
  sendMessage,
  deleteMessageForEveryone,
  markConversationRead,
  uploadChatMedia,
} from '../services/chatService';
import { getSupabase } from '../services/supabase';
import { formatLastSeen } from '../utils/phone';
import { playMessagePing } from '../services/notificationService';

export default function ChatRoomScreen({
  route,
  navigation,
  currentUser,
  soundEnabled,
  theme,
}) {
  const { conversationId, peer: initialPeer } = route.params;
  const [peer, setPeer] = useState(initialPeer || {});
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [sendingImage, setSendingImage] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [selectedMsg, setSelectedMsg] = useState(null);
  const [previewImageUrl, setPreviewImageUrl] = useState(null);
  const [peerTyping, setPeerTyping] = useState(false);

  const channelRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const peerTypingTimeoutRef = useRef(null);

  const loadInitialMessages = useCallback(async () => {
    try {
      const list = await fetchMessages(conversationId, 80);
      setMessages(list);
      await markConversationRead(conversationId);
    } catch (err) {
      console.warn('Load messages failed:', err.message);
    } finally {
      setLoading(false);
    }
  }, [conversationId]);

  useEffect(() => {
    loadInitialMessages();
  }, [loadInitialMessages]);

  // Realtime messages, read receipts, peer online status, and typing broadcast
  useEffect(() => {
    let active = true;
    let msgChannel = null;

    getSupabase()
      .then(supabase => {
        if (!active) return;

        msgChannel = supabase
          .channel(`room:${conversationId}`)
          .on(
            'postgres_changes',
            {
              event: 'INSERT',
              schema: 'public',
              table: 'messages',
              filter: `conversation_id=eq.${conversationId}`,
            },
            payload => {
              const incoming = payload.new;
              if (!incoming) return;

              setMessages(prev => {
                // Replace optimistic message or avoid duplicates
                const exists = prev.some(m => m.id === incoming.id);
                if (exists) return prev;
                return [incoming, ...prev];
              });

              if (incoming.sender_id !== currentUser?.id) {
                setPeerTyping(false);
                if (soundEnabled) playMessagePing();
                markConversationRead(conversationId);
              }
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'messages',
              filter: `conversation_id=eq.${conversationId}`,
            },
            payload => {
              const updated = payload.new;
              if (!updated) return;
              setMessages(prev =>
                prev.map(m => (m.id === updated.id ? { ...m, ...updated } : m))
              );
            }
          )
          .on(
            'postgres_changes',
            {
              event: 'UPDATE',
              schema: 'public',
              table: 'profiles',
              filter: `id=eq.${peer?.id}`,
            },
            payload => {
              if (payload.new) {
                setPeer(prev => ({ ...prev, ...payload.new }));
              }
            }
          )
          .on('broadcast', { event: 'typing' }, ({ payload }) => {
            if (payload && payload.userId !== currentUser?.id) {
              setPeerTyping(!!payload.isTyping);
              if (peerTypingTimeoutRef.current) clearTimeout(peerTypingTimeoutRef.current);
              if (payload.isTyping) {
                peerTypingTimeoutRef.current = setTimeout(() => {
                  setPeerTyping(false);
                }, 3500);
              }
            }
          })
          .subscribe();

        channelRef.current = msgChannel;
      })
      .catch(() => {});

    return () => {
      active = false;
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (peerTypingTimeoutRef.current) clearTimeout(peerTypingTimeoutRef.current);
      if (msgChannel) {
        getSupabase()
          .then(sb => sb.removeChannel(msgChannel))
          .catch(() => {});
      }
    };
  }, [conversationId, currentUser?.id, peer?.id, soundEnabled]);

  const emitTyping = isTyping => {
    if (!channelRef.current || !currentUser?.id) return;
    channelRef.current.send({
      type: 'broadcast',
      event: 'typing',
      payload: { userId: currentUser.id, isTyping },
    });
  };

  const handleTextChange = val => {
    setText(val);
    emitTyping(val.trim().length > 0);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    if (val.trim().length > 0) {
      typingTimeoutRef.current = setTimeout(() => emitTyping(false), 2500);
    }
  };

  const handleSend = async () => {
    const content = text.trim();
    if (!content || !currentUser?.id) return;

    const replyId = replyTo?.id || null;
    const tempId = `temp-${Date.now()}`;
    const optimisticMsg = {
      id: tempId,
      conversation_id: conversationId,
      sender_id: currentUser.id,
      content,
      message_type: 'text',
      reply_to_id: replyId,
      status: 'sent',
      is_deleted: false,
      created_at: new Date().toISOString(),
      _pending: true,
    };

    setText('');
    setReplyTo(null);
    emitTyping(false);
    setMessages(prev => [optimisticMsg, ...prev]);

    try {
      const saved = await sendMessage({
        conversationId,
        senderId: currentUser.id,
        content,
        messageType: 'text',
        replyToId: replyId,
      });

      setMessages(prev => {
        const filtered = prev.filter(m => m.id !== tempId && m.id !== saved.id);
        return [saved, ...filtered];
      });
    } catch (err) {
      setMessages(prev => prev.filter(m => m.id !== tempId));
      Alert.alert('Send Failed', err.message || 'Could not send message.');
    }
  };

  const handlePickImage = async () => {
    try {
      const res = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.75,
        maxWidth: 1440,
        maxHeight: 1440,
      });
      if (res.didCancel || !res.assets || !res.assets[0]) return;

      const asset = res.assets[0];
      setSendingImage(true);
      const mediaUrl = await uploadChatMedia({
        uri: asset.uri,
        mimeType: asset.type || 'image/jpeg',
        fileName: asset.fileName || 'photo.jpg',
        userId: currentUser.id,
      });

      const saved = await sendMessage({
        conversationId,
        senderId: currentUser.id,
        content: text.trim(),
        messageType: 'image',
        mediaUrl,
        replyToId: replyTo?.id || null,
      });

      setText('');
      setReplyTo(null);
      setMessages(prev => {
        const filtered = prev.filter(m => m.id !== saved.id);
        return [saved, ...filtered];
      });
    } catch (err) {
      Alert.alert('Photo Error', err.message || 'Unable to upload photo.');
    } finally {
      setSendingImage(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (!selectedMsg) return;
    const target = selectedMsg;
    setSelectedMsg(null);
    try {
      const updated = await deleteMessageForEveryone(target.id);
      setMessages(prev => prev.map(m => (m.id === updated.id ? updated : m)));
    } catch (err) {
      Alert.alert('Delete Failed', err.message || 'Unable to delete message.');
    }
  };

  const getReplyPreviewForMessage = msg => {
    if (!msg.reply_to_id) return null;
    const quoted = messages.find(m => m.id === msg.reply_to_id);
    if (!quoted) return { senderLabel: 'Message', text: 'Original message' };
    return {
      senderLabel: quoted.sender_id === currentUser?.id ? 'You' : peer.display_name || 'Contact',
      text: quoted.is_deleted
        ? 'Deleted message'
        : quoted.message_type === 'image'
        ? '📷 Photo'
        : quoted.content,
    };
  };

  const peerName = peer.display_name || peer.phone_number || 'Chat';
  const headerSubtitle = peerTyping
    ? 'typing...'
    : formatLastSeen(peer.is_online, peer.last_seen);

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.chatBg }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      {/* Custom Chat Header */}
      <View style={[styles.header, { backgroundColor: theme.headerBg }]}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={styles.backBtn}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Text style={[styles.backIcon, { color: theme.headerText }]}>←</Text>
        </TouchableOpacity>

        <Avatar
          name={peerName}
          uri={peer.avatar_url}
          size={38}
          showOnline
          isOnline={!!peer.is_online}
          theme={theme}
        />

        <View style={styles.headerMeta}>
          <Text style={[styles.headerTitle, { color: theme.headerText }]} numberOfLines={1}>
            {peerName}
          </Text>
          <Text
            style={[
              styles.headerSub,
              { color: peerTyping ? '#25d366' : theme.headerSubtext },
            ]}
            numberOfLines={1}
          >
            {headerSubtitle}
          </Text>
        </View>
      </View>

      {/* Messages List */}
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.primary} />
        </View>
      ) : (
        <FlatList
          data={messages}
          inverted
          keyExtractor={item => item.id}
          contentContainerStyle={styles.listContent}
          renderItem={({ item }) => (
            <ChatBubble
              message={item}
              isMine={item.sender_id === currentUser?.id}
              replyPreview={getReplyPreviewForMessage(item)}
              onLongPress={msg => !msg._pending && setSelectedMsg(msg)}
              onPressImage={url => setPreviewImageUrl(url)}
              theme={theme}
            />
          )}
          ListEmptyComponent={
            <View style={styles.emptyChat}>
              <View style={[styles.emptyPill, { backgroundColor: theme.surface }]}>
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                  Say hi to {peerName} ({peer.phone_number})! Messages are synced live via Supabase.
                </Text>
              </View>
            </View>
          }
        />
      )}

      {/* Reply Quote Preview Bar */}
      {replyTo ? (
        <View
          style={[
            styles.replyBar,
            { backgroundColor: theme.surface, borderTopColor: theme.border },
          ]}
        >
          <View style={[styles.replyBarAccent, { backgroundColor: theme.primaryAccent }]} />
          <View style={{ flex: 1 }}>
            <Text style={[styles.replyBarTitle, { color: theme.primaryAccent }]}>
              Replying to {replyTo.sender_id === currentUser?.id ? 'Yourself' : peerName}
            </Text>
            <Text style={[styles.replyBarBody, { color: theme.textSecondary }]} numberOfLines={1}>
              {replyTo.message_type === 'image' ? '📷 Photo' : replyTo.content}
            </Text>
          </View>
          <TouchableOpacity onPress={() => setReplyTo(null)} style={{ padding: 6 }}>
            <Text style={{ color: theme.textMuted, fontSize: 16 }}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Message Composer */}
      <View
        style={[
          styles.composerRow,
          { backgroundColor: theme.surface, borderTopColor: theme.border },
        ]}
      >
        <TouchableOpacity
          style={styles.attachBtn}
          onPress={handlePickImage}
          disabled={sendingImage}
        >
          {sendingImage ? (
            <ActivityIndicator size="small" color={theme.primary} />
          ) : (
            <Text style={styles.attachIcon}>📷</Text>
          )}
        </TouchableOpacity>

        <TextInput
          style={[
            styles.composerInput,
            { backgroundColor: theme.inputBg, color: theme.textPrimary },
          ]}
          value={text}
          onChangeText={handleTextChange}
          placeholder="Message..."
          placeholderTextColor={theme.textMuted}
          multiline
          maxLength={2000}
        />

        <TouchableOpacity
          style={[
            styles.sendBtn,
            {
              backgroundColor: text.trim() ? theme.primaryAccent : theme.inputBg,
            },
          ]}
          onPress={handleSend}
          disabled={!text.trim()}
        >
          <Text style={[styles.sendIcon, { color: text.trim() ? '#ffffff' : theme.textMuted }]}>
            ➤
          </Text>
        </TouchableOpacity>
      </View>

      {/* Long-Press Message Action Modal */}
      <Modal
        visible={!!selectedMsg}
        transparent
        animationType="fade"
        onRequestClose={() => setSelectedMsg(null)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setSelectedMsg(null)}
        >
          <View style={[styles.actionSheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <TouchableOpacity
              style={[styles.sheetItem, { borderBottomColor: theme.border }]}
              onPress={() => {
                setReplyTo(selectedMsg);
                setSelectedMsg(null);
              }}
            >
              <Text style={[styles.sheetText, { color: theme.textPrimary }]}>↩️ Reply</Text>
            </TouchableOpacity>

            {selectedMsg?.content ? (
              <TouchableOpacity
                style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                onPress={async () => {
                  const content = selectedMsg.content;
                  setSelectedMsg(null);
                  await Share.share({ message: content });
                }}
              >
                <Text style={[styles.sheetText, { color: theme.textPrimary }]}>📤 Share / Forward</Text>
              </TouchableOpacity>
            ) : null}

            {selectedMsg?.sender_id === currentUser?.id && !selectedMsg?.is_deleted ? (
              <TouchableOpacity style={styles.sheetItem} onPress={handleDeleteSelected}>
                <Text style={[styles.sheetText, { color: theme.danger }]}>🗑️ Delete for Everyone</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Fullscreen Image Preview */}
      <Modal
        visible={!!previewImageUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.imageModal}>
          <TouchableOpacity
            style={styles.imageCloseBtn}
            onPress={() => setPreviewImageUrl(null)}
          >
            <Text style={{ color: '#fff', fontSize: 22, fontWeight: '700' }}>✕</Text>
          </TouchableOpacity>
          {previewImageUrl ? (
            <Image source={{ uri: previewImageUrl }} style={styles.fullImage} resizeMode="contain" />
          ) : null}
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 10,
    elevation: 3,
  },
  backBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginRight: 4,
  },
  backIcon: { fontSize: 22, fontWeight: '700' },
  headerMeta: { flex: 1, marginLeft: 10 },
  headerTitle: { fontSize: 16.5, fontWeight: '700' },
  headerSub: { fontSize: 12, marginTop: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { paddingVertical: 10 },
  emptyChat: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 40,
    transform: [{ scaleY: -1 }],
  },
  emptyPill: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  emptyText: { fontSize: 13, textAlign: 'center' },
  replyBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  replyBarAccent: {
    width: 4,
    height: '100%',
    borderRadius: 2,
    marginRight: 10,
  },
  replyBarTitle: { fontSize: 12, fontWeight: '700' },
  replyBarBody: { fontSize: 12.5, marginTop: 1 },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderTopWidth: 1,
    gap: 8,
  },
  attachBtn: {
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachIcon: { fontSize: 21 },
  composerInput: {
    flex: 1,
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 9,
    fontSize: 15,
    maxHeight: 110,
  },
  sendBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendIcon: { fontSize: 18, fontWeight: '700' },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'center',
    padding: 32,
  },
  actionSheet: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sheetItem: {
    paddingHorizontal: 18,
    paddingVertical: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  sheetText: { fontSize: 15.5, fontWeight: '600' },
  imageModal: {
    flex: 1,
    backgroundColor: '#000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  imageCloseBtn: {
    position: 'absolute',
    top: 40,
    right: 20,
    zIndex: 10,
    padding: 10,
  },
  fullImage: { width: '100%', height: '80%' },
});
