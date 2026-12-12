/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';
const stream = require('node:stream');
const fs = require('node:fs');
const path = require('node:path');
const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const api = require(__dirname + '/../api');
const cache = require(__dirname + '/../cache');

/**
 * Validate body/query parameters according to the `schema` by using {@link module:lib.validate},
 * uses the context.body if parsed or context.query.
 *
 * This method uses `{@link module:api~defaults} to always limit incoming data and adjust if needed,
 * text fields are limited to 512 chars, object to 32k, json to 4k, arrays to 512 items.
 *
 * @param {RequestContext} context
 * @param {module:lib.ValidateOptions} schema - schema object
 * @param {object} [options]
 * @param {object} [options.defaults] - merged with global `api.defaults`
 * @param {boolean} [options.dprefix] - defaults prefix, if not given `context.path-`
 * is used to check defaults by path
 * @param {boolean} [options.query] - use `context.query` not body
 * @param {boolean} [options.params] - use `context.params` not body
 * @returns {object} - a query object or an error { data, err }
 * @example
 *  const { err, data } = api.validate(context, { q: { required: 1 } });
 *  if (err) return context.reply(err)
 *
 * @example <caption>Overriding defaults, allow longer text fields</caption>
 * const opts = {
 *     defaults: {
 *         "*.string": { max: 1024 },
 *     }
 * }
 *
 * const schema = {
 *     q: { required: 1 },
 *     name: {},
 *     amount: { type: "number", minnum: 1 }
 * }
 * const { err, data } = api.validate(context, schema, opts);
 * @memberof module:api
 * @method validate
 */
api.validate = function(context, schema, options)
{
    const opts = Object.create(null, {
        dprefix: { value: `${context?.path}-`, enumerable: true },
        defaults: { value: api.defaults, enumerable: true },
    });

    let body = context.body || context.query;

    if (options) {
        lib.extend(opts, options);
        body = options.query ? context.query :
               options.params ? context.params : body;
    }

    logger.debug("validate:", "api", context, "schema:", schema, "opts:", opts, "body:", body);
    return lib.validate(body, schema, opts);
}

/**
 * Setup access log stream, always have a streanm to log requests, fallback to the logger on any error
 * @memberof module:api
 * @method initAccesslog
 */
api.initAccesslog = function()
{
    api.accesslog.stream = logger;

    if (logger.syslog) {
        api.accesslog.stream = new stream.Stream();
        api.accesslog.stream.writable = true;
        api.accesslog.stream.write = (data) => {
            logger.syslog.log(api.accesslog.level, data);
            return true;
        };
    } else

    if (api.accesslog.file) {
        try {
            api.accesslog.stream = fs.createWriteStream(api.accesslog.file, { flags: 'a' });
            api.accesslog.stream.on('error', (err) => {
                logger.error('initAccesslog:', api.name, "accesslog:", err);
                api.accesslog.stream = logger;
            });
        } catch (err) {
            logger.error("initAccesslog:", api.name, err);
        }
    }

}

/**
 * Record reauest into access log if enabled
 * @param {RequestContext} context
 * @memberof module:api
 * @method writeAccesslog
 */
api.writeAccesslog = function(context)
{
    if (api.accesslog.disabled) return;

    if (context.var("accesslog", true)) return;

    const { reqID, time, method, req, res } = context;
    const now = new Date();

    let line = context.ip + " - " +
                (api.accesslog.file ? '[' + now.toUTCString() + ']' : "-") + " " +
                (method || "NONE") + " " +
                (context.orig?.url || context.url) + " " +
                (req?.httpVersion || "-") + " " +
                (res?.statusCode || 0) + " " +
                (res?.headers?.['content-length'] || '-') + " - " +
                (now - time) + " ms " +
                (reqID || "-") + " - " +
                (req?.headers?.['user-agent'] || "-") + " - " +
                (context?.user?.id || context?.userId || "-");

    // Append additional fields
    for (let v of api.accesslog.fields) {
        switch (v[1] === ":" ? v[0] : "") {
        case "q":
            v = context?.query?.[v.substr(2)];
            break;
        case "b":
            v = context?.body?.[v.substr(2)];
            break;
        case "h":
            v = req?.headers?.[v.substr(2)];
            break;
        case "u":
            v = context?.user?.[v.substr(2)];
            break;
        case "o":
            v = context?.[v.substr(2)];
            break;
        }
        if (typeof v === "object") v = "";
        line += " " + (v || "-");
    }
    if (api.accesslog.file) {
        line += "\n";
    }
    api.accesslog.stream.write(line);
}

