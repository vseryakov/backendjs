/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const modules = require(__dirname + '/../modules');
const app = require(__dirname + '/../app');
const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');

/**
 * Install internal inspector for the logger, an alternative to the **util.inspect**
 *
 * @param {string|boolean} [val] - json for JSON output, true for lib.inspect or reset to default
 * @memberof module:app
 * @method setLogInspect
 */
app.setLogInspect = function(val)
{
    const json = val === "json";
    logger.setOptions({ json });
    logger.setInspect(json || lib.toBool(val) ? lib.inspect : null, app.logInspect);
}

/**
 * Set process and logger primary role if not empty
 * @param {string} [role] - primary role, set in lower case
 * @param {string|string[]} [roles] - replace all secondary roles if not empty
 * @returns {string} current role
 * @memberof module:app
 * @method setRole
 */
app.setRole = function(role, roles)
{
    if (role) {
        app.role = logger.role = lib.toString(role).toLowerCase();
    }
    if (roles?.length) {
        app.env.roles = lib.split(roles);
    }
    return app.role;
}

/**
 * Switch to new home directory, exit if we cannot, this is important for relative paths to work if used,
 * no need to do this in worker because we already switched to home directory in the server and all child processes
 * inherit current directory
 * Important note: If run with combined server or as a daemon then this MUST be an absolute path, otherwise calling
 * it in the spawned web server will fail due to the fact that we already set the home and relative path will not work after that.
 * @param {string} home - new home directory to chdir
 * @memberof module:app
 * @method setHome
 */
app.setHome = function(home)
{
    if ((home || app.home) && lib.isPrimary) {
        if (home) app.home = path.resolve(home);
        try {
            process.chdir(app.home);
        } catch (e) {
            logger.error('setHome: cannot set home directory', app.home, e);
            process.exit(1);
        }
        logger.dev('setHome:', app.role, app.home);
    }
    app.home = process.cwd();
}

/**
 * Set hostname and domain name
 * @param {string} [host] - new host name to set
 * @returns {string} - current host name
 * @memberof module:app
 * @method setHost
 */
app.setHost = function(host)
{
    if (typeof host === "string" && host) {
        app.domain = lib.domain(host);
        app.host = host.toLowerCase().split(".")[0];
    }
    return app.host;
}

/**
 * Return app instance signature to be used as tracking origin or source in the logs or events.
 * formatted as: `role:process pid:IP address:tag:current time`
 * @returns {string}
 * @memberof module:app
 * @method origin
 */
app.origin = function()
{
    return `${app.role}:${process.pid}:${app.ipaddr}:${app.env.tag || ""}:${lib.clock()}`;
}

/**
 * Kill all backend processes that match name and not the current process, each name will be appended to bkjs: to match
 * custom process title
 * @param {string|string[]} - name - process name(s) to kill
 * @memberof module:app
 * @method killBackend
 */
app.killBackend = function(name, signal, callback)
{
    if (typeof signal === "function") callback = signal, signal = null;
    if (!signal) signal = 'SIGTERM';

    name = lib.split(name).join("|");
    const filter = `^${app.id}: ${(name ? `(${name})`: "")}`;

    lib.findProcess({ filter }, (_err, list) => {
        logger.debug("killBackend:", app.name, filter, list);
        lib.forEach(list.map((x) => (x.pid)), (pid, next) => {
            try {
                process.kill(pid, signal)
            } catch (e) {
                logger.debug("killBackend:", name, pid, e)
            }
            setTimeout(() => {
                try {
                    process.kill(pid, "SIGKILL")
                } catch (e) {
                    logger.debug("killBackend:", app.name, name, pid, e)
                }
                next();
            }, 1000);
        }, callback);
    });
}

/**
 * Watch temp files and remove files that are older than given number of seconds since now, remove only files that match pattern if given
 * Options properties:
 * - path - root folder, relative or absolute
 * - age - number of seconds a file to be older to be deleted, default 1 day
 * - include - a regexp that specifies only files to be watched
 * - exclude - a regexp of files to be ignored
 * - nodirs - if 1 skip deleting directories
 * - depth - how deep to go, default is 1
 * @memberof module:app
 * @method watchTmp
 */
