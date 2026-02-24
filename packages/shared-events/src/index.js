const TOPICS = {
  CALL_ENDED: 'call.ended.v1',
  CALL_ACCEPTED: 'call.accepted.v1',
  BILLING_DEDUCTED: 'billing.deducted.v1',
  BILLING_REJECTED: 'billing.rejected.v1',
};

function makeEventEnvelope({ eventId, sessionId, type, source, payload, occurredAt }) {
  return {
    eventId,
    sessionId,
    type,
    source,
    payload,
    occurredAt: occurredAt || new Date().toISOString(),
  };
}

module.exports = {
  TOPICS,
  makeEventEnvelope,
};
