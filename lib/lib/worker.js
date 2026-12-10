/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const cluster = require("node:cluster");


process.setMaxListeners(100);

if (cluster.isWorker) {

    process.on("worker:restart", () => {
        process.emit("app:exit", { shutdownReason: "restart" });
    });

    process.on("message", onMessage);

}

const _worker = {
    id: 0,
    lru: new lib.LRUCache(),
};

/**
 * Is the process a primary, convenient property from cluster
 * @var {boolean} isPrimary
 * @memberof module:lib
 */
lib.isPrimary = cluster.isPrimary;

/**
 * Is the process a worker, onvenient property
 * @var {boolean} isWorker
 * @memberof module:lib
 */
lib.isWorker = cluster.isWorker;

/**
 * Handle messages from the server inside a worker process, forward all messages via process.emit
 */
function onMessage(msg)
{
    if (!msg) return;

    logger.debug("onMessage:", "ipc", cluster.worker?.id, msg);

    const cb = _worker.lru.pop(msg.__id);
    if (cb) {
        cb[0](msg);
    }

    switch (msg.__op) {
    case "worker:ping":
        process.send(msg);
        break;
    }

    try {
        process.emit(msg.__op, msg);
    } catch (err) {
        logger.error('onMessage:', err.stack, msg);
    }
}

/**
  * Send a message to the server process, callback is used for commands that return value back
  *
  * Ignored if called inside the server
  * @param {object|string} msg - if a string this is the op, i.e. it will be converted into { __op: msg }
  * @param {string} [msg.__op] - message operation
  * @param {function} [callback] - call with result from the server
  * @return {boolean} true if message ent or false on error
  * @example
  * lib.notifyServer("worker:ping")
  * lib.notifyServer({ __op: "worker:ping" })
  * lib.notifyServer({ __op: "OP" }, lib.log)
  * @memberof module:worker
  * @method notifyServer
  */

lib.notifyServer = function(msg, callback)
{
    if (!cluster.isWorker) {
        const err = new Error("notifyServer only can run in a worker");
        logger.error("notifyServer:", "ipc", msg, err.stack);
        if (typeof callback === "function") callback(err);
        return false;
    }

    if (typeof msg === "string") msg = { __op: msg };

    if (typeof callback === "function") {
        msg.__id = _worker.id++;
        _worker.lru.put(msg.__id, callback);
    }

    logger.dev("notifyServer:", cluster.worker?.id, msg);

    try {
        return process.send(msg);
    } catch (err) {
        logger.error('notifyServer:', "ipc", cluster.worker?.id, cluster.worker?.process?.pid, err.stack, msg);
    }
}

/**
  * Send a message to a worker
  *
  * Ignored if called inside the server
  * @param {Worker} worker
  * @param {object|string} msg - if a string this is the op, i.e. it will be converted into { __op: msg }
  * @param {string} [msg.__op] - message operation
  * @param {function} [callback]
  * @return {boolean} true if message sent or false on error
  * @example
  * lib.notifyWorker(worker, "worker:restart")
  * lib.notifyWorker(worker, { __op: "worker:restart" })
  * lib.notifyWorker(worker, { __op: "OP" }, lib.log)
  * @memberof module:worker
  * @method send
  */
lib.notifyWorker = function(worker, msg)
{
    if (!worker?.id || !lib.isFunc(worker.send)) {
        logger.error("notifyWorker:", "invalid worker", worker, msg);
        return false;
    }

    if (typeof msg === "string") msg = { __op: msg };

    logger.dev("notifyWorker:", "ipc", worker.id, worker.process?.pid, msg);

    try {
        return worker.send(msg);
    } catch (err) {
        logger.error('notifyWorker:', "ipc", worker?.id, worker?.process?.pid, msg, err.stack);
    }
}

/**
 * Send a message to all or matched only workers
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
 * Kill all workers
 * @param {string|number|object} filter - see {@link module:lib.getWorkers}
 * @memberof module:lib
 * @method killWorkers
 */
lib.killWorkers = function(filter)
{
    for (const w of this.getWorkers(filter)) {
        try {
            process.kill(w.process.pid);
        } catch (err) {
            logger.warn("killWorkers:", filter, err.stack)
        }
    }
}

/**
 * Worker processes pool, spawn number of workers that perform actual work
 *
 * @param {object} options - defines the following properties
 * @param {string} [options.name] - pool name, must be unique for each pool, workers will set this as wroker_type property
 * @param {int} [options.count] - min number of processes to run
 * @param {int} [options.replPort] - starting REPL port
 * @param {int} [options.pingInterval] - how often to ping workers, ms
 * @param {int} [options.killInterval] - kill dead worker after this time of no pings, ms
 * @param {object} [options.env] - environment for cluster.fork
 *
 * @class WorkerPool
 */
