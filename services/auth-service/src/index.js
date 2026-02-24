const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { Pool } = require('pg');
require('dotenv').config();

const app = express();
app.use(cors());
app.use(express.json());

const postgresUrl = process.env.POSTGRES_URL;

const accessSecret = process.env.JWT_ACCESS_SECRET;
const refreshSecret = process.env.JWT_REFRESH_SECRET;
const accessTtl = process.env.JWT_ACCESS_TTL || '15m';
const refreshTtl = process.env.JWT_REFRESH_TTL || '30d';
const internalNotificationKey = process.env.INTERNAL_NOTIFICATION_KEY;

if (!accessSecret || !refreshSecret) {
  throw new Error('Missing JWT secrets. Set JWT_ACCESS_SECRET and JWT_REFRESH_SECRET.');
}
if (!postgresUrl) {
  throw new Error('Missing POSTGRES_URL for auth-service');
}
if (!internalNotificationKey) {
  throw new Error('Missing INTERNAL_NOTIFICATION_KEY for auth-service');
}

const pool = new Pool({ connectionString: postgresUrl });

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL,
      display_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_refresh_sessions (
      session_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      device_id TEXT,
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS auth_device_tokens (
      user_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      push_token TEXT,
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, device_id)
    );
  `);
}

async function getUserByEmail(email) {
  const result = await pool.query(
    `SELECT id, email, password_hash, role, display_name FROM auth_users WHERE email = $1 LIMIT 1`,
    [email]
  );
  if (!result.rows[0]) {
    return null;
  }
  const row = result.rows[0];
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    displayName: row.display_name,
  };
}

async function getUserById(id) {
  const result = await pool.query(
    `SELECT id, email, password_hash, role, display_name FROM auth_users WHERE id = $1 LIMIT 1`,
    [id]
  );
  if (!result.rows[0]) {
    return null;
  }
  const row = result.rows[0];
  return {
    id: row.id,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    displayName: row.display_name,
  };
}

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

function internalGuard(req, res, next) {
  const provided = req.headers['x-internal-notification-key'];
  if (provided !== internalNotificationKey) {
    return res.status(401).json({ error: 'Unauthorized internal request' });
  }
  return next();
}

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      displayName: user.displayName,
    },
    accessSecret,
    { expiresIn: accessTtl }
  );
}

function signRefreshToken(user, sessionId, deviceId) {
  return jwt.sign(
    {
      sub: user.id,
      sid: sessionId,
      role: user.role,
      deviceId,
    },
    refreshSecret,
    { expiresIn: refreshTtl }
  );
}

async function attachDevice(userId, deviceId, pushToken) {
  if (!deviceId) {
    return;
  }
  await pool.query(
    `
      INSERT INTO auth_device_tokens (user_id, device_id, push_token, last_seen_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id, device_id)
      DO UPDATE SET
        push_token = COALESCE(EXCLUDED.push_token, auth_device_tokens.push_token),
        last_seen_at = NOW()
    `,
    [userId, deviceId, pushToken || null]
  );
}

async function createRefreshSession({ sessionId, userId, email, deviceId }) {
  await pool.query(
    `
      INSERT INTO auth_refresh_sessions (session_id, user_id, email, device_id, revoked)
      VALUES ($1, $2, $3, $4, FALSE)
    `,
    [sessionId, userId, email, deviceId || null]
  );
}

app.get('/health', (req, res) => {
  res.json({
    service: process.env.SERVICE_NAME || 'auth-service',
    status: 'ok',
    timestamp: new Date().toISOString(),
  });
});

app.post('/auth/register', async (req, res) => {
  const { email, password, role, displayName, deviceId, pushToken } = req.body || {};
  if (!email || !password || !role || !displayName) {
    return res.status(400).json({ error: 'email, password, role, and displayName are required' });
  }
  if (!['caller', 'host'].includes(role)) {
    return res.status(400).json({ error: 'role must be caller or host' });
  }
  try {
    const existing = await getUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    const user = {
      id: uuidv4(),
      email,
      passwordHash,
      role,
      displayName,
    };
    await pool.query(
      `
        INSERT INTO auth_users (id, email, password_hash, role, display_name)
        VALUES ($1, $2, $3, $4, $5)
      `,
      [user.id, user.email, user.passwordHash, user.role, user.displayName]
    );
    await attachDevice(user.id, deviceId, pushToken);

    const sessionId = uuidv4();
    const accessToken = signAccessToken(user);
    const refreshToken = signRefreshToken(user, sessionId, deviceId || null);
    await createRefreshSession({
      sessionId,
      userId: user.id,
      email: user.email,
      deviceId,
    });

    return res.status(201).json({
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        displayName: user.displayName,
      },
      tokens: {
        accessToken,
        refreshToken,
      },
    });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Email already registered' });
    }
    return res.status(500).json({ error: 'Failed to register user' });
  }
});

app.post('/auth/login', async (req, res) => {
  const { email, password, deviceId, pushToken } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }
  const user = await getUserByEmail(email);
  if (!user) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const isMatch = await bcrypt.compare(password, user.passwordHash);
  if (!isMatch) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }

  await attachDevice(user.id, deviceId, pushToken);
  const sessionId = uuidv4();
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user, sessionId, deviceId || null);
  await createRefreshSession({
    sessionId,
    userId: user.id,
    email: user.email,
    deviceId,
  });

  return res.json({
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      displayName: user.displayName,
    },
    tokens: {
      accessToken,
      refreshToken,
    },
  });
});

app.post('/auth/refresh', async (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken) {
    return res.status(400).json({ error: 'refreshToken is required' });
  }

  let decoded;
  try {
    decoded = jwt.verify(refreshToken, refreshSecret);
  } catch (error) {
    return res.status(401).json({ error: 'Invalid or expired refresh token' });
  }

  const sessionResult = await pool.query(
    `
      SELECT session_id, user_id, email, device_id, revoked
      FROM auth_refresh_sessions
      WHERE session_id = $1
      LIMIT 1
    `,
    [decoded.sid]
  );
  const session = sessionResult.rows[0];
  if (!session || session.revoked) {
    return res.status(401).json({ error: 'Refresh session revoked or missing' });
  }

  const user = await getUserById(decoded.sub);
  if (!user) {
    return res.status(401).json({ error: 'User not found' });
  }

  const newSessionId = uuidv4();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE auth_refresh_sessions SET revoked = TRUE WHERE session_id = $1`,
      [session.session_id]
    );
    await client.query(
      `
        INSERT INTO auth_refresh_sessions (session_id, user_id, email, device_id, revoked)
        VALUES ($1, $2, $3, $4, FALSE)
      `,
      [newSessionId, user.id, user.email, session.device_id]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    return res.status(500).json({ error: 'Failed to rotate refresh token' });
  } finally {
    client.release();
  }

  return res.json({
    tokens: {
      accessToken: signAccessToken(user),
      refreshToken: signRefreshToken(user, newSessionId, session.device_id),
    },
  });
});