app.watchTmp = function(options, callback)
{
    if (typeof options === "function") callback = options, options = {};
    if (!options) options = {};
    const age = lib.toNumber(options.age, { dflt: 86400 }) * 1000;
    const exclude = options.exclude && lib.toRegexp(options.exclude);
    const include = options.include && lib.toRegexp(options.include);

    logger.debug("watchTmp:", app.name, options);
    const now = Date.now();
    lib.findFile(options.path, { details: 1, include, exclude, depth: options.depth || 1 }, (err, files) => {
        if (err) return callback ? callback(err) : null;

        files = files.filter(file => {
            if (options.nodirs && file.isDirectory()) return 0;
            if (now - file.mtime < age) return 0;
            return 1;
        });
        lib.forEachSeries(files, (file, next) => {
            logger.info('watchTmp:', app.name, "delete:", age, file.file, lib.toDuration(file.mtime, { age: 1 }), "old");

            fs.rm(file.file, { recursive: true, force: true }, (err) => {
                if (err && err.code !== "ENOENT") logger.error('watchTmp:', app.name, file.file, err);
                next();
            });
        }, callback);
    });
}

/**
 * Parse a module and method from the given string, the format is `module.method`.
 * @param {string} name
 * @returns {array} empty if invalid or not found or `[context, method]`
 * @memberof module:app
 * @method getMethodContext
 * @example
 * # app.getMethodContext("dfrefr")
 * []
 *
 * # app.getMethodContext("jobs.submit")
 * { context: { name: "job", ....}, method: "submit" }
 */
app.getMethodContext = function(name)
{
    const parts = lib.isString(name).split('.');
    const method = parts.at(-1);
    const context = modules[parts.slice(0, -1).join(".")];
    return typeof context?.[method] === "function" ? [context, method] : [];
}

/**
 * Run a method for every module, a method must conform to the following signature: **function(options, callback)** and
 * call the callback when finished. The callback second argument will be the parameters passed to each method, the options if provided can
 * specify the conditions or parameters which wil be used by the **runMethods**** only.
 *
 * The modules's **dependencies** property defines the position in the modules list and thus determines the order of calling methods.
 * The property contains other module name this module depend on, i.e. it must be placed after it.
 * if **dependencies** starts with **-** it means place this module before the other module.
 * A single __-__ means place it at the beginningh of the list.
 * A single __*__ means place it at the end of the list.
 *
 * @param {string} name - method name
 * @param {any} data - specific data passed to methods
 * @param {object} [options] - additional options to control method execution
 * @param {regexp} [options.allow] - regexp with allowed modules
 * @param {regexp} [options.disallow] - regexp with disallowed modules
 * @param {boolean} - [options.stopOnError] - on first error stop and return, otherwise all errors are ignored and all modules are processed
 * @param {function} [options.stopFilter] - a function(data, options) that must return true in order to stop execution of other methods
 * @param {string} - [options.logger_error] - logger level, if not specified an error with status 200 will be reported with log level 'info' and other errors with level 'error'
 * @param {object} - [options.logger_inspect] - an object with inspect options to override current inspect parameters
 * @param {array} - [options.logger_allow] - a list of properties allowed in the log on error, this is to prevent logging too much or sensitive data
 * @param {boolean} - [options.parallel] - if true run methods for all modules in parallel using lib.forEach
 * @param {number} - [options.concurrency] - if a number greater than 1 run that many methods in parallel using lib.forEachLimit
 * @param {boolean} - [options.sync] - if true treat methods as simple functions without callbacks, methods MUST NOT call the second callback argument but simply return
 * @param {boolean} - [options.direct] - if true call all methods directly otherwise via setImmediate,
 * for debugging pruposes it can be set globally via env variable BKJS_RUNMETHODS_DIRECT
 * @param [callback] - function to be called at the end
 * @memberof module:app
 * @method runMethods
 */
