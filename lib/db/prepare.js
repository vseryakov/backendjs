/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const db = require(__dirname + '/../db');
const logger = require(__dirname + '/../logger');
const lib = require(__dirname + '/../lib');

var _id = 0;
const _id_max = Number.MAX_SAFE_INTEGER/100000;

/**
 * Prepare a DB request object with required properties
 * @param {object} [options]
 * @param {string|DbPool} [options.pool]
 * @param {string} [options.op]
 * @param {string} [options.table]
 * @param {object} [options.query]
 * @param {string} [options.text]
 * @param {any[]} [options.values]
 * @param {DbRequestOptions} [options.options]
 * @param {DbRequestCallback} [options.callback]
 */
class DbRequest {
    #pool

    constructor(options) {

        this.#pool = db.getPool(options.pool?.name || lib.isString(options?.pool) || options.options?.pool);

        /**
         * Per-process unique request id
         * @member {number}
         */
        this.drID = ++_id >= _id_max ? (_id = 1) : _id;

        /**
         * a DB table name
         * @member {string}
         */
        this.table = db.alias(options.table)

        /**
         * DB operation, one of get, put, incr, update, select, ...
         * @member {string}
         */
        this.op = options.op

        /**
         * native DB query, SQL or etc...
         * @member {string}
         */
        this.text = lib.isString(options.text)

        /**
         * values to be used for SQL binding
         * @member {any[]}
         */
        this.values = Array.isArray(options.values) ? options.values : undefined

        /**
         * a query object
         * @member {object}
         */
        this.query = lib.isObject(options.query) ||
                     lib.isArray(options.query) ||
                     lib.isString(options.query) ||
                     lib.objCreate()

        /**
         * an object with optional properties for the operation
         * @member {object|DbRequestOptions}
         */
        this.options = Object.assign(lib.objCreate(), lib.isObject(options.options), { pool: this.#pool.name })

        this.options.ops = lib.isObject(this.options.ops, lib.objCreate());

        /**
         * callback to call after finished
         * @member {DbResultCallback}
         */
        this.callback = lib.isFunc(options.options) || lib.isFunc(options.callback)

        /**
         * an object for custom columns
         * @member {object}
         */
        this.custom = lib.objCreate()

        /**
         * timestamp when this is created, ms
         * @member {int}
         */
        this.now = Date.now()

    }

    /**
     * DB pool reference
     * @member {DbPool}
     */
    get pool() {
        return this.#pool;
    }

    /**
     * link pool.config for quick convenient access
     * @member {object}
     */
    get config() {
        return this.#pool.config;
    }

    /**
     * All columns for the table
     * @member {DbTable}
     */
    get columns() {
        return db.getColumns(this.table)
    }

    /**
     * Return a column by name
     * @param {string} name
     * @return {DbTableColumn}
     */
    column(name) {
        return this.columns[name] || this.custom[name];
    }

    /**
     * List of primary key for the table
     * @member {string[]}
     */
    get keys() {
        return db.getKeys(this.table)
    }

}
Object.setPrototypeOf(DbRequest.prototype, null);

db.Request = DbRequest;

/**
 * Prepare for execution for the given operation: add, del, put, update,...
 * Returns prepared object to be passed to the driver's .query method.
 * @param {object|DbRequest} options
 * @param {string|DbPool} [options.pool]
 * @param {string} [options.op]
 * @param {string} [options.table]
 * @param {object} [options.query]
 * @param {string} [options.text]
 * @param {any[]} [options.values]
 * @param {DbRequestOptions} [options.options]
 * @param {DbRequestCallback} [options.callback]
 * @returns {DbRequest} - a request object
 * @method prepare
 * @memberof module:db
 */
db.prepare = function(options)
{
    var req = new DbRequest(options);
    if (!req.options.nopreparequery) {
        db.prepareQuery(req);
    }
    req.pool.prepare(req);
    logger.logger(req.options.logger_db || "debug", "prepare:", "db", req);
    return req;
}

/**
 * Preprocess a query object for a given operation, convert types, assign defaults...
 * @param {DbRequest} req
 * @memberof module:db
 * @method prepareQuery
 */
db.prepareQuery = function(req)
{
    const type = lib.typeName(req.query);

    // Pre-process input properties before sending it to the database, make a shallow copy of the
    // object to preserve the original properties in the parent
    if (!req.options.noprocessrows) {
        switch (req.op) {
        case "create":
        case "upgrade":
        case "drop":
            break;

        default:
            if (type !== "string" && db.getProcessRows('pre', req.table, req.options)) {
                req.query = lib.clone(req.query);
            }
            db.runProcessRows("pre", req.table, req, req.query);
        }
        // Always run the global hook, keep the original object
        db.runProcessRows("pre", "*", req, req.query);
    }

    switch (type) {
    case "object":
        for (const p in req.query) {
            if (req.config.features?.custom && !req.columns[p]) {
                db.checkCustomColumn(req, p);
            }
        }
        break;

    case "string":
        // Native language in a string, pass as is
        return;
    }
    req.pool.prepareQuery(req);

    switch (req.op) {
    case "incr":
        prepareForIncr(req);

    case "add":
    case "put":
    case "update":
        prepareForUpdate(req);
        break;

    case "del":
    case "delall":
    case "updateall":
        prepareForSelect(req);
        break;

    case "get":
    case "select":
    case "search":
        if (type === "string") break;
        prepareForSelect(req);
        break;

    case "list":
        prepareForList(req);
        break;

    case "bulk":
        const list = [];
        for (const p in req.query) {
            const item = db.prepare(req.query[p]);
            if (item.error) item.error = undefined;
            list.push(item);
        }
        req.query = list;
        break;

    case "drop":
        if (lib.testRegexp(req.table, db.skip?.drop)) {
            req.error = lib.newError("Unable to drop", 400, "SkipDrop");
        }
        break;
    }
}

/**
 * Prepare a column for a retrieval operation, convert aliases, types and ops according to the request and pool mapping
 *
 * The op in the name after `_$op` takes precedence over the options.ops
 *
 * NOTE: `op` is lowercase and all underscores are converted into spaces
 *
 * @param {DbRequest} [req] - request object or null, it is not required to be strict DbRequest
 * @param {string} name - column name
 * @param {any} value - query or update value
 * @example
 * { name_$contains: "cat" } // means use the `contains` op for the column `name`
 * { $or: { id: 1, id_$: 2, id_$$: 3 } }  // means id=1 OR id=2 OR id=3
 * { $$or: { id_$in: [4, 5, 6], name: "a" } }  // means id IN (4, 5, 6) OR name='a'
 *
 * @return {DbRequestColumn}
 * @memberOf module:db
 * @method prepareColumn
 */
db.prepareColumn = function(req, name, value)
{
    const alias = name;

    const [aname, aop] = db.parseNameOp(name);
    name = aname;

    if (!name || name[0] === "_") return {};

    const col = req?.column(name);

    let op = aop ||
             req?.options?.ops?.[name] ||
             (Array.isArray(value) && "in") ||
             col?.ops?.[req?.op] || "eq";

    op = op.toLowerCase().replaceAll("_", " ");
    op = req?.config?.opsMap?.[op] || op;

    if (value === null) {
        switch (op) {
        case "eq":
        case "=":
        case "==":
            op = "null";
            break;
        case "ne":
        case "<>":
        case "!=":
            op = "not null";
            break;
        }
    }

    const type = db.getColumnType(req, col?.type);
    const join = req?.options?.joinOps?.[alias] || req?.options?.joinOps?.[name];

    return db.prepareValue(req, { name, type, op, value, join, alias, col });
}

/**
 * Possibly convert the value according to the column op or type, upates the options.value in place
 * @param {DbRequest} [req] - request object or null, it is not required to be strict DbRequest
 * @param {object} options
 * @param {any} [options.type] - converted native type
 * @param {any} [options.value]
 * @param {any} [options.op]
 * @param {any} [options.col]
 * @return {object} same options
 * @memberof module:db
 * @method prepareValue
 */
db.prepareValue = function(_req, options)
{
    const value = options.value;
    if (value === undefined) return options;

    const vtype = typeof value;
    const col = options.col;
    const type = col?.type || options.type;

    // Type conversion, only strict cases
    switch (type) {
    case "bool":
    case "boolean":
        if (vtype === "number") options.value = lib.toBool(options.value); else
        if (vtype === "string" && options.value) options.value = lib.toBool(options.value);
        break;

    default:
        if (lib.rxDateType.test(type)) {
            if (value) options.value = lib.toValue(value, type);
        } else

        if (lib.rxNumericType.test(type)) {
            if (vtype === "string" && value) options.value = lib.toNumber(value);
        } else

        if (vtype === "number") {
            options.value = lib.toValue(value, type);
        } else

        if (col?.primary && type) {
            options.value = lib.toValue(value, type);
        }
    }
    // Case conversion, only subset in queries
    if (vtype === "string" && value) {
        if (col?.convert?.trim) options.value = value.trim();
        if (col?.convert?.lower) options.value = value.toLowerCase();
        if (col?.convert?.upper) options.value = value.toUpperCase();
    }
    logger.dev("prepareValue:", "db", options);
    return options;
}

function prepareForIncr(req)
{
    for (const p in req.columns) {
        if (req.columns[p].type === "counter" && req.query[p] !== undefined) {
            req.options.ops[p] = "incr";
        }
    }
    for (const p in req.custom) {
        if (req.custom[p].type === "counter" && req.query[p] !== undefined) {
            req.options.ops[p] = "incr";
        }
    }
}

/*
 * Keep only columns from the table definition if we have it
 * Go over all properties in the object and makes sure the types of the values correspond to the column definition types,
 * this is for those databases which are very sensitive on the types like DynamoDB.
 */
function prepareForUpdate(req)
{
    var query = lib.objCreate();
    var value, col, max, ops, failed = [];
    var insert = req.op === "add" || req.op === "put";

    // Step 1: types

    for (let name in req.query) {
        if (!name || name[0] === "_") continue;
        value = req.query[name];

        // Extract explicit operator, takes precedence over existing in ops
        const [aname, aop] = db.parseNameOp(name);
        name = aname;

        // Skip unsupported columns, still can be used for $or/$and/$join
        if (!name || name[0] === '_') continue;

        if (name[0] === "$") {
            req.options.$ops = lib.arrayUpdate("add", req.options.$ops, name.toUpperCase());
        }

        // Keep all ops for skip logic later
        if (aop) {
            req.options.ops[name] = aop;
        }

        if (value === undefined || aop === "none") continue;

        col = req.column(name);

        // Allow nested fields if objects supported and the parent exists
        if (!col && !req.options?.no_columns) {
            if (!req.config.features?.json) continue;
            const dot = name.indexOf(".");
            if (dot === -1) continue;
            col = req.column(name.substr(0, dot));
            if (!col || !lib.rxObjectType.test(col.type)) continue;
        }

        // auto update ops
        if (!req.options.ops[name] && req.options.typesOps?.[col.type]) {
            req.options.ops[name] = req.options.typesOps[col.type];
        }

        if (col) {
            // Restrictions
            if (col.read_only && !insert) continue;

            // Convert into native data type or skip unsuspported values
            if (value !== null) {
                switch (col.type) {
                case "json":
                    // Handle json separately in sync with convertRows
                    if (typeof value !== "string") {
                        value = lib.stringify(value);
                        if (value === "{}" || value === "[]") value = null;
                    }
                    break;

                case "counter":
                    if (value === 0 && req.options.ops[name] === "incr") continue;
                    break;

                case "array":
                    if (!Array.isArray(value)) continue;
                    break;

                case "obj":
                case "object":
                    if (typeof value !== "object") continue;
                    break;

                default:
                    // Explicit type conversion
                    if (col.type || (col.primary && insert)) {
                        value = lib.toValue(value, col.type);
                    }
                }
            }

        }

        // Skip empty values by op and type
        if (lib.isEmpty(value) && col?.validate?.skip_empty) continue;

        query[name] = value;
    }

    // Step 2, conditions and conversions
    req.query = lib.objCreate();

    for (const name in req.columns) {
        col = req.columns[name];
        ops = req.options.ops[name];

        // Restrictions
        if (col.read_only && !insert) continue;

        if (ops === "none") {
            delete req.query[name];
            continue;
        }

        value = query[name];

        if (insert) {
            if (col.value !== undefined && value === undefined) {
                value = req.query[name] = col.value;
            }
        }

        // In sync mode we copy all values as is for pool syncing or importing from backups
        if (req.options.syncMode) {
            continue;
        }

        // Only use the given timestamp if it is an update with primary key involving the property
        switch (col.type) {
        case "now":
            if (!value) {
                value = col.convert?.epoch ? lib.now() : col.convert?.clock ? lib.clock(): req.now;
            }
            break;

        case "uuid":
            if (insert && !lib.isUuid(value, col.prefix)) {
                value = lib.uuid(col.prefix);
            }
            break;

        case "suuid":
            if (insert && !value) {
                value = lib.suuid(col.prefix, col);
            }
            break;

        case "sfuuid":
            if (insert && !value) {
                value = lib.sfuuid(col);
            }
            break;

        case "random":
            if (insert && !value) {
                value = col.max || col.min ? lib.randomInt(col.min, col.max) : lib.randomUInt();
            }
            break;

        case "counter":
            if (typeof value === "string") {
                value = lib.toNumber(value);
            }
            break;
        }

        if (col.convert) {
            if (typeof value === "number" || typeof value === "string") {
                value = prepareConvert(value, col);
            } else

            if (Array.isArray(value)) {
                switch (col.type) {
                case "list":
                case "set":
                    for (let i = 0; i < value.length; i++) {
                        value[i] = prepareConvert(value[i], col);
                    }
                    break;
                }
            }

            if (value !== undefined && typeof col.convert?.format === "function") {
                value = col.convert?.format(value, req);
            }
        }

        if (value !== null && value !== undefined) {

            // Max length limits for arrays and objects, approximate
            max = col.validate?.max_list || req.config.maxList;
            if (max > 0 && Array.isArray(value)) {
                if (value.length > max) {
                    if (col.trunc) {
                        value = value.slice(0, max);
                    } else {
                        failed.push(`Column ${name} is too large, ${value.length} > ${max}`);
                    }
                }
            }

            switch (col.type) {
            case "set":
            case "list":
                if (req.config.features?.list) break;
                // Some drivers still can support list add/del with arrays even for texts
                if (req.config.features?.list_ops &&
                    (ops === "add" || ops === "del")) break;

                max = col.validate?.max_list || req.config.maxList;
                if (max > 0 && Array.isArray(value)) {
                    if (value.length > max) {
                        if (col.trunc) {
                            value = value.slice(0, max);
                        } else {
                            failed.push(`Column ${name} is too large, ${value.length} > ${max}`);
                        }
                    }
                }
                value = Array.isArray(value) ? value.join(col.separator || ",") : lib.toString(value);
                if (value === "[]" || value === "{}") value = null;
                break;

            case "array":
            case "obj":
            case "object":
                if (req.config.features?.json || typeof value !== "object") break;
                value = lib.stringify(value);
                if (value === "{}" || value === "[]") value = null;
                break;
            }

            max = col.validate?.max || req.config.maxSize;
            if (max > 0) {
                // Max length limit for text fields
                if (typeof value === "string") {
                    if (value.length > max) {
                        if (col.validate?.trunc) {
                            value = value.substr(0, max);
                        } else {
                            failed.push(`Column ${name} is too large, ${value.length} > ${max}`);
                        }
                    }
                } else

                if (Array.isArray(value)) {
                    const i = value.findIndex(x => lib.objSize(x) > max);
                    if (i > -1) {
                        failed.push(`Column ${name} has too large item at index ${i}, max is ${max}`);
                    }
                } else

                if (lib.isObject(value)) {
                    const size = lib.objSize(value);
                    if (size > max) {
                        failed.push(`Column ${name} is too large, ${size} > ${max}`);
                    }
                }
            }
        }

        if (insert && col.validate?.not_empty && lib.isEmpty(value)) {
            failed.push(`Column ${name} must not be empty`);
        }

        if (value !== undefined) {
            req.query[name] = value;
        }
    }

    if (failed.length) {
        req.error = { status: 400, message: failed.join("\n"), code: "ValidationFailed" };
    }

    prepareJoinColumns(req, req.query);
}

function prepareConvert(value, col)
{
    for (const p in col.convert) {
        const cv = col.convert[p];
        switch (p) {
        case "multiplier":
            if (lib.isNumber(cv)) value *= cv;
            break;
        case "increment":
            if (typeof cv === "number") value += cv; else
            if (cv === "now") value += Date.now();
            break;
        case "decimal":
            if (cv > 0) value = lib.toNumber(value.toFixed(cv), col.convert);
            break;
        case "strip":
            value = value.replace(cv, "");
            break;
        case "replace":
            for (const r in cv) value = value.replaceAll(r, cv[r]);
                break;
        case "trim":
            value = value.trim();
            break;
        case "lower":
            value = value.toLowerCase();
            break;
        case "upper":
            value = value.toUpperCase();
            break;
        case "cap":
            value = lib.toTitle(value, cv);
            break;
        case "hash":
            value = lib.hash(value, cv, col.convert.encode);
            break;
        }
    }
    return value;
}

function prepareForSelect(req)
{
    const row = lib.objCreate();
    for (const name in req.query) {
        if (name[0] === "_") continue;
        if (req.query[name] === undefined) continue;

        if (name[0] === "$") {
            row[name] = req.query[name];
            req.options.$ops = lib.arrayUpdate("add", req.options.$ops, name.toUpperCase());
        } else {
            const col = db.prepareColumn(req, name, req.query[name]);
            if (!col.col && !req.options?.no_columns) continue;
            if (col.op === "none") {
                req.options.ops[name] = col.op;
                continue;
            }
            row[name] = col.value;
        }
    }
    req.query = row;
    prepareJoinColumns(req, req.query);
}

function prepareForList(req)
{
    var list = [];
    for (const row of req.query) {

        for (const name in row) {
            if (name[0] === "_") continue;
            if (row[name] === undefined) continue;

            if (name[0] === "$") {
                row[name] = req.query[name];
                req.options.$ops = lib.arrayUpdate("add", req.options.$ops, name.toUpperCase());
            } else {
                const col = db.prepareColumn(req, name, row[name]);
                if (!col.col && !req.options?.no_columns) continue;
                if (col.op === "none") {
                    req.options.ops[name] = col.op;
                    continue;
                }
                row[name] = col.value;
            }
        }
        prepareJoinColumns(req, row);

        const keys = db.getQueryForKeys(req.keys, row);
        if (Object.keys(keys).length === req.keys.length) {
            list.push(keys);
        }
    }
    req.query = list;
}

function prepareJoinColumns(req, query)
{
    const joins = db.joins[req.table];
    if (!joins?.length) return;
    for (const name of joins) {
        const col = req.column(name);
        if (!col?.join?.length) continue;
        if (req.options.ops[name] === "none") continue;

        const value = col.join.map(x => query[x]);
        if (value.indexOf(undefined) > -1) continue;
        query[name] = value.join(col.separator || db.separator);
    }
}

/**
 * Convert rows returned by the database into the Javascript format or into the format
 * defined by the table columns, most use cases are json, lists, defaults
 * @param {DbRequest} req
 * @param {any[]} rows
 * @param {DbRequestOptions} [options]
 * @example
 * db.describeTables([ { user: { id: {}, name: {}, pair: { join: ["left","right"] } } ]);
 *
 * db.put("test", { id: "1", type: "user", name: "Test", left: "123", right: "000" })
 * db.select("test", {}, lib.log)
 * @memberof module:db
 * @method convertRows
 */
db.convertRows = function(req, rows, _options)
{
    var i, col;

    for (const name in req.columns) {
        col = req.columns[name];
        // Convert from JSON type
        if (col.type === "json" || (!req.config.features?.json && lib.rxObjectType.test(col.type))) {
            for (i = 0; i < rows.length; i++) {
                if (typeof rows[i][name] === "string" && rows[i][name]) {
                    rows[i][name] = lib.jsonParse(rows[i][name], { logger: "error", [name]: col });
                }
            }
        }

        // Split into a list
        if (col.split) {
            for (i = 0; i < rows.length; i++) {
                rows[i][name] = lib.toValue(rows[i][name], "list", col.split);
            }
        } else

        if (!req.config.features?.list && lib.rxListType.test(col.type)) {
            for (i = 0; i < rows.length; i++) {
                rows[i][name] = lib.toValue(rows[i][name], col.type, col.split);
            }
        }

        // Default value on return
        if (req.columns[name].dflt) {
            for (i = 0; i < rows.length; i++) {
                if (rows[i][name] === undefined || rows[i][name] === null) {
                    switch (typeof req.columns[name].dflt) {
                    case "object":
                        rows[i][name] = lib.clone(req.columns[name].dflt);
                        break;
                    default:
                        rows[i][name] = req.columns[name].dflt;
                    }
                }
            }
        }
    }
    return rows;
}

/**
 * Add a callback to be called after each cache columns event, it will be called for each pool separately.
 * The callback to be called may take options argument and it is called in the context of the pool.
 *
 * The primary goal for this hook is to allow management of the existing tables which are not own by the
 * backendjs application. For such tables, because we have not created them, we need to define column properties
 * after the fact and to keep column definitions in the app for such cases is not realistic. This callback will
 * allow to handle such situations and can be used to set necessary propeties to the table columns.
 *
 * @example <caption>a few public columns, allow an admin to see all the columns</caption>
 *
 * db.setProcessColumns(function() {
 *   var cols = db.getColumns("users", { pool: this.name });
 *   for (var name in cols) {
 *     if (["id","name"].includes(name)) cols[name].pub = 1; else cols[name].admin = 1;
 *   }
 * })
 * @memberof module:db
 * @method setProcessColumns
 */
db.setProcessColumns = function(callback)
{
    if (typeof callback !== "function") return;
    db.processColumns.push(callback);
}

/**
 * Returns a list of hooks to be used for processing rows for the given table
 * @memberof module:db
 * @method getProcessRows
 */
db.getProcessRows = function(type, table, _options)
{
    if (!type || !table || !db.processRows[type]) return null;
    return lib.isArray(db.processRows[type][table], null);
}

/**
 * Run registered pre- or post- process callbacks.
 * - `type` is one of the `pre` or 'post`
 * - `table` - the table to run the hooks for, usually the same as req.table but can be '*' for global hooks
 * - `req` is the original db request object with the following required properties: `op, table, obj, options, info`,
 * - `rows` is the result rows for post callbacks and the same request object for pre callbacks.
 * @memberof module:db
 * @method runProcessRows
 */
db.runProcessRows = function(type, table, req, rows)
{
    if (!req) return rows;
    const hooks = db.getProcessRows(type, table, req.options);
    if (!hooks) return rows;

    // Stop on the first hook returning true to remove this row from the list
    function processRow(row) {
        if (!row) row = {};
        for (let i = 0; i < hooks.length; i++) {
            if (hooks[i].call(row, req, row) === true) return false;
        }
        return true;
    }
    if (Array.isArray(rows)) {
        rows = rows.filter(processRow);
    } else {
        processRow(rows);
    }
    return rows;
}

/**
 * Assign a processRow callback for a table, this callback will be called for every row on every result being retrieved from the
 * specified table thus providing an opportunity to customize the result.
 *
 * type defines at what time the callback will be called:
 *  - `pre` - making a request to the db on the query record
 *  - `post` - after the request finished to be called on the result rows
 *
 * All assigned callback to this table will be called in the order of the assignment.
 *
 * The callback accepts 2 arguments: function(req, row)
 *   where:
 *  - `req` - the original request for a db operation with required
 *  - `row` - a row from the result
 *
 * When producing complex properties by combining other properties it needs to be synchronized using both pre and post
 * callbacks to keep the record consistent.
 *
 * **For queries returning rows, if the callback returns true for a row it will be filtered out and not included in the final result set.**
 *
 *
 * @example
 *
 * db.setProcessRow("post", "bk_user", (req, row) => {
 *    if (row.birthday) row.age = Math.floor((Date.now() - lib.toDate(row.birthday))/(86400000*365));
 * });
 *
 * db.setProcessRow("post", "icons", (req, row) => {
 *    if (row.type == "private" && row.id != req.options.user.id) return true;
 * });
 * @memberof module:db
 * @method setProcessRow
 */
db.setProcessRow = function(type, table, callback)
{
    if (!type || !table || typeof callback !== "function") return;
    if (!db.processRows[type]) db.processRows[type] = lib.objCreate();
    if (!db.processRows[type][table]) db.processRows[type][table] = [];
    db.processRows[type][table].push(callback);
}

