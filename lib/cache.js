/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/logger');
const lib = require(__dirname + '/lib');
const metrics = require(__dirname + '/metrics');
const Client = require(__dirname + "/cache/client");

/**
 * @module cache
 */

const cache =

/**
 * Cache module for shared cache and subscriptions.
 *
 * Some drivers (Redis) may support TTL so global options.ttl or local options.ttl can be used
 * for put/incr operations and it will be honored if it is suported.
 *
 * For caches that support maps, like Redis the **options.mapName** can be used with get/put/incr/del to
 * work with maps and individual keys inside maps.
 *
 * All methods use **options.cacheName** property for non-default cache.
 * If it is an array then a client will be picked sequentially by maintaining internal sequence number.
 *
 * Empty default client always exists, it can be overridden to make default some other driver
 *
 * To enable stats collection for a cache it must be enabled with config: cache-redis-options-metrics=1
 *
 * The class {@link module:cache.CacheClient} defines the methods that a driver may or may not implement.
 *
 * The url query parameters that start with **bk-** will be extracted from the url and placed in the class **options* object,
 * this is a way to pass special properties without using **cache-options**, the rest of the url parameters will be passed to the driver.
 *
 * @example
 * cache-default=redis://
 * cache-redis=redis://?bk-enable_offline_queue=1
 * cache-config={ "limiter": "local://", "redis": "redis://" }
 */

module.exports = {
    name: "cache",

    /**
     * @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "config", obj: "_config", type: "json", merge: 1, onupdate: "checkConfig", descr: 'An object with driver configs, an object with at least url or an url string', example: '-cache-config {"redis":{"url":redis://localhost","count":1},"nats":"nats://localhost:4222"}' },
        { name: "([a-z0-9_]+)-options$", obj: "_config.$1", type: "map", merge: 1, onupdate: "applyOptions", descr: "Additional parameters for clients, specific to each implementation", example: "-cache-redis-options count:10,interval:100" },
        { name: "([a-z0-9_]+)-options-(.+)", obj: "_config.$1", make: "$2", no_camel: 1, auto_type: 1, onupdate: "applyOptions", descr: "Additional parameters for clients, specific to each implementation", example: "-cache-default-options-count 10" },
        { name: "([a-z0-9_]+)", obj: "_config.$1", make: "url", no_camel: 1, onupdate: "applyOptions", descr: "An URL that points to a cache server in the format PROTO://HOST[:PORT]?PARAMS, multiple clients can be defined with unique names, all params starting with bk- will be copied into the options without the prefix and removed from the url, the rest of params will be left in the url", example: "-cache-redis redis://localhost?bk-count=3&bk-ttl=3000" },
    ],

    _nameIndex: 0,

    /** @var {object} - queue modules by type */
    modules: {},

    /** @var {object} - queue live clients by name */
    clients: lib.objCreate(),

    /** @var {Client} - always available default empty client */
    default: new Client(),

    /** @var {object} - local Token bucket to use in-process */
    tokenBucket: new metrics.TokenBucket(),

    /** @var {LRUCache} - local LRU cache to use in-process */
    lru: new lib.LRUCache(),

    /** @var {object} - local locks to use in-process */
    lock: {},

    // Config params
    _config: lib.objCreate({
        local: "local://",
        worker: "worker://",
    }),
};

cache.configureModule = function(options, callback)
{
    cache.init();
    callback();
}

cache.configureProcess = function(options, callback)
{
    cache.init();
    callback();
}

cache.applyOptions = function(val, options)
{
    if (!options.obj) return;
    logger.debug("applyOptions:", cache.name, options.obj, options.name, "NEW:", options.context);
    const d = lib.split(options.obj, ".");
    const client = d[0] === "_config" && cache.getClient(d[1]);
    if (client?.cacheName !== (d[1] || "default")) return;
    logger.debug("applyOptions:", cache.name, client.cacheName, options.obj, options.name, "OLD:", client.options);
    if (options.name === "url" && typeof val === "string") client.url = val;
    client.applyOptions(options.context);
}

/**
 * Initialize all configured cache clients, only new clients will be created, existing are kept as is.
 *
 * Each client may take a while to connect or setup, each will emit `ready` event after it is ready to process,
 * each ready event will be re-emitted via `process.emit("cache:ready", client)`
 * @memberof module:cache
 * @method init
 */
