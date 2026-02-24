const express = require('express');
const cors = require('cors');
const http = require('http');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { MongoClient } = require('mongodb');
const { v4: uuidv4 } = require('uuid');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const accessSecret = process.env.JWT_ACCESS_SECRET;
const mongoUrl = process.env.MONGO_URL;
const platformCutPercent = Number(process.env.PLATFORM_CUT_PERCENT || 30);
const notificationServiceUrl = process.env.NOTIFICATION_SERVICE_URL;
const internalNotificationKey = process.env.INTERNAL_NOTIFICATION_KEY;

if (!accessSecret) {
  throw new Error('Missing JWT_ACCESS_SECRET for chat-service');
}
if (!mongoUrl) {
  throw new Error('Missing MONGO_URL for chat-service');
}
if (!notificationServiceUrl || !internalNotificationKey) {
  throw new Error('Missing NOTIFICATION_SERVICE_URL or INTERNAL_NOTIFICATION_KEY for chat-service');
}

const mongoClient = new MongoClient(mongoUrl);
let db;

const httpServer = http.createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: '*',
  },
});

function parseBearer(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) {
    return null;
  }
  return auth.slice(7);
}

function authGuard(req, res, next) {
  const token = parseBearer(req);
  if (!token) {
    return res.status(401).json({ error: 'Missing bearer token' });
  }
  try {
    req.user = jwt.verify(token, accessSecret);
    return next();
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

function getConversationId(userA, userB) {
  return [userA, userB].sort().join('_');
}

function sanitizeMessageContent(content) {
  return String(content || '')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .trim();
}

async function isBlockedInEitherDirection(userA, userB) {
  const relation = await db.collection('user_blocks').findOne({
    $or: [
      { blockerId: userA, blockedId: userB },
      { blockerId: userB, blockedId: userA },
    ],
  });
  return Boolean(relation);
}

async function dispatchPushNotification({ recipientUserIds, eventType, title, body, data, priority = 'high' }) {
  const response = await fetch(`${notificationServiceUrl}/internal/push/dispatch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-notification-key': internalNotificationKey,
    },
    body: JSON.stringify({
      recipientUserIds,
      eventType,
      title,
      body,
      data,
      priority,
    }),
  });
  if (!response.ok) {
    const payload = await response.text();
    throw new Error(`Push dispatch failed: ${payload}`);
  }
}

async function ensureWallet(userId, role, session) {
  await db.collection('wallets').updateOne(
    { userId },
    {
      $setOnInsert: {
        userId,
        role,
        creditBalance: role === 'caller' ? 0 : null,
        earningsBalance: role === 'host' ? 0 : null,
        updatedAt: new Date().toISOString(),
      },
    },
    { upsert: true, session }
  );
}

async function ensureConversationMetadata({ conversationId, userIdA, userIdB, session }) {
  await db.collection('conversations').updateOne(
    { conversationId },
    {
      $setOnInsert: {
        conversationId,
        participants: [userIdA, userIdB],
        createdAt: new Date().toISOString(),
      },
      $set: {
        updatedAt: new Date().toISOString(),
      },
    },
    { upsert: true, session }
  );
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'chat-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.post('/chat/messages/send', authGuard, async (req, res) => {
  const { recipientId, content, idempotencyKey } = req.body || {};
  if (!recipientId || !content || !idempotencyKey) {
    return res.status(400).json({ error: 'recipientId, content, and idempotencyKey are required' });
  }

  const senderId = req.user.sub;
  const senderRole = req.user.role;

  const blocked = await isBlockedInEitherDirection(senderId, recipientId);
  if (blocked) {
    return res.status(403).json({ error: 'Message blocked by user privacy settings' });
  }

  const sanitizedContent = sanitizeMessageContent(content);
  if (!sanitizedContent) {
    return res.status(400).json({ error: 'Message content cannot be empty' });
  }

  const existing = await db.collection('messages').findOne({ senderId, idempotencyKey });
  if (existing) {
    return res.json({
      message: existing,
      duplicate: true,
    });
  }

  const conversationId = getConversationId(senderId, recipientId);
  const createdAt = new Date().toISOString();
  const message = {
    messageId: uuidv4(),
    conversationId,
    senderId,
    recipientId,
    content: sanitizedContent,
    idempotencyKey,
    status: 'sent',
    sentAt: createdAt,
    deliveredAt: null,
    readAt: null,
    createdAt,
  };

  const session = mongoClient.startSession();
  try {
    await session.withTransaction(async () => {
      await ensureConversationMetadata({
        conversationId,
        userIdA: senderId,
        userIdB: recipientId,
        session,
      });

      if (senderRole === 'caller') {
        const hostProfile = await db.collection('profiles').findOne(
          { userId: recipientId, role: 'host' },
          { session }
        );
        if (!hostProfile) {
          throw new Error('Host recipient not found');
        }

        const textRate = Number(hostProfile.rates?.textPerMessage || 0);
        if (textRate <= 0) {
          throw new Error('Host text rate is not configured');
        }

        await ensureWallet(senderId, 'caller', session);
        await ensureWallet(recipientId, 'host', session);

        const callerWallet = await db.collection('wallets').findOne({ userId: senderId, role: 'caller' }, { session });
        const callerBalance = Number(callerWallet?.creditBalance || 0);
        if (callerBalance < textRate) {
          const insufficientError = new Error('Insufficient balance for message');
          insufficientError.code = 'INSUFFICIENT_BALANCE';
          insufficientError.requiredAmount = textRate;
          insufficientError.currentBalance = callerBalance;
          throw insufficientError;
        }

        const platformCut = Number(((textRate * platformCutPercent) / 100).toFixed(2));
        const hostCredit = Number((textRate - platformCut).toFixed(2));

        await db.collection('wallets').updateOne(
          { userId: senderId, role: 'caller' },
          {
            $inc: { creditBalance: -textRate },
            $set: { updatedAt: createdAt },
          },
          { session }
        );
        await db.collection('wallets').updateOne(
          { userId: recipientId, role: 'host' },
          {
            $inc: { earningsBalance: hostCredit },
            $set: { updatedAt: createdAt },
          },
          { session }
        );

        await db.collection('transactions').insertMany(
          [
            {
              transactionId: uuidv4(),
              userId: senderId,
              type: 'message_debit',
              amount: textRate,
              metadata: {
                messageId: message.messageId,
                hostId: recipientId,
                platformCut,
                hostCredit,
              },
              createdAt,
            },
            {
              transactionId: uuidv4(),
              userId: recipientId,
              type: 'host_credit',
              amount: hostCredit,
              metadata: {
                messageId: message.messageId,
                callerId: senderId,
                platformCut,
              },
              createdAt,
            },
            {
              transactionId: uuidv4(),
              userId: 'platform',
              type: 'platform_cut',
              amount: platformCut,
              metadata: {
                messageId: message.messageId,
                callerId: senderId,
                hostId: recipientId,
              },
              createdAt,
            },
          ],
          { session }
        );
      }

      await db.collection('messages').insertOne(message, { session });
      await db.collection('conversations').updateOne(
        { conversationId },
        {
          $set: {
            lastMessageAt: createdAt,
            lastMessagePreview: sanitizedContent.slice(0, 120),
          },
        },
        { session }
      );
    });
  } catch (error) {
    if (error.code === 'INSUFFICIENT_BALANCE') {
      return res.status(402).json({
        error: 'Insufficient balance',
        requiredAmount: error.requiredAmount,
        currentBalance: error.currentBalance,
      });
    }
    return res.status(400).json({ error: error.message || 'Failed to send message' });
  } finally {
    await session.endSession();
  }

  io.to(`conversation:${conversationId}`).emit('chat:new-message', message);
  io.to(`user:${recipientId}`).emit('chat:new-message', message);

  dispatchPushNotification({
    recipientUserIds: [recipientId],
    eventType: 'text_message',
    title: 'New message',
    body: sanitizedContent.slice(0, 120),
    data: {
      messageId: message.messageId,
      conversationId,
      senderId,
      recipientId,
    },
    priority: 'high',
  }).catch((error) => {
    console.error('chat push dispatch failed', {
      recipientId,
      messageId: message.messageId,
      error: error.message,
    });
  });

  return res.status(201).json({ message });
});

app.get('/chat/conversations', authGuard, async (req, res) => {
  const userId = req.user.sub;
  const conversations = await db
    .collection('conversations')
    .find({ participants: userId })
    .sort({ lastMessageAt: -1, updatedAt: -1 })
    .limit(100)
    .toArray();

  const normalized = conversations.map((conversation) => {
    const peerId = (conversation.participants || []).find((participantId) => participantId !== userId) || null;
    return {
      conversationId: conversation.conversationId,
      participants: conversation.participants,
      peerId,
      lastMessageAt: conversation.lastMessageAt || conversation.updatedAt,
      lastMessagePreview: conversation.lastMessagePreview || '',
    };
  });

  return res.json({ conversations: normalized });
});

app.get('/chat/conversations/:conversationId/messages', authGuard, async (req, res) => {
  const { conversationId } = req.params;
  const userId = req.user.sub;
  const limit = Math.min(Number(req.query.limit || 100), 200);

  const conversation = await db.collection('conversations').findOne({ conversationId });
  if (!conversation || !(conversation.participants || []).includes(userId)) {
    return res.status(404).json({ error: 'Conversation not found' });
  }

  const messages = await db
    .collection('messages')
    .find({ conversationId })
    .sort({ createdAt: 1 })
    .limit(limit)
    .toArray();

  const undeliveredMessageIds = messages
    .filter((message) => message.recipientId === userId && message.deliveredAt == null)
    .map((message) => message.messageId);

  if (undeliveredMessageIds.length > 0) {
    const deliveredAt = new Date().toISOString();
    await db.collection('messages').updateMany(
      { messageId: { $in: undeliveredMessageIds } },
      {
        $set: {
          deliveredAt,
          status: 'delivered',
        },
      }
    );
    io.to(`conversation:${conversationId}`).emit('chat:delivered', {
      conversationId,
      messageIds: undeliveredMessageIds,
      deliveredAt,
    });
  }

  const updatedMessages = await db
    .collection('messages')
    .find({ conversationId })
    .sort({ createdAt: 1 })
    .limit(limit)
    .toArray();

  return res.json({
    conversationId,
    messages: updatedMessages,
  });
});

app.post('/chat/messages/:messageId/read', authGuard, async (req, res) => {
  const { messageId } = req.params;
  const userId = req.user.sub;

  const message = await db.collection('messages').findOne({ messageId });
  if (!message) {
    return res.status(404).json({ error: 'Message not found' });
  }
  if (message.recipientId !== userId) {
    return res.status(403).json({ error: 'Only recipient can mark message as read' });
  }

  if (message.readAt) {
    return res.json({ message });
  }

  const readAt = new Date().toISOString();
  await db.collection('messages').updateOne(
    { messageId },
    {
      $set: {
        readAt,
        status: 'read',
      },
    }
  );

  const updated = await db.collection('messages').findOne({ messageId });
  io.to(`conversation:${message.conversationId}`).emit('chat:read', {
    messageId,
    conversationId: message.conversationId,
    readAt,
  });

  return res.json({ message: updated });
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Missing token'));
  }
  try {
    socket.data.user = jwt.verify(token, accessSecret);
    return next();
  } catch (error) {
    return next(new Error('Invalid token'));
  }
});

io.on('connection', (socket) => {
  const userId = socket.data.user.sub;
  socket.join(`user:${userId}`);

  socket.on('chat:join-conversation', ({ conversationId }) => {
    if (!conversationId || !String(conversationId).includes(userId)) {
      return;
    }
    socket.join(`conversation:${conversationId}`);
  });

  socket.on('chat:leave-conversation', ({ conversationId }) => {
    if (!conversationId) {
      return;
    }
    socket.leave(`conversation:${conversationId}`);
  });
});

const port = Number(process.env.PORT || 3000);
mongoClient
  .connect()
  .then(() => {
    db = mongoClient.db();
    return Promise.all([
      db.collection('messages').createIndex({ senderId: 1, idempotencyKey: 1 }, { unique: true }),
      db.collection('messages').createIndex({ conversationId: 1, createdAt: 1 }),
      db.collection('conversations').createIndex({ conversationId: 1 }, { unique: true }),
      db.collection('conversations').createIndex({ participants: 1, lastMessageAt: -1 }),
      db.collection('user_blocks').createIndex({ blockerId: 1, blockedId: 1 }, { unique: true }),
    ]);
  })
  .then(() => {
    httpServer.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'chat-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('chat-service failed to initialize', error);
    process.exit(1);
  });
