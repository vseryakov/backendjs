/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const modules = exports.modules = require(__dirname + '/modules');
exports.logger = require(__dirname + '/logger');
const lib = exports.lib = require(__dirname + '/lib');
exports.metrics = require(__dirname + '/metrics');
exports.cache = require(__dirname + '/cache');
exports.queue = require(__dirname + '/queue');
exports.aws = require(__dirname + '/aws');
exports.db = require(__dirname + '/db');
exports.sql = require(__dirname + '/db/sql');
exports.push = require(__dirname + '/push');
exports.files = require(__dirname + '/files');
const app = exports.app = require(__dirname + '/app');

exports.sendmail = require(__dirname + '/sendmail');
exports.stats = require(__dirname + '/stats');
exports.api = require(__dirname + '/api');
exports.jobs = require(__dirname + '/jobs');
exports.events = require(__dirname + '/events');

exports.DbPool = require(__dirname + '/db/pool');
exports.DbRequest = exports.db.Request;

exports.shell = Object.setPrototypeOf({
    name: "shell",
    help: [],
    commands: Object.setPrototypeOf({}, null),
    cmdIndex: 1,
}, null);

for (const p in exports) {
    if (p !== "modules") app.addModule(exports[p]);
}

const mods = [
    "/api/ws",
    "/api/users",
    "/api/acl",
    "/api/session",
    "/api/token",
    "/api/passkey",
    "/middleware/proxy",
    "/middleware/routing",
    "/middleware/csrf",
    "/middleware/trace",
    "/middleware/limiter",
    "/middleware/cors",
    "/middleware/jwt",
    "/middleware/sso",
    "/middleware/idp",
    "/middleware/body",
    "/middleware/multipart",
    "/middleware/users",
    "/middleware/validate",
    "/middleware/static",
    "/files/file",
    "/files/s3",
   ];

for (const p of mods) {
    app.addModule(require(__dirname + p))
}

exports.middleware = exports.modules.middleware;

const _internal = new Set(Object.keys(modules).map(x => modules[x]));
app.isInternalModule = function(mod) {
    return _internal.has(mod);
}

// Run the main server if we execute this as a standalone program
if (require.main === module) {
    exports.app.start({
        api: lib.isArg("-api"),
        shell: lib.isArg("-shell"),
        watch: lib.isArg("-watch"),
    });
}
