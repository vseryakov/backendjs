/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/logger');
const lib = require(__dirname + '/lib');
const Client = require(__dirname + "/queue/client");

/**
 * @module queue
 */

const queue =

/**
 * Queue module for jobs, events and pub/sub.
 *
 * The class {@link module:queue.QueueClient} defines the methods that a driver can implement.
 *
 * All methods below use **options.queueName** for a specific queue.
 *
 * If it is an array then a client will be picked sequentially by maintaining internal sequence number.
 *
 * Empty default client always exists, it can be overridden to make default some other driver using `queue-default` config parameter.
 *
 * The url query parameters that start with **bk-** will be extracted from the url and placed in the class's **options* object,
 * this is a way to pass special properties without using **queue-options**, the rest of the url parameters will be passed to the driver.
 *
 * Job queues are designed by using SQS visibility timeout logic.
 *
 * @param {object} options
 * @param {int} [options.queueCount] config property specifies how many messages to process at the same time, default is 1.
 * Not all drivers support multiple messages.
 *
 * @param {int} [options.pollInterval] config property defines in ms how often to check for new messages,
 * i.e. after messages processed it can poll immediately or after this amount of time, default is 1000 milliseconds.
 *
 * @param {int} [options.visibilityTimeout] property specifies how long the messages being processed stay hidden, in milliseconds.
 *
 * @param {boolean} [options.noVisibilityTimeout] disables auto extending visibilityTimeout while the job is running, allows default
 * queue visibility timeout to be used instead
 *
 * @param {int} [options.startTime] property which is the time in the future when a message must be actually processed there,
 *  The scheduling is implemented using `visibilityTimeout` feature, keep scheduled messages hidden until the actual time.
 *
 * @param {int} [options.maxVisibilityTimeout] which defines in milliseconds the max time a messsage can stay invisible while waiting
 * for its scheduled date, default is 6 hours, the AWS max is 12 hours.
 *
 * To enable stats collection for a queue it must be enabled with config: **queue-NAME-options metrics:1**
 *
 * @example
 * queue-default=redis://
 * queue-redis=redis://?bk-visibilityTimeout=30000&bk-queueCount=2
 * queue-account=sqs://sqs.us-east-1.amazonaws.com/566932855105/account?bk-queueCount=2
 * queue-messages=sqs://messages?bk-pollInterval=60000
 * queue-config={ "account": "https://sqs.us-east-1.amazonaws.com/566932855105/account?bk-queueCount=2" }
 *
 */
module.exports = {
    name: "queue",

    /** @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "config", obj: "_config", type: "json", merge: 1, onupdate: "checkConfig", descr: 'An object with driver configs, an object with at least url or an url string', example: '-queue-config {"redis":{"url":redis://localhost","count":1},"nats":"nats://localhost:4222"}' },
        { name: "([a-z0-9_]+)-options$", obj: "_config.$1", type: "map", merge: 1, onupdate: "applyOptions", descr: "Additional parameters for drivers, specific to each implementation", example: "-queue-redis-options count:10,interval:100" },
        { name: "([a-z0-9_]+)-options-(.+)", obj: "_config.$1", make: "$2", no_camel: 1, auto_type: 1, onupdate: "applyOptions", descr: "Additional parameters for drivers, specific to each implementation", example: "-queue-default-options-count 10" },
        { name: "([a-z0-9_]+)", obj: "_config.$1", make: "url", no_camel: 1, onupdate: "applyOptions", descr: "An URL that points to a server in the format `PROTO://HOST[:PORT]?PARAMS`, multiple clients can be defined with unique names, all params starting with `bk-` will be copied into the options without the prefix and removed from the url, the rest of params will be left in the url", example: "-queue-redis redis://localhost?bk-count=3&bk-ttl=3000" },
    ],

    _queue: [],
    _nameIndex: 0,

    /** @var {object} - queue modules by type */
    modules: {},

    /** @var {object} - queue live clients by name */
    clients: lib.objCreate(),

    /** @var {Client} - always available default empty client */
    default: new Client(),

    // Config params
    _config: lib.objCreate({
        local: { url: "local://" },
        worker: { url: "worker://" },
    }),
};

queue.configureModule = function(options, callback)
{
    queue.init();
    callback();
}

queue.configureProcess = function(options, callback)
{
    queue.init();
    callback();
}

queue.applyOptions = function(val, options)
{
    if (!options.obj) return;
    logger.debug("applyOptions:", queue.name, options.obj, options.name, "NEW:", options.context);
    const d = lib.split(options.obj, ".");
    const client = d[0] === "_config" && this.getClient(d[1]);
    if (client?.queueName !== (d[1] || "default")) return;
    logger.debug("applyOptions:", queue.name, client.queueName, options.obj, options.name, "OLD:", client.options);
    if (options.name === "url" && typeof val === "string") client.url = val;
    client.applyOptions(options.context);
}

