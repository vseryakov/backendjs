/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2024
 */
'use strict';

const lib = require(__dirname + '/../lib');
const CacheClient = require(__dirname + "/client");
const logger = require(__dirname + '/../logger');
const modules = require(__dirname + '/../modules');

/**
 * Client that uses server process rate limiter, locking inside the main app process, this is shared across
 * all worker processes on a single host
 * @memberOf module:cache
 */

class WorkerCacheClient extends CacheClient {

    constructor(options) {
        super(options);
        this.name = "worker";
        this.applyOptions();
        this.emit("ready");

        if (lib.isPrimary) {
            process.on("cache:limiter", (msg, worker) => {
                logger.debug("on:cache:limiter:", modules.cache.name, worker?.id, msg);
                lib.notifyWorker(worker, modules.cache.localLimiter(msg));
            });

            process.on("cache:lru:del", (msg, worker) => {
                logger.debug("on:cache:lru:del", modules.cache.name, worker?.id, msg);
                msg.data = modules.cache.lru.del(msg.name);
            });

            process.on("cache:lock", (msg, worker) => {
                logger.debug("on:cache:lock:", modules.cache.name, worker?.id, msg);
                msg.locked = modules.cache.localLock(msg.name, msg.options);
                lib.notifyWorker(worker, msg);
            });

            process.on("cache:unlock", (msg, worker) => {
                logger.debug("on:cache:unlock:", modules.cache.name, worker?.id, msg);
                modules.cache.localUnlock(msg.name, msg.options);
                lib.notifyWorker(worker, msg);
            });
        }
    }

    limiter(options, callback) {
        const opts = {
            __op: "cache:limiter",
            name: options.name,
            rate: options.rate,
            max: options.max,
            interval: options.interval,
            expire: options.ttl > 0 ? Date.now() + options.ttl : 0,
            reset: options.reset,
            multiplier: options.multiplier,
            cacheName: this.cacheName,
        };
        lib.notifyServer(opts, (msg) => {
            callback(msg.consumed ? 0 : msg.delay, msg);
        });
    }

    lock(name, options, callback) {
        lib.notifyServer({ __op: "cache:lock", name, options }, (msg) => {
            callback(null, msg.locked);
        });
    }

    unlock(name, options, callback) {
        lib.notifyServer({ __op: "cache:unlock", name, options }, callback);
    }

}

module.exports = WorkerCacheClient;
