# Using the Cache

The `cache` module is the shared state layer of backendjs. It provides a key/value
store with TTL, counters, maps, lists, locks and token buckets, and other modules
use it to share data between processes:

- **db** — cached queries (`db.getCached`, `db.putCache`, `db.delCache`)
- **middleware/sso** — OAuth state storage
- **api/passkey** — challenge counters
- **api** — request rate limits
- **jobs** — dedup / uniqueness locks

The cache is transport-agnostic: every cache is a **named client**, the driver is
selected by the **scheme** of the client URL, and an **empty default client**
always exists so unconfigured names never fail.

---

## Anatomy

A cache is a named client backed by a driver. The client name is just a string; the
driver is selected by the scheme of the client's URL.

```
cache-sso = redis://host?bk-ttl=60000   → name "sso", driver redis
cache-dbcache = db://                   → name "dbcache", driver db
cache-lim = redis://host                → name "lim", driver redis
```

A client is resolved with `cache.getClient(options)`:

```js
const c = cache.getClient({ cacheName: "sso" }); // the "sso" client
const c = cache.getClient("sso");                 // name as a bare string
```

Every cache method accepts an `options` object that carries `cacheName` to select
the client. If the name is an array, a client is picked sequentially by
maintaining an internal sequence number.

Without config two clients exist:

| Client | Behavior |
|--------|----------|
| `default` | An **empty** client. Every method is a no-op. It is the fallback for any name that was not configured. |
| `local` | In-process store, created from the `local://` default. |
| `worker` | Shares lock/limiter/lru state across worker processes on a single host. |

Each client emits `ready` when it is connected; the event is re-emitted on the
process as `cache:ready`.

---

## Configuration

Caches are configured in `bkjs.conf` or via `-cache-*` params. Three forms:

**A single URL** (most common) — the name is the part before `=`:

```
cache-redis = redis://host?bk-count=3&bk-ttl=3000
cache-sso = redis://host?bk-ttl=60000
cache-dbcache = db://
```

**Per-client options** — appended to a cache with `-options`:

```
cache-redis-options count:10,interval:100
-cache-redis-options-ttl 3000
```

**An object** — full control, one per cache or a `-cache-config` object:

```
cache-config = { "limiter": "local://", "redis": "redis://" }
```

### Reserved URL params (`bk-`)

Params prefixed with `bk-` in the URL are stripped from the URL and copied into
the client's `options` object (prefix removed). Everything else is left in the
URL and passed to the driver.

```
cache-redis = redis://host?bk-count=3&bk-ttl=3000
# options: { count: 3, ttl: 3000 }
# url left for driver: redis://host
```

### Common options

Set per cache (`-cache-<name>-<opt>` or in the options map) or per operation.

| Option | Meaning |
|--------|---------|
| `cacheName` | Select the client (all methods). |
| `ttl` | Per-operation TTL in ms; used by drivers that support it. |
| `mapName` | Use a map (Redis hash). |
| `listName` | Use a list (Redis set). |
| `set` | `get`: set the initial value if the key does not exist. |
| `setmax` | `put`: set only if there is no existing value or it is less than the new number. |
| `del` | `get`: delete the key after reading (Redis GETDEL). |
| `returning` | `incr`: return the map values. |
| `data_type` | `get`: convert the result values to the given type. |
| `metrics` | `1` to collect per-cache stats. |

---

## API

All methods have a callback version and an async twin prefixed with `a`
(`aget`, `aput`, `adel`, `aincr`, `aclear`, `alock`, `aunlock`, `alimiter`,
`acheckLimiter`). Most callbacks receive `(err, data)`; `lock` receives
`(err, locked)` and the limiter callbacks receive `(delay, info)`.

### Storage: `get` / `put` / `del`

`get` retrieves one or more values by key. A key may be an array, in which case
an array with the values for each key is returned. `put` stores a value under a
key, `del` removes key(s).

```js
// get
cache.get("cfg:theme", (err, val) => { /* val */ });
cache.get(["cfg:a", "cfg:b"], (err, vals) => { /* vals */ });
cache.get("cfg:key", { set: 1 }, (err, val) => { /* sets initial value if missing */ });
cache.get("cfg:key", { del: 1 }, (err, val) => { /* deletes the key after reading */ });

// put
cache.put("cfg:key", { theme: "dark" });
cache.put("cfg:key", 5, { ttl: 60000 });
cache.put("cfg:key", 10, { setmax: 5 });       // set only if missing or less
cache.put("*", { a: 1, b: 2 }, { mapName: "cfg:map" });

// del
cache.del("cfg:key");
cache.del(["k1", "k2"]);
cache.del("a", { mapName: "cfg:map" });
```

### Counters: `incr`

`incr` adds `val` to the counter (non-existent items are treated as 0). `val`
may be a number (delta per key) or an object (numeric properties are incremented,
others are set). `ttl` and `returning` are supported.

```js
cache.incr("counter", 1);
cache.incr("counter", 1, { ttl: 60000 });
cache.incr(["c1", "c2"], 1);
cache.incr("cfg:map", { count: 1, name: "aaa" });
cache.incr(["c1", "c2"], 1, { returning: "*" }); // returns the per-key values
```

### `clear`

`clear` deletes all keys matching a pattern (on Redis the pattern is matched
against keys), or all keys if no pattern is given.

```js
cache.clear("cfg:*", (err) => { });
cache.clear((err) => { }); // clears everything
```

### `stats`

`stats` returns driver-specific statistics. Enable stats collection for a
client with the `metrics` option (`cache-redis-options-metrics=1`).

