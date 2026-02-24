const crypto = require('crypto');
const http2 = require('http2');

function parseBool(value, defaultValue = false) {
  if (value == null) {
    return defaultValue;
  }
  const normalized = String(value).trim().toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(normalized);
}

function isLikelyApnsToken(token) {
  const raw = String(token || '').trim();
  return /^[a-fA-F0-9]{64,200}$/.test(raw);
}

function createFcmProvider({ fcmServerKey }) {
  function isConfigured() {
    return Boolean(fcmServerKey) && !String(fcmServerKey).startsWith('change_me');
  }

  async function send({ token, title, body, data, priority }) {
    if (!isConfigured()) {
      return {
        sent: false,
        retryable: true,
        provider: 'fcm',
        error: 'fcm_provider_unconfigured',
      };
    }

    const response = await fetch('https://fcm.googleapis.com/fcm/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `key=${fcmServerKey}`,
      },
      body: JSON.stringify({
        to: token,
        priority: priority === 'high' ? 'high' : 'normal',
        notification: {
          title: title || 'o8m notification',
          body: body || '',
        },
        data: data && typeof data === 'object' ? data : {},
      }),
    });

    if (!response.ok) {
      const failureBody = await response.text();
      return {
        sent: false,
        retryable: response.status >= 500 || response.status === 429,
        provider: 'fcm',
        error: `fcm_request_failed:${failureBody}`,
      };
    }

    return {
      sent: true,
      retryable: false,
      provider: 'fcm',
    };
  }

  return {
    name: 'fcm',
    isConfigured,
    send,
  };
}

function createApnsProvider({
  enabled,
  teamId,
  keyId,
  bundleId,
  authKeyBase64,
  useSandbox,
}) {
  const apnsEnabled = parseBool(enabled, false);
  const host = parseBool(useSandbox, false) ? 'api.sandbox.push.apple.com' : 'api.push.apple.com';

  let cachedToken = null;
  let cachedTokenExpiryMs = 0;

  function isConfigured() {
    return apnsEnabled && Boolean(teamId && keyId && bundleId && authKeyBase64);
  }

  function getApnsJwt() {
    const nowSeconds = Math.floor(Date.now() / 1000);
    if (cachedToken && Date.now() < cachedTokenExpiryMs) {
      return cachedToken;
    }

    const privateKeyPem = Buffer.from(String(authKeyBase64 || ''), 'base64').toString('utf8');
    const header = {
      alg: 'ES256',
      kid: keyId,
    };
    const payload = {
      iss: teamId,
      iat: nowSeconds,
    };

    const encode = (obj) =>
      Buffer.from(JSON.stringify(obj))
        .toString('base64url')
        .replace(/=/g, '');

    const headerPart = encode(header);
    const payloadPart = encode(payload);
    const unsignedToken = `${headerPart}.${payloadPart}`;

    const signature = crypto
      .createSign('sha256')
      .update(unsignedToken)
      .end()
      .sign(privateKeyPem)
      .toString('base64url')
      .replace(/=/g, '');

    cachedToken = `${unsignedToken}.${signature}`;
    cachedTokenExpiryMs = Date.now() + 45 * 60 * 1000;
    return cachedToken;
  }

  async function send({ token, title, body, data, priority }) {
    if (!isConfigured()) {
      return {
        sent: false,
        retryable: true,
        provider: 'apns',
        error: 'apns_provider_unconfigured',
      };
    }

    const authToken = getApnsJwt();
    const client = http2.connect(`https://${host}`);

    try {
      const requestHeaders = {
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${authToken}`,
        'apns-topic': bundleId,
        'apns-push-type': 'alert',
        'apns-priority': priority === 'high' ? '10' : '5',
      };

      const payload = {
        aps: {
          alert: {
            title: title || 'o8m notification',
            body: body || '',
          },
          sound: 'default',
        },
        ...(data && typeof data === 'object' ? data : {}),
      };

      const result = await new Promise((resolve, reject) => {
        const req = client.request(requestHeaders);
        let responseStatus = 0;
        let responseBody = '';

        req.setEncoding('utf8');
        req.on('response', (headers) => {
          responseStatus = Number(headers[':status'] || 0);
        });
        req.on('data', (chunk) => {
          responseBody += chunk;
        });
        req.on('end', () => {
          resolve({ responseStatus, responseBody });
        });
        req.on('error', (error) => {
          reject(error);
        });

        req.write(JSON.stringify(payload));
        req.end();
      });

      const status = Number(result.responseStatus || 0);
      if (status === 200) {
        return {
          sent: true,
          retryable: false,
          provider: 'apns',
        };
      }

      const retryable = status === 429 || status === 500 || status === 503;
      return {
        sent: false,
        retryable,
        provider: 'apns',
        error: `apns_request_failed:${status}:${result.responseBody || ''}`,
      };
    } catch (error) {
      return {
        sent: false,
        retryable: true,
        provider: 'apns',
        error: `apns_transport_error:${error.message}`,
      };
    } finally {
      client.close();
    }
  }

  return {
    name: 'apns',
    isConfigured,
    send,
  };
}

function createPushProviderDispatcher(config) {
  const providerMode = String(config.providerMode || 'fcm').toLowerCase();
  const fcmProvider = createFcmProvider({ fcmServerKey: config.fcmServerKey });
  const apnsProvider = createApnsProvider({
    enabled: config.apnsProviderEnabled,
    teamId: config.apnsTeamId,
    keyId: config.apnsKeyId,
    bundleId: config.apnsBundleId,
    authKeyBase64: config.apnsAuthKeyBase64,
    useSandbox: config.apnsUseSandbox,
  });

  function status() {
    return {
      providerMode,
      providers: {
        fcm: {
          configured: fcmProvider.isConfigured(),
        },
        apns: {
          configured: apnsProvider.isConfigured(),
        },
      },
    };
  }

  function resolveProvider(token) {
    if (providerMode === 'fcm') {
      return fcmProvider;
    }
    if (providerMode === 'apns') {
      return apnsProvider;
    }
    if (providerMode === 'hybrid') {
      return isLikelyApnsToken(token) ? apnsProvider : fcmProvider;
    }
    return fcmProvider;
  }

  async function sendToToken(payload) {
    const provider = resolveProvider(payload.token);
    const primaryResult = await provider.send(payload);
    if (primaryResult.sent) {
      return primaryResult;
    }

    if (providerMode === 'hybrid') {
      const fallback = provider.name === 'fcm' ? apnsProvider : fcmProvider;
      const fallbackResult = await fallback.send(payload);
      if (fallbackResult.sent) {
        return {
          ...fallbackResult,
          fallbackFrom: provider.name,
        };
      }
      return fallbackResult;
    }

    return primaryResult;
  }

  return {
    status,
    sendToToken,
  };
}

module.exports = {
  createPushProviderDispatcher,
};
