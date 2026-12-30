/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const util = require('node:util');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const modules = require("../modules");
const { app, aws, lib, api, jobs, events, shell, stats } = modules;

shell.help.push(
    "-help-config - show all config parameters",
    "-exit - exit shell",
    "-exit-timeout N - delay exit for N milliseconds",
    "-show-info - show app and version information",
    "-show-args ... - show collected query and args for debugging purposes",
    "-run-file FILE.js - load a script and run it if it exports run function",
    "-run-method MOD.METHOD - run a method from a module",
    "-run-config FILE - load a config file",
    "-run-api - initialize web server inside the server shell only",
    "-run-worker - initialize job worker in server shell only",
    "-run-ipc - initialize all cache clients in all shells",
    "-run-jobs - initialize jobs in server and workers",
    "-fetch -url URL [-method GET|POST] [-raw] [-user ID|LOGIN] [-csrf URL] [-hdr name=value] [-cookie name=value] [-aws service] param value param value ... - send API request to the server specified in the url as user specified by login or id, resolving the user is done directly from the current db pool, param values should not be url-encoded",
    "-log-watch - run logwatcher and exit, send emails in case any errors found",
    "-submit-job -job NAME [-option value ...] param value... - submit a job, all params without dashes will be passed to the job handler, all options with dashes will be passed in options",
    "-stats [-age S] [-interval S] [-groups tag] [-fields host_cpu_util] [-raw] [-count N] [-since DATE] [-before DATE] - show aggregated stats from bk_stats table",
);

// Exit and write to the console a message or error message if non empty
shell.exit = function(err, _msg)
{
    shell.log(...arguments);
    if (lib.isArg("-noexit")) return;
    setTimeout(() => { process.exit(err ? 1 : 0) }, shell.exitTimeout);
}

// Exit with error code and dump all arguments to the stderr, backtrace as well
shell.die = function(...args)
{
    for (const a of args) {
        console.error(!a ? "" : util.inspect(a, { depth: 10, showHidden: true, compact: 10 }).split("\n").map((x) => ("   " + x)).join("\n"));
    }
    var e = {};
    Error.stackTraceLimit = 32;
    Error.captureStackTrace(e, shell.die);
    console.error(e.stack.replace("Error", "Backtrace:"), "\n");
    process.exit(1);
}

shell.log = function(...args)
{
    for (const arg of args) {
        if (arg === undefined || arg === null || arg === "") continue;
        console.log(util.inspect(arg, { depth: null, showHidden: true, compact: 10 }));
    }
}

shell.jsonFormat = function(...args)
{
    for (const arg of args) {
        if (arg === undefined || arg === null || arg === "") continue;
        console.log(lib.jsonFormat(arg, { preset: "compact", ignore: app.logInspect.ignore }));
    }
}

// Returns an object with all command line params that do not start with dash(-), treat 2 subsequent parms without dashes as name value pair
shell.getQuery = function(options)
{
    var query = {};
    var index = typeof options?.index === "number" ? options.index : shell.cmdIndex;
    for (let i = index + 2; i < process.argv.length; i++) {
        const a = process.argv[i - 1], b = process.argv[i];
        if (a[0] === '-' && b[0] !== '-') i++; else
        if (a[0] !== '-' && b[0] !== '-') query[a] = b, i++;
    }
    return query;
}

/**
 * Returns a list with all command line params that do not start with dash(-),
 * only the trailing arguments will be collected.
 */
shell.getQueryList = function(options)
{
    var query = [];
    var index = typeof options?.index === "number" ? options.index : shell.cmdIndex;
    for (let i = process.argv.length - 1; i > index; i--) {
        const a = process.argv[i - 1], b = process.argv[i];
        if (a[0] === "-" && i - 1 !== index) break;
        query.unshift(b);
    }
    return query;
}

/**
 * Returns an object with all command line params starting with dash set with the value if the next param does not start with dash or 1.
 * By sefault all args are stored as is with dashes, if `options.camel`` is true then all args will be stored in camel form,
 * if `options.underscore is true then all args will be stored with dashes converted into underscores.
 * `options.index` can be used to get the args from any position
 */
shell.getArgs = function(options)
{
    var query = {};
    var index = typeof options?.index === "number" ? options.index : shell.cmdIndex;
    for (let i = process.argv.length - 1; i > index + 1; i--) {
        const a = process.argv[i - 1], b = process.argv[i];
        if (b[0] === '-') {
            query[options?.camel ? lib.toCamel(b.substr(1)) :
                  options?.underscore ? b.substr(1).replace(/-/g, "_") :
                  b.substr(1)] = 1;
        } else

        if (a[0] === '-') {
            query[options?.camel ? lib.toCamel(a.substr(1)) :
                  options?.underscore ? a.substr(1).replace(/-/g, "_") :
                  a.substr(1)] = b || 1, i--;
        }
    }
    return query;
}

