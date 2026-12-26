/*
 *  Vlad Seryakov <vseryakov@gmail.com>
 */
'use strict';

const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const cluster = require('node:cluster');
const modules = require(__dirname + '/modules');
const lib = require(__dirname + '/lib');
const logger = require(__dirname + '/logger');
const perf_hooks = require("node:perf_hooks");
const async_hooks = require("node:async_hooks");

/**
 * @module app
 */
const app =

/**
 * The primary application module containing all config options and common functions.
 *
 * A special system queue can be configured for server process to listen for
 * messages on the channel __bkjs__, each server forwards all messages from the system queue to its workers.
 *
 * ## Redis system bus
 *
 * If configured all processes on all connected hosts subscribe to it and listen for system messages.
 * Websockets in the API server also use the system bus to send broadcasts between multiple api instances.
 * ```
 * queue-system=redis://
 * app-system-queue=system
 * ```
 *
 * ## Worker system bus
 *
 * For a single host worker queue can be used for system messages, all worker processes will be listening and process events
 * the same way as in Redis case.
 * ```
 * app-system-queue=worker
 * ```
 *
 */

module.exports = {
    name: 'app',

    /**
     * @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "log", type: "callback", callback(v) { logger.setLevel(v) }, descr: "Set debugging level to any of " + Object.keys(logger.levels), pass: 2 },
        { name: "log-options", type: "map", empty: 1, ephemeral: 1, onupdate(v) { logger.setOptions(v) }, descr: "Update logger options, the format is a map: name:val,...", pass: 1, env: "BKJS_LOG_OPTIONS" },
        { name: "log-file", type: "callback", callback(v) { if (v) this.logFile=v;logger.setFile(this.logFile, this) }, descr: "Log to a file, if not specified used default logfile, disables syslog", pass: 1, env: "BKJS_LOG_FILE" },
        { name: "log-ignore", type: "regexp", obj: "logInspect", strip: /log-/, no_camel: 1, descr: "Regexp with property names which must not be exposed in the log when using custom logger inspector" },
        { name: "log-inspect", type: "callback", callback: "setLogInspect", descr: "Install custom logger inspector instead of default util.inspect which is good for development but not suited for production use, the custom inspector supports limits and skips sensitive properties, see `app.logInspect` property: 'json' - JSON output, 1|true - lib.inspect, 0 - util.inspect", pass: 1, env: "BKJS_LOG_INSPECT" },
        { name: "log-inspect-options", type: "map", obj: "log-inspect", merge: 1, vreplace: { "%20": " ", "%2c": ",", "%3a": ":", "%3b": ";" }, descr: "Options for the logger using lib.inspect" },
        { name: "log-filter", type: "callback", callback(v) { if (v) logger.setDebugFilter(v) }, descr: "Enable debug filters, format is: label,... to enable, and !label,... to disable. First 2 arguments are used by debug filter in logger.debug", pass: 1, example: "//To log all debugging api and queries: as first/second args\napp-log-filter = api,query:" },
        { name: "log-clear", type: "bool", ephemeral: 1, onupdate(v) { if (v) logger.filters={} }, descr: "Clear all log filters", pass: 1 },
        { name: "syslog", type: "callback", callback(v) { logger.setSyslog(v || 1) }, descr: "Log messages to syslog, pass 0 to disable, 1 or url (tcp|udp|unix):[//host:port][/path]?[facility=F][&tag=T][&retryCount=N][&bsd=1][&rfc5424=1][&rfc3164=1]...", pass: 1, env: "BKJS_SYSLOG" },
        { name: "console", type: "callback", callback() { logger.setFile(null) }, descr: "All logging goes to the console resetting all previous log related settings, this is used in the development mode mostly", pass: 1 },
        { name: "home", type: "callback", callback: "setHome", descr: "Specify home directory for the server, the server will try to chdir there or exit if it is not possible, the directory must exist", pass: 2 },
        { name: "config", type: "path", descr: "Name of the config file to be loaded, can be relative or absolute path", pass: 1 },
        { name: "tmp-dir", type: "path", descr: "Path where to keep temp files" },
        { name: "path-web", type: "path", array: 1, obj: "path", descr: "Add a path where to keep web pages and other static files to be served by the web servers" },
        { name: "path-modules", type: "path", array: 1, obj: "path", descr: "Add a path from where to load modules, these are the backendjs modules but in the same format and same conventions as regular node.js modules. The modules can load any other files or directories, this is just an entry point", pass: 1 },
        { name: "roles", type: "list", obj: "env", descr: "Additional config roles, a shortcut for app-env-roles", example: "app-roles = redis, dynamodb", pass: 1 },
        { name: "env-([a-z0-9_-]+)", obj: 'env', make: "$1", camel: "-", auto_type: { roles: "list" }, descr: "Set runtime env properties explicitly: tag, region, zone, roles, ...", pass: 1, example: "app-env-roles = dev,web\napp-env-tag = api" },
        { name: "repl-([a-z]+)", obj: "repl", type: "auto", descr: "REPL settings: listen, file, size, port" },
        { name: "import", type: "list", array: 1, push: 1, descr: "NPM packages to load on startup, the modules, views, web subfolders from the package will be added automatically to the system paths, modules will be loaded if present, the bkjs.conf will be parsed if present", pass: 1 },
        { name: "modules-include", obj: "modules", type: "regexp", descr: "Modules to load only, the whole path is checked", pass: 1, env: "BKJS_INCLUDE_MODULES" },
        { name: "modules-exclude", obj: "modules", type: "regexp", descr: "Modules not to load, the whole path is checked", pass: 1, env: "BKJS_EXCLUDE_MODULES" },
        { name: "modules-depth", obj: "modules", type: "int", descr: "How deep to go looking for modules, it uses lib.findFileSync to locate all .js files", pass: 1 },
        { name: "modules-methods-(.+)", obj: "modules", make: "$1", type: "regexp", no_camel: 1, descr: "Modules that are allowed to run methods by name, useful to restrict configure methods", example: "-app-modules-methods-configureMiddleware myapp", pass: 1 },
        { name: "modules-nomethods", type: "callback", callback(v) { _disableMethods(v) }, descr: "List of module names to disable on start, i.e. no configure methods will be called", example: "-app-modules-nomethods 'db|jobs'", pass: 1 },
        { name: "modules-nomethods-(.+)", obj: "modules", make: "$1", type: "regexp", no_camel: 1, descr: "Modules that are NOT allowed to run methods by name, useful to restrict configure methods", example: "-app-modules-nomethods-configureProcess 'db|jobs'", pass: 1 },
        { name: "host-name", type: "callback", callback: "setHost", descr: "Hostname/domain to use for communications, default is current domain of the host machine" },
        { name: "worker-args", type: "list", vreplace: { "%20": " " }, descr: "Node arguments for workers, job and web processes, for passing v8 options, use %20 for spaces" },
        { name: "worker-settings", type: "json", logger: "warn", descr: "Worker fork setting, see cluster.setupPrimary" },
        { name: "pid-file", descr: "Server process pid file" },
        { name: "system-queue", descr: "System queue name to send/receive broadcast control messages, this is a PUB/SUB queue to process system messages like restart, re-init config,..." },
        { name: "exit-timeout", type: "int", min: 0, descr: "On exit wait this time in ms before teminating the process", pass: 1 },
        { name: "err-(.+)", descr: "Error messages for various cases" },
    ],

    id: "bkjs",

    /** @var {string} - home folder, from config or env.BKJS_HOME */
    home: process.env.BKJS_HOME,

    /** @var {string} - always current directory on start */
    cwd: process.cwd(),

    /** @var {string} - the primary proccess role, one of: **app, shell, worker** */
    role: lib.isWorkerOrThread ? "worker": "app",

    /**
     * @var {object} - Current ruintime env properties and instance/container attributes gathered by other modules
     * @property {string} roles - Additional roles to use for configuration purposes, set via BKJS_ROLES
     * @property {string} tag - Instance/container/service tag set manually, via BKJS_TAG or derived from AWS tags
     * @property {string} id - hostname or EC2 instance id
     * @property {string} type - **aws** if running in AWS
     * @property {string} worker_id - worker or thread id
     * @property {string} image - EC2 image id
     * @property {string} instance_type - EC2 instance type
     * @property {string} container - ECS container name
     * @property {string} container_id - ECS container id
     * @property {string} task_id - ECS container task id
     * @property {string} ip - EC2/ECS private IP address
     * @property {string} region - AWS region
     * @property {string} zone - AWS availability zone
     * @property {string} app - Application name from package.json or manually set
     * @property {string} version - Application version from package.json or manually set
     */
    env: lib.objCreate({
        id: os.hostname().toLowerCase(),
        pid: process.pid,
        tag: process.env.BKJS_TAG || "",
        roles: lib.split(process.env.BKJS_ROLES),
        worker_id: lib.workerId,
        app: process.env.BKJS_APP || 'bkjs',
        version: process.env.BKJS_VERSION || '0.0.1',
    }),

    /** @var {string} - Config file to load on startup, defaults to **bkjs.conf**
     * @default bkjs.conf
     */
    config: process.env.BKJS_CONFIG || "bkjs.conf",

    /** @var {string} - file for logger */
    logFile: process.env.BKJS_LOGFILE,

    /** @var {string} - path where create temprorary file */
    tmpDir: process.env.BKJS_TMP_DIR || "/tmp",

    /**
     * @var {object} - path collections from config or imported packages
     * @property {string[]} path.web - list of all folders with public web assets
     * @property {string[]} path.modules - folders with modules to load
     * @default
     */
    path: {
        web: ["web"],
        modules: ["modules"],
    },

    /** @var {string} ipaddr - host IP address, non-local interface */

    /**
     * @var {string} - machine host name
     * @default
     */
    host: 'localhost',

    maxCPUs: os.cpus().length,
    totalMem: os.totalmem(),
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),

    /** @var {number} - time in ms when the module started */
    ctime: Date.now(),

    /**
     * @var repl {object} - REPL settings
     * @property {string} bind - listen address
     * @property {string} file - file with history
     * @property {string} size - how much of history to load
     * @property {int} [port] - server port
     * @default
     */
    repl: {
        bind: '127.0.0.1',
        file: '.bkjs_history',
        size: 1024 * 10,
        port: 0,
    },

    none: [],

    /** @var {object} - imported packages */
    packages: lib.objCreate(),

    /** @var {object} - modules config
     * @property {int} depth - how deep to look
     * @property {object} methods - allowed methods
     * @property {object} nomethods - not allowed methods
     * @property {RegExp} include - files to load
     * @exclude {RegExp} exclude - ignore files
     * @default
     */
    modules: {
        depth: 3,
        methods: {},
        nomethods: {},
        include: /\.c?js$/,
        exclude: /^_/,
    },

    import: lib.split(process.env.BKJS_IMPORT),

    /** @var {object} - options for custom inspector when used by the logger, supports options for {@link module:lib.inspect}
      * defaults are reasonable to be used in  production, secrets and api keys are ignored
      * @property {int} [length=1500] - max string length to output
      * @property {int} [count=200] - max number of items in arrays/maps
      * @property {int} [keys=100] - max number of properties per object
      * @property {int} [depth=7] - how deep to go into objects
      * @property {object} [replace] - replace occurences of a property value with property name: { "aaa": /^__/g }
      * @property {RegExp} [allow] - only output matched properties
      * @property {RegExp} [ignore] - skip matched properties, default substrings: secret, key, salt, password, authorization
      * @property {boolean} [errstack] - show full error stack in Error
      * @property {boolean} [undefined] - show undefined values
      * @property {boolean} [keep_empty=1] - show empty values
      * @property {string} [strftime] - output dates with given format
      * @property {boolean|number} [func=0] - output functions as type, if > 1 output code
      * @property {boolean} [newline] - use newline after each object
      * @default
      */
    logInspect: {
        depth: 7,
        count: 200,
        keys: 100,
        func: 0,
        keep_empty: 1,
        length: 1500,
        ignore: /\b(key|token|salt|d)\b|secret|password|(api|pass|push|public|private|access_)key|(api|access_|refresh_|id_)token|authorization/i,
        replace: { " ": /[\r\n\t]+| {2,}/g }
    },

};

