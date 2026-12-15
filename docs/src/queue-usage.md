# Using the Queue

The `queue` module is the message transport layer of backendjs. It moves work and
events between processes, workers and hosts through one uniform API, and the
driver (what actually stores and delivers messages) is chosen by a URL.

The higher level `jobs` and `events` modules sit on top of `queue` — `jobs`
submits work to be processed, `events` routes messages to subscribers. This doc
covers the `queue` module itself. See {@link module:jobs} for the job API and
{@link module:events} for event routing. For the base client implementation see
[queue-client.md](queue-client.md).

Two use cases share the same API:

- **Job queue** — *at-least-once* delivery. A message is hidden while it is being
  processed (SQS-style *visibility timeout*) so no other worker sees it. Used by
  `jobs` and `events`.
- **Pub/sub** — *fan-out* delivery. `publish`/`subscribe` deliver a message to
  **every** subscriber. Supported by NATS and Redis; the job-only drivers ignore
  it.

---

## Anatomy

Every queue is a **named client** backed by a **driver**. The client name is
just a string; the driver is selected by the **scheme** of the client's URL.

```
queue-messages = sqs://messages            → name "messages", driver sqs
queue-events   = nats://host:4222/events   → name "events",  driver nats
queue-local    = local://                  → name "local",   driver local (default)
```

A client is resolved with `queue.getClient(options)`:

```js
const q = queue.getClient({ queueName: "messages" }); // the "messages" client
const q = queue.getClient("events");                  // name as a bare string
```

Two clients always exist even with no config:

| Client | URL | Behavior |
|--------|-----|----------|
| `default` | — | An **empty** client. Every method is a no-op that just calls the callback. It can be replaced by setting `queue-default`. |
| `local` | `local://` | Runs jobs in the **current** process via `setTimeout`. |

The **empty `default`** client is the safety net — a `queueName` that was never
configured resolves to it, so nothing throws. Point `queue-default` at a real
driver to change the fallback.

---

## Configuration

Queues are configured in `bkjs.conf` or via `-queue-*` params. Three forms:

**A single URL** (most common) — the name is the part before `=`:

```
queue-messages = sqs://messages?bk-visibilityTimeout=30000
queue-events   = nats://host:4222
queue-default  = redis://
```

**Per-queue options** — appended to a queue with `-options`:

```
queue-messages-visibility-timeout = 30000
queue-messages-options-count = 2
```

**An object** — full control, one per queue or a `-queue-config` object:

```
queue-config = { "redis": { "url": "redis://localhost", "count": 1 }, "nats": "nats://localhost:4222" }
```

### Reserved URL params (`bk-`)

Params prefixed with `bk-` in the URL are stripped from the URL and copied into
the client's `options` object (prefix removed). Everything else is left in the
URL and passed to the driver.

```
queue-redis = redis://host?bk-visibilityTimeout=30000&bk-count=2&bk-ttl=3000
# options: { visibilityTimeout: 30000, count: 2, ttl: 3000 }
# url left for driver: redis://host?bk-ttl=3000  (ttl is not reserved)
```

### Common option defaults

Set per queue (`-queue-<name>-<opt>`) or per client via the URL.

| Option | Default | Meaning |
|--------|---------|---------|
| `queueCount` | `1` | How many messages to pull at once. Not all drivers support > 1. |
| `pollInterval` | `1000` | ms between poll cycles (0 = poll immediately after each). |
| `visibilityTimeout` | `30000` | ms a processing message stays hidden. Auto-extended while running. |
| `maxVisibilityTimeout` | `12 h` | Max ms a scheduled message stays hidden while waiting for its `startTime`. AWS max is 12 h. |
| `noVisibilityTimeout` | false | Disable auto-extending the timeout; use the queue's own default. |
| `metrics` | — | `1` to collect per-queue stats (see *Stats* below). |

### Driver selection and client rotation

The scheme of the URL picks the driver: `sqs://`, `redis://`, `nats://`,
`db://`, `local://`, `worker://`, `json://`, `sns://`, `eventbridge://`.
Each is a module under `lib/queue/`.

A client name can be a **list** — submissions round-robin across them for load
balancing. `getClient` keeps an internal index and returns the next one each call:

```
queue-events = nats://host1 nats://host2
```

