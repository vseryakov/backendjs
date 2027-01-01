/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/../logger');
const api = require(__dirname + '/../api');

/**
  * @module middleware/users
  */

const mod =

/**
 * ## User middleware for authenticated endpoints
 *
 * The middleware uses {@link module:api/users} and {@link module:api/session} to parse session cookies,
 * verify it against the bk_user table, checks ACLs with {@link module:api/acl} and if access to requested endpoint is allowed,
 * stores current user in the *context.user* property.
 *
 * ## Global mode
 *
 * Enabled via config, an example to restrict access to /app and /admin endpoints to authenticated users only,
 * if access denied redirect to the login page.
 *
 * - Only users with `admin` role can access /admin/* endpoints via browser only but only role `billing` can access `/admin/billing`.
 * - All authenticated users can access /app with GET method only.
 *
 * ```
 * api-users-table = bk_user
 *
 * middleware-body-enable = true
 *
 * middleware-users-enable = /app/*
 * middleware-users-enable-cookie = /admin/*
 *
 * middleware-users-login-path = /login
 * middleware-users-logout-path = /logout
 * middleware-users-profile-path = /profile
 *
 * middleware-users-login-redirect = /login.html
 *
 * api-acl-add-get-* = /app/*
 *
 * api-acl-add-*-admins = /admin/*
 * api-acl-add-*-billing = /admin/billing
 *
 * api-acl-allow-admin = admins, -billing
 * api-acl-allow-billing = billing, admins
 * ```
 *
 * * ## Token based authentication, for API access
 *
 * This middleware handles API access with bearer tokens, as well, each request must send a token in the
 * Authorization header, see {@link module:api/users} for details about tokens.
 *
 * - Only users with `api` role can use token based access to the `/api/*` endpoints.
 *
 * ```
 * middleware-users-enable-bearer = /api/*
 *
 * api-acl-add-*-api = /api/*
 * api-acl-allow-api = api
 * ```
 *
 * ## Routing programmatically
 *
 * For complete control how the middleware must handle requests all can be easily done in the code
 *
 * ```js
 * const { api, middleware } = require("backendjs");
 * const { body, users } = middleware;
 *
 * api.app.post("/login", body, users.login);
 *
 * api.app.post("/logout", users.logout).
 *         get("/profile", users.profile);
 *
 * api.app.use("/api/*", users).
 *         use("/admin/*", users);
 *
 * api.app.all("/admin/*", body, users);
 * api.app.all("/api/*", body, { handle: users.handle, sessionType: ["bearer","jwt"] });
 * ```
 *
 * ## Rate limiting
 *
 * For such endpoints it is always makes sense to use rate limiter, for example below allow only 1 login per second by IP or
 * 10 per second globally and a user cam logout only once per 10 seconds
 *
 * ```
 * middleware-limiter-enable = true
 * middleware-limiter-ip-post-/login = rate:1
 * middleware-limiter-path-post-/login = rate:10
 * middleware-limiter-user-post-/logout = rate:1,interval:10
 *
 */
module.exports = {
    name: "middleware.users",

    /**
     * @var {ConfigOptions[]}
     * @default
     */
    args: [
        { name: "enable", type: "list", obj: "enable", make: "", descr: "Enable users middleware for any sessions globally for the given list of endpoints" },
        { name: "enable-([a-z0-9_,]+)", type: "list", obj: "enable", make: "$1", descr: "Enable users middlware for specific session types globally for the given list of endpoints, no spaces, separated by comma" },
        { name: "login-path", descr: "Endpoint path for the login middleware, method POST" },
        { name: "login-redirect", descr: "Location where to redirect if authentication failed" },
        { name: "profile-path", descr: "Endpoint path for the profile middleware, method GET" },
        { name: "logout-path", descr: "Endpoint path for the logout middleware., method POST" },
        { name: "priority", type: "int", descr: "Add routes with this priority sorting number, for config mode only" },
        { name: "session-type", descr: "Allow only specific session type globbaly: cookie, token" },
        { name: "err-(.+)", descr: "Error messages for various cases" },
    ],

    errInvalidSession: "Invalid session",
};

