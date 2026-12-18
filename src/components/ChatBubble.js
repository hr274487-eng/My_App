import React from 'react';
import { View, Text, TouchableOpacity, Image, StyleSheet } from 'react-native';
import StatusTicks from './StatusTicks';
import { formatMessageTime } from '../utils/phone';

export default function ChatBubble({
  message,
  isMine,
  replyPreview,
  onLongPress,
  onPressImage,
  theme,
}) {
  const bubbleBg = isMine ? theme.bubbleOut : theme.bubbleIn;
  const textColor = isMine ? theme.bubbleOutText : theme.bubbleInText;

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
            {message.message_type === 'image' && message.media_url ? (
              <TouchableOpacity
                activeOpacity={0.9}
                onPress={() => onPressImage && onPressImage(message.media_url)}
                style={styles.imageWrap}
              >
                <Image source={{ uri: message.media_url }} style={styles.image} resizeMode="cover" />
              </TouchableOpacity>
            ) : null}

            {message.content ? (
              <Text style={[styles.msgText, { color: textColor }]}>{message.content}</Text>
            ) : null}
          </>
        )}

        <View style={styles.metaRow}>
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
