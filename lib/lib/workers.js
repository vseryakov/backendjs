/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const cluster = require("node:cluster");
const { Worker, isMainThread, parentPort, threadId } = require("node:worker_threads");

let _cb = 1;
const _lru = new lib.LRUCache();

/**
 * Is the process a primary, convenient property from cluster
 * @var {boolean} isPrimary
 * @memberof module:lib
 */
lib.isPrimary = cluster.isPrimary;

/**
 * Is the process a worker but not a thread
 * @var {boolean} isWorker
 * @memberof module:lib
 */
lib.isWorker = cluster.isWorker;

/**
 * Is the process a main thread, convenient property from worker treads
 * @var {boolean} isMainThread
 * @memberof module:lib
 */
lib.isMainThread = isMainThread;

/**
 * Is the process a worker thread but not a cluster worker
 * @var {boolean} isWorkerThread
 * @memberof module:lib
 */

lib.isWorkerThread = !isMainThread && !lib.isWorker;

/**
 * Is the process a worker process or thread
 * @var {boolean} isWorkerOrThread
 * @memberof module:lib
 */

lib.isWorkerOrThread = lib.isWorkerThread || lib.isWorker;

/**
 * Worker process id
 * @var {string} workerId
 * @memberof module:lib
 */

lib.workerId = cluster.worker?.id || String(threadId || '');


/**
  * Send a message to the server process from a worker process or thread,
  * callback is used for commands that return value back
  *
  * If called inside the primary process or main thread emit the __op as process signal,
  * callback will be called if provided immediately
  *
  * @param {object|string} msg - if a string this is the op, i.e. it will be converted into { __op: msg }
  * @param {string} [msg.__op] - message operation
  * @param {function} [callback] - call with result from the server
  * @example
  * lib.notifyServer("worker:ping")
  * lib.notifyServer({ __op: "worker:ping" })
  * lib.notifyServer({ __op: "OP" }, lib.log)
  * @memberof module:worker
  * @method notifyServer
  */

lib.notifyServer = function(msg, callback)
{
    logger.dev("notifyServer:", "ipc", lib.workerId, msg);

    if (typeof msg === "string") msg = { __op: msg };

    if (!lib.isWorkerOrThread) {
        try {
            process.emit(msg.__op, msg);
        } catch (err) {
            logger.error('notifyServer:', "ipc", lib.workerId, err.stack, msg);
        }
        return lib.tryCall(callback, msg);
    }

    if (typeof callback === "function") {
        msg.__cb = _cb++;
        _lru.put(msg.__cb, callback);
    }

    try {
        if (lib.isWorker) {
            process.send(msg);
        } else {
            parentPort.postMessage(msg);
        }
    } catch (err) {
        logger.error('notifyServer:', "ipc", lib.workerId, err.stack, msg);
    }
}

/**
  * Send a message to a worker process or thread
  *
  * @param {Worker} worker - a cluster or thread worker
  * @param {object|string} msg - if a string this is the op, i.e. it will be converted into { __op: msg }
  * @param {string} [msg.__op] - message operation
  * @param {function} [callback] - call with the result from a worker
  * @return {boolean} true if message sent or false on error
  * @example
  * lib.notifyWorker(worker, "worker:restart")
  * lib.notifyWorker(worker, { __op: "worker:restart" })
  * lib.notifyWorker(worker, { __op: "OP" }, lib.log)
  * @memberof module:worker
  * @method notifyWorker
  */
lib.notifyWorker = function(worker, msg, callback)
{
    if (!(worker instanceof cluster.Worker || worker instanceof Worker)) {
        logger.error("notifyWorker:", "invalid worker", worker, msg);
        return false;
    }

    if (typeof msg === "string") msg = { __op: msg };

    if (typeof callback === "function") {
        msg.__cb = _cb++;
        _lru.put(msg.__cb, callback);
    }

    logger.dev("notifyWorker:", "ipc", worker.worker_type, worker.id, worker.process?.pid, msg);

    try {
        if (worker instanceof Worker) {
            worker.postMessage(msg);
        } else {
            worker.send(msg);
        }
        return true;
    } catch (err) {
        logger.error('notifyWorker:', "ipc", worker.id, worker?.process?.pid, msg, err.stack);
        return false;
    }
}

