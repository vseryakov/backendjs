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

const mod =

/**
 * ACL for access authorization.
 *
 * Each ACL is a list of RegExps with a name,
 * methods can be any valid HTTP verb method, in any case, separated by comma,
 * use * for all methods
 *
 * ACLs are grouped by a role, at least one must match in order to succeed.
 *
 * ### To define an ACL named **test** with endpoints and allow it for user but not intern roles:
 * ```
 * api-acl-add-get,post-test = /url1|/url2...
 *
 * api-acl-allow-user = test
 * api-acl-deny-intern = test
 * ```
 * The user and intern roles are defined in the {@link DbUser} table, see {@link module:api/users}
 *
 * @example <caption>all authenticated users regardless of roles can use `*` as the ACL name,
 * used in {@link module:middleware/users.authorize}</caption>
 *
 * api-acl-add-*-* = ^/
 * api-acl-add-get-* = ^/auth
 *
 * @example <caption>only admins can access /admin endpoint</caption>
 * api-acl-allow-admin = admins
 * api-acl-add-get,post,put,delete-admins = ^/admin
 *
 * @Example <caption>users can access /users but not /users/billing</caption>
 * api-acl-allow-user = auth, users, -users_deny
 * api-acl-add-*-users = ^/user
 *
 * api-acl-add-*-users_deny = ^/user/billing
 *
 */

module.exports = {
    name: "api.acl",
    args: [
        { name: "add-([a-z,*]+)-([a-z0-9_*]+)", type: "regexpobj", obj: "acl", make: "$2", onupdate, descr: "Add a path pattern for methods to the named ACL which can be used in allow/deny rules per role", example: "api-acl-add-*-admins = ^/admin" },
        { name: "deny-([a-z0-9_]+)", type: "list", obj: "deny", array: 1, sort: 1, descr: "Match all regexps from the specified acls to deny access for the specified role", example: "api-acl-deny-user = admins,billing" },
        { name: "allow-([a-z0-9_]+)", type: "list", obj: "allow", array: 1, sort: 1, descr: "Match all regexps from the specified acls for allow access for the specified role", example: "api-acl-allow-staff = admins,support,-billing" },
        { name: "reset", type: "callback", callback(v) { if (v) this.reset() }, descr: "Reset all acls" },
    ],
    acl: lib.objCreate(),
    allow: lib.objCreate(),
    deny: lib.objCreate(),
};

function onupdate(value, options)
{
    const [, methods, name] = options.matches;
    if (methods !== "*" && mod.acl[name]) {
        mod.acl[name].methods = lib.arrayUpdate("add", mod.acl[name].methods, lib.split(methods, { upper: 1 }));
    }
}

/**
 * Reset all acls
 * @memberof module:api/acl
 * @method reset
 */
mod.reset = function()
{
    for (const p of ["acl", "allow", "deny"]) {
        for (const k in this[p]) this[p][k] = undefined;
    }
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

    for (const acl of acls) {
        if (typeof acl !== "string") continue;
        const rx = this.acl?.[acl[0] === "-" ? acl.substr(1) : acl];
        if (rx && lib.testRegexpObj(path, rx)) {
            if (rx.methods?.length && !rx.methods.includes(method)) continue;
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
    if (!this.allow || !Array.isArray(roles)) return;
    for (const role of roles) {
        if (this.isMatched(method, path, this.allow?.[role])) {
            logger.debug("isAllowed:", this.name, path, roles, "match", role, this.allow[role]);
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
    if (!this.deny || !Array.isArray(roles)) return;
    for (const role of roles) {
        if (this.isMatched(method, path, this.deny?.[role])) {
            logger.debug("isDenied:", this.name, path, roles, "match", role, this.deny[role]);
            return role;
        }
    }
}
