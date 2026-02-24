# Architecture Diagram

## Logical Architecture (Assignment Target)

```text
                        +-----------------------+
                        |      Mobile App       |
                        |  Flutter (Caller/Host)|
                        +-----------+-----------+
                                    |
                                    v
+----------------------------------------------------------------+
|                           API Gateway                            |
|                Auth, routing, rate-limit, validation             |
+-----+-------------+-------------+-------------+------------------+
      |             |             |             |
      v             v             v             v
+-----------+ +-----------+ +-----------+ +-----------+
|   Auth    | |   User    | | Discovery | |   Chat    |
| Service   | | Service   | | Service   | | Service   |
+-----+-----+ +-----+-----+ +-----+-----+ +-----+-----+
      |             |             |             |
      v             v             v             v
+-----------+ +-----------+ +-----------+ +-----------+
| PostgreSQL| | MongoDB   | |Mongo +    | | MongoDB   |
| (Auth)    | | (User)    | |Redis cache| | (Chat)    |
+-----------+ +-----------+ +-----------+ +-----------+

                      +-------------------+
                      |   Call Service    |
                      | Signaling/Session |
                      +---------+---------+
                                |
                                v
                            +-------+
                            | Redis |
                            +---+---+
                                |
                          call-ended event
                                |
                                v
                      +-------------------+            +-----------------------+
                      |  Billing Service  |----------->|   Notification Service|
                      | ledger + platform |            | push token + delivery |
                      | cut + idempotency |            +-----------+-----------+
                      +---------+---------+                        |
                                |                                  v
                                v                               FCM/APNs
                           +-----------+
                           |PostgreSQL |
                           | (Billing) |
                           +-----------+

Kafka backbone for asynchronous events between services.
Agora handles audio/video media plane.
```

## 50k Concurrent Session Notes

- Signaling and API services must remain stateless for horizontal scaling.
- Session authority and distributed locking live in Redis Cluster with TTL.
- Billing writes require strict idempotency keys and transactional DB operations.
- Pub/Sub fan-out needed for multi-device state consistency.
- First bottleneck likely Redis lock/presence contention and pub/sub throughput.
