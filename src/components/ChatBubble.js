import React, { useState, useEffect } from 'react';
import { View, Text, TouchableOpacity, Image, ActivityIndicator, StyleSheet } from 'react-native';
import StatusTicks from './StatusTicks';
import { formatMessageTime } from '../utils/phone';
import { downloadAndDecryptMedia } from '../services/chatService';

function EncryptedChatImage({ mediaMeta, messageId, currentUserId, onPressImage, theme }) {
  const initialUri = mediaMeta?.localPath
    ? mediaMeta.localPath
    : mediaMeta?.encrypted
    ? null
    : mediaMeta?.mediaUrl || null;
  const [resolvedUri, setResolvedUri] = useState(initialUri);
  const [loading, setLoading] = useState(!initialUri && !!mediaMeta?.encrypted);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (!mediaMeta?.mediaUrl && !mediaMeta?.localPath) return undefined;
    if (!mediaMeta.encrypted && mediaMeta.mediaUrl && !mediaMeta.localPath) {
      setResolvedUri(mediaMeta.mediaUrl);
      setLoading(false);
      return undefined;
    }

    if (!mediaMeta.localPath) {
      setLoading(true);
    }
    setFailed(false);
    downloadAndDecryptMedia(mediaMeta, messageId, currentUserId)
      .then(uri => {
        if (active) {
          setResolvedUri(uri);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [mediaMeta, messageId, currentUserId]);

  if (loading) {
    return (
      <View style={[styles.imagePlaceholder, { backgroundColor: 'rgba(0,0,0,0.12)' }]}>
        <ActivityIndicator size="small" color={theme.primaryAccent} />
        <Text style={[styles.placeholderText, { color: theme.textMuted }]}>
          Decrypting photo...
        </Text>
      </View>
    );
  }

  if (failed || !resolvedUri) {
    return (
      <View style={[styles.imagePlaceholder, { backgroundColor: 'rgba(0,0,0,0.12)' }]}>
        <Text style={[styles.placeholderText, { color: theme.danger }]}>
          🔒 Unable to decrypt photo
        </Text>
      </View>
    );
  }

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={() => onPressImage && onPressImage(resolvedUri)}
      style={styles.imageWrap}
    >
      <Image source={{ uri: resolvedUri }} style={styles.image} resizeMode="cover" />
    </TouchableOpacity>
  );
}

export default function ChatBubble({
  message,
  currentUserId,
  isMine,
  replyPreview,
  onLongPress,
  onPressImage,
  theme,
}) {
  const bubbleBg = isMine ? theme.bubbleOut : theme.bubbleIn;
  const textColor = isMine ? theme.bubbleOutText : theme.bubbleInText;
  const displayText =
    message._displayText !== undefined ? message._displayText : message.content;
  const mediaMeta =
    message._mediaMeta ||
    (message.media_url ? { mediaUrl: message.media_url, encrypted: false } : null);

  return (
    <View style={[styles.row, isMine ? styles.rowRight : styles.rowLeft]}>
      <TouchableOpacity
        activeOpacity={0.85}
        onLongPress={() => onLongPress && onLongPress(message)}
        style={[
          styles.bubble,
          { backgroundColor: bubbleBg },
          isMine ? styles.bubbleRight : styles.bubbleLeft,
        ]}
      >
        {replyPreview && !message.is_deleted ? (
          <View
            style={[
              styles.replyBox,
              {
                borderLeftColor: theme.primaryAccent,
                backgroundColor: theme.isDark ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.06)',
              },
            ]}
          >
            <Text style={[styles.replySender, { color: theme.primaryAccent }]} numberOfLines={1}>
              {replyPreview.senderLabel}
            </Text>
            <Text style={[styles.replyText, { color: theme.textSecondary }]} numberOfLines={2}>
              {replyPreview.text}
            </Text>
          </View>
        ) : null}

        {message.is_deleted ? (
          <Text style={[styles.deletedText, { color: theme.textMuted }]}>
            🚫 This message was deleted
          </Text>
        ) : (
          <>
            {message.message_type === 'image' && (mediaMeta?.mediaUrl || mediaMeta?.localPath) ? (
              <EncryptedChatImage
                mediaMeta={mediaMeta}
                messageId={message.id}
                currentUserId={currentUserId}
                onPressImage={onPressImage}
                theme={theme}
              />
            ) : null}

            {displayText ? (
              <Text style={[styles.msgText, { color: textColor }]}>{displayText}</Text>
            ) : null}
          </>
        )}

        <View style={styles.metaRow}>
          {message.is_encrypted && !message.is_deleted ? (
            <Text style={[styles.lockIcon, { color: theme.textMuted }]}>🔒 </Text>
          ) : null}
          <Text style={[styles.timeText, { color: theme.textMuted }]}>
            {formatMessageTime(message.created_at)}
          </Text>
          {isMine && !message.is_deleted ? (
            <StatusTicks status={message.status} pending={message._pending} theme={theme} />
          ) : null}
        </View>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 10,
    marginVertical: 3,
    flexDirection: 'row',
  },
  rowRight: {
    justifyContent: 'flex-end',
  },
  rowLeft: {
    justifyContent: 'flex-start',
  },
  bubble: {
    maxWidth: '80%',
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingTop: 7,
    paddingBottom: 6,
    elevation: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 1.5,
  },
  bubbleRight: {
    borderTopRightRadius: 3,
  },
  bubbleLeft: {
    borderTopLeftRadius: 3,
  },
  replyBox: {
    borderLeftWidth: 3,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 5,
  },
  replySender: {
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 1,
  },
  replyText: {
    fontSize: 12,
  },
  imageWrap: {
    marginBottom: 5,
    borderRadius: 8,
    overflow: 'hidden',
  },
  image: {
    width: 220,
    height: 180,
    borderRadius: 8,
  },
  imagePlaceholder: {
    width: 220,
    height: 140,
    borderRadius: 8,
    marginBottom: 5,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  placeholderText: {
    fontSize: 12,
    fontWeight: '600',
  },
  lockIcon: {
    fontSize: 9.5,
  },
  msgText: {
    fontSize: 15,
    lineHeight: 20,
  },
  deletedText: {
    fontSize: 14,
    fontStyle: 'italic',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 3,
  },
  timeText: {
    fontSize: 10.5,
  },
});