Names also accept **subject** (`.`) and **group** (`#`) segments, which `getClient`
strips off when resolving the client:

```
queue.getClient("orders#billing")    // resolves client "orders" (strips #group)
queue.getClient("orders.events")     // resolves client "orders" (strips .subject)
```

---

## API

All top-level methods take an `options` object that carries `queueName`. Every
callback method has an async twin prefixed with `a` that resolves to
`{ err, data }` instead of rejecting.

### Job queue: `submit` / `listen`

`submit` puts a message on a queue; `listen` runs a callback for each message.
The callback signature is `(msg, next)` — pass `next` to acknowledge:

```js
// submit
queue.submit({ alert: "disk", detail: "full" }, { queueName: "sqs" }, lib.log);
const { err } = await queue.asubmit({ alert: "disk" }, { queueName: "sqs" });

// listen
queue.listen({ queueName: "jobs" }, (msg, next) => {
    // process msg …
    if (next) next();            // success → delete the message
    if (next) next(newError("…", 500));  // status >= 500 → keep for retry
});
```

**Acknowledgement rules** (only when `next` is provided and the driver supports it):

- `next()` — message is successfully processed, it is **deleted**.
- `next(err)` with `err.status >= 500` — a **fatal** error, the message is
  **kept** to be retried after its visibility timeout expires.
- `next()` with status `600` — keep the job in the queue but log it as a warning.
- Any **other** error is treated as an undeliverable / corrupt message and the
  message is deleted.

Drivers that have no acknowledgement (pub/sub, `local`) simply ignore `next`.

### Pub/sub: `publish` / `subscribe`

Fan-out to all subscribers on a subject. Supported by NATS and Redis; no-ops on
job-only drivers.

```js
// listener
queue.subscribe("alerts", (msg) => { /* one call per publish */ }, { queueName: "nats" });

// publisher
queue.publish("alerts", { id, name, data }, { queueName: "nats" });
const { err } = await queue.apublish("alerts", { alert, detail }, { queueName: "logs" });

queue.unsubscribe("alerts", { queueName: "nats" });
```

### Lifecycle helpers

```js
queue.purge({ queueName: "messages" }, cb);   // drop all messages
const { err, data } = await queue.astats({ queueName: "messages" });  // stats
queue.init();                                  // create clients from config (idempotent)
queue.shutdownProcess(cb);                     // close all clients except local
```

Each client emits `ready` when it is connected; that event is re-emitted on the
process as `queue:ready` so other modules can wait for it.

---

## How job delivery works

Job queues use **SQS visibility-timeout logic**. A polling cycle
(`client._poll_run`) pulls `queueCount` messages, then for each one:

1. **Decode** — string payloads are base64-decoded then JSON-parsed; a non-object
   payload is dropped.
2. **`endTime`** — if set and in the past, the message is expired and deleted.
3. **`startTime`** — if set in the future, the message is kept hidden until its
   time (capped at `maxVisibilityTimeout`) and re-checked later.
4. **`noWait`** — one-off: delete immediately, or after a delay if a number.
5. **Auto-extend** — unless `noVisibilityTimeout`, the visibility timeout is
   extended every 80% of the window while the job runs, so a long job is not
   stolen by another worker.
6. **Emit to listener**, then on the `next` callback: delete on success, or requeue
   on a fatal error per the rules above.

Per-message timing and retry options (set on the submitted object):

| Option | Effect |
|--------|--------|
| `startTime` | ms in the future; message stays hidden until then. |
| `endTime` | ms; dropped if not started by then. |
| `noWait` | `1` delete right after processing; a number delays deletion. |
| `visibilityTimeout` | per-message override of the queue's timeout. |
| `noVisibilityTimeout` | disable auto-extend for this message. |
| `noRetryVisibilityTimeout` | ignore 500+ retries, delete after processing. |
| `retryVisibilityTimeout` | map of `status → ms` to control retry delay per error code. |

> The `jobs` and `events` modules add their own layer (job spec validation,
> dedup locks, cron) on top of these primitives. See {@link module:jobs}.

---

## Drivers

Select a driver by URL scheme. All extend `QueueClient` and inherit the no-op
defaults; unsupported methods silently do nothing.

