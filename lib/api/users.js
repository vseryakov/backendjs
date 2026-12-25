/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/../logger');
const lib = require(__dirname + '/../lib');
const db = require(__dirname + '/../db');
const api = require(__dirname + '/../api');

/**
  * @module api/users
  */

const mod =

/**
 * ## Users table management and DB operations
 *
 * This is a wrapper around users table to support multiple databases with the same interface, makes it easy to
 * find users by id or login.
 *
 * Supports TOTP and email MFA code verification.
 *
 * User cookie sessions are stored in the `sessions` columns as a list of expiration time in ms.
 * Every login or logout removes expired sessions from the list.
 * To authenticate a session must be present in the list.
 *
 * To enable it just add a table name of your choice to the bkjs.conf
 *
 * ```
 * api-users-table = users
 * ```
 *
 * Users can be created via shell commands:
 *
 * ```sh
 * # bksh -user-add login admin name admin secret XXXXX roles admin
 * '136ea1b9fb1778bd2d37096d'
 *
 * ```
 *
 * ## Caching
 *
 * Caching will significantly speed up user verification and will avoid DB hits, using internal
 * caching support is just a configuration:
 *
 * ```
 * db-cache-tables = bk_user
 * db-cache-ttl-bk_user = 3600000
 * db-cache-name-bk_user = redis
 * ```
 */
module.exports = {
    name: "api.users",

    /**
     * Module specific config parameters
     * @var {object[]}
     */
    args: [
        { name: "err-(.+)", descr: "Error messages for various cases" },
        { name: "table", descr: "Database table to create and use for users" },
        { name: "max-length", type: "number", min: 10, descr: "Max length for user name, login" },
        { name: "mfa-age", type: "int", min: 30000, descr: "Age in ms of a MFA code" },
    ],

    /**
     * Age of a MFA code in ms
     * @var {number}
     * @default
     */
    mfaAge: 600000,

    /**
     * Table to create and use for users, it is an instance of {@link DbTable} and uses the default {@link module:api/users.schema} property.
     * @var {string}
     * @default
     */
    table: "",

    /**
     * Max length for user name, login
     * @var {number}
     * @default
     */
    maxLength: 140,

    /**
     * Default users table schema, each column is represented by a {@link DbTableColumn} type.
     * @property {object} schema
     * @property {string} schema.login - primary key, user email or user name or other unique identifier to be used in the login method
     * @property {string} schema.id - unique auto-generated UUIDv4, this is a unique index
     * @property {string} schema.name - full user name
     * @property {string[]} schema.roles - list of roles for authorization
     * @property {string[]} schema.flags - tags, feature flags...
     * @property {string} schema.secret - hashed user password
     * @property {string} schema.topt_secret - generated secret for TOTP MFA encoded as base32, the present of the sedret will require TOTP code on every login
     * @property {string} schema.mfa_code - used to enforce MFA verification and keep the last code sent, to enable set any non-empty value,
     * when sent it is saved in the format: `code,expires,type`, a code, expiration in ms, sent method(email,text..)
     * @property {string} schema.pushkey - can be used for push notifications, tokens: [service://]token[@appname]
     * @property {string} schema.passkey - can be used for passkey verifications
     * @property {number[]} schema.sessions - list of sessions, expiration time
     * @property {number} schema.create_time - create time in milliseconds
     * @property {number} schema.update_time - last modified time, auto saved
     * @property {number} schema.access_time - last access time
     * @property {number} schema.login_time - last time user logged in
     * @property {number} schema.expire_time - deny access if this value is before current date, ms
     */

    schema: {
        login: {
            primary: 1,
            keyword: true,
            length: -1,
            validate: {
                max: -1
            },
        },
        id: {
            type: "uuid",
            index: 1,
            unique: true,
            keyword: true,
            cleanup: false,
            _$dynamodb: { projections: "ALL" },
        },
        name: {
            type: "str",
            length: -1,
            validate: {
                max: -1
            },
            cleanup: false,
        },
        roles: {
            type: "set",
            convert: {
                lower: true,
            },
        },
        flags: {
            type: "set",
            validate: {
                max: -1
            },
        },
        create_time: { type: "now", read_only: true },
        update_time: { type: "now" },
        access_time: { type: "bigint" },
        login_time: {
            type: "bigint",
        },
        expire_time: {
            type: "bigint",
        },
        secret: {
            type: "str",
        },
        totp_secret: {
            type: "text",
        },
        mfa_code: {
            type: "text",
        },
        pushkey: {
            type: "text",
            validate: {
                max: 4096
            }
        },
        passkey: {
            type: "text",
            validate: {
                max: 4096
            }
        },
        sessions: {
            type: "set",
            split: {
                data_type: "int",
            },
            validate: {
                max_list: 100,
            }
        }
    },

    errInvalidLogin: "The login is required",
    errInvalidName: "The name is required",
    errInvalidParams: "No username or id provided",
    errInvalidId: "Invalid user id provided",
    errInvalidSession: "Authentication is required",
    errInvalidCode: "Verification code is required",

};