// Return an argument by name from the options, options may contain parameters in camel form or with underscores, both formats will be checked
shell.getOption = function(name, options)
{
    return name && options ? options[lib.toCamel(name.substr(1))] || options[name.substr(1).replace(/-/g, "_")] : undefined;
}

// Return first available value for the given name, options first, then command arg and then default,
shell.getArg = function(name, options, dflt)
{
    return decodeURIComponent(String(shell.getOption(name, options) || lib.getArg(name, dflt))).trim();
}

shell.getArgInt = function(name, options, dflt)
{
    return lib.toNumber(shell.getArg(name, options, dflt));
}

// Returns a list of all values for the given argument name, it handles duplicate arguments with the same name
shell.getArgList = function(name, options)
{
    if (!name) return [];
    const arg = shell.getOption(name, options);
    if (arg) return Array.isArray(arg) ? arg : [ arg ];
    const list = [];
    for (let i = 1; i < process.argv.length - 1; i++) {
        if (process.argv[i] === name && process.argv[i + 1][0] !== "-") list.push(process.argv[i + 1]);
    }
    return list;
}

shell.isArg = function(name, options)
{
    return typeof shell.getOption(name, options) !== "undefined" || lib.isArg(name);
}

shell.loadFile = function(file)
{
    var mod;
    file = lib.sanitizePath(file);
    if (!/\.js$/.test(file)) file += ".js";
    if (fs.existsSync(file)) mod = require(path.resolve(file)); else
    if (fs.existsSync(app.cwd + "/" + file)) mod = require(app.cwd + "/" + file); else
    if (!mod &&fs.existsSync(app.home + "/" + file)) mod = require(app.home + "/" + file); else
    if (!mod && fs.existsSync(__dirname + "/../" + file)) mod = require(__dirname + "/../" + file);
    if (!mod) app.path.modules.forEach((x) => { if (!mod && fs.existsSync(x + "/../" + file)) mod = require(x + "/../" + file) });
    if (!mod) return shell.exit("file not found " + file);
    return mod;
}

shell.commands.exit = function()
{
    shell.exit();
}

shell.commands.help = function()
{
    for (const i in shell.help) console.log("  ", shell.help[i]);
    shell.exit();
}

shell.commands.helpConfig = function()
{
    console.log("# Config parameters");

    Object.keys(modules).sort().forEach((n) => {
        if (!modules[n].args) return;

        console.log(`## ${modules[n].name}`);
        console.log("See {@link module:" + modules[n].name.replace(".", "/") + "}");

        modules[n].args.forEach((y) => {
            if (!y.name || !y.descr) return;
            console.log("### ", n.replace(".", "-") + "-" + y.name, "\n---- ");
            console.log(y.descr, "  ");
            if (y.type) {
                console.log("Type: " + y.type, "  ");
            }
            var name = y.name;
            if (y.strip) name = name.replace(y.strip, "");
            if (!y.no_camel) name = lib.toCamel(name, y.camel || "-");
            var dflt = lib.objGet(modules[n], name);
            if (dflt && typeof dflt !== "function") {
                console.log("Default: " + JSON.stringify(dflt), "  ");
            }
            if (y.example) {
                console.log(`Example:\n\`\`\`\n${y.example}\n\`\`\`\n`);
            }
        });
    });
    process.exit(0);
}

// App version
shell.commands.showInfo = function(_options)
{
    var info = {
        home: app.home,
        host: app.host,
        ipaddr: app.ipaddr,
        config: app.config,
        env: app.env,
        path: app.path,
        packages: app.packages,
        modules: app._modules,
    };
    shell.jsonFormat(info);
    shell.exit();
}


shell.commands.showArgs = function(_options)
{
    console.log("query:", shell.getQuery());
    console.log("options:", shell.getArgs());
    shell.exit();
}

/**
 * Load a module and optionally execute it
 *
 * @example
 *
 * const { app } = require("backendjs")
 * app.test = 123;
 * exports.run = function() {
 *   console.log("run");
 * }
 * exports.newMethod = function() {
 *   console.log(app.env.version, "version");
 * }
 *
 * // Save into a file a.js and run
 *
 *   bksh -run-file a.js
 *
 * // In the shell now it has new methods be executed
 *
 * > shell.newMethod()
 *
 * @memberof module:shell
 * @method runFile
 */
shell.commands.runFile = function(options)
{
    var file = shell.getArg("-run-file", options);
    if (!file) return shell.exit("-run-file argument is required");
    const mod = shell.loadFile(file);
    // Exported functions are set in the shell module
    for (const p in mod) if (typeof mod[p] === "function") shell[p] = mod[p];
    if (typeof mod.run === "function") mod.run(options);
    return "continue";
}