```js
cache.stats({ cacheName: "redis" }, (err, data) => { /* driver stats */ });
const { err, data } = await cache.astats({ cacheName: "redis" });
```

### Locking: `lock` / `unlock`

`lock` acquires an exclusive lock by name; `unlock` releases it. Only one
instance can hold a lock. For background job processing, call `unlock` when
done, otherwise the lock expires after its TTL.

```js
cache.lock("my-lock", { ttl: 60000 }, (err, locked) => {
    if (locked) {
        // ... critical section ...
        cache.unlock("my-lock");
    }
});
```

Options: `ttl` (ms, default 1h for local), `set` (unconditionally set the
lock), `timeout` (max time to wait for the lock to become free).

### Rate limiters: `limiter` / `checkLimiter`

`limiter` checks a token bucket for a name and reports how long to wait until
the bucket has tokens again. `checkLimiter` waits (retrying) until the
operation can proceed.

```js
cache.limiter({ name: "api:ip:1.2.3.4", rate: 10, max: 10, interval: 1000 }, (delay, info) => {
    // delay: ms to wait before the operation can proceed (0 = ok), info: bucket state
});
cache.checkLimiter({ name: "api:ip:1.2.3.4", rate: 10, max: 10, interval: 1000 }, (delay, info) => {
    // called only when the bucket has tokens
});
```

Options: `name`, `rate`, `max`, `interval`, `ttl`, `reset`, `multiplier`.

---

## Maps and lists (Redis)

Redis drivers support two collections:

- **`mapName`** — a hash. Key `*` returns the whole map; an array of keys
  returns the values for those fields.
- **`listName`** — a set. With no key, `get` returns `[randomKey, size]`; with
  `del`, items are popped from the list (optionally with `ttl` to keep served
  keys in the cache).

```js
cache.put("*", { a: 1, b: 2 }, { mapName: "cfg:map" });
cache.get("*", { mapName: "cfg:map" }, (err, map) => { /* whole map */ });
cache.get(["a", "b"], { mapName: "cfg:map" }, (err, vals) => { /* values */ });
cache.put("", [1, 2, 3], { listName: "cfg:list" });
cache.get("", { listName: "cfg:list" }, (err, res) => { /* [randomKey, size] */ });
cache.get("1", { listName: "cfg:list" }, (err, isMember) => { /* true if the key belongs to the list */ });
```

---

## Clients (drivers)

Select a driver by URL scheme. All drivers extend the same client base and
inherit the no-op defaults; unsupported methods do nothing.

| Scheme | Driver | Storage | Notes |
|--------|--------|----------|-------|
| `local://` | `local` | in-process | Default. LRU with optional max size (`lruMax`). Lock/limiter in-process. |
| `worker://` | `worker` | shared across worker processes on a host | Lock/limiter/lru are shared through the server process. |
| `redis://` | `redis` | keys, counters, maps, lists | TTL, lock (SETNX + expiry), limiter (server-side), stats (INFO). |
| `db://` | `db` | locks only | Lock table `bk_lock` (create with `bksh -db-create-tables -cache-default db://`). |
| *(none)* | `default` | — | Empty client, all methods no-op. |

Examples:

```
cache-default = local://
cache-redis = redis://host
cache-dbcache = db://?bk-table=mylock
cache-lim = redis://host?bk-ttl=60000
```

The `worker` driver is useful when limiter or lock state must be shared between
worker processes on a single host.

---

## Usage in higher-level modules

**db** — enable cached queries per table:

```
db-cache-tables = bk_user
db-cache-ttl-bk_user = 3600000
db-cache-name-bk_user = redis
```

`db.getCached`, `db.putCache` and `db.delCache` read/write the cache with
`cache.get` / `cache.put` / `cache.del`.

**middleware/sso** — store OAuth state with a TTL:

```js
cache.aput(key, value, { cacheName: mod.cache, ttl: mod.stateAge });
```

**api/passkey** — count challenge verifications:

```js
cache.incr("PSK:" + challenge, 1, { ttl: mod.ttl, cacheName: mod.cache }, (err, rc) => { /* rc === 1 means first use */ });
```

**api** — rate limit by name (uses the cache limiter; `cacheName` option,
default `local`):

```js
api.limiter(context.ip, { rate: 100, interval: 60000, ttl: 900000 }, lib.log);
const { err } = await api.alimiter("POST /login", { rate: 1, interval: 1000 });
if (err) return context.reply(err);
```

**jobs** — dedup / uniqueness locks (created from `uniqueKey` / `uniqueTtl`):

```js
cache.lock("JOB:" + key, { ttl, cacheName: jobs.uniqueCache }, (err, locked) => { /* process job */ });
...
cache.unlock("JOB:" + key, { cacheName: jobs.uniqueCache });
```

---

## Quick reference

```
getClient(options)   resolve a client by cacheName (string or { cacheName })
get(key, options?, cb)          / aget
put(key, val, options?, cb)    / aput
del(key, options?, cb)        / adel
incr(key, val?, options?, cb) / aincr
clear(pattern?, options?, cb) / aclear
stats(options?, cb)           / astats
lock(name, options?, cb)      / alock
unlock(name, options?, cb)    / aunlock
limiter(options, cb)          / alimiter
checkLimiter(options?, cb)    / acheckLimiter

All methods accept options with cacheName to select the client.
Options: ttl, mapName, listName, set, setmax, del, returning, data_type, metrics.
Reserved URL params: bk-* copied into client options (prefix stripped).
```