mod.configureModule = function(_options, callback)
{
    if (this.table) {

        for (const col of Object.values(this.schema)) {
            if (col.length === -1) col.length = this.maxLength;
            if (col.validate?.max === -1) col.validate.max = this.maxLength;
        }
        this.tables = { [this.table]: this.schema };
    }

    callback();
}

/**
 * Returns a user record by login or id
 * @param {object|string} query - user id or login or { id, login }
 * @param {object} [options]
 * @param {function(err:object, user:object)} callback returning found record
 * @memberof module:api/users
 * @method get
 */
mod.get = function(query, options, callback)
{
    if (typeof options === "function") callback = options;

    if (typeof query === "string") {
        query = { [lib.isUuid(query) ? "id" : "login"]: query };
    }

    if (query?.login) {
        db.get(mod.table, { login: query.login }, callback);
    } else

    if (query?.id) {
        const opts = {
            sort: "id",
            cacheKeyName: "id",
            count: 1,
            first: 1,
        };
        db.select(mod.table, { id: query.id }, opts, callback);
    } else {
        callback();
    }
}

/**
 * Async version of the {@link module:api/users.get} method
 * @param {object|string} query
 * @param {object} [options]
 * @returns {{err:object, user:object, info:object}}
 * @example
 * const { err, user } = await api.users.aget("john@mail.com");
 * @memberof module:api/users
 * @method aget
 * @async
 */
mod.aget = function(query, options)
{
    return new Promise((resolve, _reject) => {
        mod.get(query, options, (err, user, info) => {
            resolve({ err, user, info });
        });
    });
}

/**
 * Registers a new user, returns new record in the callback,
 * @param {object} query - user record
 * @param {object} [options] - all parameters supported by {@link module:db.add}
 * @param {function(err:object, user:object)} callback returning a new user record
 * @memberof module:api/users
 * @method add
 * @example
 * lib.prepareSecret("secret....", (err, secret) => {
 *     api.users.add({ login: "john@mail.com", name: "John", secret }, (err) => {
 *     });
 * });
 */
mod.add = function(query, options, callback)
{
    if (typeof options === "function") callback = options;
    if (!query?.login) {
        return lib.tryCall(callback, { status: 400, message: mod.errInvalidLogin });
    }

    const opts = lib.objCreate({ returning: "*", first: 1 }, options);
    if (!this.isUuid(query.id)) {
        query = lib.objCreate({}, query, { id: undefined });
    }

    db.add(mod.table, query, opts, callback);
}

/**
 * Async version of the {@link module:api/users.add} method
 * @param {object|string} query
 * @param {object} [options] - all parameters supported by {@link module:db.add}
 * @returns {{err:object, user:object}} - always returns new user record
 * @example
 * const { err, secret } = await lib.aprepareSecret("secret....");
 * const { err, user } = await api.users.aadd({ login: "john@mail.com", name: "John", secret });
 * @memberof module:api/users
 * @method aadd
 * @async
 */
