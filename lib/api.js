/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const app = require(__dirname + '/app');
const lib = require(__dirname + '/lib');
const metrics = require(__dirname + '/metrics');
const logger = require(__dirname + '/logger');
const Router = require(__dirname + '/api/router');

/**
 * @module api
 */

const api =

/**
 * HTTP API to the server from the clients, this module implements the basic HTTP(S) API functionality with some common features.
 *
 * The API module incorporates the middleware app via __api.app__ function.
 *
 * The server by default uses worker threads to perform actual operations, monitors
 * the workers if they die and restart them automatically.
 *
 * To use worker processes via the cluster module instead set __api-worker-threads = 0__
 *
 * How many workers to spawn can be configured via __app-workers__ config parameter.
 *
 */

module.exports = {
    name: "api",

    /**
     * @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "version", descr: "Custom Server: header to return for all requests" },
        { name: "port", type: "number", min: 0, descr: "port to listen for the HTTP server, this is global default" },
        { name: "bind", descr: "Bind to this address only, if not specified listen on all interfaces" },
        { name: "backlog", type: "int", descr: "The maximum length of the queue of pending connections, used by HTTP server in listen." },
        { name: "ssl", type: "map", obj: 'ssl', merge: 1, descr: "SSL params: port, bind, key, cert, pfx, ca, passphrase, crl, ciphers" },
        { name: "accesslog-disabled", obj: "accesslog", type: "bool", descr: "Disable access logging in both file or syslog" },
        { name: "accesslog-file", obj: "accesslog", descr: "File for access logging" },
        { name: "accesslog-level", obj: "accesslog", type: "int", descr: "Syslog level priority, default is local5.info, 21 * 8 + 6" },
        { name: "accesslog-fields", obj: "accesslog", array: 1, type: "list", descr: "Additional fields from the request or user to put in the access log, prefix defines where the field is lcoated: q: - query, b: - body, o: - options, h: - headers, u: - user otherwise from the request", example: "api-log-fields = h:Referer,u:name,q:action,b:id" },
        { name: "max-requests", type: "number", min: 0, descr: "Max number of requests in the processing queue, if exceeds this value server returns 503 too busy error" },
        { name: "max-requests-per-socket", type: "int", min: 0, descr: "The maximum number of requests a socket can handle before closing keep alive connection" },
        { name: "max-header-size", type: "number", min: 0, descr: "The maximum length of request headers in bytes" },
        { name: "idle-timeout", type: "number", min: 0, max: 3600000, descr: "HTTP request idle timeout for servers in ms, how long to keep the connection socket open, this does not affect Long Poll requests" },
        { name: "keep-alive-timeout", type: "int", descr: "Number of milliseconds to keep the HTTP conection alive" },
        { name: "request-timeout", type: "int", min: 0, descr: "Number of milliseconds to receive the entire request from the client" },
        { name: "reuse-port", type: "bool", descr: "Allow multiple sockets on the same host to bind to the same port, default is true on Linux in threads mode" },
        { name: "exit-on-error", type: "bool", descr: "Exit on uncaught exception in the route handler, shutdown the worker process gracefully" },
        { name: "run-mode", descr: "als - run inside async local storage `lib.als`, domain - run inside node:domain, other - direct callback" },
        { name: "context-options", type: "map", obj: "context-options", merge: 1, descr: "Options for every request context", example: "trustProxy:false, noHashSecret:true" },
        { name: "defaults-([a-z0-9_]+)-(.+)", obj: "defaults.$2", make: "$1", auto_type: 1, descr: "Global body limits for `api.validate`, format is: api-defaults-LIMIT-NAME, where LIMIT is an property that performs limiting like max, maxlist, min, required.., NAME is a schema property, it can be path specific", example: "# Limit all names length up to 128 chars\napi-defaults-max-name = 128\n# Limit groups list size for /endpoint to 255\napi-defaults-maxlist-/endpoint-groups = 255" },
        { name: "restart-process", type: "list", descr: "On EADDRINUSE error restart matching bkjs processes, only process name is supported, it is appended to the bkjs:, this assumes an external monitor like monit to handle restarts", example: "-api-restart-process app,api" },
        { name: "workers", type: "int", obj: "workerConfig", key: "count", min: 0, max: 32, descr: "How many workers to use for requests, 0 to disable" },
        { name: "worker-env", type: "map", obj: "workerConfig", strip: "worker-", logger: "warn", descr: "Environment vars to add to the worker" },
        { name: "worker-threads", type: "bool", obj: "workerConfig", strip: "worker-", descr: "Use worker threads instead of processes" },
        { name: "worker-ping-interval", type: "int", obj: "workerConfig", strip: "worker-", min: 0, descr: "Interval in ms to ping workers" },
        { name: "worker-dead-interval", type: "int", obj: "workerConfig", strip: "worker-", min: 0, descr: "Interval in ms for dead workers" },
        { name: "worker-kill-interval", type: "int", obj: "workerConfig", strip: "worker-", min: 0, descr: "Kill dead worker after this interval in ms" },
        { name: "worker-repl-port", type: "int", obj: "workerConfig", strip: "worker-", min: 0, descr: "Base REPL port for workers, each worker add worker id to the base port, for example if specified `-jobs-worker-repl-port 2100` then workers will 2100,2101,2102..." },
        { name: "worker-delay", type: "int", min: 0, descr: "Delay in milliseconds for a web worker before it will start accepting requests, for cases when other dependencies may take some time to start" },
        { name: "err-(.+)", descr: "Error messages for various cases" },
    ],

    version: "api/1.0",

    /** @var {int} port - HTTP port to listen to for web server,
      * @default 8000
      */
    port: process.env.BKJS_PORT || 8000,

    /** @var {string} bind - listen on the specified local interface,
      * @default 0.0.0.0
      */
    bind: "0.0.0.0",


    /** @var {int} backlog - listen queue
     * @default
     */
    backlog: 5000,

    /** @var {boolean} - reuse same port by all threads, true on Linux */
    reusePort: app.platform === "linux",

    /** @var {object} ssl - SSL/TLS params for https server
     */
    ssl: {
        port: 443,
        bind: "0.0.0.0",
    },

    /** @var {object} - options to apply for every new request context
     * @default
     */
    contextOptions: {
        trustProxy: true,
        noHashSecret: false,
    },

    /** @var {Router} - Default router */
    app: new Router(),

    // All listening servers
    servers: [],

    maxHeaderSize: 64000,
    idleTimeout: 30000,
    keepAliveTimeout: 61000,
    requestTimeout: 0,

    exitOnError: true,
    trustProxy: true,

    runMode: "als",

    workerConfig: lib.objCreate({
        name: "api",
        threads: true,
    }),

    /** @var {int} - worker delay to start
     * @default
     */
    workerDelay: 150,

    // Metrics and stats
    metrics: {
        req: new metrics.Timer(),
        que: new metrics.Histogram(),
        running: 0,
        busy_count: 0,
        bad_count: 0,
        err_count: 0,
    },

    accesslog: {
        fields: [],
        level: 174,
    },

    /**
     * @var {object} - used by {@link module:api.validate} global validation defaults, hardcoded values are set below:
     * @property {string} ".*" - matches all fields of all types, maxlist: 512
     * @property {string} "*.json" - matches all json fields, max: 4000
     * @property {string} "*.string" - matches all string fields, max: 512
     * @property {string} "*.text" - matches all text fields, max: 512
     * @property {string} "*.object" - matches all object fields, max: 32000
     * @property {string} "*.array" - matches all array objects, max: 32000
     */
    defaults: {
        "*": {
            maxlist: 512,
        },
        "*.json": {
            max: 4000,
        },
        "*.token": {
            max: 2000,
        },
        "*.string": {
            max: 512,
        },
        "*.text": {
            max: 512,
        },
        "*.obj": {
            max: 32000
        },
        "*.object": {
            max: 32000
        },
        "*.array": {
            max: 32000
        },
    },

    Router,

    errLimitReached: "Access limit reached, please try again later in %s.",
};

