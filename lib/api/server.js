/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const http = require('node:http');
const https = require('node:https');
const domain = require("node:domain");
const app = require(__dirname + '/../app');
const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const api = require(__dirname + '/../api');
const metrics = require(__dirname + '/../metrics');
const RequestContext = api.RequestContext = require(__dirname + '/context');

api.configureWebServer = function(options, callback)
{
    if (api.port || api.bind) {
        api.server = api.createWebServer({}, api.handleRequest);
    }

    if ((api.ssl?.port || api.ssl?.bind) && (api.ssl.key || api.ssl.pfx)) {
        api.sslserver = api.createWebServer({ name: "https", ssl: api.ssl, port: api.ssl.port, bind: api.ssl.bind }, api.handleRequest);
    }

    callback();
}

api.shutdownWebServer = function(options, callback)
{
    for (const name of [ "server", "sslserver" ]) {
        const server = api[name];
        if (!server) continue;
        api[name] = undefined;
        let err;
        try {
            server.close();

            if (options?.force) {
                server.closeAllConnections();
                server.closeIdleConnections();
            }
        } catch (e) {
            err = e
        }
        logger.log("shutdownWebServer:", api.name, name, err);
    }

    callback();
}

/**
 * Create a Web server with options and request handler, returns a server object.
 *
 * Options can have the following properties:
 * @param {int} port - port number is required if no port in the bind
 * @param {string} [bind] - address to bind, can be in format host:port,
 * for example: to run AWS Lambda Web Function just set `api-bind = $env.AWS_LAMBDA_HTTP_ENDPOINT`
 * @param {string|string[]} [restartProcess] - name(s) of the processes to restart on address in use error, usually "app" and/or "api"
 * @param {objext} [ssl] - an object with SSL options for TLS createServer call
 * @param {int} [timeout] - number of idle milliseconds for the request to close
 * @param {int} [keepAliveTimeout] - number of milliseconds to keep the HTTP connecton alive
 * @param {int} [requestTimeout] - number of milliseconds to receive the entire request from the client
 * @param {int} [maxRequestsPerSocket] - number of requests a socket can handle before closing keep alive connection
 * @param {int} [maxHeaderSize] - maximum length of request headers in bytes
 * @param {boolean} [reusePort] - allows multiple sockets on the same host to bind to the same port
 * @param {string} [name] - server name to be assigned
 * @memberof module:api
 * @method createWebServer
 */
api.createWebServer = function(options, callback)
{
    let port = lib.toNumber(options?.port || api.port);
    let host = options?.bind || api.bind || undefined;
    if (host) {
        const d = lib.isString(host).match(/^([^:]+):(\d+)$/);
        if (d) {
            host = d[1];
            port = lib.toNumber(d[2]);
        }
    }

    if (!port) {
        logger.error("createWebServer:", api.name, options, "no port");
        return null;
    }
    let server;
    if (options?.ssl) {
        const opts = lib.clone(options.ssl);
        for (const p in options) if (p !== "ssl") opts[p] = options[p];
        server = https.createServer(opts, callback);
    } else {
        server = http.createServer(options, callback);
    }
    server.serverName = options?.name || "http";
    server.serverPort = port;
    server.requestTimeout = options?.requestTimeout || api.requestTimeout || 0;
    server.maxRequestsPerSocket = options?.maxRequestsPerSocket || api.maxRequestsPerSocket || 0;

    if (options?.timeout || api.idleTimeout) {
        server.timeout = options?.timeout || api.idleTimeout;
    }

    if (options?.keepAliveTimeout || api.keepAliveTimeout) {
        server.keepAliveTimeout = options?.keepAliveTimeout || api.keepAliveTimeout;
        server.headersTimeout = Math.round(server.keepAliveTimeout * 1.25);
    }
    if (options?.maxHeaderSize || api.maxHeaderSize) {
        server.maxHeaderSize = options?.maxHeaderSize || api.maxHeaderSize;
    }

    server.on('error', (err) => {
        logger.error("createWebServer:", api.name, options, 'name:', server.serverName, 'port:', port, 'host:', host, lib.traceError(err));

        // Restart backend processes on address in use
        const restart = options.restartProcess || api.restartProcess;
        if (err.code === 'EADDRINUSE' && restart) {
            app.killBackend(restart, "SIGKILL", () => { process.exit(0) });
        }
    });

    try {
        server.listen({
            port,
            host,
            backlog: lib.toNumber(options?.backlog || api.backlog),
            reusePort: lib.toBool(options?.reusePort || api.reusePort),
        });
        logger.log("createWebServer:", api.name, options, 'name:', server.serverName, 'port:', port, 'host:', host);
    } catch (e) {
        logger.error("createWebServer:", api.name, options, 'name:', server.serverName, 'port:', port, 'host:', host, lib.traceError(e));
        server = null;
    }
    return server;
}

