import { getSupabase } from './supabase';
import {
  encryptChatPayload,
  decryptChatPayload,
  encryptMediaBytes,
  decryptMediaBytes,
  bytesToBase64,
} from './cryptoService';
import {
  upsertLocalConversations,
  getLocalConversations,
  upsertLocalMessages,
  getLocalMessages,
  getLatestLocalMessageTimestamp,
  getPendingUnsyncedMessages,
  markLocalMessageSynced,
  updateLocalMessageMediaPath,
} from './localDb';
import {
  saveDecryptedPhotoToStorage,
  fileExistsAtUri,
} from './mediaStorageService';

const decryptedMediaCache = new Map();

/**
 * Search registered users in Supabase by phone number (exact/partial) or display name.
 */
export async function findUsersByPhoneOrName(query, currentUserId) {
  const supabase = await getSupabase();
  const trimmed = String(query || '').trim();
  const digitsOnly = trimmed.replace(/[^\d]/g, '');

  let q = supabase
    .from('profiles')
    .select('id, phone_number, display_name, about, avatar_url, public_key, is_online, last_seen')
    .neq('id', currentUserId)
    .order('display_name', { ascending: true })
    .limit(30);

  if (digitsOnly.length >= 3) {
    q = q.or(`phone_number.ilike.%${digitsOnly}%,display_name.ilike.%${trimmed}%`);
  } else if (trimmed.length >= 1) {
    q = q.ilike('display_name', `%${trimmed}%`);
  }

  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

/**
 * Exact phone lookup (E.164 or trailing digits) for adding a friend directly by phone number.
 */
export async function findExactUserByPhone(normalizedPhone, currentUserId) {
  const supabase = await getSupabase();
  const digits = String(normalizedPhone || '').replace(/[^\d]/g, '');
  if (!digits) return null;

  const { data, error } = await supabase
    .from('profiles')
    .select('id, phone_number, display_name, about, avatar_url, public_key, is_online, last_seen')
    .neq('id', currentUserId)
    .or(`phone_number.eq.${normalizedPhone},phone_number.ilike.%${digits.slice(-9)}`)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function getOrCreateDirectChat(targetUserId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase.rpc('get_or_create_direct_chat', {
    target_user_id: targetUserId,
  });
  if (error) throw error;
  return data;
}

/**
 * Fetch all conversations for the logged-in user with peer profile & unread count.
 */
export async function fetchMyConversations(currentUserId) {
  const supabase = await getSupabase();

  // 1. Get conversation IDs & my last_read_at
  const { data: myRows, error: myErr } = await supabase
    .from('conversation_participants')
    .select('conversation_id, last_read_at')
    .eq('user_id', currentUserId);

  if (myErr) throw myErr;
  if (!myRows || myRows.length === 0) return [];

  const convIds = myRows.map(r => r.conversation_id);
  const myReadMap = new Map(myRows.map(r => [r.conversation_id, r.last_read_at]));

  // 2. Fetch conversations + all participants + profiles in parallel
  const [convRes, partRes, unreadRes] = await Promise.all([
    supabase
      .from('conversations')
      .select('*')
      .in('id', convIds)
      .order('last_message_at', { ascending: false }),
    supabase
      .from('conversation_participants')
      .select('conversation_id, user_id, profiles(id, phone_number, display_name, about, avatar_url, public_key, is_online, last_seen)')
      .in('conversation_id', convIds)
      .neq('user_id', currentUserId),
    supabase
      .from('messages')
      .select('id, conversation_id, created_at, sender_id')
      .in('conversation_id', convIds)
      .neq('sender_id', currentUserId)
      .neq('status', 'read'),
  ]);

  if (convRes.error) throw convRes.error;
  if (partRes.error) throw partRes.error;

  const peerMap = new Map();
  (partRes.data || []).forEach(row => {
    if (row.profiles && !peerMap.has(row.conversation_id)) {
      peerMap.set(row.conversation_id, row.profiles);
    }
  });

  const unreadMap = new Map();
  (unreadRes.data || []).forEach(msg => {
    const lastRead = myReadMap.get(msg.conversation_id);
    if (!lastRead || new Date(msg.created_at) > new Date(lastRead)) {
      unreadMap.set(msg.conversation_id, (unreadMap.get(msg.conversation_id) || 0) + 1);
    }
  });

  return (convRes.data || []).map(conv => ({
    ...conv,
    peer: peerMap.get(conv.id) || null,
    unreadCount: unreadMap.get(conv.id) || 0,
  }));
}

export async function fetchMessages(conversationId, limit = 80, afterIso = null) {
  const supabase = await getSupabase();
  let q = supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId);

  if (afterIso) {
    q = q.gt('created_at', afterIso);
  }

  const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);

  if (error) throw error;
  return data || [];
}

