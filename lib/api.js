/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const stream = require('node:stream');
const fs = require('node:fs');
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
 * The server spawns Web workers to perform actual operations, monitors
 * the worker processes if they die and restart them automatically.
 *
 * How many processes to spawn can be configured via __-app-workers__ config parameter.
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
        { name: "reuse-port", type: "bool", descr: "Allow multiple sockets on the same host to bind to the same port" },
        { name: "exit-on-error", type: "bool", descr: "Exit on uncaught exception in the route handler, shutdown the worker process gracefully" },
        { name: "run-mode", descr: "als - run inside async local storage `lib.als`, domain - run inside node:domain, other - direct callback" },
        { name: "context-options", type: "map", obj: "context-options", merge: 1, descr: "Options for every request context", example: "trustProxy:false, noHashSecret:true" },
        { name: "defaults-([a-z0-9_]+)-(.+)", obj: "defaults.$2", make: "$1", auto_type: 1, descr: "Global body limits for `api.validate`, format is: api-defaults-LIMIT-NAME, where LIMIT is an property that performs limiting like max, maxlist, min, required.., NAME is a schema property, it can be path specific", example: "# Limit all names length up to 128 chars\napi-defaults-max-name = 128\n# Limit groups list size for /endpoint to 255\napi-defaults-maxlist-/endpoint-groups = 255" },
        { name: "restart-process", descr: "On address in use error condition restart the specified servers, this assumes an external monitor like monit to handle restarts" },
        { name: "workers", type: "int", min: 0, max: 32, descr: "How many workers to launch to process the api requests, 0 to disable" },
        { name: "worker-delay", type: "int", min: 0, descr: "Delay in milliseconds for a web worker before it will start accepting requests, for cases when other dependencies may take some time to start" },
        { name: "worker-env", type: "map", logger: "warn", descr: "Environment to be passed to the worker via fork, see `cluster.fork`" },
        { name: "worker-ping-interval", type: "int", min: 0, descr: "Interval in ms to ping workers" },
        { name: "worker-kill-interval", type: "int", min: 0, descr: "Kill dead worker after this interval in ms" },
        { name: "worker-repl-port", type: "int", min: 0, descr: "Base REPL port for workers, each worker add worker id to the base port, for example if specified `-jobs-repl-port 2100` then workers will 2100,2101,2102..." },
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

    restartProcess: "server,web",

    runMode: "als",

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

    initialized: false,
};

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
    options = options || {};

    if (api.initialized) {
        return lib.tryCall(callback, null, options);
    }
    api.initialized = true;

    // Setup access log stream
    if (logger.syslog) {
        api.accesslog.stream = new stream.Stream();
        api.accesslog.stream.writable = true;
        api.accesslog.stream.write = (data) => {
            logger.syslog.log(api.accesslog.level, data);
            return true;
        };
    } else

    if (api.accesslog.file) {
        api.accesslog.stream = fs.createWriteStream(api.accesslog.file, { flags: 'a' });
        api.accesslog.stream.on('error', (err) => {
            logger.error('accesslog:', err);
            api.accesslog.disabled = 1;
        });
    } else {
        api.accesslog.stream = logger;
    }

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

/**
 * Start in-process server or worker pool if `api.workers` > 0
 * @param {object} [options]
 * @param {boolean} [options.api] - start the server in-process, it takes preference over workers
 * @memberof module:api
 * @method configureApp
 */
api.configureApp = function(options, callback)
{
    if (options?.api && !api.workerPool) {
        return api.init(options, callback);
    }

    if (api.workers > 0 && !api.workerPool) {
        api.workerPool = new lib.WorkerPool({
            name: api.name,
            count: api.workers,
            env: api.workerEnv,
            replPort: api.workerReplPort,
            pingInterval: api.workerPingInterval,
            killInterval: api.workerKillInterval,
        });

        api.workerPool.start();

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
    if (!app.isWorker || process.env.BKJS_WORKER_TYPE != api.name) {
        return lib.tryCall(callback);
    }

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
        api.exiting = api.initialized = false;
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