let _initialized;

/**
 * Initialize API layer, this must be called before the `api` module can be used but it is called by the server module automatically so `api.init` is
 * rearely need to called directly, only for new server implementation or if using in the shell for testing.
 *
 * Calls `configureMiddleware` methods to allow other modules to setup mideleware and routing.
 * Calls `configureWebServer` methods to allow other modules to setup servers.
 *
 * @param {object} [options]
 * @param {function} [callback]
 * @memberof module:api
 * @method init
 */
api.init = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (_initialized) {
        return lib.tryCall(callback);
    }
    _initialized = true;

    options = options || {};

    api.initAccesslog();

    setTimeout(() => {

        app.runMethods("configureMiddleware", options, { parallel: true }, () => {

            app.runMethods("configureWebServer", options, callback);
        });

    }, api.workerDelay);
}

/**
 * Async version of {@link module:api.init}
 * @param {object} [options]
 * @returns {Promise(object)}
 * @module module:api
 * @method ainit
 */
api.ainit = async function(options)
{
    return new Promise((resolve, reject) => {
        api.init(options, (err) => {
            resolve({ err });
        })
    });
}

let _configured;

/**
 * Start in-process server or worker pool if `api.workers` > 0
 * @param {object} [options]
 * @param {boolean} [options.api] - start the server in-process, it takes preference over workers
 * @memberof module:api
 * @method configureApp
 */
api.configureApp = function(options, callback)
{
    if (!_configured) {
        _configured = true;

        if (options?.api && !api.workerPool) {
            return api.init(options, callback);
        }

        if (api.workerConfig?.count > 0 && !api.workerPool) {
            api.workerPool = new lib.WorkerPool(api.workerConfig);
            api.workerPool.start();
        }
    }

    lib.tryCall(callback);
}

/**
 * Start the server in a worker
 * @param {object} [options]
 * @memberof module:api
 * @method configureWorker
 */
api.configureWorker = function(options, callback)
{
    if (_configured || !lib.isWorkerOrThread || process.env.BKJS_WORKER_TYPE !== api.workerConfig?.name) {
        return lib.tryCall(callback);
    }
    _configured = true;

    api.init(options, callback);
}


/**
 * Gracefully close all connections
 * @memberof module:api
 * @method shutdownProcess
 */

api.shutdownProcess = function(options, callback)
{
    logger.debug("shutdownProcess:", api.name);

    if (api.exiting) return lib.tryCall(callback);
    api.exiting = true;

    api.metrics.req.end();
    api.app.reset();

    if (api.workerPool) {
        api.workerPool.stop();
        api.workerPool = undefined;
    }

    app.runMethods("shutdownWebServer", options, { direct: true, parallel: true }, () => {

        api.exiting = _initialized = _configured = false;

        lib.tryCall(callback);
    });
}

// API stats if running
api.configureStatsCollection = function(options)
{
    if (!api.app) return;
    const m = metrics.toJSON(api.metrics, { reset: 1, take: /_count$/ });
    options.stats.api_req_count = m.req.meter.count;
    options.stats.api_req_rate = m.req.meter.rate;
    options.stats.api_res_time = m.req.histogram.med;
    options.stats.api_que_size = m.que.med;
    for (const p in m) {
        if (p.endsWith("_count")) options.stats["api_" + p] = m[p];
    }
}

require(__dirname + "/api/util");
require(__dirname + "/api/server");