/**
 * Initialize all configured queue clients, only new clients will be created, existing are kept as is.
 *
 * Each client may take a while to connect or setup, each will emit `ready` event after it is ready to process,
 * each ready event will be re-emitted via `process.emit("queue:ready", client)`
 * @memberof module:queue
 * @method init
 */
queue.init = function()
{
    for (const name in queue._config) {
        if (!name) continue;
        if (queue.clients[name]) continue;

        const client = queue.createClient(name, queue._config[name]);
        if (!client) continue;

        queue.clients[name] = client;
        logger.debug("init:", queue.name, name, client.name);
    }
}

/**
 * Close all existing clients except empty local client
 * @memberof module:queue
 * @method shutdownProcess
 */
queue.shutdownProcess = function(_options, callback)
{
    logger.debug("shutdownProcess:", queue.name);

    for (const name in queue.clients) {
        const client = queue.clients[name];
        if (!client) continue;
        queue.clients[name] = undefined;
        client.close();
    }
    lib.tryCall(callback);
}

/**
 * Return a new client for the given url or null if not supported
 * @param {string} [name] - queue name
 * @param {object} options
 * @param {string} [options.url] - queue url with parameters
 * @returns {Client}
 * @memberof module:queue
 * @method createClient
 */
queue.createClient = function(name, options)
{
    var client = null;
    try {
        const type = lib.split(options?.url, ":")[0];
        if (!name || !type) {
            logger.error("createClient:", queue.name, "invalid params:", name, options);
            return;
        }

        let Mod = queue.modules[type];
        if (!Mod) {
            Mod = queue.modules[type] = lib.tryRequire(__dirname + "/queue/" + type);
        }
        if (!Mod) return;
        client = new Mod(type, name, options);
        client.applyReservedOptions(options);
    } catch (e) {
        logger.error("createClient:", queue.name, name, options, e.stack);
    }
    return client;
}

/**
 * Return a queue client by name if specified in the options or use default client which always exists,
 * use queueName to specify a specific driver. Ignores subject (@) and group(#)  if present.
 * If it is an array it will rotate items sequentially.
 * @param {object|string|string[]} options
 * @param {string} [options.queueName] - queue to use
 * @returns {QueueClient}
 * @memberof module:queue
 * @method getClient
 */
queue.getClient = queue.getQueue = function(options)
{
    var client, name = Array.isArray(options) || typeof options === "string" ? options : options?.queueName;
    if (name) {
        if (Array.isArray(name)) {
            if (name.length > 1) {
                name = name[queue._nameIndex++ % name.length];
                if (queue._nameIndex >= Number.MAX_SAFE_INTEGER) queue._nameIndex = 0;
            } else {
                name = name[0];
            }
        }
        if (typeof name === "string") {
            let h = name.indexOf(".");
            if (h > -1) name = name.substr(0, h);
            h = name.indexOf("#");
            if (h > -1) name = name.substr(0, h);
        }
        client = queue.clients[name];
    }
    return client || queue.clients.default || queue.default;
}

/**
 * Returns the queue statistics, the format depends on the queue type used
 * @param {object} [options]
 * @param {function} callback
 * @memberof module:queue
 * @method stats
 */