function _logger(level, name, ...args)
{
    logger.logger(level, name,
           'roles:', app.roles,
           'home:', app.home,
           'uid:', lib.getuid(),
           'ip:', app.ipaddr,
           'cpus:', app.maxCPUs + "/" + Math.round(app.totalMem/1024/1024/1024),
           app.env, ...args);
}

function _disableMethods(name)
{
    app.modules.nomethods.configureModule =
    app.modules.nomethods.configureProcess =
    app.modules.nomethods.configureApp =
    app.modules.nomethods.configureWorker =
    app.modules.nomethods.configureShell = lib.toRegexp(name);
}

let _initialized;

/**
 *  Main initialization, must be called prior to perform any actions.
 *
 * Runs `configureModule` and `configureProcess` methods.
 * @memberof module:app
 * @method  init
 * @param {object} options - options for customization what to init
 * @param {boolean} [options.role] - set the process role
 * @param {boolean} [options.roles] - set the instance config roles
 * @param {boolean} [options.config] - config file to load
 * @param {function} [callback] - called at the end with possible err
 *
 */
app.init = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    if (!options) options = {};

    if (_initialized) {
        return lib.tryCall(callback, null, options);
    }
    _initialized = true;

    app.perf_hooks = perf_hooks;
    app.async_hooks = async_hooks;

    app.setRole(options.role || app.role, options.roles);

    // Initial args to run before the config file
    app.processEnvArgs();
    app.processArgs(app, process.argv, 2);

    // Default home as absolute path from the command line or custom config file passed
    app.setHome(app.home);
    app.setHost(os.hostname());

    // No restriction on the client http clients
    http.globalAgent.maxSockets = http.Agent.defaultMaxSockets = Number.POSITIVE_INFINITY;
    https.globalAgent.maxSockets = Number.POSITIVE_INFINITY;

    // Find our IP address
    const intf = lib.networkInterfaces();
    app.ipaddr = intf[0]?.address;
    app.macaddr = intf[0]?.mac;
    app.ipaddrs = intf.map((x) => (x.address));

    // Pass 1 config initialization
    app.parseArgs(process.argv, 1, "cmdline");

    app.config = options.config || app.config;
    const config = lib.readFileSync(app.config);

    app.parseConfig(config, 1, app.config);
    app.parseArgs(process.argv, 1, "cmdline");

    const pkg = lib.readFileSync(app.home + "/package.json", { json: 1, logger: "error", missingok: 1 });
    if (pkg.version) {
        app.env.app = pkg.name;
        app.env.version = pkg.version;
    }

    // Load NPM packages
    const extra = app.loadPackages(options.import || app.import);

    // Load external modules from the app home
    const opts = {
        stopOnError: options.stopOnError || app.stopOnError,
        depth: options.depthModules || app.modules.depth,
        include: options.includeModules || app.modules.include,
        exclude: options.excludeModules || app.modules.exclude,
    };
    const mods = [];
    const dirs = app.path.modules.map((x) => (path.resolve(x)));
    for (const dir of dirs) {
        if (!lib.statSync(dir).size) continue;
        mods.push(...app.loadModules(dir, opts));
    }

    // Now re-process all other config parameters for all modules again
    app.parseConfig(config + "\n" + extra, 0, app.config);
    app.parseArgs(process.argv, 0, "cmdline");

    app.runMethods("configureModule", options, { parallel: true }, () => {

        app.parseArgs(process.argv, 0, "cmdline");

        app.runMethods("configureProcess", options, callback);
    });
}