cache.init = function()
{
    for (const name in cache._config) {
        if (!name) continue;
        if (cache.clients[name]) continue;

        let opts = cache._config[name];
        if (typeof opts === "string") opts = { url: opts };
        const client = cache.createClient(opts);
        if (!client) continue;

        client.cacheName = name;
        cache.clients[name] = client;
        logger.debug("init:", cache.name, name, client.name);
    }
}

/**
 * Close all existing clients except empty local client
 * @memberof module:cache
 * @method shutdownProcess
 */
cache.shutdownProcess = function(_options, callback)
{
    logger.debug("shutdownProcess:", cache.name);

    for (const name in cache.clients) {
        const client = cache.clients[name];
        if (!client) continue;
        cache.clients[name] = undefined;
        client.close();
    }
    lib.tryCall(callback);
}

/**
 * Return a new client for the given host or null if not supported
 * @memberof module:cache
 * @method createClient
 */
cache.createClient = function(options)
{
    var client = null;
    try {
        const type = lib.split(options?.url, ":")[0];
        if (!type) return;

        let Mod = this.modules[type];
        if (!Mod) {
            Mod = this.modules[type] = lib.tryRequire(__dirname + "/cache/" + type);
        }
        if (!Mod) return;
        client = new Mod(options);
        client.applyReservedOptions(options);
    } catch (e) {
        logger.error("createClient:", cache.name, options, e.stack);
    }
    return client;
}

/**
 * Return a cache client by name if specified in the options or use default client which always exists,
 * use cacheName to specify a specific driver.
 * If it is an array it will rotate items sequentially.
 * @param {object} [options]
 * @returns {module:cache.CacheClient}
 * @memberof module:cache
 * @method getClient
 */
cache.getClient = cache.getCache = function(options)
{
    var client, name = Array.isArray(options) || typeof options === "string" ? options : options?.cacheName;
    if (name) {
        if (Array.isArray(name)) {
            if (name.length > 1) {
                name = name[cache._nameIndex++ % name.length];
                if (cache._nameIndex >= Number.MAX_SAFE_INTEGER) cache._nameIndex = 0;
            } else {
                name = name[0];
            }
        }
        client = cache.clients[name];
    }
    return client || cache.clients.default || cache.default;
}

/**
 * Returns the cache statistics, the format depends on the cache type used
 * @param {object} [options]
 * @param {function} [callback]
 * @memberof module:cache
 * @method stats
 */
