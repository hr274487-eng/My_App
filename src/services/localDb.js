import SQLite from 'react-native-sqlite-storage';

SQLite.enablePromise(true);

let dbInstance = null;
let activeDbName = null;

function sanitizeIdForDb(userId) {
  return String(userId || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
}

export async function initLocalDb(userId) {
  const dbName = `myapp_chat_${sanitizeIdForDb(userId)}.db`;
  if (dbInstance && activeDbName === dbName) {
    return dbInstance;
  }

  if (dbInstance) {
    try {
      await dbInstance.close();
    } catch {
      // Ignore close error
    }
    dbInstance = null;
    activeDbName = null;
  }

  const db = await SQLite.openDatabase({ name: dbName, location: 'default' });
  await db.executeSql('PRAGMA foreign_keys = ON;');

  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_profiles (
      id TEXT PRIMARY KEY,
      phone_number TEXT NOT NULL,
      display_name TEXT NOT NULL,
      about TEXT,
      avatar_url TEXT,
      public_key TEXT,
      is_online INTEGER NOT NULL DEFAULT 0,
      last_seen TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  await db.executeSql(
    'CREATE INDEX IF NOT EXISTS idx_local_profiles_phone ON local_profiles(phone_number);'
  );

  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_conversations (
      id TEXT PRIMARY KEY,
      peer_id TEXT,
      is_group INTEGER NOT NULL DEFAULT 0,
      group_name TEXT,
      last_message_id TEXT,
      last_message_text TEXT,
      last_message_sender_id TEXT,
      last_message_at TEXT NOT NULL,
      unread_count INTEGER NOT NULL DEFAULT 0,
      last_synced_at TEXT
    );
  `);

  await db.executeSql(
    'CREATE INDEX IF NOT EXISTS idx_local_conv_last_at ON local_conversations(last_message_at DESC);'
  );

  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_messages (
      id TEXT PRIMARY KEY,
      client_temp_id TEXT UNIQUE,
      conversation_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      message_type TEXT NOT NULL DEFAULT 'text',
      plain_text TEXT NOT NULL DEFAULT '',
      reply_to_id TEXT,
      media_url TEXT,
      media_meta_json TEXT,
      local_media_path TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      is_deleted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 1
    );
  `);

  await db.executeSql(
    'CREATE INDEX IF NOT EXISTS idx_local_msg_conv_time ON local_messages(conversation_id, created_at DESC);'
  );
  await db.executeSql(
    'CREATE INDEX IF NOT EXISTS idx_local_msg_pending ON local_messages(synced, created_at ASC);'
  );

  await db.executeSql(`
    CREATE TABLE IF NOT EXISTS local_sync_state (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  dbInstance = db;
  activeDbName = dbName;
  return db;
}

async function getDb(userId) {
  if (dbInstance) return dbInstance;
  return initLocalDb(userId);
}

export async function upsertLocalProfiles(profiles, userId) {
  if (!Array.isArray(profiles) || profiles.length === 0) return;
  const db = await getDb(userId);
  const now = new Date().toISOString();

  await db.transaction(tx => {
    profiles.forEach(p => {
      if (!p?.id) return;
      const phone = p.phone_number || '';
      const name = p.display_name || p.phone_number || 'User';
      const about = p.about || '';
      const avatar = p.avatar_url || null;
      const pubKey = p.public_key || null;
      const online = p.is_online ? 1 : 0;
      const lastSeen = p.last_seen || null;
      const updated = p.updated_at || now;

      tx.executeSql(
        `INSERT OR IGNORE INTO local_profiles (
          id, phone_number, display_name, about, avatar_url, public_key, is_online, last_seen, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [p.id, phone, name, about, avatar, pubKey, online, lastSeen, updated]
      );
      tx.executeSql(
        `UPDATE local_profiles
         SET phone_number = ?,
             display_name = ?,
             about = ?,
             avatar_url = ?,
             public_key = COALESCE(?, public_key),
             is_online = ?,
             last_seen = ?,
             updated_at = ?
         WHERE id = ?;`,
        [phone, name, about, avatar, pubKey, online, lastSeen, updated, p.id]
      );
    });
  });
}