/**
 * Async version of {@link module:app.init}
 * @param {object} [options]
 * @return {object} in format { err }
 * @memberOf module:app
 * @method ainit
 * @async
 */

app.ainit = function(options)
{
    return new Promise((resolve, _reject) => {
        app.init(options, (err) => {
            resolve({ err });
        });
    });
}

let _started;

/**
 * Start the application, runs `app.init` before switching to the requested role.
 *
 * Runs `configureWorker` or `configureApp` methods.
 *
 * In shell mode `configureShell` is called.
 *
 * @param {object} options - properties to customize initialization
 * @param {boolean} [options.api] - start the server in-process
 * @param {boolean} [options.shell] - run the shell process
 * @param {boolean} [options.watch] - run the watcher process
 * @param {function} [callback] - run after initialization to ensure that modules are ready,
 * will NOT be called in shell mode
 * @memberof module:app
 * @method start
 */
app.start = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (_started) return lib.tryCall(callback);
    _started = true;

    options = options || {};

    logger.debug("start:", app.name, process.argv);

    process.on('warning', (err) => {
        logger.warn(app.role, err.type, err.message, err.emiter, err.stack)
    });

    // REPL shell
    if (!lib.isWorkerOrThread && options?.shell) {
        const opts = Object.assign({}, options, { role: "shell" });
        return app.init(opts, () => {
            process.title = app.id + ': ' + app.role;
            const shell = lib.tryRequire(__dirname + "/util/shell");
            if (!shell) {
                return app.exit({ exitCode: 9, exitMessage: "shell is not available" })
            }
            shell(opts);
        });
    }

    process.once("uncaughtException", (err) => {
        logger.error('fatal:', app.role, lib.traceError(err));
        app.exit();
    });
    process.once('exit', () => { lib.killWorkers() });
    process.on('SIGINT', app.exit);
    process.on('SIGTERM', app.exit);

    // Watch monitor for modified source files, for development mode only
    if (!lib.isWorkerOrThread && options?.watch) {
        const watcher = require(__dirname + "/util/watcher");
        app.addModule(watcher);

        const opts = Object.assign({}, options, { role: "watcher" });
        return app.init(opts, () => {
            process.title = app.id + ': ' + app.role;
            watcher.start(opts, callback);
        });
    }

    process.once('app:exit', app.exit);

    process.once('repl:init', (msg) => {
        app.repl.server = lib.startRepl(msg.port, app.repl, modules);
    });

    app.init(options, err => {

        if (err) {
            _logger.error("start:", options, err);
            return lib.tryCall(callback, err);
        }

        app.runMethods(`configure${lib.toTitle(app.role)}`, options, { parallel: true }, () => {

            process.title = `${app.id}: ${process.env.BKJS_WORKER_TYPE || app.role}`;

            _logger("log", "start:", options);
            lib.tryCall(callback);
        });
    });
}