app.runMethods = function(name, data, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (!app._modules) app.sortModules();

    if (!app._methods) app._methods = lib.objCreate();
    let mods = app._methods[name];
    if (!Array.isArray(mods)) {
        mods = app._methods[name] = app._modules.filter((mod) => (modules[mod] && typeof modules[mod][name] === "function"));
    }

    const allow = lib.isRegExp(options?.allow) || app.modules.methods[name];
    if (allow) mods = mods.filter((x) => (allow.test(x)));

    const disallow = lib.isRegExp(options?.disallow) || app.modules.nomethods[name];
    if (disallow) mods = mods.filter((x) => (!disallow.test(x)));

    const direct = options?.direct || app.runMethodsDirect || process.env.BKJS_RUNMETHODS_DIRECT && true;

    logger.debug("runMethods:", name, mods);

    if (options?.sync) {
        const stop = lib.isFunc(options.stopFilter);
        for (const m of mods) {
            logger.debug("runMethod:", name, m);
            modules[m][name](data, options);
            if (stop?.(data, options)) break;
        }
        lib.tryCall(callback);
    } else

    if (options?.parallel) {
        lib.forEach(mods, (mod, next) => {
            runMethod(mod, name, data, options, next);
        }, callback, direct);
    } else

    if (options?.concurrency > 1) {
        lib.forEachLimit(mods, options.concurrency, (mod, next) => {
            runMethod(mod, name, data, options, next);
        }, callback, direct);
    } else {
        lib.forEachSeries(mods, (mod, next) => {
            runMethod(mod, name, data, options, next);
        }, callback, direct);
    }
}

/**
 * Async version of {@link module:app.runMethods}
 * @returns {undefined|Error|object} - an error
 * @memberof module:app
 * @method arunMethods
 * @async
 */

app.arunMethods = function(name, data, options)
{
    return new Promise((resolve, _reject) => {
        app.runMethods(name, data, options, (err) => {
            resolve(err);
        });
    });
}

/**
 * Run a method for the given module
 * @param {string} mod - module name
 * @param {string} name - method name
 * @param {any|object} data - data for the method
 * @param {object} options - additional options to control method execution
 * @param {array} [options.logger_allow] - list of properties to be logged only on error instead of data
 * @param {string} [options.logger_error] - logger level for error reporting
 * @param {boolean} [options.stopOnError] - if true return an error in the callback to stop processing other methods
 * @param {function} [options.stopFilter] - a function that must return true in order to stop execution other methods
 * @param {function} [callback] - function to be called at the end
 * @returns {undefined}
 * @memberof module:app
 * @method runMethod
 *
 */
function runMethod(mod, name, data, options, callback)
{
    logger.debug("runMethod:", name, mod);

    const ctx = modules[mod];
    if (typeof ctx?.[name] !== "function") {
        return callback({ status: 500, message: "invalid method", mod, name });
    }

    ctx[name](data, (err) => {
        if (err) {
            const o = lib.isArray(options?.logger_allow) ? options.logger_allow.reduce((a, b) => { a[b] = data?.[b]; return a }, {}) : data;
            logger.logger(options?.logger_error || "error", "runMethod:", name, mod, err, o);
            if (options.stopOnError) {
                return callback(err);
            }
        }
        const stopFilter = lib.isFunc(options?.stopFilter);
        callback(stopFilter?.(data, options) ? { code: "stop" } : null);
    });
}