mod.aadd = function(query, options)
{
    return new Promise((resolve, _reject) => {
        mod.add(query, options, (err, user, info) => {
            resolve({ err, user, info });
        });
    });
}

/**
 * Updates an existing user by login
 * @param {object} query
 * @param {object} [options] - all parameters supported by {@link module:db.update}
 * @param {function(err:object, user:object)} callback returning updated user record
 * @memberof module:api/users
 * @method update
 * @example
 * api.users.update({ login: "john@mail.com", name: "John" }, lib.log);
 */
mod.update = function(query, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    if (!query?.login) {
        return lib.tryCall(callback, { status: 400, message: mod.errInvalidLogin });
    }

    const opts = lib.objCreate({ returning: "*", first: 1 }, options);
    query = lib.objCreate({}, query);

    if (!query.name) query.name = undefined;
    if (!this.isUuid(query.id)) query.id = undefined;

    db.update(this.table, query, opts, callback);
}

/**
 * Async version of the {@link module:api/users.update} method
 * @param {object} query
 * @param {object} [options] - all parameters supported by {@link module:db.update}
 * @returns {{err:object, user:object}} - always returns updated user record
 * @example
 * const { err, user } = await api.users.aupdate({ login: "john@mail.com", name: "John" });
 * @memberof module:api/users
 * @method aupdate
 * @async
 */

mod.aupdate = function(query, options)
{
    return new Promise((resolve, _reject) => {
        mod.update(query, options, (err, user, info) => {
            resolve({ err, user, info });
        });
    });
}

/**
 * Deletes an existing user by login or id, no admin checks, returns the old record in the callback
 * @param {object|string} query - user id or login or { id, login }
 * @param {object} [options]
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method del
 * @example
 * api.users.del("john@mail.com", lib.log);
 *
 * api.users.del({ login: "john@mail.com" }, lib.log);
 */
mod.del = function(query, options, callback)
{
    if (typeof options === "function") callback = options, options = null;
    if (typeof query === "string") {
        query = { [this.isUuid(query) ? "id" : "login"]: query };
    }
    const opts = lib.objCreate({ returning: "old", first: 1 }, options);

    if (query?.login) {
        db.del(this.table, query, opts, callback);
    } else

    if (query?.id) {
        mod.get(query.id, (err, row) => {
            if (!row) {
                return lib.tryCall(callback, err, { status: 404, message: this.errInvalidId });
            }
            db.del(this.table, { login: row.login }, opts, callback);
        });
    } else {
        lib.tryCall(callback, { status: 400, message: this.errInvalidParams });
    }
}

/**
 * Async version of the {@link module:api/users.del} method
 * @param {object|string} query
 * @param {object} [options]
 * @returns {{err:object, user:object}}
 * @example
 * const { err, user } = await api.users.adel("john@mail.com");
 *
 * const { err, user } = await api.users.adel({ login: "john@mail.com" });
 * @memberof module:api/users
 * @method adel
 * @async
 */

mod.adel = function(query, options)
{
    return new Promise((resolve, _reject) => {
        mod.del(query, options, (err, user, info) => {
            resolve({ err, user, info });
        });
    });
}

/**
 * Returns true of the given id is a valid user uuid,
 * it is {@link module:lib.isUuid} with optional user's table id column prefix
 * @param {string} id
 * @returns {boolean}
 * @method isUuid
 * @memberof module:api/users
 *
 */
mod.isUuid = function(id)
{
    return lib.isUuid(id, this.tables?.[this.table].id?.prefix);
}

/**
 * Cleanup user record to be returned by API endpoint, remove all internal and priv properties
 * @param {object} user
 * @returns {object}
 * @method clearup
 * @memberof module:api/users
 */
mod.cleanup = function(user)
{
    return db.cleanupResult(mod.table, user);
}

/**
 * Verify user by login and secret
 * @param {object} query - an object with { login|id, secret } properties for login
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method checkSecret
 * @example
 * api.users.checkSecret({ login: "john", secret : "..." }, (err, user) => {
 *     if (err) return
 * })
 */