export async function syncConversationsLocalFirst(currentUserId, myPrivateKey) {
  const remoteList = await fetchMyConversations(currentUserId);
  const decrypted = remoteList.map(conv => ({
    ...conv,
    _decryptedPreview: decryptConversationPreview(conv, {
      myPrivateKey,
      myUserId: currentUserId,
    }),
  }));
  try {
    await upsertLocalConversations(decrypted, currentUserId);
    const localRows = await getLocalConversations(currentUserId);
    if (localRows.length >= decrypted.length) {
      return localRows;
    }
  } catch (err) {
    console.warn('Local conversation cache skipped:', err?.message || err);
  }
  return decrypted;
}

export async function syncMessagesDeltaLocalFirst({
  conversationId,
  currentUserId,
  myPrivateKey,
  peerPublicKey,
  limit = 80,
}) {
  let latestLocal = null;
  try {
    latestLocal = await getLatestLocalMessageTimestamp(conversationId, currentUserId);
  } catch {
    latestLocal = null;
  }

  const remoteRows = await fetchMessages(conversationId, limit, latestLocal);
  const decryptedRows = remoteRows.map(m =>
    decryptMessageRecord(m, {
      myPrivateKey,
      peerPublicKey,
      myUserId: currentUserId,
    })
  );

  try {
    if (decryptedRows.length > 0) {
      await upsertLocalMessages(decryptedRows, currentUserId);
    }
    return await getLocalMessages(conversationId, limit, currentUserId);
  } catch (err) {
    console.warn('Local message cache skipped:', err?.message || err);
    return decryptedRows;
  }
}

export async function flushPendingLocalMessages({ currentUserId, myPrivateKey, myPublicKey }) {
  if (!currentUserId || !myPrivateKey || !myPublicKey) return;
  try {
    const pending = await getPendingUnsyncedMessages(currentUserId);
    if (!pending.length) return;
    const supabase = await getSupabase();

    for (const msg of pending) {
      if (msg.message_type !== 'text') continue;
      try {
        const { data: partRow } = await supabase
          .from('conversation_participants')
          .select('profiles(public_key)')
          .eq('conversation_id', msg.conversation_id)
          .neq('user_id', currentUserId)
          .limit(1)
          .maybeSingle();

        const peerPub = partRow?.profiles?.public_key;
        if (!peerPub) continue;

        const saved = await sendMessage({
          conversationId: msg.conversation_id,
          senderId: currentUserId,
          content: msg.content,
          messageType: 'text',
          replyToId: msg.reply_to_id,
          myPrivateKey,
          myPublicKey,
          peerPublicKey: peerPub,
        });
        await markLocalMessageSynced(msg.id, saved, currentUserId);
      } catch {
        // Keep queued until next connectivity flush
      }
    }
  } catch {
    // Non-fatal
  }
}