lib.WorkerPool = class WorkerPool {

    #pingTimer
    restarting

    constructor(options) {
        this.name = options?.name || `workerPool_${_worker.id++}`;
        this.count = lib.toNumber(options?.count, { min: 0 });
        this.replPort = lib.toNumber(options?.replPort, { min: 0 });
        this.pingInterval = lib.toNumber(options?.pingInterval, { min: 0 });
        this.killInterval = lib.toNumber(options?.killInterval, { min: 0 });
        this.env = lib.objCreate({}, options?.env);

        cluster.on("exit", (worker, code, signal) => {
            process.emit("worker:exit", worker, code, signal);
            if (!this.ready || worker.worker_type !== this.name) return;

            const nworkers = lib.getWorkers({ worker_type: this.name }).length;
            this.logger('log', 'restart:', 'terminated:', worker.id, '/', worker.process?.pid, "code:", code, 'signal:', signal, "nworkers:", nworkers);

            if (nworkers < this.count) {
                lib.respawn.check(() => {
                    this.fork();
                });
            }
        });

        cluster.on('online', (worker) => {
            if (this.#checkRestart()) return;
            this.#checkRepl(worker);
            process.emit("worker:online", worker);
        });

        process.on('SIGUSR2', () => {
            this.startRestart();
        });

    }

    start() {
        if (this.ready) return;
        this.ready = true;

        if (this.pingInterval > 0) {
            this.#pingTimer = setInterval(this.#pings.bind(this), Math.max(5000, this.pingInterval/3)).unref();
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

        clearInterval(this.#pingTimer);
        this.#pingTimer = undefined;
        lib.killWorkers({ worker_type: this.name });
    }

    fork() {
        const env = Object.assign({ "BKJS_WORKER_TYPE": this.name }, this.env);
        const worker = cluster.fork(env);
        worker.worker_type = this.name;
        worker.ping_time = worker.start_time = Date.now();
        worker.on('message', (msg) => {
            this.#onMessage(worker, msg);
        });
        worker.on("error", (err) => {
            this.logger("error", "error:", worker.id, "/", worker.process.pid, err);
        });
        return worker;
    }

    logger(level, name, ...args)
    {
        logger.logger(level, name, "workers", this.name, "count:", this.count, ...args);
    }

    // Handle messages from workers inside the server process
    #onMessage(worker, msg) {
        if (!msg || !this.ready || worker.worker_type !== this.name) return;

        this.logger("debug", "#onMessage:", worker.id, worker.process.pid, msg);

        switch (msg.__op) {
        case "worker:ping":
            worker.ping_time = Date.now();
            break;
        }

        try {
            process.emit(msg.__op, msg, worker);
        } catch (err) {
            this.logger("error", '#onMessage:', worker.id, "/", worker.process.pid, err.stack, msg);
        }
    }

    /**
     * Start gracefull restart of all workers, wait till a new worker starts
     * and then send a signal to another in the list.
     * This way we keep active processes responding to the requests while restarting
     */
    startRestart() {
        if (this.restarting?.length) return;
        this.restarting = lib.getWorkers({ worker_type: this.name });
        this.logger("info", "startRestart:", this.restarting.map(x => x.process.pid));
        this.#checkRestart();
    }

    /**
     * Send a message to a worker
     * @param {Worker} worker
     * @param {object} msg
     */
    send(worker, msg) {
        try {
            return worker.send(msg);
        } catch (err) {
            this.logger("error", 'send:', worker?.id, "/", worker?.process?.pid, err.stack, msg);
        }
    }

    #checkRestart() {
        if (!this.restarting?.length) return;
        while (this.restarting.length > 0) {
            const worker = this.restarting.pop();
            if (this.send(worker, { __op: "worker:restart" })) return true;
        }
    }

    #checkRepl(worker) {
        if (!worker || !this.replPort) return;
        const ports = lib.getWorkers({ worker_type: this.name }).map(x => x.repl_port);
        let port = this.replPort;
        for (let i = 0; i < 100; i++) {
            if (!ports.includes(port)) break;
            port += i;
        }
        worker.repl_port = port;
        this.send(worker, { __op: "repl:init", port });
        this.logger("debug", "#checkRepl:", worker.id, "/", worker.process?.pid, "repl:", port);
    }

    // Check for dead workers if pings are enabled
    #pings() {
        if (!this.pingInterval || !this.ready) return;
        const now = Date.now();
        for (const worker of lib.getWorkers({ worker_type: this.name })) {

            if (!worker.ask_time || now - worker.ask_time > this.pingInterval/2) {
                this.send(worker, { __op: "worker:ping" });
                worker.ask_time = now;

            } else

            if (!worker.ping_time || now - worker.ping_time > this.pingInterval) {
                this.logger("error", "pings:", "dead worker detected", worker.id, "/", worker.process.pid,
                                     "interval:", this.pingInterval,
                                     "last ping:", lib.toDuration(worker.ping_time, true),
                                     "started:", lib.toDurationm(worker.start_time, true));

                if (this.killInterval > 0 && now - worker.ping_time > this.killInterval) {
                    try { process.kill(worker.process.pid, worker.kill_time ? "SIGKILL" : "SIGTERM"); } catch (_e) {}
                    worker.kill_time = Date.now();
                }
            }
        }
    }
}
