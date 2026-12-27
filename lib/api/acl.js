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

const _cache = new Map();

const mod =

/**
 * ## ACL for access authorization.
 *
 * An ACL is a named list of route paths, methods can be any valid HTTP verb method, use * for all methods.
 *
 * ACLs are checked against user roles.
 *
 * NOTE: the module uses the Router to match paths, not regexps so the match `/path/*` inclusive need to
 * add both `/path` and `/path/*`
 *
 * ### To define an ACL named **billing_dept** with endpoints and allow it for manager and admin roles but not the intern role:
 * ```
 * api-acl-add-get,post-billing_dept = /path1, [/path2]...
 *
 * api-acl-allow-manager = billing_dept
 * api-acl-allow-admin = billing_dept
 *
 * api-acl-deny-intern = billing_dept
 * ```
 * The roles are assigned to users via the "roles" column defined in the {@link DbUser} table, see {@link module:api/users}
 *
 * ### ACLs can use groups
 *
 * A group combines roles, then a group can be used in allow/deny statements, instread of multiple allow configs by role
 * now the whole group can be allowed with one line.
 *
 * The example above can be rewritten with a group, allow access to billing_dept for the whole group billing:
 *
 * api-acl-group-Billing = manager, admin
 * api-acl-allow-Billing = billing_dept
 *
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
        { name: "add-([a-z,*]+)-([a-zA-Z0-9_*]+)", type: "list", no_camel: 1, ephemeral: 1, onupdate, descr: "Add a path or a list of paths for methods to the named ACL which can be used in allow/deny rules per role", example: "api-acl-add-*-admins = /admin/*" },
        { name: "deny-([a-zA-Z0-9_]+)", type: "list", obj: "deny", onupdate: () => { _cache.clear() }, no_camel: 1, array: 1, sort: 1, descr: "Match all paths from the specified acls to deny access for the specified role", example: "api-acl-deny-user = admins,billing" },
        { name: "allow-([a-zA-Z0-9_]+)", type: "list", obj: "allow", onupdate: () => { _cache.clear() }, no_camel: 1, array: 1, sort: 1, descr: "Match all paths from the specified acls for allow access for the specified role", example: "api-acl-allow-staff = admins,support,-billing" },
        { name: "group-([a-zA-Z0-9_]+)", type: "rlist", obj: "group", onupdate: () => { _cache.clear() }, no_camel: 1, array: 1, sort: 1, descr: "Combine many roles into a group which can be used with ACL allow/deny", example: "api-acl-group-staff = admin, manager, qa" },
        { name: "reset", type: "callback", callback(v) { if (v) this.reset() }, descr: "Reset all acls" },
    ],
    router: new Router(),
    allow: lib.objCreate(),
    deny: lib.objCreate(),
    group: lib.objCreate(),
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
    _cache.clear();
    mod.router.reset();
    mod.allow = lib.objCreate();
    mod.deny = lib.objCreate();
}

/**
 * Return all ACLs for given role
 * @param {object} list - allow or deny objects
 * @param {string} role - user role
 * @param {string} [cache] - named cache
 * @memberof module:api/acl
 * @method getRoleAcls
 */
mod.getRoleAcls = function(name, role)
{
    const key = name + "." + role;
    let acls = _cache.get(key);
    if (acls !== undefined) return acls;

    const list = mod[name];
    acls = list[role];

    if (mod.group[role]) {
        acls ??= [];
        for (const g of mod.group[role]) {
            if (list[g]) acls.push(...list[g]);
        }
    }
    _cache.set(key, acls || null);
    return acls;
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
    logger.debug("isMatched:", mod.name, method, path, "acls:", acls, "routes:", routes);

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
        const acls = mod.getRoleAcls("allow", role);
        if (acls && mod.isMatched(method, path, acls)) {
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
        const acls = mod.getRoleAcls("deny", role);
        if (acls && mod.isMatched(method, path, acls)) {
            logger.debug("isDenied:", mod.name, path, roles, "match", role, mod.deny[role]);
            return role;
        }
    }
}