mod.checkSecret = function(query, callback)
{
    mod.get(query, (_err, user) => {
        if (!user) {
            return lib.tryCall(callback, { status: 401, message: mod.errInvalidLogin });
        }

        lib.checkSecret(user.secret, query.secret, (_err, ok) => {
            lib.tryCall(callback, ok ? null : { status: 401, message: mod.errInvalidLogin }, user);
        });
    });
}

/**
 * Async version of {@link module:api/users.checkSecret}, verify user by login and secret
 * @param {object} query - an object with { login|id, secret } properties for login
 * @returns {{err:object, user:object}}
 * @memberof module:api/users
 * @method acheckSecret
 * @async
 * @example
 * const { err, user } = api.users.acheckSecret({ id: "...", secret : "..." });
 */
mod.acheckSecret = function(query)
{
    return new Promise((resolve, _reject) => {
        mod.checkSecret(query, (err, user) => {
            resolve({ err, user });
        });
    });
}

/**
 * Verify current cookie session and set the user in the context on success, this can be used standalone or as middleware
 * @param {RequestContext} context
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method verifySession
 */
mod.verifySession = function(context, callback)
{
    const session = api.session.parse(context);
    if (!session) {
        logger.debug("verifySession:", mod.name, "nosession:", context);
        return callback({ status: 401, message: mod.errInvalidSession });
    }

    // Already verified
    if (session.id === context.user?.id) {
        return callback(null, context.user);
    }

    mod.get(session.id, (err, user) => {
        if (err) return callback(err);

        if (!mod.verifyUserSession(user, session.exp) ||
            !api.session.verify(context, user.secret)) {
            logger.debug("verifySession:", mod.name, "invalid:", context, "user:", user.name, "exp:", user.expire_time, "sid:", user.sessions);
            return callback({ status: 401, message: mod.errInvalidSession });
        }
        context.user = user;

        callback(err, user);
    });
}

/**
 * Async version of {@link module:api/users/verifySession}
 * @param {RequestContext} context
 * @return {err:object, user:object}
 * @memberof module:api/users
 * @method averifySession
 * @async
 */
mod.averifySession = function(context)
{
    return new Promise((resolve, _reject) => {
        mod.verifySession(context, (err, user) => {
            resolve({ err, user });
        });
    });
}

/**
 * Verify a user is not expired and this session is valid
 * @param {object} user
 * @param {number} sid - sessiod id as expiration time in ms
 * @returns {boolean}
 * @memberof module:api/users
 * @method verifyUserSession
 */
mod.verifyUserSession = function(user, sid)
{
    return user &&
           !(user.expire_time > 0 && user.expire_time <= Date.now()) &&
           sid > Date.now() &&
           lib.includes(user.sessions, sid);
}

/**
 * Verify current token session and set the user in the context on success,
 * this can be used standalone or as middleware.
 *
 * This method supports secret rotation if a property `secret2` exists in the user table,
 * it checks both secrets, at least one must succeed.
 *
 * @param {RequestContext} context
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method verifyToken
 */
mod.verifyToken = function(context, callback)
{
    const session = api.token.parse(context);
    if (!session) {
        logger.debug("verifyToken:", mod.name, "notoken:", context);
        return callback({ status: 401, message: mod.errInvalidSession });
    }

    // Already verified
    if (session.login === context.user?.login) {
        return callback(null, context.user);
    }

    mod.get({ login: session.login }, (err, user) => {
        if (err) return callback(err);

        if (!user) {
            logger.debug("verifyToken:", mod.name, "notfound:", context);
            return callback({ status: 401, message: mod.errInvalidSession });
        }

        if (user.expire_time > 0 && user.expire_time <= Date.now()) {
            logger.debug("verifyToken:", mod.name, "expired:", context, user.id, user.name, user.expire_time);
            return callback({ status: 401, message: mod.errInvalidSession });
        }

        if (!api.token.verify(context, user.secret) &&
            !(user.secret2 && api.token.verify(context, user.secret2))) {
            logger.debug("verifyToken:", mod.name, "invalid:", context, user.id, user.name);
            return callback({ status: 401, message: mod.errInvalidSession });
        }

        context.user = user;

        callback(err, user);
    });
}

