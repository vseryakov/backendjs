/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

/**
  * @module api/acl
  */

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const Router = require(__dirname + '/Router');

const mod =

/**
 * ACL for access authorization.
 *
 * Each ACL is a list of route paths with a name,
 * methods can be any valid HTTP verb method, in any case, separated by comma,
 * use * for all methods
 *
 * ACLs are grouped by a role, at least one must match in order to succeed.
 *
 * NOTE: the module uses the Router to match paths, not regexps so the match `/path/*` inclusive need to
 * add both `/path` and `/path/*`
 *
 * ### To define an ACL named **test** with endpoints and allow it for user but not intern roles:
 * ```
 * api-acl-add-get,post-test = /path1, [/path2]...
 *
 * api-acl-allow-user = test
 * api-acl-deny-intern = test
 * ```
 * The user and intern roles are defined in the {@link DbUser} table, see {@link module:api/users}
 *
 * @example <caption>all authenticated users regardless of roles can use `*` as the ACL name,
 * used in {@link module:middleware/users.authorize}</caption>
 *
 * api-acl-add-*-* = /*
 * api-acl-add-get-* = /auth
 *
 * @example <caption>only admins can access /admin endpoints</caption>
 * api-acl-allow-admin = admins
 * api-acl-add-get,post,put,delete-admins = /admin/*
 *
 * @Example <caption>users can access /users but not /users/billing</caption>
 * api-acl-allow-user = auth, users, -users_deny
 * api-acl-add-*-users = /user, /user/*
 *
 * api-acl-add-*-users_deny = /user/billing
 *
 */

module.exports = {
    name: "api.acl",
    args: [
        { name: "add-([a-z,*]+)-([a-z0-9_*]+)", type: "list", no_camel: 1, ephemeral: 1, onupdate, descr: "Add a path or a list of paths for methods to the named ACL which can be used in allow/deny rules per role", example: "api-acl-add-*-admins = /admin/*" },
        { name: "deny-([a-z0-9_]+)", type: "list", obj: "deny", array: 1, sort: 1, descr: "Match all regexps from the specified acls to deny access for the specified role", example: "api-acl-deny-user = admins,billing" },
        { name: "allow-([a-z0-9_]+)", type: "list", obj: "allow", array: 1, sort: 1, descr: "Match all regexps from the specified acls for allow access for the specified role", example: "api-acl-allow-staff = admins,support,-billing" },
        { name: "reset", type: "callback", callback(v) { if (v) this.reset() }, descr: "Reset all acls" },
    ],
    router: new Router(),
    allow: lib.objCreate(),
    deny: lib.objCreate(),
};

function onupdate(paths, options)
{
    if (!paths?.length) return;

    const [, methods, name] = options.matches;

    for (const method of lib.split(methods)) {
        for (const path of paths) {
            mod.router.add(method, path, name);
        }
    }
}

/**
 * Reset all acls
 * @memberof module:api/acl
 * @method reset
 */
mod.reset = function()
{
    mod.router.reset();
    mod.allow = lib.objCreate();
    mod.deny = lib.objCreate();
}


/**
 * Check the path against given list of ACL names, if a name starts with `-` it means negative match,
 * the check fails immediately and returns null
 * @param {string} method
 * @param {string} path
 * @param {string|string[]} acls
 * @returns {undefined|null|string} - matched positive acl
 * @memberof module:api/acl
 * @method isMatched
 * @example
 * api.acl.isMatched(context.method, context.path, "*");
 * api.acl.isMatched(context.method, context.path, ["user", "-intern"]);
 * api.acl.isMatched(context.method, context.path, "admin");
 */

mod.isMatched = function(method, path, acls)
{
    if (!path) return;
    if (typeof acls === "string") acls = [acls];
    if (!Array.isArray(acls)) return;

    const routes = mod.router.find(method, path);
    logger.debug("isMatched:", mod.name, method, path, acls, routes);

    if (!routes.length) return;

    for (const acl of acls) {
        const name = acl[0] === "-" ? acl.substr(1) : acl;
        if (routes.some(r => r.route?.handler === name)) {
            return acl[0] === "-" ? null : acl;
        }
    }
}

/**
 * Check the path and roles against allowed ACLs
 * @param {string} method
 * @param {string} path
 * @param {string[]} roles
 * @returns {undefined|string} - matched role
 * @memberof module:api/acl
 * @method isAllowed
 * @example
 * api.acl.isAllowed(context.method, context.path, ["admin", "billing"])
 */
mod.isAllowed = function(method, path, roles)
{
    if (!mod.allow || !Array.isArray(roles)) return;
    for (const role of roles) {
        if (mod.isMatched(method, path, mod.allow?.[role])) {
            logger.debug("isAllowed:", mod.name, path, roles, "match", role, mod.allow[role]);
            return role;
        }
    }
}

/**
 * Check the path and roles against denied ACLs
 * @param {string} method
 * @param {string} path
 * @param {string[]} roles
 * @returns {undefinded|string} - matched role
 * @memberof module:api/acl
 * @method isDenied
 * @example
 * api.acl.isDenied(context.method, context.path, ["admin", "billing"])
 */
mod.isDenied = function(method, path, roles)
{
    if (!mod.deny || !Array.isArray(roles)) return;
    for (const role of roles) {
        if (mod.isMatched(method, path, mod.deny?.[role])) {
            logger.debug("isDenied:", mod.name, path, roles, "match", role, mod.deny[role]);
            return role;
        }
    }
}