/**
 * Async version of {@link module:app.start}
 * @memberof module:app
 * @method astart
 * @async
 */
app.astart = function(options)
{
    return new Promise((resolve, _reject) => {
        app.start(options, resolve);
    });
}

/**
 * Shutdown all services, calls the `shutdownProcess` method first and then `shutdown{app.role}` method.
 * @param {object} [options]
 * @param {function} [callback]
 * @memberof module:app
 * @method stop
 *
 */
app.stop = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    options = options || {};

    _logger("info", "stop:", options);

    if (app.repl.server) {
        app.repl.server.close();
        app.repl.server = undefined;
    }

    app.runMethods("shutdownProcess", options, { parallel: true, direct: true }, () => {

        app.runMethods(`shutdown${lib.toTitle(app.role)}`, options, { parallel: true, direct: true }, () => {

            _configured = _started = false;

            lib.tryCall(callback);
        });
    });
}

/**
 * Async version of {@link module:app.stop}
 * @memberof module:app
 * @method astop
 * @async
 */
app.astop = function(options)
{
    return new Promise((resolve, _reject) => {
        app.stop(options, resolve);
    });
}

/**
 * Terminates the server process, it is called on SIGTERM signal but can be called manually for graceful shutdown,
 * it runs `shutdown[Role]` methods before exiting. if `app.exitTimeout` defined it is used by default to always delay process exit.
 * Sets `app.exiting` to true on first call, subsequent calls while exiwting are ignored.
 * @param {object} [options]
 * @param {int} [options.exitCode] - exit with the given exit code instead of 0
 * @param {int} [options.exitTimeout] - how long to wait before exiting, not immediately
 * @param {string} [options.exitMessage] - show this message in stderr if code not 0 or stdout
 * @method exit
 * @memberof module:app
 */
