/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const { EventEmitter } = require("node:events");
const logger = require(__dirname + '/../logger');
const lib = require(__dirname + '/../lib');
const metrics = require(__dirname + '/../metrics');

/**
 * Base class for the queue clients, implements queue protocol in the same class,
 * not supported methods just do nothing without raising any errors
 * @param {string} name - client unique name
 * @param {string} queueName - queue instance name, set as queueName property
 * @param {object} [options]
 * @param {string} [options.url] - queue url with parameters
 * @memberOf module:queue
 */

class QueueClient extends EventEmitter {
    _polling = new Set()
    name = "client"
    options = lib.objCreate()

    constructor(name, queueName, options) {
        super();
        this.name = name;
        this.queueName = lib.toString(queueName);
        this.url = lib.isString(options?.url);
        this.setMaxListeners(0);
        this.metrics = new metrics.Timer();
        this.applyOptions(options);

        this.on("ready", () => {
            this.ready = true;
            process.emit("queue:ready", this);
        });
        this.on("pause", () => { this.paused = true });
        this.on("unpause", () => { this.paused = false });

        logger.debug("client:", this.name, this.url, this.options);
    }

    // Close current connection, ports.... not valid after this call
    close() {
        this.ready = false;
        this.url = "";
        this.options = lib.objCreate();
        this.metrics.end();
        this.removeAllListeners();
        this._polling.clear();
    }

    // Prepare options to be used safely, parse the reserved params from the url
    applyOptions(options) {
        for (const p in options) {
            if (p[0] === "_" || p === "url") continue;
            this.options[p] = options[p];
        }
        if (this.url) {
            const h = URL.parse(this.url);
            if (!h) {
                logger.warn("applyOptions:", this.name, "invalid url:", this.queueName, options);
                return;
            }
            this.port = h.port || 0;
            this.protocol = h.protocol;
            this.hostname = h.hostname || "";
            this.pathname = h.pathname || "";
            for (const key of Array.from(h.searchParams.keys())) {
                if (!key.startsWith("bk-")) continue;
                const val = h.searchParams.get(key);
                this.options[key.substr(3)] = lib.isNumeric(val) ? lib.toNumber(val) : val;
                h.searchParams.delete(key);
            }
            this.url = h.toString();
        }

        this.options.queueCount = lib.toNumber(this.options.queueCount, { min: 1 });
        this.options.pollInterval = lib.toNumber(this.options.pollInterval, { dflt: 1000, min: 0 });
        this.options.visibilityTimeout = lib.toNumber(this.options.visibilityTimeout, { min: 0, dflt: 30000 });
        this.options.maxVisibilityTimeout = lib.toNumber(this.options.maxVisibilityTimeout, { dflt: 3600000*12, min: 60000 });
    }

    // Handle reserved options
    applyReservedOptions(options) {
        for (const p of ["paused"]) {
            if (options[p] !== undefined) this[p] = options[p];
        }
    }

    /**
     * Return the full subject for the given queue to be used for submitting messages, as `queueName.subject`
     * or `queueName` if no subject is defined.
     */
    subject(options) {
        var name = typeof options === "string" ? options : options?.queueName;
        if (typeof name === "string") {
            // Strip off group
            const h = name.indexOf("#");
            if (h > -1) name = name.substr(0, h);
        }
        return name || this.queueName;
    }

    /**
     * Return the group name for the given queue, extract from `queueName#` or use `options.groupName`,
     * empty string if no group is defined.
     */
    group(options) {
        var name = typeof options === "string" ? options : options?.queueName;
        if (typeof name === "string") {
            const h = name.indexOf("#");
            if (h > -1) return name.substr(h + 1);
        }
        return options?.groupName || "";
    }

    /**
     * Return full subscription name as `queueName@subject#group` to be used by message listener
     */
    subscription(options) {
        return `${this.subject(options)}#${this.group(options)}`;
    }