| Scheme | Driver | Delivery | Notes |
|--------|--------|----------|-------|
| `local://` | `local` | in-process | Default. Runs jobs via `setTimeout`. `delay` option defers start. |
| `worker://` | `worker` | worker pool | Runs in the jobs worker pool (process or thread). |
| `sqs://` | `sqs` | job queue | AWS SQS. `timeout` = long-poll ms. `.fifo` URLs get a `groupId`. |
| `redis://` | `redis` | job + pub/sub | Sorted-set poller + pub/sub. TLS via `bk-tls=1`. |
| `nats://` | `nats` | job + pub/sub | JetStream. Pull or push subscribe. `nats` npm module required. |
| `db://` | `db` | job queue | DB-backed (`bk_queue` table). For dev, not production. `bk-pool` picks the pool. |
| `json://` | `json` | append-only | Writes one JSON object per line to rotating files. No consumers. |
| `sns://` | `sns` | publish only | AWS SNS. `topic`/`account` from URL or options. |
| `eventbridge://` | `eventbridge` | publish only | AWS EventBridge. `bk-bus`, `bk-source`, `bk-endpoint`. |

### Examples

**Redis job queue + pub/sub, with TLS:**

```
queue-default = redis://host1
queue-events  = redis://host2?bk-visibilityTimeout=30000&bk-count=2
queue-secure  = redis://host3?bk-tls=1
```

**AWS SQS job queue, 60s poll interval:**

```
queue-messages = sqs://messages?bk-pollInterval=60000
queue-messages = sqs://sqs.us-east-1.amazonaws.com/123456/messages?bk-visibilityTimeout=3000&bk-count=2
```

**NATS, multiple consumers via group:**

```
queue-nats = nats://host:4222
# then:  queue.listen({ queueName: "nats#billing" }, cb)
# client resolves to "nats" (part before #),
# creates a durable JetStream consumer "billing" on subject "nats".
```

**DB-backed dev queue on a Postgres pool:**

```
queue-store = db://?bk-pool=pg&bk-visibilityTimeout=300&bk-count=2
# create the table once:  bksh -db-create-tables -queue-default db://
```

**JSON append-only log with rotation:**

```
queue-events = json:///path/accesslog-?bk-count=1000&bk-size=1000000
# file names: <prefix>YYYY-MM-DDTHH:MM:SS.MSECZ-<seq>.json
# rotates after 1000 lines or 1 MB, whichever first.
```

---

## Subject, group and subscription names

Clients build internal subscription keys from the queue name:

```
subject(options)     → "queueName"          (strips any "#group")
group(options)       → part after "#" or options.groupName
subscription(options)→ "subject#group"      (used by listen/unlisten as the key)
```

So `listen({ queueName: "events#billing" })` listens under the key
`events#billing`, letting several logical groups share one physical queue.
`publish`/`submit` use only the `subject` (the part before `#`).

---

## Stats

Enable per-queue metrics with `queue-<name>-options-metrics 1`. The
`queue.configureStatsCollection` hook exports them to the stats pipeline as
`queue_<name>_req_count`, `queue_<name>_req_rate` and `queue_<name>_res_time`.

```js
queue.stats({ queueName: "messages" }, (err, data) => { /* driver-specific */ });
// async:
const { err, data } = await queue.astats({ queueName: "messages" });
```

The shape of `data` is driver-specific — SQS reports `queueCount` / `queueRunning`
from queue attributes; Redis reports `queueCount` / `queueRunning` from a
`zcount`.

---

## Quick reference

```
getClient(options)   resolve a client by queueName (string or { queueName });
                    falls back to the empty "default" client.

submit(msg, opts, cb)      put a message on a job queue      / asubmit(...)
listen(opts, cb)           run a callback per message (opts.queueName)  / (no async twin)
publish(subject, msg, opts) fan-out to subscribers           / apublish(...)
subscribe(subject, cb, opts) listen on a subject
purge(opts, cb)            drop all messages                / apurge(...)
stats(opts, cb)            driver stats                     / astats(...)
init()                     create clients from config
shutdownProcess(cb)        close all clients except local

Reserved URL params:  bk-* copied into client.options (prefix stripped)
Default client:       queue-default (override the empty "default")
Job timing:           startTime, endTime, noWait, visibilityTimeout,
                     noVisibilityTimeout, retryVisibilityTimeout
```