app.post('/auth/logout', async (req, res) => {
  const { refreshToken } = req.body || {};
  if (!refreshToken) {
    return res.status(400).json({ error: 'refreshToken is required' });
  }
  try {
    const decoded = jwt.verify(refreshToken, refreshSecret);
    await pool.query(
      `UPDATE auth_refresh_sessions SET revoked = TRUE WHERE session_id = $1`,
      [decoded.sid]
    );
    return res.status(204).send();
  } catch (error) {
    return res.status(204).send();
  }
});

app.get('/auth/me', authGuard, (req, res) => {
  return res.json({
    user: {
      id: req.user.sub,
      email: req.user.email,
      role: req.user.role,
      displayName: req.user.displayName,
    },
  });
});

app.post('/auth/device-token', authGuard, async (req, res) => {
  const { deviceId, pushToken } = req.body || {};
  if (!deviceId || !pushToken) {
    return res.status(400).json({ error: 'deviceId and pushToken are required' });
  }
  const user = await getUserById(req.user.sub);
  if (!user) {
    return res.status(404).json({ error: 'User not found' });
  }
  await attachDevice(user.id, deviceId, pushToken);
  return res.json({ success: true });
});

app.post('/internal/auth/device-tokens', internalGuard, async (req, res) => {
  const { userIds } = req.body || {};
  if (!Array.isArray(userIds) || userIds.length === 0) {
    return res.status(400).json({ error: 'userIds (non-empty array) is required' });
  }

  const normalizedIds = Array.from(new Set(userIds.map((id) => String(id).trim()).filter(Boolean)));
  if (normalizedIds.length === 0) {
    return res.status(400).json({ error: 'No valid userIds supplied' });
  }

  const result = await pool.query(
    `
      SELECT user_id, device_id, push_token, last_seen_at
      FROM auth_device_tokens
      WHERE user_id = ANY($1::text[])
        AND push_token IS NOT NULL
    `,
    [normalizedIds]
  );

  const tokens = result.rows.map((row) => ({
    userId: row.user_id,
    deviceId: row.device_id,
    pushToken: row.push_token,
    lastSeenAt: row.last_seen_at,
  }));

  return res.json({
    userIds: normalizedIds,
    tokens,
  });
});

const port = Number(process.env.PORT || 3000);
initDb()
  .then(() => {
    app.listen(port, () => {
      console.log(`${process.env.SERVICE_NAME || 'auth-service'} listening on ${port}`);
    });
  })
  .catch((error) => {
    console.error('auth-service failed to initialize', error);
    process.exit(1);
  });