/**
 * Send a message to all or matched only workers processes
 * @param {string|number|object} filter - see {@link module:lib.getWorkers}
 * @example
 * lib.notifyWorkers("worker:restart", { worker_type: null });
 * @memberof module:lib
 * @method notifyWorkers
 */
lib.notifyWorkers = function(msg, filter)
{
    logger.dev("notifyWorkers:", "ipc", msg, filter);

    for (const worker of this.getWorkers(filter)) {
        try {
            worker.send(msg);
        } catch (err) {
            logger.error("notifyWorkers:", "ipc", worker?.id, worker?.process?.pid, msg, filter, err.stack);
        }
    }
}

/**
 * Return a worker by id or list of workers, useful only in primary process only, always returns an object.
 * @param {string|number} [filter] a string or number then it is used as worker id, returns a worker or empty string.
 * @param {object} [filter] every worker is checked against all its properties:
 *   - if null a property must be empty: null, "", undefined
 *   - if undefined then a property must not be empty
 *   - otherwise it must match by value
 * @return {object[]} list of worker Prociess objects
 * @memberof module:lib
 * @method getWorkers
 */
lib.getWorkers = function(filter)
{
    var workers = cluster.workers || "";
    if (!filter) return Object.values(workers);
    if (typeof filter === "string" || typeof filter === "number") {
        return workers[filter] || "";
    }
    return Object.values(workers).filter((w) => {
        for (const p in filter) {
            if (filter[p] === null && w[p]) return 0;
            if (filter[p] === undefined && !w[p]) return 0;
            if (filter[p] && filter[p] !== w[p]) return 0;
        }
        return 1;
    });
}

/**
  * Kill a process or thread worker with a signal
  * @param {Worker} worker
  * @param {string|number} [signal=SIGTERM]
  * @return {undefined|boolean} true if process exists or killed
  */
lib.killWorker = function(worker, signal)
{
    logger.dev("killWorker:", "ipc", worker?.worker_type, worker?.id, worker?.process?.pid, signal);

    try {
        if (worker instanceof Worker) {
            return worker.terminate();
        }
        if (worker?.process?.pid) {
            return process.kill(worker.process.pid, signal === 0 ? signal : signal || "SIGTERM");
        }
    } catch (err) {
        logger.error("killWorker:", worker?.worker_type, worker?.id, worker?.process?.pid, err.stack);
    }
}

/**
 * Kill all workers
 * @param {string|number|object} filter - see {@link module:lib.getWorkers}
 * @param {number|string} [signal]
 * @memberof module:lib
 * @method killWorkers
 */
lib.killWorkers = function(filter, signal)
{
    for (const worker of this.getWorkers(filter)) {
        lib.killWorker(worker, signal);
    }
}

/**
 * Worker processes/threads pool, spawn number of workers that perform actual work
 *
 * @param {object} options - defines the following properties
 * @param {boolean} [options.threads] - true to create a worker threads pool, otherwise create a worker processes pool
 * @param {string} [options.name] - pool name, must be unique for each pool, workers will set this as worker_type property
 * @param {int} [options.count] - number of workers to run and keep running
 * @param {int} [options.replPort] - starting REPL port
 * @param {int} [options.pingInterval] - how often to ping workers, ms,
 * @param {int} [options.deadInterval] - warn after this time about no pings, ms, must be given to enable pings
 * @param {int} [options.killInterval] - kill dead worker after this time of no pings, ms
 * @param {object} [options.env] - environment variables to add
 *
 * @class WorkerPool
 */