/**
 * Start users middleware
 *
 * @memberof module:middleware/users
 * @method configureMiddleware
 */
mod.configureMiddleware = function(_options, callback)
{
    const method = `#${this.priority ?? ""}`;

    for (const type in mod.enable) {
        if (!mod.enable[type]?.length) continue;
        const types = type && type.split(",");
        for (const path of mod.enable[type]) {
            api.app.use(method, path, { handle: mod.handle, sessionType: types });
        }
    }

    if (mod.loginPath) {
        api.app.use("POST" + method, mod.loginPath, mod.login);
    }

    if (mod.profilePath) {
        api.app.use("GET" + method, mod.profilePath, mod.profile);
    }

    if (mod.logoutPath) {
        api.app.use("POST" + method, mod.logoutPath, mod.logout);
    }

    callback();
}

/**
 * Implements authentication and authorizarion middleware for user sessions,
 * parses cookies and/or bearer tokens from header.
 *
 * For limiting custom handler to specific session types `sessionType` property
 * can be defined in the context of ther handler, it must be an array of types.
 *
 * @param {RequestContext} context
 * @param {function} next
 * @memberof module:middleware/users
 * @method handle
 * @example
 * api.app.use("/portal", middleware.users);
 *
 * api.app.use("/api/*", {
 *     handle: middleware.users.handle,
 *     sessionType: ["bearer"],
 *     errInvalidSession: "Only bearer tokens are allowed"
 * });
 */
mod.handle = function(context, next)
{
    logger.debug("handle:", mod.name, context);

    api.users.verifySession(context, (err) => {
        if (err) {
            const redirect = this.loginRedirect || mod.loginRedirect;

            if (this.sessionType && this.sessionType[0] !== "cookie") {
                return context.reply(err);
            }
            return redirect ?  context.redirect(302, redirect) : context.reply(err);
        }

        if (this.sessionType?.length && !this.sessionType.includes(context.session.type)) {
            logger.debug("handle:", mod.name, "wrongSessionType:", this.sessionType, context);
            return context.reply({ status: 401, message: this.errInvalidSession || mod.errInvalidSession });
        }

        err = api.users.authorize(context);
        if (err) {
            return context.reply(err);
        }

        next();
    });
}

/**
 * Login with the secret, set the user in the context, creates a cookie session and
 * store .exp in the `sessions` column, cleanup expired sessions.
 * The body must have { login, secret } properties.
 *
 * The endpoint must be public.
 *
 * @param {RequestContext} context
 * @param {function} next
 * @memberof module:middleware/users
 * @method login
 * @example
 * api.app.post("/login", middleware.users.login);
 *
 * api.app.post("/login", middleware.body, middleware.users.login);
 */
mod.login = function(context, _next)
{
    api.users.login(context, (err, user) => {
        context.reply(err, api.users.cleanup(user));
    })
}

/**
 * Middleware to return current user profile record, can be used for checking if current session is still active,
 * it handles authentication so this can be used with any path
 * @param {RequestContext} context
 * @param {function} next
 * @memberof module:middleware/users
 * @method profile
 * @example
 * api.app.get("/profile", middleware.users.profile);
 *
 */
mod.profile = function(context, _next)
{
    api.users.verifySession(context, (err) => {
        if (err) return context.reply(err);

        context.json(api.users.cleanup(context.user));
    });
}

/**
 * Clear session, delete expired sessions,
 * it handles authentication so this can be used with any path
 * @param {RequestContext} context
 * @param {function} next
 * @memberof module:middleware/users
 * @method logout
 * @example
 * api.app.post("/logout", middleware.users.logout);
 */
mod.logout = function(context, _next)
{
    api.users.verifySession(context, (err) => {
        if (err) return context.reply(err);

        api.users.logout(context, (err) => {
            context.reply(err);
        })
    });
}