    // Returns the cache statistics to the callback as the forst argument, the object tructure is specific to each implementstion
    stats(_options, callback) {
        lib.tryCall(callback);
    }

    // EVENT MANAGEMENT

    // Subscribe to receive notifications for the given subject
    subscribe(subject, _options, callback) {
        this.addListener(subject, callback);
    }

    // Stop receiving notifications on the given subject
    unsubscribe(subject, _options, callback) {
        if (typeof callback === "function") {
            this.removeListener(subject, callback);
        } else {
            this.removeAllListeners(subject);
        }
    }

    // Publish an event
    publish(_subject, _msg, _options, callback) {
        lib.tryCall(callback);
    }

    // JOB MANAGEMENT

    /**
     * Listen for incoming messages
     */
    listen(options, callback) {
        var sub = this.subscription(options);
        this.applyReservedOptions(options);
        this.addListener(sub, callback);
        if (!this._polling.has(sub)) {
            this._polling.add(sub);
            this.schedule(options);
        }
    }

    /**
     * Stop listening for messages
     */
    unlisten(options, callback) {
        var sub = this.subscription(options);
        if (typeof callback === "function") {
            this.removeListener(sub, callback);
        } else {
            this.removeAllListeners(sub);
        }
        if (this._polling.has(sub) && !this.listenerCount(sub)) {
            this._polling.delete(sub);
        }
    }

    /**
     * Submit a job to a queue
     */
    submit(_msg, _options, callback) {
        lib.call(callback);
    }

    /**
     * Purge all messages from the queue
     */
    purge(_options, callback) {
        lib.tryCall(callback);
    }

    // INTERNAL QUEUE MANAGENENT

    /**
     * This method must take care how to retrieve messages during a single poll cycle, this is called by the `schedule` method
     * automatically in the listen. The typical implementation when using default SQS like logic is just to use {@link this._poll_run}
     * @example
     * poll(options) {
     *     this._poll_run(options);
     * }
     */
    poll(_options) {}

    /**
     * Schedule next poller iteration after `pollInterval` timeout, check configured `maxPollRate`, make sure it polls no more than
     * configured number of times per second. If not ready then keep polling until the ready signal is sent.
     *
     * Two events can be used for back pressure support: `pause` and `unpause` to stop/restart queue processing
     */
    schedule(options) {
        var sub = this.subscription(options);
        if (!this.url || !this._polling.has(sub)) {
            logger.debug("schedule:", this.name, "stopped", this.url, sub);
            return;
        }
        let timeout = this.options.pollInterval;

        if (!this.ready || this.paused) {
            return setTimeout(this.schedule.bind(this, options), timeout);
        }

        if (this.options.maxPollRate > 0) {
            if (!this._tokenBucket?.equal(this.options.maxPollRate)) {
                this._tokenBucket = new metrics.TokenBucket(this.options.maxPollRate);
            }
            if (!this._tokenBucket.consume(1)) {
                timeout = Math.max(timeout || 0, this._tokenBucket.delay(1));
            }
        }
        logger.debug("schedule:", this.queueName, this.name, timeout);
        setTimeout(this.poll.bind(this, options), timeout);
    }

    // POLLING MANAGAEMENT

    /**
     * Return a list of items from the queue
     * @returns {object[]} - { id, data }
     */
    _poll_get(_options, _callback) {}

    /**
     * Update visibilityTimeout for the item in ms
     */
    _poll_update(_options, _item, _visibilityTimeout, _callback) {}


    /**
     * Delete an item from the queue by id
     */
    _poll_del(_options, _item, _callback) {}

    /**
     * Perform a single run, pull messages, process all and schedule next run
     */
    _poll_run(options) {
        logger.dev("poll_run:", this.name, this.url, this.ready);

        if (!this.ready) return this.schedule(options);

        this._poll_get(options, (err, items) => {
            if (err || !this.url) logger.error("poll_run:", this.name, this.url || "closed", lib.traceError(err), items);

            if (err || !items?.length) {
                return this.schedule(options);
            }

            lib.forEvery(items, (item, next) => {
                this._poll_run_item(options, item, next);
            }, () => {
                this.schedule(options);
            });
        });
    }