lib.WorkerPool = class WorkerPool {

    static #poolId = 1
    #workerId = 1
    #pingTimer
    #onRestart = () => this.startRestart()
    restarting
    workers = []

    constructor(options) {
        this.threads = lib.toBool(options?.threads);
        this.name = options?.name || `${this.threads ? "threads" : "workers"}${WorkerPool.#poolId++}`;
        this.count = lib.toNumber(options?.count, { min: 0 });
        this.env = lib.isObject(options?.env);
        this.replPort = lib.toNumber(options?.replPort, { min: 0 });
        this.pingInterval = lib.toNumber(options?.pingInterval, { min: 0 });
        this.deadInterval = lib.toNumber(options?.deadInterval, { min: 0 });
        this.killInterval = lib.toNumber(options?.killInterval, { min: 0 });
    }

    start() {
        if (this.ready) return;
        this.ready = true;
        process.on('SIGUSR2', this.#onRestart);

        if (this.pingInterval > 0 && this.deadInterval > this.pingInterval) {
            this.#pingTimer = setInterval(this.#pings.bind(this), this.pingInterval).unref();
        }

        for (let i = 0; i < this.count; i++) {
            this.fork();
        }

        this.logger("info", "start:");
        return true;
    }

    stop() {
        this.logger("info", "stop:");
        this.ready = false;
        process.off('SIGUSR2', this.#onRestart);

        clearInterval(this.#pingTimer);
        this.#pingTimer = this.restarting = undefined;
        for (const worker of this.workers) this.kill(worker);
        this.workers = [];
    }

    fork() {
        let worker;
        const env = lib.objCreate({}, this.env, { "BKJS_WORKER_TYPE": this.name });
        if (this.threads) {
            worker = new Worker(require.main.filename, {
                name: this.name,
                argv: process.argv.slice(2),
                env: Object.assign({}, process.env, env),
            });
            worker.id ??= this.#workerId++;
        } else {
            worker = cluster.fork(env);
        }
        worker.worker_type = this.name;
        worker.ping_time = worker.start_time = Date.now();
        worker.on("error", err => { this.logger("error", "error:", worker.id, worker.process?.pid, err) });
        worker.on('message', this.onMessage.bind(this, worker));
        worker.on("exit", this.onExit.bind(this, worker));
        worker.on('online', this.onOnline.bind(this, worker));
        this.workers.push(worker);
        return worker;
    }

    logger(level, name, ...args)
    {
        logger.logger(level, name, "workers", this.name, "count:", this.count, ...args);
    }

    onExit(worker, code, signal) {
        if (!this.ready || !this.workers.includes(worker)) return;
        process.emit("worker:exit", worker, code, signal);

        this.workers = this.workers.filter(x => x !== worker);

        this.logger('log', 'restart:', 'terminated:', worker.id, worker.process?.pid, "code:", code, "signal:", signal, "workers:", this.workers.length);

        lib.respawn.check(() => {
            if (!this.ready || this.workers.length >= this.count) return;
            this.fork();
        });
    }

    onOnline(worker) {
        if (!this.ready || !this.workers.includes(worker)) return;
        process.emit("worker:online", worker);
        if (this.#checkRestart()) return;
        this.#checkRepl(worker);
    }

    // Handle messages from workers inside the server process
    onMessage(worker, msg) {
        if (!this.ready || !msg) return;

        this.logger("debug", "onMessage:", worker.id, worker.process?.pid, msg);

        if (msg.__cb) {
            const cb = _lru.pop(msg.__cb);
            if (cb) {
                cb[0](msg);
            }
        }

        switch (msg.__op) {
        case "worker:ping":
            worker.ping_time = Date.now();
            break;
        }

        try {
            process.emit(msg.__op, msg, worker);
        } catch (err) {
            this.logger("error", 'onMessage:', worker.id, worker.process?.pid, msg, err.stack);
        }
    }

    /**
     * Start gracefull restart of all workers, wait till a new worker starts
     * and then send a signal to another in the list.
     * This way we keep active processes responding to the requests while restarting
     */
    startRestart() {
        if (!this.ready || this.restarting?.length) return;
        this.restarting = this.workers.slice(0);
        this.logger("info", "startRestart:", this.restarting.map(x => x.id));
        this.#checkRestart();
    }

    /**
     * Send a message to a worker
     * @param {Worker} worker
     * @param {object} msg
     * @param {function} [callback] - call with result from worker
     */
    send(worker, msg, callback) {
        return lib.notifyWorker(worker, msg, callback);
    }

    /**
     * Broadcast a message to all threads
     * @param {object} msg
     */
    broadcast(msg) {
        for (const worker of this.workers) {
            this.send(worker, msg);
        }
    }

    /**
     * Kill a worker with a signal
     * @param {Worker} worker - if a worker is Worker process it uses process.kill
     * @param {string} [signal=SIGTERM]
     */
    kill(worker, signal) {
        lib.killWorker(worker, signal);
    }

    // Return true if we are still restarting
    #checkRestart() {
        while (this.ready && this.restarting?.length > 0) {
            const worker = this.restarting.pop();
            if (!this.workers.includes(worker)) continue;
            if (!this.send(worker, { __op: "worker:restart" })) this.kill(worker);
            return true;
        }
    }

    #checkRepl(worker) {
        if (!worker || !this.replPort) return;
        const ports = this.workers.map(x => x.repl_port);
        let port = this.replPort;
        while (ports.includes(port)) port++;
        worker.repl_port = port;
        this.send(worker, { __op: "repl:init", port });
        this.logger("debug", "#checkRepl:", worker.id, "repl:", port);
    }

    // Check for dead workers if pings are enabled
    #pings() {
        if (!this.ready) return;
        const now = Date.now();

        for (const worker of this.workers) {

            if (now - worker.ping_time > this.deadInterval) {

                if (!worker.dead_time || now - worker.dead_time > this.deadInterval) {
                    worker.dead_time = now;
                    this.logger("error", "#pings:", "dead worker detected",
                                worker.id, worker.process?.pid,
                                "interval:", this.deadInterval,
                                "asked:", lib.toDuration(worker.ask_time, { age: true }),
                                "ping:", lib.toDuration(worker.ping_time, { age: true }),
                                "started:", lib.toDuration(worker.start_time, { age: true }));
                }

                if (this.killInterval > 0 && now - worker.ping_time > this.killInterval) {
                    if (worker.kill_time) {
                        this.kill(worker, "SIGKILL");
                    } else {
                        worker.kill_time = now;
                        this.send(worker, { __op: "app:exit" });
                    }
                    continue;
                }
            }

            this.send(worker, { __op: "worker:ping" });
            worker.ask_time = now;
        }
    }
}

/**
 * Handle messages from the server inside a worker process or thread,
 * forward all messages via process.emit
 * @internal
 */
function onMessage(msg)
{
    if (!msg) return;

    logger.debug("onMessage:", "ipc", lib.workerId, msg);

    if (msg.__cb) {
        const cb = _lru.pop(msg.__cb);
        if (cb) {
            cb[0](msg);
        }
    }

    switch (msg.__op) {
    case "worker:ping":
        if (lib.isWorkerThread) {
            parentPort.postMessage(msg);
        } else {
            process.send(msg);
        }
        break;
    }

    try {
        process.emit(msg.__op, msg);
    } catch (err) {
        logger.error('onMessage:', err.stack, msg);
    }
}

process.setMaxListeners(0);

if (lib.isWorkerOrThread) {

    process.on("worker:restart", () => {
        process.emit("app:exit", { shutdownReason: "restart" });
    });

    if (lib.isWorker) {
        process.on("message", onMessage);
    } else {
        parentPort.on("message", onMessage);
    }
}