/**
 * Adds reference to the objects in the core for further access.
 * This is used in the core to register all internal modules and makes it available in the shell and in the {@link module:modules} object.
 *
 * If module name starts with underscore it is silently ignored. Empty names are not allowed and reported.
 *
 * Module name can contain dots, meaning to place the module under hierarchy of namespaces. Modules can be placed under existing
 * modules, the context is still separate for each module.
 *
 * Also this is used when creating modular backend application by separating the logic into different modules, by registering such
 * modules with the core it makes the module a first class citizen in the backendjs core and exposes all the callbacks and methods.
 *
 * @memberof module:app
 * @method addModule
 * @param {object[]} any - modules to add
 *
 * @example
 *
 *  const { modules } = require("backendjs");
 *  const mymod = { name: "billing.invoices", request: () => { ... } }
 *  app.addModule(mymod);
 *
 *  modules.billing.invoices.request({ ... });
 *
 * @example <caption>The module below will register API routes and some methods</caption>
 *
 *  const { api, core } = require("backendjs");
 *  const mymod = { name: "mymod" }
 *  exports.module = mymod;
 *  app.addModule(mymod);
 *
 *  mymod.configureMiddleware = function(options, callback) {
 *     api.app.all("/mymod", (context) => {
 *          context.json({});
 *     });
 *  }
 *
 * @example
 * In the main app.js just load it and the rest will be done automatically, i.e. routes will be created ...
 *
 *       const mymod = require("./mymod.js");
 *
 * Running the shell will make the object **mymod** available
 *
 *       ./app.sh -shell
 *       > mymod
 *         { name: "mymod" }
 */
app.addModule = function(...args)
{
    for (const mod of args) {
        let root = modules;
        if (!mod?.name || typeof mod?.name !== "string") {
            console.trace("addModule:", "missing name", mod);
            continue
        }
        const name = mod.name.trim();
        if (name[0] === "_") continue;
        if (root[mod.name]) {
            console.trace("addModule:", "already registered", name);
            continue
        }
        root[name] = mod;
        if (!name.includes(".")) continue;

        // Create empty intermediate objects
        const names = name.split(".");
        while (names.length) {
            const part = names.shift().trim();
            if (!part) continue;
            if (names.length) {
                if (root[part] === undefined) {
                    root[part] = lib.objCreate();
                }
                if (!lib.isObject(root[part])) {
                    console.trace("addModule:", "non-object", part, "in", name);
                    break;
                }
                root = root[part];
            } else {
                if (root[part] !== undefined) {
                    console.trace("addModule:", "property exists", part, "in", name);
                    break;
                }
                root[part] = mod;
            }
        }
    }
}

/**
 * Dynamically load services from the specified directory.
 *
 * The modules are loaded using **require** as a normal nodejs module.
 *
 * This is a synchronous function so it is supposed to be
 * called on startup, not dynamically during a request processing.
 *
 * System default is to load all *.js files that do not start with underscore.
 *
 * Only files from top level are loaded by default unless the depth is provided. {@link module:app.app.addModule addModule} is called automatically,
 * it uses {@link module:lib.lib.findFileSync findFileSync} to locate the modules, options **depth**, **include or **exclude** can be provided
 *
 * Each module is put in the top level **modules** registry by name, the name must be defined as property **name**,
 * modules with empty name will be ignored.
 *
 * Module names starting with underscore will not be added to the registry.
 *
 * If a module name contains dots it means nested hierarchy, all intermediate objects will be created automatically. Nested
 * names allow a better separation of modules and name collisions.
 *
 * **Caution must be taken for module naming, it is possible to override any default bkjs module which will result in unexpected behaviour**
 *
 * The following module properties are reserved and used by the backendjs:
 * - **name** - module name
 * - **dependencies** - dependent module name
 *   - `mod` - place after the module "mod"
 *   - `-mod` to be placed before module "mod"
 *   - `-` - a single - means place at the beginning
 *   - `*` a single * means place at the end
 * - **args** - list of config parameters
 * - **tables** - table definitions
 *
 * @memberof module:app
 * @method loadModules
 * @param {string} dir - name of directory containing modules
 * @param {number} [options.depth] - how deep to look for modules
 * @param {regexp} [options.include] - regexp to match files to load only, default is .js$
 * @param {regexp} [options.exclude] - regexp what files or paths to exclude, default is ^_
 * @returns {string[]} a list of all loaded module names
 *
 * @example
 *  // load all modules from the local relative directory
 *  app.loadModules("modules")
 */
