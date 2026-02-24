const BillingDeductedSchema = {
  type: 'billing.deducted.v1',
  required: ['eventId', 'sessionId', 'callerId', 'hostId', 'amount', 'platformCut', 'hostCredit', 'occurredAt'],
};

const CallEndedSchema = {
  type: 'call.ended.v1',
  required: ['eventId', 'sessionId', 'callerId', 'hostId', 'callType', 'durationSeconds', 'reason', 'occurredAt'],
};

module.exports = {
  BillingDeductedSchema,
  CallEndedSchema,
};