    /**
     * Error safe emit, catch and report errors
     */
    _poll_emit(subject, msg, callback) {
        try {
            return this.emit(subject, msg, callback);
        } catch (e) {
            logger.error("_poll_emit:", this.name, subject, e, msg);
            callback(e);
        }
    }

    /**
     * Run a single item
     *
     */

    _poll_run_item(options, item, callback) {

        let timer, done, msg;

        const sub = this.subscription(options);

        // base64 can be used for complex JSON
        if (lib.isString(item.data)) {
            if (item.data[0] !== "{") {
                item.data = Buffer.from(item.data, "base64").toString();
            }
            msg = lib.jsonParse(item.data, { data_type: "obj", logger: "error", id: item.id, sub });
        } else {
            msg = lib.isObject(item.data);
        }

        logger.debug("_poll_run_item:", this.name, sub, "MSG:", msg, "ITEM:", item);
        if (!msg) {
            return this._poll_del(options, item, callback)
        }

        // Check message timestamps if not ready yet then keep it hidden
        if (msg.endTime > 0 && msg.endTime < Date.now()) {
            logger.info("_poll_run_item:", this.name, sub, "expired:", item);
            return this._poll_del(options, item, callback)
        }

        if (msg.startTime > 0 && msg.startTime - Date.now() > this.options.pollInterval) {
            let timeout = msg.startTime - Date.now();
            if (timeout > this.options.maxVisibilityTimeout) timeout = this.options.maxVisibilityTimeout;
            logger.info("_poll_run_item:", this.name, sub, timeout, "scheduled:", item);
            return this._poll_update(options, item, timeout, callback)
        }

        // Delete immediately or after delay, this is a one-off message not to be handled or repeated
        if (msg.noWait) {
            if (msg.noWait > 1) {
                setTimeout(() => {
                    if (done || !this.url || !this.ready) return;
                    this._poll_del(options, item)
                }, msg.noWait);
            } else {
                this._poll_del(options, item);
            }
        }

        // Update visibility now and while the job is running
        if (!msg.noVisibilityTimeout) {
            const visibilityTimeout = msg.visibilityTimeout > 0 ? msg.visibilityTimeout : this.options.visibilityTimeout;

            if (visibilityTimeout > 0) {
                timer = setInterval(() => {
                    if (done || !this.url || !this.ready) {
                        return clearInterval(timer);
                    }
                    this._poll_update(options, item, visibilityTimeout, (err) => {
                        logger.debug("_poll_run_item:", this.name, sub, "keepalive:", item);
                        if (err) clearInterval(timer);
                    });
                }, visibilityTimeout * 0.8);
            }
        }

        // Not processed events will be back in the queue after visibility timeout automatically
        if (!this._poll_emit(sub, msg, (err) => {
            if (done) return;
            done = 1;
            clearInterval(timer);

            logger.debug("_poll_run_item:", this.name, sub, err, item);

            if (msg.noWait || !this.url || !this.ready) {
                return callback();
            }

            // Retain the message only in case of known fatal errors, otherwise delete it after processing, any other error
            // is considered as undeliverable due to corruption or invalid message format...
            if (!msg.noRetryVisibilityTimeout && err?.status >= 500) {
                const timeout = lib.toNumber(msg.retryVisibilityTimeout?.[err?.status]);
                if (err && timeout > 0) {
                    return this._poll_update(options, item, timeout, callback);
                }
                // Return without deleting to allow visibility timeout expire and retry
                return callback();
            }

            this._poll_del(options, item, callback);
        })) {
            logger.debug("_poll_run_item:", this.name, sub, "skipped:", item);
            done = 1;
            clearInterval(timer);
            callback();
        }
    }

}

module.exports = QueueClient;