// Load a config file
shell.commands.runConfig = function(options)
{
    var file = shell.getArg("-run-config", options);
    if (!file) return shell.exit("-run-config argument is required");
    const args = lib.readFileSync(file, { cfg: 1 });
    app.parseArgs(args, 0, file);
    app.parseArgs(process.argv, 0, "cmdline");
    return "continue";
}

shell.commands.runMethod = function(options)
{
    const name = shell.getArg("-run-method", options);
    if (!name) return shell.exit("-run-method argument is required");

    const func = lib.objGet(modules, name);
    if (typeof func !== "function") shell.exit("invalid method");

    const res = func(options, lib.log);
    if (util.types.isPromise(res)) {
        res.then(null, lib.log);
    }
    return "continue";
}

// Run API server inside the shell
shell.commands.runApi = function(_options)
{
    if (lib.isPrimary) api.init();
    return "continue";
}

// Dump API routes inside the shell
shell.commands.dumpApi = function(_options)
{
    api.app.dump();
    return "continue";
}

// Run jobs workers inside the shell
shell.commands.runJobs = function(_options)
{
    if (lib.isPrimary) {
        jobs.initServer();
    } else {
        jobs.initWorker();
    }
    return "continue";
}

// Run jobs workers inside the shell
shell.commands.runWorker = function(_options)
{
    if (lib.isPrimary) jobs.initWorker();
    return "continue";
}

// Run event workers inside the shell
shell.commands.runEvents = function(_options)
{
    events.initWorker();
    return "continue";
}

// Run logwatcher and exit
shell.commands.logWatch = function(_options)
{
    const mod = require(__dirname + '/../../dist/logwatcher');
    mod.run(shell.exit);
}

/**
 * Shell command: `fetch`
 *
 * Sends an HTTP request using {@link lib.fetch} with optional BackendJS-style API signing,
 * CSRF token bootstrap, custom headers/cookies, and response shaping/formatting.
 *
 * Request inputs:
 * - Request data is taken from {@link shell.getQuery}:
 *   - If `-method` is provided (i.e. non-empty), the query becomes `postdata`
 *   - If `-method` is not provided, the query becomes URL `query` params
 *
 * Options:
 * - `-url <url>`: Target URL to request.
 * - `-method <verb>`: HTTP method (e.g. `POST`, `PUT`). When set, query data is sent as body (`postdata`).
 * - `-user <id>`: Load user record via `api.users.get(id)` and use its `login/secret` for request signing.
 * - `-hdr k=v` (repeatable): Adds custom request headers.
 * - `-cookie k=v` (repeatable): Adds custom request cookies.
 * - `-aws service` sign as AWS service
 *
 * Response output controls:
 * - `-raw`: print raw response body (`rc.data`) and include response headers (`rc.resheaders`) in output.
 * - `-json`: print parsed response object (`rc.obj`) as a JSON string.
 * - `-select a,b.c,...`: reduce the parsed response object to only the specified fields/paths.
 * - `-flatten`: flatten the parsed response object into dot-notation keys.
 *
 * Signing behavior:
 * - When a user is loaded (`-user`) and has `login/secret`, a `signer` hook is provided to `lib.fetch` to create a session cookie
 *
 * Control flow:
 * - Runs as a 3-step async series:
 *   1) Optional user lookup
 *   3) Main request fetch + output formatting
 * - Terminates via {@link shell.exit} on completion or error.
 *
 * @function fetch
 * @memberof module:shell
 * @param {string[]|Object} options CLI options/args for the command.
 */
shell.commands.fetch = function(options)
{
    var query = shell.getQuery();
    var url = shell.getArg("-url", options);
    var method = shell.getArg("-method", options);
    var login = shell.getArg("-user", options);
    var select = lib.split(shell.getArg("-select", options));
    var json = shell.isArg("-json", options);
    var raw = shell.isArg("-raw", options);
    var service = shell.isArg("-aws", options);
    var flatten = shell.isArg("-flatten", options)
    var headers = shell.getArgList("-hdr", options).reduce((x, y) => { y = y.split("="); x[y[0]] = y[1]; return x }, {});
    var cookies = shell.getArgList("-cookie", options).reduce((x, y) => { y = y.split("="); x[y[0]] = y[1]; return x }, {});
    lib.series([
        function(next) {
            if (!login) return next();
            api.users.get(login, (err, row) => {
                if (err || !row) return shell.exit(err, "ERROR: no user found with this id: " + login);
                next(null, row);
            });
        },
        function(_next, user) {
            var opts = {
                method,
                postdata: method && query,
                query: !method && query,
                headers,
                cookies,
                signer() {
                    if (user) {
                        const ctx = new api.RequestContext(null, new http.ServerResponse({}));
                        api.session.create(ctx, user);
                        this.headers[api.session.header] = ctx.res.getHeader("Set-Cookie");
                    } else

                    if (service) {
                        this.service = service;
                        aws.signer.call(this);
                    }
                }
            };
            lib.fetch(url, opts, (err, rc) => {
                if (err) shell.exit(err);
                if (select.length) {
                    const obj = Object.create(null);
                    for (const i in select) lib.objSet(obj, select[i], lib.objGet(rc.obj, select[i]));
                    rc.obj = obj;
                }
                if (flatten) rc.obj = lib.flatten(rc.obj);
                shell.exit(err, raw ? rc.data : json ? lib.stringify(rc.obj) : rc.obj, raw ? rc.resheaders : null);
            });
        },
    ], null, true);
}