export function decryptMessageRecord(msg, { myPrivateKey, peerPublicKey, myUserId }) {
  if (!msg) return msg;
  if (msg.is_deleted) {
    return { ...msg, _displayText: 'This message was deleted', _mediaMeta: null };
  }

  if (!msg.is_encrypted) {
    return {
      ...msg,
      _displayText: msg.content || '',
      _mediaMeta: msg.media_url
        ? { mediaUrl: msg.media_url, encrypted: false, mimeType: 'image/jpeg' }
        : null,
    };
  }

  const remotePubKey =
    msg.sender_id === myUserId ? peerPublicKey : msg.sender_public_key || peerPublicKey;

  if (!myPrivateKey || !remotePubKey || !msg.nonce) {
    return {
      ...msg,
      _displayText: '🔒 Encrypted message (keys unavailable)',
      _mediaMeta: null,
      _decryptionFailed: true,
    };
  }

  try {
    const payload = decryptChatPayload({
      contentB64: msg.content,
      nonceB64: msg.nonce,
      myPrivateKeyB64: myPrivateKey,
      peerPublicKeyB64: remotePubKey,
      conversationId: msg.conversation_id,
    });

    return {
      ...msg,
      _displayText: payload.text || '',
      _mediaMeta: payload.mediaUrl
        ? {
            mediaUrl: payload.mediaUrl,
            mediaKey: payload.mediaKey,
            mediaNonce: payload.mediaNonce,
            sha256: payload.sha256,
            mimeType: payload.mimeType || 'image/jpeg',
            encrypted: true,
          }
        : null,
    };
  } catch {
    return {
      ...msg,
      _displayText: '🔒 Unable to decrypt message',
      _mediaMeta: null,
      _decryptionFailed: true,
    };
  }
}

export function decryptConversationPreview(conv, { myPrivateKey, myUserId }) {
  if (!conv?.last_message_text) return null;
  if (!conv.last_message_is_encrypted) return conv.last_message_text;

  const remotePubKey =
    conv.last_message_sender_id === myUserId
      ? conv.peer?.public_key
      : conv.last_message_sender_pubkey || conv.peer?.public_key;

  if (!myPrivateKey || !remotePubKey || !conv.last_message_nonce) {
    return '🔒 Encrypted message';
  }

  try {
    const payload = decryptChatPayload({
      contentB64: conv.last_message_text,
      nonceB64: conv.last_message_nonce,
      myPrivateKeyB64: myPrivateKey,
      peerPublicKeyB64: remotePubKey,
      conversationId: conv.id,
    });
    if (payload.t === 'image') {
      return payload.text ? `📷 ${payload.text}` : '📷 Photo';
    }
    return payload.text || '🔒 Encrypted message';
  } catch {
    return '🔒 Encrypted message';
  }
}

export async function sendMessage({
  conversationId,
  senderId,
  content,
  messageType = 'text',
  mediaUrl = null,
  mediaMeta = null,
  replyToId = null,
  myPrivateKey = null,
  myPublicKey = null,
  peerPublicKey = null,
}) {
  const supabase = await getSupabase();

  if (!myPrivateKey || !myPublicKey) {
    throw new Error('Your End-to-End Encryption key is not loaded. Please sign out and sign in again.');
  }
  if (!peerPublicKey) {
    throw new Error('Recipient has not enabled End-to-End Encryption yet. Ask them to sign in once.');
  }

  const payloadObj = {
    t: messageType,
    text: content || '',
    ...(mediaMeta
      ? {
          mediaUrl: mediaMeta.mediaUrl,
          mediaKey: mediaMeta.mediaKey,
          mediaNonce: mediaMeta.mediaNonce,
          sha256: mediaMeta.sha256,
          mimeType: mediaMeta.mimeType || 'image/jpeg',
        }
      : mediaUrl
      ? { mediaUrl }
      : {}),
  };

  const { contentB64, nonceB64 } = encryptChatPayload({
    payloadObj,
    myPrivateKeyB64: myPrivateKey,
    peerPublicKeyB64: peerPublicKey,
    conversationId,
  });

  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: senderId,
      content: contentB64,
      nonce: nonceB64,
      is_encrypted: true,
      encryption_version: 1,
      sender_public_key: myPublicKey,
      message_type: messageType,
      media_url: null,
      reply_to_id: replyToId,
      status: 'sent',
    })
    .select()
    .single();

  if (error) throw error;
  return decryptMessageRecord(data, {
    myPrivateKey,
    peerPublicKey,
    myUserId: senderId,
  });
}

export async function deleteMessageForEveryone(messageId) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('messages')
    .update({
      is_deleted: true,
      content: '',
      media_url: null,
    })
    .eq('id', messageId)
    .select()
    .single();

  if (error) throw error;
  return data;
}

export async function markConversationRead(conversationId) {
  try {
    const supabase = await getSupabase();
    await supabase.rpc('mark_conversation_read', { conv_id: conversationId });
  } catch {
    // Non-fatal
  }
}