/**
 * Prepare a MFA code to be sent and saved in `mfa_code` property
 * @param {object} user - user record
 * @param {object} [options]
 * @param {string} [options.method=email]
 * @returns {number} code - generated random code
 * @memberof module:api/users
 * @method prepareMFA
 * @example
 * const { sendmail, api } = required("backendjs");
 *
 * const user = await api.users.get('user@email');
 * const code = api.users.prepareMFA(user);
 * await api.users.aupdate({ login: user.login, mfa_code: user.mfa_code });
 *
 * sendmail.send({ to: user.login, subject: "Verification code", text: `Your verification code ${code}`, lib.log)
 */
mod.prepareMFA = function(user, options)
{
    const code = lib.randomInt(100000, 999999);
    user.mfa_code = `${code},${Date.now() + mod.mfaAge},${options?.method || "email"}`;
    return code;
}

/**
 * Prepare a new TOTP secret to be saved in the user record
 * @param {object} user - user record
 * @returns {object} - same user record with updated topt_secret property
 * @memberof module:api/users
 * @method prepareTOTP
 * @example
 * const user = await api.users.get('user@email')
 * const code = api.users.prepareTOTP(user);
 * await api.users.aupdate({ login: user.login, totp_secret: user.totp_secret });
 */
mod.prepareTOTP = function(user, _options)
{
    user.totp_secret = lib.toBase32(Buffer.from(lib.random().slice(0, 16)));
    return user;
}

/**
 * Perform authorization checks after the user been checked for valid session.
 *
 * At least one acl must match to proceed.
 *
 * @param {RequestContext} context
 * @returns {undefined|{ status:number, message:string}} - undefined if success or an error object to pass to the next
 * @memberof module:api/users
 * @method authorize
 */
mod.authorize = function(context)
{
    logger.debug("authorize:", mod.name, context);

    if (api.acl.isDenied(context.method, context.path, context.user.roles)) {
        logger.debug("authorize:", mod.name, "deny:", 403, context, context.user);
        return { status: 403, message: this.errDeny, code: "DENY" };
    }

    // Must satisfy at least one role
    if (api.acl.isAllowed(context.method, context.path, context.user.roles)) {
        logger.debug("authorize:", mod.name, "allow:", 200, context, context.user);
        return;
    }

    // Authenticated as the last resort
    if (api.acl.isMatched(context.method, context.path, "*")) {
        logger.debug("authorize:", mod.name, "authenticated:", 200, context, context.user);
        return;
    }

    logger.debug("authorize:", mod.name, "nomatch:", 403, context, context.user);
    return { status: 403, message: this.errNoMatch, code: "NOMATCH" };
}

/**
 * Login with just the secret, set the user in the context, creates a cookie session and
 * store .exp in the `sessions` column, cleanup expired sessions.
 *
 * Verification code will be enforced if a user has TOPT secret or mfa code saved.
 *
 * In case MFA is wrong or missing the error object will contain a property `code: "MFA"` to signal the UI
 * to deal with it by asking for code or using a separate endpoint to send it.
 *
 * The input is always checked for max size by {@link module.api.validate},
 * login is case-sensitive by default and validation only checks for required,
 * up to the application to perform different validations and conversions before calling this.
 *
 * The user record is returned in the callback because it was verified already.
 *
 * NOTE: The login middleware is supposed to perform rate limiting for concurrent logins and
 * against brute force enumerations
 *
 * @param {RequestContext} context
 * @param {object} context.body - login credentials
 * @param {string} context.body.login - username or email
 * @param {string} context.body.secret - clear text password
 * @param {string} [context.body.code] - optional MFA/TOTP code if enabled
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method login
 * @example
 *
 * api.app.post("/login", (context) => {
 *
 *    api.users.login(context, async (err, user) => {
 *
 *        if (err?.code === "MFA" && user.mfa_code) {
 *            const code = api.users.prepareMFA(user);
 *            await api.users.aupdate({ login: user.login, mfa_code: user.mfa_code });
 *            await sendmail.asend({ to: user.login, subject: "Verification code", text: `Your verification code ${code}`);
 *            err.message += "\nPlease provide the code that was sent to your email";
 *        } else {
 *            err.message += "\nPlease provide code from your auth app";
 *        }
 *        context.reply(err, api.users.cleanup(user));
 *    })
 * })
 */
