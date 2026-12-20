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
  sendMessage,
  deleteMessageForEveryone,
  markConversationRead,
  uploadEncryptedChatMedia,
  decryptMessageRecord,
  syncMessagesDeltaLocalFirst,
} from '../services/chatService';
import {
  getLocalMessages,
  upsertLocalMessages,
  markLocalMessageSynced,
  updateLocalMessageMediaPath,
  updateLocalConversationPreview,
  resetLocalUnreadCount,
} from '../services/localDb';
import { copyPickedPhotoToStorage } from '../services/mediaStorageService';
import { getSupabase } from '../services/supabase';
import { fetchProfileById } from '../services/authService';
import { computeSafetyNumber } from '../services/cryptoService';
import { formatLastSeen } from '../utils/phone';
import { playMessagePing, cancelConversationNotification } from '../services/notificationService';

export default function ChatRoomScreen({
  route,
  navigation,
  currentUser,
  myPrivateKey,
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
  const [securityModalVisible, setSecurityModalVisible] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);

  const channelRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const peerTypingTimeoutRef = useRef(null);

  const decryptItem = useCallback(
    (msg, peerPubOverride) =>
      decryptMessageRecord(msg, {
        myPrivateKey,
        peerPublicKey: peerPubOverride || peer?.public_key,
        myUserId: currentUser?.id,
      }),
    [myPrivateKey, peer?.public_key, currentUser?.id]
  );

  const loadInitialMessages = useCallback(async () => {
    try {
      try {
        const cached = await getLocalMessages(conversationId, 80, currentUser?.id);
        if (cached.length > 0) {
          setMessages(cached);
          setLoading(false);
        }
      } catch {
        // Local cache unavailable; continue with remote sync
      }

      let activePeerPub = peer?.public_key;
      if (peer?.id && !activePeerPub) {
        const freshPeer = await fetchProfileById(peer.id);
        if (freshPeer) {
          setPeer(freshPeer);
          activePeerPub = freshPeer.public_key;
        }
      }

      const synced = await syncMessagesDeltaLocalFirst({
        conversationId,
        currentUserId: currentUser?.id,
        myPrivateKey,
        peerPublicKey: activePeerPub,
        limit: 80,
      });
      setMessages(synced);
      resetLocalUnreadCount(conversationId, currentUser?.id).catch(() => {});
      await markConversationRead(conversationId);
    } catch (err) {
      console.warn('Load messages failed:', err.message);
    } finally {
      setLoading(false);
    }
  }, [conversationId, peer?.id, peer?.public_key, currentUser?.id, myPrivateKey]);

  useEffect(() => {
    cancelConversationNotification(conversationId);
    loadInitialMessages();
  }, [conversationId, loadInitialMessages]);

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
              const decrypted = decryptItem(incoming);

              upsertLocalMessages([decrypted], currentUser?.id).catch(() => {});

              setMessages(prev => {
                // Replace optimistic message or avoid duplicates
                const exists = prev.some(m => m.id === decrypted.id);
                if (exists) return prev;
                return [decrypted, ...prev];
              });

              if (incoming.sender_id !== currentUser?.id) {
                setPeerTyping(false);
                if (soundEnabled) playMessagePing();
                resetLocalUnreadCount(conversationId, currentUser?.id).catch(() => {});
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
              const decrypted = decryptItem(updated);
              upsertLocalMessages([decrypted], currentUser?.id).catch(() => {});
              setMessages(prev =>
                prev.map(m => (m.id === decrypted.id ? { ...m, ...decrypted } : m))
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
  }, [conversationId, currentUser?.id, peer?.id, soundEnabled, decryptItem]);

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
    const nowIso = new Date().toISOString();
    const optimisticMsg = {
      id: tempId,
      client_temp_id: tempId,
      conversation_id: conversationId,
      sender_id: currentUser.id,
      content,
      _displayText: content,
      is_encrypted: true,
      message_type: 'text',
      reply_to_id: replyId,
      status: 'pending',
      is_deleted: false,
      created_at: nowIso,
      _pending: true,
      synced: 0,
    };

    setText('');
    setReplyTo(null);
    emitTyping(false);
    setMessages(prev => [optimisticMsg, ...prev]);

    // Store plaintext in local SQLite immediately for instant access & offline queue
    upsertLocalMessages([optimisticMsg], currentUser.id).catch(() => {});
    updateLocalConversationPreview(
      {
        conversationId,
        peer,
        text: content,
        senderId: currentUser.id,
        createdAt: nowIso,
      },
      currentUser.id
    ).catch(() => {});

    try {
      const saved = await sendMessage({
        conversationId,
        senderId: currentUser.id,
        content,
        messageType: 'text',
        replyToId: replyId,
        myPrivateKey,
        myPublicKey: currentUser.public_key,
        peerPublicKey: peer?.public_key,
      });

      await markLocalMessageSynced(tempId, saved, currentUser.id);
      setMessages(prev => {
        const filtered = prev.filter(m => m.id !== tempId && m.id !== saved.id);
        return [saved, ...filtered];
      });
    } catch (err) {
      Alert.alert(
        'Queued Offline',
        err.message || 'Message saved locally and will sync when online.'
      );
    }
  };

  const handlePickImage = async () => {
    try {
      if (!myPrivateKey || !currentUser?.public_key) {
        Alert.alert('E2EE Not Ready', 'Please sign out and sign back in to initialize encryption.');
        return;
      }
      if (!peer?.public_key) {
        Alert.alert(
          'Recipient E2EE Pending',
          'Recipient has not enabled End-to-End Encryption yet. Ask them to sign in once.'
        );
        return;
      }

      const res = await launchImageLibrary({
        mediaType: 'photo',
        quality: 0.75,
        maxWidth: 1440,
        maxHeight: 1440,
      });
      if (res.didCancel || !res.assets || !res.assets[0]) return;

      const asset = res.assets[0];
      setSendingImage(true);
      const mediaMeta = await uploadEncryptedChatMedia({
        uri: asset.uri,
        mimeType: asset.type || 'image/jpeg',
        userId: currentUser.id,
        conversationId,
      });

      const saved = await sendMessage({
        conversationId,
        senderId: currentUser.id,
        content: text.trim(),
        messageType: 'image',
        mediaMeta,
        replyToId: replyTo?.id || null,
        myPrivateKey,
        myPublicKey: currentUser.public_key,
        peerPublicKey: peer.public_key,
      });

      let localSavedPath = null;
      try {
        localSavedPath = await copyPickedPhotoToStorage({
          sourceUri: asset.uri,
          messageId: saved.id,
          mimeType: asset.type || 'image/jpeg',
        });
      } catch {
        localSavedPath = null;
      }

      const savedWithLocal = localSavedPath
        ? {
            ...saved,
            local_media_path: localSavedPath,
            _mediaMeta: { ...(saved._mediaMeta || {}), localPath: localSavedPath },
          }
        : saved;

      await upsertLocalMessages([savedWithLocal], currentUser.id);
      if (localSavedPath) {
        await updateLocalMessageMediaPath(saved.id, localSavedPath, currentUser.id);
      }

      setText('');
      setReplyTo(null);
      setMessages(prev => {
        const filtered = prev.filter(m => m.id !== savedWithLocal.id);
        return [savedWithLocal, ...filtered];
      });
    } catch (err) {
      Alert.alert('Photo Error', err.message || 'Unable to encrypt & upload photo.');
    } finally {
      setSendingImage(false);
    }
  };

  const handleDeleteSelected = async () => {
    if (!selectedMsg) return;
    const target = selectedMsg;
    setSelectedMsg(null);
    try {
      const updated = decryptItem(await deleteMessageForEveryone(target.id));
      await upsertLocalMessages([updated], currentUser?.id);
      setMessages(prev => prev.map(m => (m.id === updated.id ? updated : m)));
    } catch (err) {
      Alert.alert('Delete Failed', err.message || 'Unable to delete message.');
    }
  };

  const getReplyPreviewForMessage = msg => {
    if (!msg.reply_to_id) return null;
    const quoted = messages.find(m => m.id === msg.reply_to_id);
    if (!quoted) return { senderLabel: 'Message', text: 'Original message' };
    const quotedText = quoted._displayText !== undefined ? quoted._displayText : quoted.content;
    return {
      senderLabel: quoted.sender_id === currentUser?.id ? 'You' : peer.display_name || 'Contact',
      text: quoted.is_deleted
        ? 'Deleted message'
        : quoted.message_type === 'image'
        ? quotedText
          ? `📷 ${quotedText}`
          : '📷 Photo'
        : quotedText,
    };
  };

  const safetyNumber = computeSafetyNumber(currentUser?.public_key, peer?.public_key);
  const e2eeReady = Boolean(myPrivateKey && currentUser?.public_key && peer?.public_key);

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

        <TouchableOpacity
          style={styles.e2eeBadgeBtn}
          onPress={() => setSecurityModalVisible(true)}
          activeOpacity={0.75}
        >
          <Text style={styles.e2eeBadgeText}>{e2eeReady ? '🔒 E2EE' : '⚠️ Keys'}</Text>
        </TouchableOpacity>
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
              currentUserId={currentUser?.id}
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
                  🔒 Messages and photos with {peerName} are end-to-end encrypted (X25519 + AES-256-GCM). Not even the server can read them.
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
              {replyTo.message_type === 'image'
                ? '📷 Photo'
                : replyTo._displayText !== undefined
                ? replyTo._displayText
                : replyTo.content}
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

            {(selectedMsg?._displayText || selectedMsg?.content) && !selectedMsg?.is_deleted ? (
              <TouchableOpacity
                style={[styles.sheetItem, { borderBottomColor: theme.border }]}
                onPress={async () => {
                  const content =
                    selectedMsg._displayText !== undefined
                      ? selectedMsg._displayText
                      : selectedMsg.content;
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

      {/* End-to-End Encryption Safety Number Modal */}
      <Modal
        visible={securityModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSecurityModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={[styles.securityCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.securityTitle, { color: theme.textPrimary }]}>
              🔒 End-to-End Encrypted
            </Text>
            <Text style={[styles.securityDesc, { color: theme.textSecondary }]}>
              Messages and photos in this chat are encrypted on your device using X25519 + HKDF-SHA256 + AES-256-GCM before being uploaded to Supabase.
            </Text>

            {safetyNumber ? (
              <View style={[styles.safetyBox, { backgroundColor: theme.inputBg, borderColor: theme.border }]}>
                <Text style={[styles.safetyLabel, { color: theme.textMuted }]}>
                  VERIFY SAFETY NUMBER WITH {peerName.toUpperCase()}
                </Text>
                <Text style={[styles.safetyDigits, { color: theme.primaryAccent }]}>
                  {safetyNumber}
                </Text>
              </View>
            ) : (
              <Text style={[styles.securityWarn, { color: theme.danger }]}>
                {!peer?.public_key
                  ? `${peerName} has not initialized their E2EE keypair yet. Ask them to sign in once.`
                  : 'Your local E2EE key is not loaded. Sign out and sign back in.'}
              </Text>
            )}

            <TouchableOpacity
              style={[styles.securityCloseBtn, { backgroundColor: theme.primary }]}
              onPress={() => setSecurityModalVisible(false)}
            >
              <Text style={styles.securityCloseText}>Done</Text>
            </TouchableOpacity>
          </View>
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
  e2eeBadgeBtn: {
    backgroundColor: 'rgba(37, 211, 102, 0.16)',
    borderRadius: 12,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginLeft: 6,
  },
  e2eeBadgeText: {
    color: '#d9fdd3',
    fontSize: 11,
    fontWeight: '700',
  },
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
  securityCard: {
    borderRadius: 16,
    borderWidth: 1,
    padding: 18,
  },
  securityTitle: {
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
  },
  securityDesc: {
    fontSize: 13.5,
    lineHeight: 19,
    marginBottom: 14,
  },
  safetyBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
    alignItems: 'center',
  },
  safetyLabel: {
    fontSize: 10.5,
    fontWeight: '700',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  safetyDigits: {
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
    lineHeight: 22,
  },
  securityWarn: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  securityCloseBtn: {
    borderRadius: 10,
    paddingVertical: 11,
    alignItems: 'center',
  },
  securityCloseText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 14.5,
  },
});