export async function markMessagesDelivered() {
  try {
    const supabase = await getSupabase();
    await supabase.rpc('mark_messages_delivered');
  } catch {
    // Non-fatal
  }
}

export async function markMessageDelivered(messageId) {
  if (!messageId) return;
  try {
    const supabase = await getSupabase();
    await supabase.rpc('mark_message_delivered', { msg_id: messageId });
  } catch {
    // Non-fatal
  }
}

export async function uploadChatMedia({ uri, mimeType, fileName, userId }) {
  const supabase = await getSupabase();
  const ext = (fileName && fileName.split('.').pop()) || 'jpg';
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const response = await fetch(uri);
  const arrayBuffer = await response.arrayBuffer();

  const { error: uploadError } = await supabase.storage
    .from('chat-media')
    .upload(path, arrayBuffer, {
      contentType: mimeType || 'image/jpeg',
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from('chat-media').getPublicUrl(path);
  return data.publicUrl;
}

export async function uploadEncryptedChatMedia({ uri, mimeType, userId, conversationId }) {
  const supabase = await getSupabase();
  const response = await fetch(uri);
  const arrayBuffer = await response.arrayBuffer();
  const plainBytes = new Uint8Array(arrayBuffer);

  const { encryptedBytes, mediaKeyB64, mediaNonceB64, sha256B64 } =
    encryptMediaBytes(plainBytes);

  const path = `encrypted/${conversationId || userId}/${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 10)}.enc`;

  const uploadBody = encryptedBytes.buffer.slice(
    encryptedBytes.byteOffset,
    encryptedBytes.byteOffset + encryptedBytes.byteLength
  );

  const { error: uploadError } = await supabase.storage
    .from('chat-media')
    .upload(path, uploadBody, {
      contentType: 'application/octet-stream',
      upsert: false,
    });

  if (uploadError) throw uploadError;

  const { data } = supabase.storage.from('chat-media').getPublicUrl(path);
  return {
    mediaUrl: data.publicUrl,
    mediaKey: mediaKeyB64,
    mediaNonce: mediaNonceB64,
    sha256: sha256B64,
    mimeType: mimeType || 'image/jpeg',
  };
}

export async function downloadAndDecryptMedia(mediaMeta, messageId = null, userId = null) {
  if (mediaMeta?.localPath) {
    const exists = await fileExistsAtUri(mediaMeta.localPath);
    if (exists) {
      return mediaMeta.localPath;
    }
  }

  if (!mediaMeta?.mediaUrl) return null;
  if (!mediaMeta.encrypted) return mediaMeta.mediaUrl;

  if (decryptedMediaCache.has(mediaMeta.mediaUrl)) {
    return decryptedMediaCache.get(mediaMeta.mediaUrl);
  }

  const response = await fetch(mediaMeta.mediaUrl);
  if (!response.ok) {
    throw new Error(`Failed to fetch encrypted media: HTTP ${response.status}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const encryptedBytes = new Uint8Array(arrayBuffer);

  const plainBytes = decryptMediaBytes({
    encryptedBytes,
    mediaKeyB64: mediaMeta.mediaKey,
    mediaNonceB64: mediaMeta.mediaNonce,
    expectedSha256B64: mediaMeta.sha256,
  });

  const mime = mediaMeta.mimeType || 'image/jpeg';

  // Automatically save decrypted photo to app's Media/My App chat photos folder
  try {
    const localFileUri = await saveDecryptedPhotoToStorage({
      bytes: plainBytes,
      messageId: messageId || Date.now(),
      mimeType: mime,
    });
    if (messageId && userId) {
      await updateLocalMessageMediaPath(messageId, localFileUri, userId);
    }
    decryptedMediaCache.set(mediaMeta.mediaUrl, localFileUri);
    return localFileUri;
  } catch {
    const dataUri = `data:${mime};base64,${bytesToBase64(plainBytes)}`;
    if (decryptedMediaCache.size >= 50) {
      const firstKey = decryptedMediaCache.keys().next().value;
      decryptedMediaCache.delete(firstKey);
    }
    decryptedMediaCache.set(mediaMeta.mediaUrl, dataUri);
    return dataUri;
  }
}
