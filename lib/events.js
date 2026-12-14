/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2021
 */
'use strict';

const logger = require(__dirname + '/logger');
const app = require(__dirname + '/app');
const lib = require(__dirname + '/lib');
const queue = require(__dirname + '/queue');

/**
 * @module events
 */

const events =


/**
 * Event queue processor
 *
 * This module implement simple event publishing and processing logic, useful for logging events for post-processing
 * by backendjs workers or by other systems when using shared queues.
 *
 * All events will have the same structure:
 * ```js
 * {
 *    subject: "string",        // event subject
 *    data: "string|object",    // event payload: an object or a string
 *    id: "string",             // unique event id, auto-generated: lib.uuid()
 *    time: bigint,             // auto-generated: lib.clock()
 *    origin: "string",         // auto-generated: app.origin()
 *    sent: "string",           // sent queue name as queueName[@subject][#groupName]
 *    received: "string",       // revceived queue name as queueName[@subject][#groupName]
 *    seq: "int",               // sequence per queue: 1...N
 * }
 * ```
 *
 * Features support:
 * - publishing and processing: SQS, NATS
 * - publishing only: EventBridge, SNS, JSON
 *
 * If any of `events-worker-queue-XXX` parameters are defined then workers subscribe to configured event queues and listen for events.
 *
 *  Drivers like NATS support multiple consumers in the same queue using subject/group syntax:
 *
 * - `queueName.subject`
 * - `queueName#groupName`
 * - `queueName.subject#groupName`
 *
 * The `options.groupName` property can be used as a group as well when passsed to listen.
 *
 * Multiple event queues can be defined and processed at the same time.
 *
 * An event processing function takes 2 arguments, an event and callback to call on finish: `process(event: object, callback: function)`
 *
 * @example <caption>Create a stream</caption>
 *
 * nats stream add --subjects 'events,events@*' --defaults events
 *
 * @example <caption>Configured below in bkjs.conf: NATS server for events, routing by prefixes COMPANY-EVENT:
 * or USER-EVENT: and event processor(s) for corresponding events</caption>
 *
 * # Define a queue using NATS named events
 * queue-events = nats://
 *
 * # All events matching ^EVENT.USER will go to the events@user subscription:
 * events-routing = events@user:^EVENT.USER
 *
 * # Define procesors by event queue/subscription
 * events-worker-queue = events@user: mymod.syncUserEvents
 * events-worker-queue = events@user#log: mymod.logUserEvents
 *
 * events-routing = events@company:^EVENT.COMPANY
 * events-worker-queue = events@company: mymod.syncCompanyEvents | othermod.aggCompanyEvents
 *
 * @example <caption>
 * The module below logs all user events in the queue and defines an event processor function to sync such events with external service:
 *  - /user/... endpoints for managing users
 *  - mymod.syncUserEvents is an event processor function which is run by a worker process, it can run on a different host
 * </caption>
 *
 * const { app, api, lib, events } = require("backendjs");
 *
 * module.exports = {
 *     name: "mymod",
 *
 *     configureMiddleware(options, callback)
 *     {
 *         api.app.post("/user/:op", this.handleUsers);
 *
 *         callback();
 *     }
 *
 *     handleUsers(context) {
 *
 *        ... endpoint processing logic, assume context.user contains currently logged in user ...
 *
 *         const event = {
 *             type: context.params[0],
 *             id: context.user.id,
 *             name: context.user.name,
 *             access_time: Date.now()
 *         }
 *         events.putEvent("EVENT.USER." + context.params[0].toUpperCase(), event);
 *     }
 *
 *     syncUserEvents(event, callback)
 *     {
 *        ...
 *     }
 *
 *     logUserEvents(event, callback)
 *     {
 *         ...
 *     }
 * }
 *
 * app.start({ server: true });
 *
 * @example <caption>Start the server</caption>
 *
 * node mymod.js -jobs-workers 1
 *
 */