export async function upsertLocalConversations(conversations, userId) {
  if (!Array.isArray(conversations) || conversations.length === 0) return;
  const db = await getDb(userId);

  const peers = conversations.map(c => c.peer).filter(Boolean);
  if (peers.length > 0) {
    await upsertLocalProfiles(peers, userId);
  }

  await db.transaction(tx => {
    conversations.forEach(c => {
      if (!c?.id) return;
      const preview =
        c._decryptedPreview !== undefined ? c._decryptedPreview : c.last_message_text || '';
      const peerId = c.peer?.id || c.peer_id || null;
      const isGroup = c.is_group ? 1 : 0;
      const groupName = c.group_name || null;
      const senderId = c.last_message_sender_id || null;
      const lastAt = c.last_message_at || new Date().toISOString();
      const unread = Number(c.unreadCount || 0);

      tx.executeSql(
        `INSERT OR IGNORE INTO local_conversations (
          id, peer_id, is_group, group_name, last_message_text, last_message_sender_id, last_message_at, unread_count
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
        [c.id, peerId, isGroup, groupName, preview || '', senderId, lastAt, unread]
      );
      tx.executeSql(
        `UPDATE local_conversations
         SET peer_id = COALESCE(?, peer_id),
             is_group = ?,
             group_name = ?,
             last_message_text = COALESCE(NULLIF(?, ''), last_message_text),
             last_message_sender_id = COALESCE(?, last_message_sender_id),
             last_message_at = CASE
               WHEN ? > last_message_at THEN ?
               ELSE last_message_at
             END,
             unread_count = ?
         WHERE id = ?;`,
        [peerId, isGroup, groupName, preview || '', senderId, lastAt, lastAt, unread, c.id]
      );
    });
  });
}

export async function getLocalConversations(userId) {
  const db = await getDb(userId);
  const [res] = await db.executeSql(`
    SELECT
      c.id,
      c.peer_id,
      c.is_group,
      c.group_name,
      c.last_message_id,
      c.last_message_text,
      c.last_message_sender_id,
      c.last_message_at,
      c.unread_count,
      p.phone_number AS peer_phone,
      p.display_name AS peer_name,
      p.about AS peer_about,
      p.avatar_url AS peer_avatar,
      p.public_key AS peer_public_key,
      p.is_online AS peer_is_online,
      p.last_seen AS peer_last_seen
    FROM local_conversations c
    LEFT JOIN local_profiles p ON p.id = c.peer_id
    ORDER BY c.last_message_at DESC;
  `);

  const rows = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    const r = res.rows.item(i);
    rows.push({
      id: r.id,
      is_group: !!r.is_group,
      group_name: r.group_name,
      last_message_text: r.last_message_text,
      _decryptedPreview: r.last_message_text,
      last_message_sender_id: r.last_message_sender_id,
      last_message_at: r.last_message_at,
      unreadCount: r.unread_count || 0,
      peer: r.peer_id
        ? {
            id: r.peer_id,
            phone_number: r.peer_phone,
            display_name: r.peer_name,
            about: r.peer_about,
            avatar_url: r.peer_avatar,
            public_key: r.peer_public_key,
            is_online: !!r.peer_is_online,
            last_seen: r.peer_last_seen,
          }
        : null,
    });
  }
  return rows;
}

export async function upsertLocalMessages(messages, userId) {
  if (!Array.isArray(messages) || messages.length === 0) return;
  const db = await getDb(userId);

  await db.transaction(tx => {
    messages.forEach(m => {
      if (!m?.id || !m?.conversation_id) return;
      const plainText =
        m._displayText !== undefined ? m._displayText : m.plain_text || m.content || '';
      const mediaMeta = m._mediaMeta || null;
      const mediaMetaJson = mediaMeta ? JSON.stringify(mediaMeta) : m.media_meta_json || null;
      const mediaUrl = mediaMeta?.mediaUrl || m.media_url || null;
      const localPath = m.local_media_path || null;
      const status = m.status || 'sent';
      const isDeleted = m.is_deleted ? 1 : 0;
      const createdAt = m.created_at || new Date().toISOString();
      const synced = m._pending ? 0 : m.synced === 0 ? 0 : 1;

      tx.executeSql(
        `INSERT OR IGNORE INTO local_messages (
          id, client_temp_id, conversation_id, sender_id, message_type,
          plain_text, reply_to_id, media_url, media_meta_json, local_media_path,
          status, is_deleted, created_at, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          m.id,
          m.client_temp_id || null,
          m.conversation_id,
          m.sender_id,
          m.message_type || 'text',
          plainText,
          m.reply_to_id || null,
          mediaUrl,
          mediaMetaJson,
          localPath,
          status,
          isDeleted,
          createdAt,
          synced,
        ]
      );
      tx.executeSql(
        `UPDATE local_messages
         SET plain_text = CASE
               WHEN ? = 1 THEN 'This message was deleted'
               WHEN ? <> '' AND ? NOT LIKE '🔒 %' THEN ?
               ELSE plain_text
             END,
             media_url = COALESCE(?, media_url),
             media_meta_json = COALESCE(?, media_meta_json),
             local_media_path = COALESCE(?, local_media_path),
             status = CASE
               WHEN status = 'read' THEN 'read'
               WHEN ? = 'read' THEN 'read'
               WHEN status = 'delivered' AND ? = 'sent' THEN 'delivered'
               ELSE ?
             END,
             is_deleted = ?,
             synced = ?
         WHERE id = ?;`,
        [
          isDeleted,
          plainText,
          plainText,
          plainText,
          mediaUrl,
          mediaMetaJson,
          localPath,
          status,
          status,
          status,
          isDeleted,
          synced,
          m.id,
        ]
      );
    });
  });
}