mod.login = function(context, callback)
{
    const { err, data } = api.validate(context, {
        login: { required: 1 },
        secret: { required: 1 },
        totp_code: {},
        mfa_code: {},
    });
    if (err) return lib.tryCall(callback, err);

    mod.checkSecret(data, (err, user) => {
        if (err) return lib.tryCall(callback, err);

        const now = Date.now();

        if (user.expire_time > 0 && user.expire_time < now) {
            logger.debug("login:", mod.name, "expired:", context, user.id, user.name, user.expire_time);
            return callback({ status: 401, message: mod.errInvalidSession });
        }

        let totp, mfa;

        if (user.totp_secret) {
            totp = data.totp_code === lib.totp(user.totp_secret);
        }

        if (user.mfa_code) {
            const [code, expires] = lib.split(user.mfa_code);
            mfa = data.mfa_code === code && lib.toNumber(expires) > now;
        }

        if (totp === true || mfa === true) {
            logger.debug("login:", mod.name, "mfa:", context, user.id, user.name, totp, mfa);
        } else

        if (totp === false || mfa === false) {
            logger.debug("login:", mod.name, "nomfa:", context, user.id, user.name, totp, mfa);
            return lib.tryCall(callback, { status: 401, message: mod.errInvalidCode, code: "MFA" }, user);
        }

        mod.createSession(context, user, callback);
    });
}

/**
 * Async version of the {@link module:api/users.login} method
 * @param {RequestContext} context
 * @param {object} context.body - login credentials
 * @param {string} context.body.login - username or email
 * @param {string} context.body.secret - clear text password
 * @param {string} [context.body.code] - optional MFA/TOTP code if enabled
 * @returns {{err:object, user:object}}
 * @example
 * api.app.post("/login", async (context) => {
 *
 *     const { err, user } = await api.users.alogin(context);
 *
 *     context.reply(err);
 * });
 * @memberof module:api/users
 * @method alogin
 * @async
 */

mod.alogin = function(context)
{
    return new Promise((resolve, _reject) => {
        mod.login(context, (err, user) => {
            resolve({ err, user });
        });
    });
}

/**
 * Creates a cookie session and store .exp in the `user.sessions` property,
 * updates the user using `{@link module:api/users.updateSesions}, removes expired sessions
 * @param {RequestContext} context
 * @param {object} user - validated user record
 * @param {object} [options] - options to pass to the {@link module:api/session.create}
 * @param {function(err:object, user:object)} callback
 * @memberof module:api/users
 * @method createSession
 */
mod.createSession = function(context, user, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    const session = api.session.create(context, user, options);
    if (!session) {
        return lib.tryCall(callback, { status: 500, message: mod.errInvalidSession });
    }

    user.sessions.push(session.exp);

    const now = Date.now();
    const q = {
        login: user.login,
        login_time: now,
        access_time: now,
        mfa_code: null,
    };
    const expired = lib.split(user.sessions, { data_type: "int" }).filter(x => x < now);

    mod.updateSessions(q, { add: session.exp, del: expired }, (err) => {
        lib.tryCall(callback, err, user);
    });
}

/**
 * Async version of the {@link module:api/users.createSession} method
 * @param {RequestContext} context
 * @param {object} user - validated user record
 * @param {object} [options] - options to pass to the {@link module:api/session.create}
 * @returns {Promise}
 * @memberof module:api/users
 * @method alogout
 * @async
 */
mod.acreateSession = function(context, user, options)
{
    return new Promise((resolve, _reject) => {
        mod.createSession(context, user, options, (err) => {
            resolve({ err });
        });
    });
}

