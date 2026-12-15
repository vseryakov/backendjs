# Queue client base class

This doc explains how the base queue client (`lib/queue/client.js`) works,
conceptually. For the full API see [queue-usage.md](queue-usage.md).

## The big idea

- A **queue** is a named destination for messages.
- A **client** is a handle to one or more queues. The actual transport
  (SQS, Redis, NATS, DB, local, worker, …) is chosen by the scheme of the
  client URL. Concrete drivers extend the base class; the base class
  implements the parts that are common to all of them.
- A client is an event emitter and exposes the queue API:
  - job queues: `submit` / `listen`
  - pub/sub: `publish` / `subscribe`
  - common: `purge`, `stats`, `close`

Two flavors of delivery:

- **Job queues** — at-least-once. A message is *hidden* while a worker
  processes it, so no other worker sees it in the meantime.
- **Pub/sub** — fan-out. `publish` sends the message to every subscriber
  of a subject. Job-only drivers ignore it.

## Names

A queue name may carry a group: `events#billing`.

- The **subject** is the part before `#` (`events`). Used by `submit()` /
  `publish()`.
- The **subscription** is `subject#group` (`events#billing`). Used by
  `listen()` / `unlisten()`.

Several logical groups can share one physical queue.

## Options

| Option | Default | Meaning |
|---|---|---|
| `pollInterval` | `1000` | ms between poll cycles |
| `visibilityTimeout` | `30000` | ms a message stays hidden while being processed |
| `queueCount` | `1` | How many messages to pull per poll cycle |
| `maxPollRate` | off | Caps the number of poll cycles per second |

The `paused` option (or the `pause` / `unpause` events) stops / restarts
polling.

## Lifecycle

- A client emits `ready` once connected. The process re-emits it as
  `queue:ready`.
- `close()` tears the client down: no more polling or delivery.

## How messages flow (job queue)

1. `submit()` puts a message on the queue.
2. `listen()` registers a listener for the queue's subscription and starts
   polling. The client periodically pulls messages from the queue
   (on `pollInterval`).
3. Each pulled message goes to its listener callback as a message object.
4. While a worker processes a message, the message is **hidden** (its
   visibility timeout is running), so other workers cannot take it.
5. The visibility timeout is automatically extended while the job runs,
   so a long job is not stolen by another worker.
6. When the worker is done with the message:
   - `next()` (or no error) — the message is successfully processed:
     it is removed from the queue.
   - `next(err)` with `err.status >= 500` — a fatal error: the message
     stays hidden until its visibility timeout expires, then it is
     redelivered (at-least-once retry). The visibility tieout can be configured
     via retryVisibilityTimeout parameter.
   - any other error — the message is undeliverable: it is removed.
   - if the listener never acks — the message is redelivered after its
     visibility timeout expires.

Special message properties (set on the submitted object):

| Property | Effect |
|---|---|
| `startTime` | ms in the future: the message is hidden until then |
| `endTime` | ms: the message is dropped if not started by then |
| `noWait` | `1` delete right after processing; a number delays the deletion |
| `visibilityTimeout` | per-message override of the queue's timeout |
| `noVisibilityTimeout` | disable auto-extend for this message |
| `noRetryVisibilityTimeout` | never retry after a fatal error |
| `retryVisibilityTimeout` | map of `status → ms` to control the retry delay |

Messages that cannot be decoded into an object are dropped.

## Pub/sub

`subscribe(subject, cb)` adds a listener for a subject;
`unsubscribe(subject)` removes it; `publish(subject, msg)` delivers the
message to every subscriber of that subject. Drivers that support pub/sub
implement this; job-only drivers ignore it.

## Not implemented in the base class

`submit()`, `purge()`, `publish()` and `stats()` are no-ops; concrete
drivers override them.