/**
  * Fatal error handler
  * @memberof module:api
  * @private
  */
function onFatal(context, err)
{
    context.emit("error", err);

    if (api.exitOnError) {
        app.exit();
    }
}

/**
 * Report an error and close the context
 * @memberof module:api
 * @private
 */
function onError(context, err)
{
    logger.error('onError:', "api", context, lib.traceError(err));
    context.reply(err);
    context.destroy();
}

/**
  * Finish the request and clear the context, metrics collection
  * @memberof module:api
  * @private
  */
function onEnd(context, end, chunk, encoding)
{
    const { req, res } = context;

    res.on("close", () => {
        if (!req.complete) req.destroy();
    });

    res.end = lib.noop;
    end.call(res, chunk, encoding);

    logger.dev('onEnd:', "api", context);

    context.destroy();

    api.metrics.running--;

    if (res.statusCode) {
        metrics.incr(api.metrics, res.statusCode + "_count");
    }
    if (res.statusCode >= 400 && res.statusCode < 500) {
        api.metrics.bad_count++;
    }
    if (res.statusCode >= 500) {
        api.metrics.err_count++;
    }
}

/**
  * Start server request processing, setup the context and access logging ad the end.
  * - `api.app.handle` must be a valid `function(context, next)`
  * - `api.handleMode`:
  *   - undefined - call handle directly, on caught error restart the process if enabled
  *   - "domain" - run inside a domain to catch all async exceptions, config as `api-handle-mode = domain`, on error restart the process if enabled
  *   - "als" - wrap request inside `lib.als` async store, config as `api-handle-mode = als`, on error just report and close the context,
  *       @{link module:lib.tryCatch} uses `lib.als` to emit error events
  * @param {IncomingRequest} req
  * @param {OutgoingMessage} res
  * @param {function(context)} [callback] - called on context destroy
  * @memberof module:api
  * @method handleRequest
  */
api.handleRequest = function(req, res, callback)
{
    logger.dev("handleRequest:", api.name, req.method, req.url);

    res.setHeader('server', api.version);

    // Monitor request queue size
    if (api.maxRequests && api.metrics.running >= api.maxRequests) {
        logger.debug("handleRequest:", api.name, req.url, "busy:", api.maxRequests, api.metrics.running, api.metrics.busy_count);
        api.metrics.busy_count++;
        res.statusCode = 503;
        res.end();
        return;
    }

    api.metrics.que.update(++api.metrics.running);

    const context = new RequestContext(req, res, api.contextOptions);

    context.on("error", onError);
    context.on("destroy", api.writeAccesslog);

    if (lib.isFunc(callback)) {
        context.on("destroy", callback);
    }

    res.end = onEnd.bind(null, context, res.end);

    try {
        switch (api.runMode) {
        case "domain":
            const d = domain.create();
            d.add(req);
            d.add(res);
            d.on('error', onFatal.bind(null, context));
            d.run(api.app.handle.bind(api.app), context);
            break;

        case "als":
            // tryCatch will send error signal to the context
            lib.als.run(context, api.app.handle.bind(api.app), context);
            break;

        default:
            api.app.handle(context);
        }
    } catch (err) {
        onFatal(context, err);
    }
}

/**
 * Async version of {@link module:api.handleRequest}
 * @param {IncomingRequest} req
 * @param {OutgoingMessage} res
 * @param {function(context)} [callback] - called on context destroy
 * @returns {Promise(context)} - destroyed context
 * @memberof module:api
 * @method handleRequest
 */

api.ahandleRequest = async function(req, res, callback)
{
    return new Promise((resolve, reject) => {
        api.handleRequest(req, res, (context) => {
            if (lib.isFunc(callback)) callback(context);
            resolve({ context });
        });
    });
}