app.exit = function(options)
{
    if (app.exiting) return;
    app.exiting = true;

    const code = options?.exitCode || 0;
    const msg = options?.exitMessage;
    const timeout = options?.exitTimeout || app.exitTimeout;

    if (timeout > 0) {
        setTimeout(() => {
            _logger("debug", "exit:", code, timeout);
            if (msg) console[code ? "error": "log"](msg);
            process.exit(code)
        }, timeout).unref();
    }

    app.stop(options, () => {
        _logger("debug", "exit:", code, timeout);
        if (timeout > 0) return;
        if (msg) console[code ? "error": "log"](msg);
        process.exit(code);
    });
}

let _configured;

app.configureApp = function(options, callback)
{
    if (_configured) return lib.tryCall(callback);
    _configured = true;

    if (app.pidFile) {
        fs.writeFile(app.pidFile, String(process.pid), (err) => {
            if (err) logger.error("configureApp:", app.name, app.pidFile, err);
        });
    }

    if (app.workerArgs?.length) {
        process.execArgv = app.workerArgs;
    }

    if (app.workerSettings) {
        cluster.setupPrimary(app.workerSettings);
    }

    if (app.systemQueue) {
        modules.queue.subscribe(app.id, { queueName: app.systemQueue }, (msg) => {
            if (typeof msg === "string") msg = lib.jsonParse(msg, { logger: "error" });
            logger.debug("onBrodcast:", app.name, msg);
            if (!msg?.__op) return;

            try {
                process.emit(msg?.__op, msg);
            } catch (err) {
                logger.error("onBrodcast:", app.name, msg, err.stack);
            }

            lib.notifyWorkers(msg);
        });
    }

    if (app.repl.port > 0) {
        process.emit("repl:init", { port: app.repl.port });
    }

    process.on("config:init", lib.notifyWorkers);

    callback();
}

/**
  * Send a message to the system queue, all servers listen on such messages and broadcast it to their workers.
  * @param {object|string} msg
  * @param {function} [callback] - call after publish
  * @memberof module:app
  * @method broadcast
  * @example
  * app.broadcast("worker:restart")
  */

app.broadcast = function(msg, callback)
{
    if (typeof msg === "string") msg = { __op: msg };

    if (!app.systemQueue || !msg?.__op) {
        const err = new Error("unable to broadcast")
        logger.warn("broadcast:", app.name, app.systemQueue, msg, err.stack);
        return lib.tryCall(callback, err);
    }

    logger.debug("broadcast:", app.name, app.systemQueue, msg);
    modules.queue.publish(app.id, msg, { queueName: app.systemQueue }, callback);
}

require(__dirname + "/app/args")
require(__dirname + "/app/utils")