function mapLocalMessageRow(r) {
  let mediaMeta = null;
  if (r.media_meta_json) {
    try {
      mediaMeta = JSON.parse(r.media_meta_json);
    } catch {
      mediaMeta = null;
    }
  }
  if (r.local_media_path) {
    mediaMeta = {
      ...(mediaMeta || {}),
      mediaUrl: mediaMeta?.mediaUrl || r.media_url || null,
      localPath: r.local_media_path,
    };
  }

  return {
    id: r.id,
    client_temp_id: r.client_temp_id,
    conversation_id: r.conversation_id,
    sender_id: r.sender_id,
    message_type: r.message_type,
    content: r.plain_text,
    _displayText: r.is_deleted ? 'This message was deleted' : r.plain_text,
    reply_to_id: r.reply_to_id,
    media_url: r.media_url,
    _mediaMeta: mediaMeta,
    local_media_path: r.local_media_path,
    status: r.status,
    is_deleted: !!r.is_deleted,
    is_encrypted: true,
    created_at: r.created_at,
    _pending: r.synced === 0,
    synced: r.synced,
  };
}

export async function getLocalMessages(conversationId, limit = 80, userId) {
  const db = await getDb(userId);
  const [res] = await db.executeSql(
    `SELECT * FROM local_messages
     WHERE conversation_id = ?
     ORDER BY created_at DESC
     LIMIT ?;`,
    [conversationId, limit]
  );

  const items = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    items.push(mapLocalMessageRow(res.rows.item(i)));
  }
  return items;
}

export async function getLatestLocalMessageTimestamp(conversationId, userId) {
  const db = await getDb(userId);
  const [res] = await db.executeSql(
    `SELECT MAX(created_at) AS latest FROM local_messages
     WHERE conversation_id = ? AND synced = 1;`,
    [conversationId]
  );
  if (res.rows.length > 0) {
    return res.rows.item(0).latest || null;
  }
  return null;
}

export async function getPendingUnsyncedMessages(userId) {
  const db = await getDb(userId);
  const [res] = await db.executeSql(
    `SELECT * FROM local_messages WHERE synced = 0 ORDER BY created_at ASC;`
  );
  const items = [];
  for (let i = 0; i < res.rows.length; i += 1) {
    items.push(mapLocalMessageRow(res.rows.item(i)));
  }
  return items;
}

export async function markLocalMessageSynced(tempId, savedServerMsg, userId) {
  if (!tempId || !savedServerMsg?.id) return;
  const db = await getDb(userId);
  await db.transaction(tx => {
    tx.executeSql(
      `UPDATE local_messages
       SET id = ?, status = ?, synced = 1, created_at = ?
       WHERE id = ? OR client_temp_id = ?;`,
      [
        savedServerMsg.id,
        savedServerMsg.status || 'sent',
        savedServerMsg.created_at || new Date().toISOString(),
        tempId,
        tempId,
      ]
    );
  });
}

export async function updateLocalMessageStatus(messageId, status, userId) {
  if (!messageId || !status) return;
  const db = await getDb(userId);
  await db.executeSql(`UPDATE local_messages SET status = ? WHERE id = ?;`, [status, messageId]);
}

export async function updateLocalMessageMediaPath(messageId, localPath, userId) {
  if (!messageId || !localPath) return;
  const db = await getDb(userId);
  await db.executeSql(`UPDATE local_messages SET local_media_path = ? WHERE id = ?;`, [
    localPath,
    messageId,
  ]);
}

export async function updateLocalConversationPreview(
  { conversationId, peer, text, senderId, createdAt, incrementUnread = false },
  userId
) {
  if (!conversationId) return;
  const db = await getDb(userId);
  if (peer?.id) {
    await upsertLocalProfiles([peer], userId);
  }
  const lastAt = createdAt || new Date().toISOString();
  const inc = incrementUnread ? 1 : 0;

  await db.transaction(tx => {
    tx.executeSql(
      `INSERT OR IGNORE INTO local_conversations (
        id, peer_id, is_group, last_message_text, last_message_sender_id, last_message_at, unread_count
      ) VALUES (?, ?, 0, ?, ?, ?, ?);`,
      [conversationId, peer?.id || null, text || '', senderId || null, lastAt, inc]
    );
    tx.executeSql(
      `UPDATE local_conversations
       SET peer_id = COALESCE(?, peer_id),
           last_message_text = COALESCE(NULLIF(?, ''), last_message_text),
           last_message_sender_id = COALESCE(?, last_message_sender_id),
           last_message_at = ?,
           unread_count = CASE
             WHEN ? = 1 THEN unread_count + 1
             ELSE unread_count
           END
       WHERE id = ?;`,
      [peer?.id || null, text || '', senderId || null, lastAt, inc, conversationId]
    );
  });
}

export async function resetLocalUnreadCount(conversationId, userId) {
  if (!conversationId) return;
  const db = await getDb(userId);
  await db.executeSql(`UPDATE local_conversations SET unread_count = 0 WHERE id = ?;`, [
    conversationId,
  ]);
}

export async function clearLocalDatabase(userId) {
  try {
    const db = await getDb(userId);
    await db.transaction(tx => {
      tx.executeSql('DELETE FROM local_messages;');
      tx.executeSql('DELETE FROM local_conversations;');
      tx.executeSql('DELETE FROM local_profiles;');
      tx.executeSql('DELETE FROM local_sync_state;');
    });
  } catch {
    // Non-fatal
  }
}