/**
 * Clear session, delete expired sessions
 * Passing `&force=1` in the query url will clear all sessions for a user
 * @param {RequestContext} context
 * @param {function(err:object)} callback
 * @memberof module:api/users
 * @method logout
 */
mod.logout = function(context, callback)
{
    const { user, session } = context;

    if (!user?.id || !session?.id) {
        return lib.tryCall(callback, { status: 401, message: mod.errInvalidSession });
    }

    context.user = null;
    api.session.clear(context);

    // Delete all expired sessions including the current one
    const sessions = lib.toBool(context.query?.force) ? user.sessions :
                     lib.split(user.sessions, { data_type: "int" }).
                         filter(x => x === session.exp || x < Date.now());

    mod.update({ login: user.login, "sessions_$del": sessions }, callback);
}

/**
 * Async version of the {@link module:api/users.logout} method
 * @param {RequestContext} context
 * @returns {Promise}
 * @memberof module:api/users
 * @method alogout
 * @async
 */

mod.alogout = function(context)
{
    return new Promise((resolve, _reject) => {
        mod.logout(context, (err) => {
            resolve({ err });
        });
    });
}

/**
 * Atomically update the sessions, add/remove at the same time inside a transaction.
 * When only add or remove is given it falls back to a single update with $add or $del op.
 * The query can have more columns to update, will be used only once if both add/remove present
 * @param {object} user
 * @param {string} user.login
 * @param {object} [options] - if not provided it becomes just a user update
 * @param {number|number[]|string|string[]} [options.add] - item(s) to add
 * @param {number|number[]|string|string[]} [optios.del] - item(s) to delete
 * @param {boolean} [options.expire] - delete expired sessions, assume that each value start with a timestamp in ms,
 * adds expired items to the remove list
 * @param {string} [options.column] - a column name to use, default is the `sessions` but this is for
 * cases when more list like columns are added
 * @param {function} [callback]
 *  - err - error object
 *  - failed - list of failed ops, same as input wirh additional error property
 *  - user - an user record returned in case of a single update
 * @method updateSessions
 * @memberof module:api/users
 * @example
 * const { user } = await api.users.aget(login);
 * const expired = user.sessions?.filter(x => x < Date.now())
 * api.users.updateSessions({ login: user.login, login_time: Date.now(), add: [session.exp], del: expired })
 *
 * api.users.updateSessions(user, { add: session.exp, expired: true })
 */
mod.updateSessions = function(user, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (!user?.login) {
        return lib.tryCall(callback, { status: 400, message: mod.errInvalidLogin });
    }

    const column = options?.column || "sessions";
    const bulk = [];

    const del = Array.isArray(options?.del) ? options?.del : options?.del !== undefined ? [options.del] : [];

    if (options?.expire && user[column]?.length) {
        del.push(...user[column].filter(x => lib.toNumber(x) <= Date.now()));
    }

    if (del.length) {
        bulk.push({ table: mod.table, op: "update", query: { login: user.login, [column + "_$del"]: del } });
    }

    const add = Array.isArray(options?.add) ? options?.add : options?.add !== undefined ? [options.add] : [];

    if (add.length) {
        bulk.push({ table: mod.table, op: "update", query: { login: user.login, [column + "_$add"]: add } });
    }

    if (bulk.length) {
        for (const p in user) {
            bulk[0].query[p] ??= user[p];
        }
    }

    if (bulk.length <= 1) {
        return mod.update(bulk?.[0].query || user, (err, user) => {
           lib.tryCall(callback, err, [], user);
        });
    }

    db.transaction(bulk, callback);
}

/**
 * Async version of {@link module:api/users.updateSessions}
 * @returns {err:object, failed:object[], user:object}
 * @method aupdateSessions
 * @memberof module:api/users
 * @async
 */
mod.aupdateSessions = function(query, options)
{
    return new Promise((resolve, _reject) => {
        mod.updateSessions(query, options, (err, failed, user) => {
            resolve({ err, failed, user });
        });
    });
}