module.exports = {
    name: "events",

    /**
     * @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "worker-queue", obj: "worker-queue", type: "map", merge: 1, map_type: "list", onupdate() { if (lib.isWorker && this.initialized) this.subscribeWorker()}, descr: "Queues to subscribe for workers, same queues can be used at the same time with different functions and channels and consumers, event queue format is `queue.subject#group`", example: "events-worker-queue = ticket:ticket.processEvents, ticket.inbox#staff: ticket.processInboxEvents, ticket#staff: ticket.processStaffEvents" },
        { name: "worker-options-(.+)", obj: "workerOptions", make: "$1", type: "map", descr: "Custom parameters by queue name, passed to `queue.listen` on worker start, useful with channels", example: "-events-worker-options-ticket count:3,raw:1" },
        { name: "worker-delay", type: "int", descr: "Delay in milliseconds for a worker before it will start accepting jobs, for cases when other dependencies may take some time to start" },
        { name: "max-runtime", type: "int", min: 0, multiplier: 1000, descr: "Max number of seconds an event processing can run before being killed" },
        { name: "routing", obj: "routing", type: "map", merge: 1, map_type: "regexp", descr: "Routing map by event subject or type", example: "-events-routing redis:local.+, nats:.+, sqs:billing.+" },
        { name: "routing-options-(.+)", obj: "routingOptions", make: "$1", type: "map", merge: 1, descr: "Routing options by queue name, used by `putEvent` to merge with passed queue options", example: "-events-routing-options-nats groupName:group" },
        { name: "exit-timeout", type: "int", min: 500, descr: "Max number of milliseconds to wait for the graceful shutdown sequence to finish, after this timeout the process just exits" },
    ],

    subscribed: new Set(),
    running: new Set(),
    runTime: 0,
    maxRuntime: 60000,
    checkRuntime: 0,
    exitTimeout: 50,
    workerDelay: 50,
    workerQueue: lib.objCreate(),
    workerOptions: lib.objCreate(),
    routing: lib.objCreate(),
    routingOptions: lib.objCreate(),
};

let _configured;

events.configureWorker = function(options, callback)
{
    if (_configured) return lib.tryCall(callback);
    _configured = true;

    events._checkTimer = setInterval(events.checkTimes.bind(events), 30000);

    setTimeout(() => {

        events.subscribeWorker();

    }, events.workerDelay);

    lib.tryCall(callback);
}

events.shutdownProcess = function(_options, callback)
{
    logger.debug("shutdownProcess:", events.name);
    clearInterval(events._checkTimer);
    events._checkTimer = undefined;
    _configured = false;

    lib.tryCall(callback);
}

// Perform graceful worker shutdown, to be used for workers restart
events.shutdownWorker = function(options, callback)
{
    _configured = false;

    logger.log("shutdownWorker:", events.name, "queue:", events.subscribed, "max-runtime:", events.maxRuntime, 'exit-timeout:', events.exitTimeout, options);

    // Stop accepting messages from the queues
    for (const q in events.workerQueue) queue.unlisten({ queueName: q });

    setTimeout(callback, options?.exitTimeout || events.exitTimeout).unref();
}

/**
 * Check how long we run a job and force kill if exceeded, check if total life time is exceeded.
 *
 * If exit is required the `shundownWorker` methods will receive options with `shutdownReason` property
 * set and the name-sake property will contained the value exceeded.
 */
events.checkTimes = function()
{
    if (!this.running.size || !events.maxRuntime > 0) return;

    const now = Date.now(), bad = [];
    for (const e of this.running) if (now - e.time > events.maxRuntime) bad.push(e);

    // Stuck jobs can run much longer if we are still processing other small jobs
    if (bad.length) {
        if (this.running.size === bad.length) {
            logger.warn('checkLifetime:', 'events: exceeded max run time', events.maxRuntime, bad);
            return app.exit({ shutdownReason: "maxRuntime", maxRuntime: events.maxRuntime });
        } else

        if (now - this.checkRuntime > events.maxRuntime) {
            logger.warn('checkLifetime:', 'events: exceeded max run time but other jobs still running', events.maxRuntime, bad);
        }
        this.checkRuntime = Date.now();
    }
}

events.subscribeWorker = function()
{
    for (const name in events.workerQueue) {
        if (/^[!-]/.test(name)) {
            events.unsubscribe(name.substr(1));
            continue;
        }
        events.subscribe(name, events.workerQueue[name]);
    }
    logger.log("subscribeWorker:", events.name, "queue:", events.subscribed, "maxRuntime:", events.maxRuntime);
}

/**
 * Subscribe handlers to the given queue subscription.
 * Prevent subscription more than once to the same queue in case of invalid or nonexistent queues
 * @param {string} name - queue/subscription
 * @param {string|string[]|function|function[]} handlers - handlers to process events:
 * - strings in format `module.method` will be resolved
 * - functions just added to the list
 * @param {object|function} [context] - custom context to run inside the event handler, if not provided the event handler is run in the
 * method's module context
 * @returns {undefined|string} a subscription if subscribed or undefined
 * @memberof module:events
 * @method subscribe
 *
 */
events.subscribe = function(name, handlers, context)
{
    const q = queue.getQueue(name);
    const sub = q.subscription(name);
    if (events.subscribed.has(sub)) return;

    context = lib.isObject(context, lib.isFunc(context));

    const procs = [];
    for (const handler of lib.isArray(handlers, [handlers])) {
        if (typeof handler === "function") {
            procs.push(context ? handler.bind(context) : handler);
        } else {
            const [mod, method] = app.getMethodContext(handler);
            if (!mod || app.isInternalModule(mod)) {
                logger.error("subscribe:", events.name, q.name, name, "invalid event proc:", handler);
                continue;
            }
            procs.push(mod[method].bind(context || mod));
        }
    }
    if (!procs.length) return;

    const qopts = Object.assign({ queueName: name }, handlers);
    queue.listen(qopts, events.processEvent.bind(events, sub, procs));
    events.subscribed.add(sub);
    logger.info("subscribe:", events.name, q.name, sub, handlers);
    return sub;
}

/**
 * Unsubscribe a queue/subscription.
 * @param {string} name - queue/subscription
 * @returns {undefined|string} a subscription if unsubscribed or undefined
 * @memberof module:events
 * @method unsubscribe
 */
events.unsubscribe = function(name)
{
    const q = queue.getClient(name);
    const sub = q.subscription(name);
    if (!events.subscribed.delete(sub)) return;
    queue.unlisten({ queueName: name });
    logger.info("unsubscribe:", events.name, q.name, sub);
    return sub;
}

/**
 * Process a single event
 * @param {string} subscription
 * @param {function[]} procs
 * @param {object} event
 * @param {function} [callback]
 * @returns {undefined}
 * @memberof module:events
 * @method processEvent
 *
 */
events.processEvent = function(subscription, procs, event, callback)
{
    const task = { time: Date.now(), subscription, event, procs };
    logger.debug("processEvent:", events.name, task);

    events.running.add(task);
    events.runTime = Date.now();

    event.received = subscription;

    lib.forEvery(procs, (proc, next) => {
        try {
            proc(event, (err) => {
                if (err) logger.error("processEvent:", events.name, err, task);
                events.runTime = Date.now();
                next();
            });
        } catch (err) {
            logger.error("processEvent:", events.name, err, task);
            events.runTime = Date.now();
            next();
        }
    }, () => {
        events.running.delete(task);
        events.runTime = Date.now();
        if (typeof callback === "function") callback();
    });
}

/**
 * Place an event into a queue by subject and type
 * @param {string} subject - event subject, topic, ID, ...
 * @param {string|object|Array} data - payload to be placed as the `data` property
 * @param {object} [options] - queue specific properties
 * @param {function} [callback] - (err, data) - where data is a list of objects with event, error status and
 * options sent to each queue: { err, event, options }, it is empty if nothing was sent.
 * @memberof module:events
 * @method putEvent
 * @example
 * events.putEvent("USER-LOGIN", { id: ..., name: ... })
 *
 * events.putEvent("ORDER-SHIPPED", { id: ... })
 *
 * events.putEvent("social.post.like", { id: ..., liked: ... }, (err, data) => {
 *     if (!err) {
 *         console.log("Sent:", data?.filter(x => !x.err))
 *         console.log("Errors:", data?.filter(x => x.err))
 *     }
 * })
 */
events.putEvent = function(subject, data, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (!lib.isString(subject)) {
        return lib.tryCall(callback, { status: 400, message: "missing subject" });
    }

    data = lib.isString(data) || lib.isArray(data) || lib.isObject(data);
    if (!data) {
        return lib.tryCall(callback, { status: 400, message: "missing data" });
    }

    const queues = [], result = [];
    let msg, seq = 1;

    for (const queueName in events.routing) {
        if (!events.routing[queueName].test(subject)) continue;
        if (!msg) {
            msg = Object.assign({}, {
                subject,
                data,
                id: lib.uuid(),
                time: lib.clock(),
                origin: app.origin(),
            });
        }
        queues.push(Object.assign({}, events.routingOptions[queueName], options, { queueName }));
    }

    lib.forEvery(queues, (opts, next) => {
        const event = Object.assign({}, msg, { sent: opts.queueName, seq: seq++ });
        queue.submit(event, opts, (err) => {
            logger.logger(err ? "error" : "debug", "putEvent:", err, "MSG:", msg, "OPTS:", opts);
            result.push({ event, options: opts, err });
            next();
        });
    }, (err) => {
        lib.tryCall(callback, err, result);
    }, true);
}

/**
 * Async version of {@link module:events.putEvent}
 * @param {string} subject - event subject, topic, ID, ...
 * @param {object|string} data - payload to be placed as the `data` property
 * @param {object} [options] - queue specific properties
 * @Returns {object} - { err, data }
 * @memberof module:events
 * @method aputEvent
 * @example
 * const { err, data } = await events.aputEvent("USER-LOGIN", { id: ..., name: ... })
 * console.log("Sent to:", data.map(x => x.event))
 * @async
 */
events.aputEvent = function(subject, data, options)
{
    return new Promise((resolve, _reject) => {
        events.putEvent(subject, data, options, (err, data) => {
            resolve({ err, data });
        });
    })
}