/**
 * Perform rate limiting by name, uses shared or local cache where to keep TokenBucket object
 * @param {string} name - unique name to check, this is the cache key in other words
 * @param {object} options
 * @param {number} [options.max - max capacity to be used by default
 * @param {number} [options.rate] - fill rate to be used by default
 * @param {number} [options.interval=1000] - interval in ms within which the rate is measured, default 1000 ms
 * @param {number} [options.ttl] - auto expire after specified ms since last use
 * @param {number|boolean} [options.reset] - if true reset the token bucket if not consumed or the total reached this value if number greater than 1
 * @param {string} [options.message] - more descriptive text to be used in the error message for the type, if not specified a generic error message is used
 * @param {string} [options.queue] - which queue to use instead of the default, some limits are more useful with global queues like Redis instead of the default in-process cache
 * @param {number} [options.delay] - time in ms to delay the response, slowing down request rate
 * @param {number} [options.multiplier] - multiply the interval after it consumed all tokens, subsequent checks use the increased interval, fractions supported,
 *    if the multiplier is positive then the interval will keep increasing indefinitely, if it is negative the interval will reset to the default
 *    value on first successful consumption
 * @param {string} [options.cacheName=local] - cache to use for token bucket shared rate limit
 * @param {function(err:object, info:object)} callback
 * - the err object is { status: 429, message: string, retryAfter: ms }
 * - the info object from {@link module:cache.limiter} as { delay: number, count: number, total: number, elapsed: number }
 * @example
 *
 * api.limiter(context.path, { rate: 10, interval: 1000 }, lib.log);
 *
 * api.limiter(context.ip, { rate: 100, interval: 60000, ttl: 900000 }, lib.log);
 *
 * api.limiter(context.userId, { rate: 10, interval: 3600000, message: "Slow down please for %s" }, lib.log);
 *
 * api.limiter([context.userId,context.path], { rate: 10, interval: 3600000 }, lib.log);
 *
 * @example <caption>Login validation and limiter middleware, rate limit by login</caption>
 * async function(context) {
 *     const { err, data } = api.validate(context, {
 *         login: { type: "email", max: 512, required: true },
 *         secret: { max: 128, required: true },
 *     });
 *     if (err) return context.reply(err);
 *
 *     const key = context.path + "/" + data.login;
 *     const { limit }  = await api.alimiter(key, { rate: 1, interval: 1000, ttl: 3600000 });
 *     if (limit.err) return context.reply(limit.err)
 *
 *     const rc = await api.users.login(context);
 *
 *     context.reply(rc.err, api.users.cleanup(rc.user));
 * }
 * @memberof module:api
 * @method limiter
 */

api.limiter = function(name, options, callback)
{
    if (!name || !options?.rate) return callback();

    const opts = {
        name: "API:LIMITER:" + name,
        rate: options.rate,
        max: options.max || options.rate,
        interval: options.interval || 1000,
        ttl: options.ttl,
        reset: options.reset,
        multiplier: options.multiplier,
        cacheName: options.cacheName || "local",
    };
    cache.limiter(opts, (delay, info) => {
        logger.debug("limiter:", api.name, name, options, "OPTS:", opts, "DELAY:", delay, "INFO:", info);
        if (!delay) return callback();
        const err = {
            status: 429,
            message: lib.__(options.message || api.errLimitReached, lib.toDuration(delay)),
            retryAfter: delay
        };
        if (options.delay) {
            return setTimeout(callback, options.delay, err, info);
        }
        callback(err, info);
    });
}


/**
 * Async verson of {@link module:api.limiter}
 * @param {string} name - unique name to check, this is the cache key in other words
 * @param {object} options - same as in {@link module:api.limiter}
 * @returns {{err:object, info:object}}
 * @memberof module:api
 * @method alimiter
 * @async
 */
api.alimiter = function(name, options)
{
    return new Promise((resolve, _reject) => {
        api.limiter(name, options, (err, info) => {
            resolve({ err, info });
        });
    });
}

/**
 * Return Content-Disposition header for the given file name
 * @param {string} filename
 * @returns {string}
 * @memberof module:files
 * @method getContentDisposition
 */
api.getContentDisposition = function(filename)
{
    var prop = "filename";

    if (/^[^:]+:/.test(filename)) {
        filename = filename.replace(/^[^:]+:/, "");
    }

    filename = lib.sanitizePath(filename);
    if (!filename) return "";

    filename = path.basename(filename);
    if (lib.rxPrintable.test(filename)) {
        filename = `"${filename.replace(/([\\"])/g, '\\$1')}"`;
    } else {
        prop = "filename*";
        filename = 'UTF-8\'\'' + lib.encodeURIComponent(filename, lib.rxNoSymbol);
    }
    return `attachment; ${prop}=${filename}`;
}

