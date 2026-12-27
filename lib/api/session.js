/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

/**
  * @module api/session
  */

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');

const mod =

/**
 * Session support as user signed token and possibly encrypted with session secret,
 * sessions are stored in HTTP only cookies or sent via Authorization header as Bearer tokens.
 *
 * Parsed session is stored in the `context.session` as an object:
 *
 * ```js
 * { id: string, exp: number, iat: number, sig: string, token: string }`
 * ```
 *
 * - type - set by the parse, "cookie" or "bearer"
 * - id - user id
 * - exp - session expiration time in ms
 * - iat - issued at in ms
 * - sig - signed signtature of "exp.id"
 * - token - full token as plan string "exp.id.sig"
 * - value - base64 (encrypted) string to be used in cookies/headers
 */


module.exports = {
    name: "api.session",
    args: [
        { name: "age", type: "int", min: 300000, descr: "Session token age in milliseconds", example: "api-session-age = 86400000" },
        { name: "same-site", descr: "Session cookie SameSite parameter" },
        { name: "secure", type: "bool", descr: "Set cookie Secure flag" },
        { name: "cookie-(.+)", obj: "cookie", type: "map", no_camel: 1, descr: "Cookie settings for requests that match beginning of the path", example: "api-session-cookie-/testing = secure:false,sameSite:None" },
        { name: "secret", descr: "Encryption secret, if empty sessions will only be signed but not encrypted" },
        { name: "header", descr: "Cookie name to use for session" },
    ],

    /**
     * @var {string} - cookie name to keep signature
     * @default
     */
    header: "bk-sid",

    age: 86400 * 1000,
    sameSite: "strict",
    secure: true,
    cookie: {},
};

/**
 * Parse session cookies or headers if the successfully parsed it is saved in the `context.session`
 * @param {RequestContext} context
 * @return {{ type: string, id: string, exp: number, iat: number, sig: string, token:string }|undefined} -
 * session object if valid and not expired, type is "cookie" or "bearer"
 * @memberof module:api/session
 * @method parse
 */
mod.parse = function(context)
{
    if (!context.session) {
        let type = "cookie";
        let value = context.cookie(this.header);
        if (!value) {
            value = context.auth?.type === "Bearer" && context.auth?.token;
            if (!value) return;
            type = "bearer";
        }

        const token = lib.base64ToJson(value, mod.secret);
        if (!token) return;

        const session = lib.split(token, ".");
        if (session.length !== 3) return;

        const exp = lib.toNumber(session[0]);
        if (exp <= Date.now()) return;

        context.session = Object.create(null, {
            type: { value: type, enumerable: true },
            id: { value: session[1], enumerable: true },
            iat: { value: exp - mod.age, enumerable: true },
            exp: { value: exp, enumerable: true },
            sig: { value: session[2] },
            token: { value: token },
        });
        logger.debug("parse:", mod.name, context);
    }
    return context.session;
}

/**
 * (Parse) and Verify context session signature against given user secret
 * @param {RequestContext} context
 * @param {string} secret
 * @param {boolean} true if verified
 * @memberof module:api/session
 * @method verify
 * @example <caption>simple middleware to verify current sessions against users table, simplified</caption>
 *
 * api.app.use("/portal/*", (context, next) => {
 *     const session = api.session.parse(context);
 *
 *     api.users.get(session?.id, (err, user) => {
 *
 *         if (!api.session.verify(context, user?.secret)) {
 *             return context.reply({ status: 401, message: "invalid session" });
 *         }
 *         next();
 *     });
 * });
 */
mod.verify = function(context, secret)
{
    const session = mod.parse(context);
    return session && lib.timingSafeEqual(session.sig, lib.sign(secret, `${session.exp}.${session.id}`));
}

/**
 * Create a new session, the id and exp signed by provided secret, store as new context session,
 * if `api.session.secret` is defined the signed token is also encrypted and stored as base64.
 * NOTE: context will be updated with session cookie, stored in outgoing headers.
 * @param {RequestContext} context
 * @param {object} user - user with id and secret properties
 * @param {string} user.id
 * @param {string} user.secret
 * @param {object} [options]
 * @param {boolean} [options.nocookie] - do not store in context cookies
 * @param {boolean} [options.secure]
 * @param {string} [options.sameSite]
 * @param {string} [options.path]
 * @param {int} [options.age] - custom session token age in ms
 * @return {undefined|object} an object if cookies set as `context.session`
 * @memberof module:api/session
 * @method create
 * @example
 * const session = session.create(context, user);
 * { id, iat, exp, token, value }
 */
mod.create = function(context, user, options)
{
    if (!user?.id || !user?.secret) return;
    const exp = Date.now() + lib.toNumber(options?.age, { dflt: mod.age });

    let token = `${exp}.${user.id}`;
    const sig = lib.sign(user.secret, token);

    token += "." + sig;

    context.session = Object.create(null, {
        id: { value: user.id, enumerable: true },
        iat: { value: Date.now(), enumerable: true },
        exp: { value: exp, enumerable: true },
        token: { value: token },
        sig: { value: sig },
        value: { value: lib.jsonToBase64(token, mod.secret) },
    });
    if (!options?.nocookie) {
        this.setCookie(context, context.session.value, options);
    }
    logger.debug("create:", mod.name, context);
    return context.session;
}

/**
 * Expire and clear session cookie for the context, clears context.session
 * @param {RequestContext} context
 * @memberof module:api/session
 * @method clear
 */
mod.clear = function(context)
{
    const session = this.parse(context);
    this.setCookie(context, "");
    context.session = null;
    logger.debug("clearCookie:", mod.name, context, session);
}

/**
 * Find a closest cookie by host/domain/path, longest takes precedence, returns found cookie merged with the options
 * @param {RequestContext} context
 * @param {Object} [options]
 * @returns {Object}
 * @memberof module:api/session
 * @method getCookieOptions
 */
mod.getCookieOptions = function(context, options)
{
    var path = "", host = "";
    for (const p in this.cookie) {
        if (p[0] === "/") {
            if (context.path.startsWith(p) && p.length > path.length) {
                path = p;
            }
        } else

        if ((p === context.host || p === context.domain) && p.length > host.length) {
            host = p;
        }
    }
    options ??= {};
    if (path) Object.assign(options, this.cookie[path]);
    if (host) Object.assign(options, this.cookie[host]);
    return options;
}

/**
 * Set a cookie by name and domain, the value is encrypted if `api.session.secret` is defined,
 * Max-Age is set if value is not empty otherwise the cookie set Expires in the past.
 * @param {RequestContext} context
 * @param {string|object} value
 * @param {Object} [options]
 * @param {boolean} [options.secure]
 * @param {string} [options.sameSite]
 * @param {string} [options.path]
 * @param {int} [options.age]
 * @memberof module:api/session
 * @method setCookie
 */
mod.setCookie = function(context, value, options)
{
    const opts = this.getCookieOptions(context, {
        httpOnly: true,
        path: options?.path ?? "/",
        secure: options?.secure ?? this.secure,
        sameSite: options?.sameSite ?? this.sameSite,
    });
    if (value) {
        opts.maxAge = options?.age ?? this.age;
    } else {
        opts.expires = new Date(1);
    }
    context.setCookie(mod.header, value, opts);
}

