# Services Overview

Each service is independently runnable and deployable.

- api-gateway: 3000
- auth-service: 3001
- user-service: 3002
- discovery-service: 3003
- chat-service: 3004
- call-service: 3005
- billing-service: 3006
- notification-service: 3007

Current state: each service now exposes assignment-aligned business APIs beyond `/health`, including auth/session, profiles/discovery, chat, call lifecycle, billing/pre-auth settlement, and push dispatch operations.

Next focus: production hardening gaps (native media reliability, advanced killed-state call UX, and full observability/ops dashboards).
