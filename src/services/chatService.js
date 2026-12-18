import { getSupabase } from './supabase';

/**
 * Search registered users in Supabase by phone number (exact/partial) or display name.
 */
export async function findUsersByPhoneOrName(query, currentUserId) {
  const supabase = await getSupabase();
  const trimmed = String(query || '').trim();
  const digitsOnly = trimmed.replace(/[^\d]/g, '');

  let q = supabase
    .from('profiles')
    .select('id, phone_number, display_name, about, avatar_url, is_online, last_seen')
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
    .select('id, phone_number, display_name, about, avatar_url, is_online, last_seen')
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
      .select('conversation_id, user_id, profiles(id, phone_number, display_name, about, avatar_url, is_online, last_seen)')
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

export async function fetchMessages(conversationId, limit = 80) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('messages')
    .select('*')
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (error) throw error;
  return data || [];
}

export async function sendMessage({
  conversationId,
  senderId,
  content,
  messageType = 'text',
  mediaUrl = null,
  replyToId = null,
}) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from('messages')
    .insert({
      conversation_id: conversationId,
      sender_id: senderId,
      content: content || '',
      message_type: messageType,
      media_url: mediaUrl,
      reply_to_id: replyToId,
      status: 'sent',
    })
    .select()
    .single();

  if (error) throw error;
  return data;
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