app.loadModules = function(dir, options)
{
    logger.debug("loadModules:", dir, options);

    const mods = [];
    const opts = {
        types: "f",
        depth: options?.depth || 1,
        include: options?.include,
        exclude: options?.exclude,
    };
    lib.findFileSync(path.resolve(dir), opts).sort().forEach((file) => {
        try {
            const mod = require(file);
            // Empty module means a mixin, to be listed need the name defined
            if (mod.name) {
                mods.push(mod);
            }
            logger.debug("loadModules:", app.role, file, mod.name, mod.name ? "loaded" : "ignored");
        } catch (e) {
            logger.error("loadModules:", app.role, file, options, e.stack);
            if (options?.stopOnError) process.exit(1);
        }
    });
    for (const m of mods) {
        app.addModule(m);
    }
    app._modules = undefined;
    return mods.map(x => x.name);
}

/**
 *  Sort modules according to the **dependencies** property.
 * @memberof module:app
 * @method sortModules
 */
app.sortModules = function()
{
    app._modules = [];
    const dependencies = {};

    // Collect all dependencies into groups
    for (const m in modules) {
        app._modules.push(m);
        let d = modules[m].dependencies;
        if (typeof d === "string" && d) {
            if (d[0] === "-" && d.length > 1) d = d.substr(1);
            if (!dependencies[d]) dependencies[d] = [];
            dependencies[d].push(m);
        }
    }

    // Sort groups
    const groups = Object.keys(dependencies).map((key, pos) => {
        Object.keys(dependencies).forEach((x, j) => {
            if (dependencies[x].includes(key)) pos += j;
        });
        return { key, pos, dependencies: dependencies[key] };
    }).sort((a, b) => (a.pos - b.pos));

    // Sort modules by group
    for (const g of groups) {
        for (const m of g.dependencies) {
            const d = modules[m].dependencies;
            let j;
            if (d[0] === "-") {
                j = d.length === 1 ? 0 : app._modules.indexOf(d.substr(1));
                if (j === -1) continue;
            } else
            if (d === "*") {
                j = app._modules.length + 1;
            } else {
                j = app._modules.indexOf(d);
                if (j === -1) continue;
                j++;
            }
            const i = app._modules.indexOf(m);
            if (i === -1 || i === j) continue;
            app._modules.splice(i, 1);
            app._modules.splice(j, 0, m);
        }
    }
}

/**
 * Load NPM packages and auto configure paths from each package.
 * **bkjs.conf** in the root of the package will be loaded as a config file.
 * @memberof module:app
 * @method loadPackages
 * @param {String|Array} list - list of packages to load
 * @param {Object} options - an object with optional parameters
 * @returns {String} all config files for all packages concatenated
 */
app.loadPackages = function(list, options)
{
    logger.debug("loadPackages:", list, options);

    let config = "";
    for (const pkg of lib.split(list)) {
        try {
            const mod = require.resolve(pkg).replace(/(node_modules\/[^/]+)\/(.+)/,"$1/");
            app.packages[pkg] = { path: mod };
            const cfg = lib.readFileSync(mod + app.config);
            if (cfg) {
                config = config + "\n" + cfg;
                app.packages[pkg].config = 1;
            }
            for (const p in app.path) {
                if (lib.statSync(mod + p).isDirectory()) {
                    app.path[p].push(mod + p);
                    app.packages[pkg][p] = 1;
                }
            }
            const json = lib.readFileSync(mod + "package.json", { json: 1, logger: "error", missingok: 1 });
            if (json.version) {
                app.packages[pkg].version = json.version;
            }
            logger.debug("loadPackages:", "npm package:", pkg, app.packages[pkg]);
        } catch (e) {
            logger.error("loadPackages:", "npm package:", pkg, e);
        }
    }
    return config;
}