cache.stats = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("stats:", cache.name, options);
    try {
        cache.getClient(options).stats(options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('stats:', cache.name, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.stats}
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.astats();
 * @memberOf module:cache
 * @method astats
 * @async
 */
cache.astats = function(options)
{
    return new Promise((resolve, _reject) => {
        cache.stats(options, (err, data) => {
            resolve({ err, data });
        });
    });
}

/**
 * Clear all or only items that match the given pattern
 * @param {string} pattern
 * @param {object} [options]
 * @param {function} [callback]
 * @memberof module:cache
 * @method clear
 */
cache.clear = function(pattern, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("clear:", cache.name, pattern, options);
    try {
        cache.getClient(options).clear(typeof pattern === "string" && pattern, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('clear:', cache.name, pattern, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.stats}
 * @param {string} pattern
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.aclear("key:*");
 * @memberOf module:cache
 * @method aclear
 * @async
 */
cache.aclear = function(pattern, options)
{
    return new Promise((resolve, _reject) => {
        cache.clear(pattern, options, (err, data) => {
            resolve({ err, data });
        });
    });
}


/**
 * Retrieve an item from the cache by key.
 * @param {string|string[]} key
 * If the key is an array then it returns an array with values for each key, for non existent keys an empty
 * string will be returned. For maps only if the key is * it will return the whole object, otherwise only value(s)
 * are returned.
 * @param {object} [options]
 * @param {boolean} [options.del] is given then it will delete the key after returning, i.e. Redis GETDEL op
 * @param {any} [options.set] if given and no value exists in the cache it will be set as the initial value, still
 *  nothing will be returned to signify that a new value assigned.
 * @param {string} [options.mapName] defines a map from which the key will be retrieved if the cache supports maps, to get the whole map
 *  the key must be set to *
 * @param {string} [options.listName] defines a map from which to get items, if a key is given it will return 1 if it belongs to the list,
 *  if no key is provided it will return an array with 2 elements:  [a random key, the length of the list], to get the whole list specify * as the key. Specifying
 *  del in the options will delete returned items from the list.
 * @param {int} [options.ttl] can be used with lists with del and empty key, in such case all popped up keys will be saved in
 *   the cache with specified time to live, when being popped up every key is checked if it has been served already, i.e.
 *   it exists in the cache and not expired yet, such keys are ignored and only never seen keys are returned
 * @param {string} [options.data_type] specifies that the returned value must be converted into the specified type using lib.toValue
 * @param {function} callback
 *
 * @example
 * cache.get(["my:key1", "my:key2"], function(err, data) { console.log(data) });
 * cache.get("my:key", function(err, data) { console.log(data) });
 * cache.get("my:counter", { set: 10 }, function(err, data) { console.log(data) });
 * cache.get("*", { mapName: "my:map" }, function(err, data) { console.log(data) });
 * cache.get("key1", { mapName: "my:map" }, function(err, data) { console.log(data) });
 * cache.get(["key1", "key2"], { mapName: "my:map" }, function(err, data) { console.log(data) });
 * cache.get(["key1", "key2"], { listName: "my:list" }, function(err, data) { console.log(data) });
 * cache.get("", { listName: "my:list", del: 1 }, function(err, data) { console.log(data) });
 * cache.get("", { listName: "my:list", del: 1, ttl: 30000 }, function(err, data) { console.log(data) });
 * @memberof module:cache
 * @method get
 */
cache.get = function(key, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("get:", cache.name, key, options);
    try {
        const client = this.getClient(options);
        const _timer = client.metrics.start();
        client.get(key, options || {}, (err, val) => {
            if (!err && options?.data_type) {
                val = Array.isArray(val) ? val.map((x) => (lib.toValue(x, options.data_type))) : lib.toValue(val, options.data_type);
            }
            _timer.end();
            if (typeof callback === "function") callback(err, val);
        });
    } catch (e) {
        logger.error('get:', cache.name, key, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.get}
 * @param {string|string[]} key
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.aget("key");
 * @memberOf module:cache
 * @method aget
 * @async
 */
cache.aget = function(key, options)
{
    return new Promise((resolve, _reject) => {
        cache.get(key, options, (err, data) => {
            resolve({ err, data });
        });
    });
}


/**
 * Delete an item by key(s),  if key is an array all keys will be deleted at once atomically if supported
 * @param {string} key
 * @param {object} [options]
 * @param {string} [options.mapName] defines a map from which the counter will be deleted if the cache supports maps, to delete the whole map
 *  the key must be set to *
 * @param {string} [options.listName] defines a list from which an item should be removed
 * @param {function} [callback]
 * @example
 * cache.del("my:key")
 * cache.del("key1", { mapName: "my:map" })
 * cache.del("*", { mapName: "my:map" })
 * cache.del("1", { listName: "my:list" })
 * @memberof module:cache
 * @method del
 */
cache.del = function(key, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("del:", cache.name, key, options);
    try {
        cache.getClient(options).del(key, options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('del:', cache.name, key, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.del}
 * @param {string} key
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.adel("key");
 * @memberOf module:cache
 * @method adel
 * @async
 */
cache.adel = function(key, options)
{
    return new Promise((resolve, _reject) => {
        cache.del(key, options, (err, data) => {
            resolve({ err, data });
        });
    });
}


/**
 * Replace or put a new item in the cache.
 * @param {string} key
 * @param {string|object} val
 * @param {object} [options]
 * @param {int} [options.ttl] can be passed in milliseconds if the driver supports it
 * @param {string} [options.mapName] defines a map where the counter will be stored if the cache supports maps, to store the whole map in one
 *    operation the key must be empty or * and the val must be an object
 * @param {boolean} [options.setmax] if not empty tell the driver to set this new number only if there is no existing
 *    value or it is less that the new number, only works for numeric values
 * @param {string} [options.listName] defines a list where to add items, val can be a value or an array of values, key is ignored in this case.
 *    Returns an array with 2 items: [added, total] where added is how many iterms just added and the total number of items in the list after the operation.
 * @param {function} [callback]
 * @example
 * cache.put("my:key", 2)
 * cache.put("my:key", 1, { setmax: 1 })
 * cache.put("key1", 1, { mapName: "my:map" })
 * cache.put("*", { key1: 1, key2: 2 }, { mapName: "my:map" })
 * cache.put("", [1,2,3], { listName: "my:list" }, (err, rc) => { })
 * @memberof module:cache
 * @method put
 */
cache.put = function(key, val, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("put:", cache.name, key, val, options);
    try {
        const client = this.getClient(options);
        const _timer = client.metrics.start();
        client.put(key, val, options || {}, (err, val) => {
            _timer.end();
            if (typeof callback === "function") callback(err, val);
        });
    } catch (e) {
        logger.error('put:', cache.name, key, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.put}
 * @param {string} key
 * @param {string|object} val
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.aput("key", { ... });
 * @memberOf module:cache
 * @method aput
 * @async
 */
cache.aput = function(key, val, options)
{
    return new Promise((resolve, _reject) => {
        cache.put(key, val, options, (err, data) => {
            resolve({ err, data });
        });
    });
}


/**
 * Increase/decrease a counter in the cache by val, non existent items are treated as 0, if a callback is given an
 * error and the new value will be returned.
 * @param {string|string[]} key
 * - if key is an array then increment each item in the list with given val number,
 *     in this case ttl can be an array as well with specific ttl per key
 * @param {int|object} val
 * - if val is an object then all numeric properties will be incremented, other properties just set.
 * - if val is an object then either mapName or non empty key is used for map
 * - if val is an object and the key is empty then all properties are treated as standalone items
 * @param {object} [options]
 * @param {int} [options.ttl] in milliseconds can be used if the driver supports it
 * @param {string} [options.mapName] defines a map where the counter will be stored if the cache supports maps
 * @param {string} [options.returning] - return old or new map object, if new or * it will be the first item in the result array, if old the last,
 *    to return all values for multi updates it must be provided, otherwise only first result by default.
 * @param {function} [callback]
 * @example
 * cache.incr("my:key", 1)
 * cache.incr("counter", 1, { mapName: "my:map" })
 * cache.incr("my:map", { count: 1, name: "aaa", mtime: Date.now().toString() })
 * cache.incr("", { count: 1, name: "bbb", mtime: Date.now().toString() }, { mapName: "my:map" })
 * cache.incr("", { "my-key": 1, counter2: 2 })
 * cache.incr([ "my:key", "my:counter"], 1 }, { ttl: [1000, 30000] })
 * @memberof module:cache
 * @method incr
 */
cache.incr = function(key, val, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("incr:", cache.name, key, val, options);
    try {
        const client = this.getClient(options);
        const _timer = client.metrics.start();
        client.incr(key, val, options || {}, (err, val) => {
            _timer.end();
            if (typeof callback === "function") {
                callback(err, options?.returning ? val || "": lib.toNumber(Array.isArray(val) ? val[0] : val));
            }
        });
    } catch (e) {
        logger.error('incr:', cache.name, key, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.incr}
 * @param {string} key
 * @param {number} val
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.aincr("key", 10);
 * @memberOf module:cache
 * @method aincr
 * @async
 */
cache.aincr = function(key, val, options)
{
    return new Promise((resolve, _reject) => {
        cache.incr(key, val, options, (err, data) => {
            resolve({ err, data });
        });
    });
}


/**
 * Check for rate limit using the default or specific cache, by default TokenBucket using local LRU cache is
 * used unless a client provides its own implementation.
 *
 * @param {object} options
 * @param {string} options.name - unique id, can be IP address, account id, etc...
 * @param {int} [options.max - the maximum burst capacity
 * @param {int} options.rate - the rate to refill tokens
 * @param {int} [options.interval - interval for the bucket refills, default 1000 ms
 * @param {int} [options.ttl] - auto expire after specified ms since last use
 * @param {boolean} [options.reset] - if true reset the token bucket if not consumed or the total reached this value if it is a number greater than 1
 * @param {int} [options.multiplier] - multiply the interval after it consumed all tokens, subsequent checks use the increased interval, fractions supported,
 *    if the multiplier is positive then the interval will keep increasing indefinitely, if it is negative the interval will reset to the default
 *    value on first successful consumption
 *
 * @param {function} callback - takes 2 arguments:
 * - delay is a number of milliseconds till the bucket can be used again if not consumed, i.e. 0 means consumed.
 * - info is an object with info about the state of the token bucket after the operation with properties: delay, count, total, elapsed
 * @memberof module:cache
 * @method limiter
 */
cache.limiter = function(options, callback)
{
    logger.dev("limiter:", cache.name, options);
    if (typeof callback !== "function") return;
    if (!options?.name) return callback(0, {});
    options.rate = lib.toNumber(options.rate, { min: 0 });
    if (!options.rate) return callback(0, {});
    options.max = lib.toNumber(options.max, { min: options.rate, max: options.max || options.rate });
    options.interval = lib.toNumber(options.interval, { min: 0, zero: 1000 });
    options.ttl = lib.toNumber(options.ttl, { min: 0 });
    options.reset = lib.toNumber(options.reset);
    options.multiplier = lib.toNumber(options.multiplier);
    try {
        cache.getClient(options).limiter(options, callback);
    } catch (e) {
        logger.error('limiter:', cache.name, e.stack);
        callback(options.interval, {});
    }
}

/**
 * Async verson of {@link module:cache.limiter}
 * @param {object} options - same as in {@link module:cache.limiter}
 * @returns {object} { delay, info }
 * @memberof module:cache
 * @method alimiter
 * @async
 */
cache.alimiter = function(options)
{
    return new Promise((resolve, _reject) => {
        cache.limiter(options, (delay, info) => {
            resolve({ delay, info });
        });
    });
}

/**
 * Keep checking the limiter until it is clear to proceed with the operation, if there is no available tokens in the bucket
 * it will wait and try again until the bucket is filled.
 *
 * The callback will receive the same arguments as {@link module:cache.limiter}.
 *  options._retries will be set to how many times it tried.
 * @param {object} options - same as in {@link module:cache.limiter}
 * @param {int} [options.retry] - To never retry pass -1 or number of loops to run before exiting
 * @memberof module:cache
 * @method checkLimiter
 */
cache.checkLimiter = function(options, callback)
{
    options._retries = lib.toNumber(options._retries) + 1;
    cache.limiter(options, (delay, info) => {
        logger.debug("checkLimiter:", cache.name, delay, options, info);
        if (!delay || (options.retry && options._retries >= options.retry)) {
            return callback(delay, info);
        }
        setTimeout(cache.checkLimiter.bind(cache, options, callback), delay);
    });
}

/**
 * Async verson of {@link module:cache.checkLimiter}
 * @param {object} options - same as in {@link module:cache.limiter}
 * @returns {object} { delay, info }
 * @memberof module:cache
 * @method acheckLimiter
 * @async
 */
cache.acheckLimiter = function(options)
{
    return new Promise((resolve, _reject) => {
        cache.checkLimiter(options, (delay, info) => {
            resolve({ delay, info });
        });
    });
}

/**
 * Uses local limiter returns the same message with consumed set to 1 or 0
 * @param {object} msg
 * @param {string} msg.name
 * @returns {object}
 * @memberof module:cache
 * @method localLimiter
 */
cache.localLimiter = function(msg)
{
    var interval = msg.interval;
    var token = cache.lru.get(msg.name);
    cache.tokenBucket.configure(token || msg);
    if (msg.multiplier && token) msg.interval = cache.tokenBucket._interval;
    // Reset the bucket if any number has been changed, now we have a new rate to check
    if (!cache.tokenBucket.equal(msg.rate, msg.max, msg.interval)) cache.tokenBucket.configure(msg);
    msg.consumed = cache.tokenBucket.consume(msg.consume || 1);
    msg.delay = msg.consumed ? 0 : cache.tokenBucket.delay(msg.consume || 1);
    msg.total = cache.tokenBucket._total;
    msg.count = cache.tokenBucket._count;
    msg.elapsed = cache.tokenBucket._elapsed;
    if ((msg.delay && msg.reset) || (msg.reset > 1 && msg.total >= msg.reset)) {
        cache.lru.del(msg.name);
    } else {
        if (msg.multiplier) {
            if (msg.delay) {
                cache.tokenBucket._interval = Math.min(30000000000, cache.tokenBucket._interval * Math.abs(msg.multiplier));
                msg.interval = cache.tokenBucket._interval;
            } else
            if (msg.multiplier < 0) {
                cache.tokenBucket._interval = msg.interval = interval;
            }
        }
        token = cache.tokenBucket.toArray();
        cache.lru.put(msg.name, token, msg.expire);
    }
    logger.debug("localLimiter:", cache.name, msg, token);
    return msg;
}

/**
 * Implementation of a lock with optional ttl, only one instance can lock it, can be for some period of time and will expire after timeout.
 *
 * This is intended to be used for background job processing or something similar when
 * only one instance is needed to run. At the end of the processing {@link module.cache.unlock}
 * must be called to enable another instance immediately, otherwise it will be available after the ttl only.
 *
 * The callback must be passed which will take an error and a boolean value, if true is returned it means the timer has been locked by the caller,
 * otherwise it is already locked by other instance. In case of an error the lock is not supposed to be locked by the caller.
 * @param {string} name - unique lock name
 * @param {object} [options]
 * @param {int} [options.ttl] - ttl period in milliseconds.
 * @param {int} [options.timeout] - if given the function will keep trying to lock for the timeout milliseconds.
 * @param {boolean} [options.set] - if given it will unconditionally set the lock for the specified ttl, this is for cases when
 * the lock must be active for longer because of the long running task
 * @param {function} [callback]
 * @example
 * cache.lock("my-lock", { ttl: 60000, timeout: 30000 }, (err, locked) => {
 *   if (locked) {
 *       ...
 *       cache.unlock("my-lock");
 *   }
 * });
 * @memberof module:cache
 * @method lock
 */
cache.lock = function(name, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("lock:", cache.name, name, options);
    let locked = false, delay = 0, timeout = 0;
    const started = Date.now();
    options = options || {};
    lib.doWhilst(
        (next) => {
            try {
                cache.getClient(options).lock(name, options, (err, val) => {
                    if (err) return next(err);
                    locked = lib.toBool(val);
                    setTimeout(next, delay);
                });
            } catch (e) {
                next(e);
            }
        },
        () => {
            if (!delay) delay = lib.toNumber(options.delay);
            if (!timeout) timeout = lib.toNumber(options.timeout);
            return !locked && timeout > 0 && Date.now() - started < timeout;
        },
        (err) => {
            if (err) logger.error('lock:', cache.name, err.stack);
            if (typeof callback === "function") callback(err, locked);
    }, true);
}

/**
 * Async version of {@link module:cache.lock}
 * @param {string} name
 * @param {object} [options]
 * @example
 * const { err, locked } = await cache.alock("key", { ttl: 1000 });
 * @memberOf module:cache
 * @method alock
 * @async
 */
cache.alock = function(name, options)
{
    return new Promise((resolve, _reject) => {
        cache.lock(name, options, (err, locked) => {
            resolve({ err, locked });
        });
    });
}


/**
 * Unconditionally unlock the lock by key, any client can unlock any lock.
 * @param {string} name
 * @param {object} [options]
 * @param {function} [callback]
 * @memberof module:cache
 * @method unlock
 */
cache.unlock = function(name, options, callback)
{
    logger.dev("unlock:", cache.name, name, options);
    try {
        cache.getClient(options).unlock(name, options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('unlock:', cache.name, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:cache.unlock}
 * @param {string} name
 * @param {object} [options]
 * @example
 * const { err, data } = await cache.aunlock("key");
 * @memberOf module:cache
 * @method aunlock
 * @async
 */
cache.aunlock = function(name, options)
{
    return new Promise((resolve, _reject) => {
        cache.unlock(name, options, (err, data) => {
            resolve({ err, data });
        });
    });
}

/**
 * Implements lock logic in the current process
 * @param {string} name
 * @param {object} [options]
 * @param {numeric} [options.ttl=1h] - TTL for lock, default is 1h
 * @param {boolean} [options.set] - unconditionally set the lock
 * @returns {boolean}
 */
cache.localLock = function(name, options)
{
    logger.debug("localLock:", cache.name, name, options, "L:", cache.lock[name]);

    const now = Date.now();
    if (cache.lock[name] > 1 && cache.lock[name] <= now) {
        cache.lock[name] = undefined;
    }

    if (options?.set || !cache.lock[name]) {
        cache.lock[name] = now + lib.toNumber(options?.ttl, { dflt: 3600000 });
        return true;
    }
    return false;
}

/**
 * Unlocks local lock by name unconditionally
 * @param {string} name
 */
cache.localUnlock = function(name, options)
{
    logger.debug("localUnlock:", cache.name, name, options, "L:", cache.lock[name]);
    delete cache.lock[name];
}


cache.configureStatsCollection = function(options)
{
    for (let q in cache.clients) {
        const cl = cache.clients[q];
        if (!cl.options?.metrics) continue;
        const m = cl.metrics.toJSON({ reset: 1 });
        q = cl.cacheName;
        if (m.meter?.count) {
            options.stats["cache_" + q + "_req_count"] = m.meter.count;
            options.stats["cache_" + q + "_req_rate"] = m.meter.rate;
            options.stats["cache_" + q + "_res_time"] = m.histogram.med;
        }
    }
}