// Send API request
shell.commands.submitJob = function(options)
{
    var job = shell.getArg("-job", options);
    if (!job) return shell.exit("-job argument is required");
    var opts = shell.getArgs();
    var query = shell.getQuery();
    opts.job = undefined;
    jobs.submit({ job: { [job]: query } }, opts, shell.exit)
}

/**
 * Shell command: `stats`
 *
 * Queries Elasticsearch-backed metrics via {@link stats.queryElasticsearch} and prints results.
 *
 * Options parsing:
 * - `-pool <name>`: Elasticsearch pool to use (default: `elasticsearch`)
 * - `-groups <list>`: Group-by fields (default: `tag`)
 * - `-tags <list>`: Tag filters
 * - `-tsize <n>`: Terms aggregation size (top N groups)
 * - `-ssize <n>`: Sub-aggregation size
 * - `-trim <n>`: Trim result sets (implementation-specific to stats module)
 * - `-timedelta <sec>`: Bucket size / time step in seconds (converted to ms)
 * - `-age <sec>`: How far back to query (default: 300s, converted to ms)
 * - `-interval <sec>`: Query/rollup interval in seconds (default: 60s, converted to ms)
 * - `-fields <list>`: Metric fields to query (default: `host_cpu_util`)
 * - `-count <n>`: Limit number of points/rows returned
 * - `-since <ts>`: Start timestamp (epoch seconds)
 * - `-before <ts>`: End timestamp (epoch seconds)
 * - `-columns <json>`: Optional columns configuration (JSON). Parsed with `lib.jsonParse`
 *
 * Output modes:
 * - `-raw`: prints the raw response object as JSON.
 * - default: formats each numeric series:
 *   - rounds each value
 *   - sorts values descending
 *   - joins them into a comma-separated string
 * - `-flatten`: flattens nested `rc.data` using `lib.flatten` before printing.
 * - prints a header line with relative time labels derived from `rc.timestamps`
 *   using `lib.toDuration(..., { age: 1, short: 1, round: 2 })`.
 * - `-info`: includes `rc.info` in the formatted output.
 *
 * Exits the shell process via `shell.exit(err)` when done.
 *
 * @param {string[]|Object} options Command-line args/options passed to the shell command.
 * @param {Function} callback Unused (kept for command signature compatibility).
 * @memberOf module:shell
 * @method stats
 */
shell.commands.stats = function(options, _callback)
{
    var opts = {
        pool: shell.getArg("-pool", options, "elasticsearch"),
        groups: shell.getArg("-groups", options, "tag"),
        tags: shell.getArg("-tags", options),
        tsize: shell.getArgInt("-tsize", options),
        ssize: shell.getArgInt("-ssize", options),
        trim: shell.getArgInt("-trim", options),
        timedelta: shell.getArgInt("-timedelta", options) * 1000,
        age: shell.getArgInt("-age", options, 300) * 1000,
        interval: shell.getArgInt("-interval", options, 60) * 1000,
        fields: shell.getArg("-fields", options, "host_cpu_util"),
        count: shell.getArgInt("-count", options),
        since: shell.getArgInt("-since", options),
        before: shell.getArgInt("-before", options),
        columns: lib.jsonParse(shell.getArg("-columns", options), { empty: 1, logger: "error" }),
    }

    stats.queryElasticsearch(opts, (err, rc) => {
        if (!err) {
            if (shell.isArg("-raw")) {
                shell.jsonFormat(rc);
            } else {
                for (const k in rc.data) {
                    for (const p in rc.data[k]) {
                        rc.data[k][p] = rc.data[k][p].map((x) => (Math.round(x))).sort((a, b) => (b - a)).join(", ");
                    }
                }
                if (shell.isArg("-flatten")) {
                    rc.data = lib.flatten(rc.data);
                }
                const header = "# key, fields, " + rc.timestamps.map((x) => (lib.toDuration(x, { age: 1, short: 1, round: 2 }))).join(", ");
                shell.jsonFormat(header, rc.data, rc.rows, shell.isArg("-info") ? rc.info : "");
            }
        }
        shell.exit(err);
    });
}