queue.stats = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("stats:", queue.name, options);
    try {
        queue.getClient(options).stats(options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('queue:', queue.name, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of stats
 * @async
 * @memberof module:queue
 */
queue.astats = function(options)
{
    return new Promise((resolve, _reject) => {
        queue.stats(options, (err, data) => {
            resolve({ err, data });
        });
    });
}

/**
 * Subscribe to receive messages for the given subject, the callback will be called only on new message received.
 * @param {string} subject
 * @param {object} options
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} [callback]
 * @example
 * queue.subscribe("alerts", (msg) => {
 *    req.res.json(data);
 * }, req);
 * @memberof module:queue
 * @method subscribe
 */
queue.subscribe = function(subject, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("subscribe:", queue.name, subject, options);
    try {
        queue.getClient(options).subscribe(subject, options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('subscribe:', queue.name, subject, options, e.stack);
    }
}

/**
 * Close a subscription for the given subject, no more messages will be delivered.
 * @param {string} subject
 * @param {object} [options]
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} [callback]
 * @memberof module:queue
 * @method unsubscribe
 */
queue.unsubscribe = function(subject, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("unsubscribe:", queue.name, subject, options);
    try {
        queue.getClient(options).unsubscribe(subject, options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('unsubscribe:', queue.name, subject, e.stack);
    }
}

/**
 * Publish an message with the subject to be delivered to all subscribers.
 * @param {string} subject
 * @param {string|object} msg
 * @param {object} [options]
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} [callback]
 * @memberof module:queue
 * @method publish
 * @example
 * queue.publish("events", { id, name, data }, { queueName: "logs" })
 */
queue.publish = function(subject, msg, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("publish:", queue.name, subject, options);
    try {
        const client = this.getClient(options);
        const _timer = client.metrics.start();
        client.publish(subject, msg, options || {}, (err, val) => {
            _timer.end();
            if (typeof callback === "function") callback(err, val);
        });
    } catch (e) {
        logger.error('publish:', queue.name, subject, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:queue.publish}
 * @param {string} subject
 * @param {string|object} msg
 * @param {object} [options]
 * @example
 * const { err, data } = await queue.apublish("events", { alert, detail });
 * @memberOf module:queue
 * @method apublish
 * @async
 */
queue.apublish = function(subject, msg, options)
{
    return new Promise((resolve, _reject) => {
        queue.publish(subject, msg, options, (err, data) => {
            resolve({ err, data });
        });
    });
}

/**
 * Listen for messages from the given queue, the callback will be called only on new message received.
 * The callback accepts 2 arguments, a message and optional next callback, if it is provided it must be called at the end to confirm or reject the message processing.
 * Only errors with code>=500 will result in rejection, not all drivers support the next callback if the underlying queue does not support message acknowledgement.
 *
 * Depending on the implementation, this can work as fan-out, delivering messages to all subscribed to the same channel or
 * can implement job queue model where only one subscriber receives a message.
 *
 * For cases when the next callback is provided this means the queue implementation requires an acknowledgement of successful processing,
 * returning an error with err.status >= 500 will keep the message in the queue to be processed later. Special code 600 means to keep the job
 * in the queue and report as warning in the log.
 * @param {object} [options]
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} callback
 * @example
 * queue.listen({ queueName: "jobs" }, (msg, next) => {
 *   req.res.json(data);
 *   if (next) next();
 *  }, req);
 * @memberof module:queue
 * @method listen
 */
queue.listen = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("listen:", queue.name, options);
    try {
        queue.getClient(options).listen(options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('listen:', queue.name, options, e.stack);
    }
}

/**
 * Stop listening for message, if no callback is provided all listeners for the key will be unsubscribed, otherwise only the specified listener.
 *
 * The callback will not be called.
 *
 * It keeps a count how many subscribe/unsubscribe calls been made and stops any internal listeners once nobody is
 * subscribed. This is specific to a queue which relies on polling.
 * @param {object} [options]
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} [callback]
 * @memberof module:queue
 * @method unlisten
 */
queue.unlisten = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("unlisten:", queue.name, options);
    try {
        queue.getClient(options).unlisten(options || {}, typeof callback === "function" ? callback : undefined);
    } catch (e) {
        logger.error('unlisten:', queue.name, options, e.stack);
    }
}

/**
 * Submit a message to the queue, msg can be a string or an object or an array of objects if the queue supports it.
 * - For job processing at least one delivery is expected, the {@link module:jobs} uses this.
 * - For events it depends on the queue being used, NATS supports multiple consumers usng the same queue.
 * @param {object|string} msg
 * @param {string} [options.queueName] - defines the queue, if not specified then it is sent to the default queue
 * @param {function} [callback]
 * @memberof module:queue
 * @method submit
 * @example
 * queue.submit({ alert, detail }, { queueName: "sqs" }, lib.log)
 */
queue.submit = function(msg, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    logger.dev("submit:", queue.name, options);
    try {
        const client = this.getClient(options);
        const _timer = client.metrics.start();
        client.submit(msg, options || {}, (err, val) => {
            _timer.end();
            if (typeof callback === "function") callback(err, val);
        });
    } catch (e) {
        logger.error('submit:', queue.name, e.stack);
        if (typeof callback === "function") callback(e);
    }
}

/**
 * Async version of {@link module:queue.submit}
 * @param {string} msg
 * @param {object} [options]
 * @example
 * const { err, data } = await queue.asubmit({ alert, detail });
 * @memberOf module:queue
 * @method asubmit
 * @async
 */
queue.asubmit = function(msg, options)
{
    return new Promise((resolve, _reject) => {
        queue.submit(msg, options, (err, data) => {
            resolve({ err, data });
        });
    });
}

/**
 * Purge all messages form the queue
 * @param {object} [options]
 * @param {function} [callback]
 *
 * @memberof module:queue
 * @method purge
 */
queue.purge = function(options, callback)
{
    logger.dev("purge:", queue.name, options);
    try {
        queue.getClient(options).purge(options || {}, callback);
    } catch (e) {
        logger.error('purge:', queue.name, e.stack);
    }
}

/**
 * Async version of purge
 * @memberof module:queue
 * @async
 */
queue.apurge = function(options)
{
    return new Promise((resolve, _reject) => {
        queue.purge(options, (err, data) => {
            resolve({ err, data });
        });
    });
}

queue.configureStatsCollection = function(options)
{
    for (let q in  queue.clients) {
        const cl = queue.clients[q];
        if (!cl.options?.metrics) continue;
        const m = cl.metrics.toJSON({ reset: 1 });
        q = cl.queueName;
        if (!m.meter?.count) continue;
        options.stats["queue_" + q + "_req_count"] = m.meter.count;
        options.stats["queue_" + q + "_req_rate"] = m.meter.rate;
        options.stats["queue_" + q + "_res_time"] = m.histogram.med;
    }
}


