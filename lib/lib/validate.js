/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');


/**
 * @param {...any} args
 * @return {number} first valid number from the list of arguments or 0
 * @memberof module:lib
 * @method validNumber
 */
lib.validNumber = function(...args)
{
    for (const i in args) {
        if (this.isNumber(args[i])) return args[i];
    }
    return 0;
}

/**
 * @param {...any} args
 * @return {number} first valid positive number from the list of arguments or 0
 * @memberof module:lib
 * @method validPositive
 */
lib.validPositive = function(...args)
{
    for (const i in args) {
        if (this.isPositive(args[i])) return args[i];
    }
    return 0;
}

/**
 * @param {...any} args
 * @return {boolean} first valid boolean from the list of arguments or false
 * @memberof module:lib
 * @method validBool
 */
lib.validBool = function(...args)
{
    for (const i in args) {
        if (typeof args[i] === "boolean") return args[i];
    }
    return false;
}

/**
 * @param {...any} args
 * @return {any} first non empty value or undefined
 * @memberof module:lib
 * @method validValue
 */
lib.validValue = function(...args)
{
    for (const i in args) {
        if (args[i]) return args[i];
    }
    return;
}

/**
 * @param {...any} args
 * @return {any} first function
 * @memberof module:lib
 * @method validFunc
 */
lib.validFunc = function(...args)
{
    for (const i in args) {
        if (typeof args[i] === "function") return args[i];
    }
    return;
}

/**
 * @param {string} version
 * @param {string} [condition] - can be: >=M.N, >M.N, =M.N, <=M.N, <M.N, M.N-M.N
 * @return {boolean} true if the version is within given condition(s), always true if either argument is empty.
 * @memberof module:lib
 * @method validVersion
 */
lib.validVersion = function(version, condition)
{
    if (!version || !condition) return true;
    version = typeof version === "number" ? version : lib.toVersion(version);
    condition = lib.split(condition);
    if (!condition.length) return true;
    return condition.some((x) => {
        const d = x.match(this.rxVersion);
        if (!d) return false;
        return d[3] ? lib.isTrue(version, [lib.toVersion(d[3]), lib.toVersion(d[4])], "between", "number") :
                      lib.isTrue(version, lib.toVersion(d[2]), d[1] || ">=", "number");
    });
}


/**
 * An object to be used with {@link module:lib.validate} for object validation against a schema and converting to a desired type
 * @typedef {object} ValidateOptions
 * @memberof module:lib
 * @property {boolean} name - to save a value with different name than in the original query
 * @property {string} [type] - convert the input to the type format, default text
 *   Supported types:
 *   - string types: string, text, uuid
 *   - boolean types: bool, boolean,
 *   - numeric types: int, bigint, long, number, float, real, double, counter, clock, now, random
 *   - list - list of items separated by , or `separator`
 *   - set - unique list
 *   - object types: map, obj, object, array, json,
 *   - date/time types: mtime, date, time, timestamp, datetime
 *   - special types: email, symbol, url, phone, e164, regexp
 *
 * @property {any} [dflt] - use this value if property does not exists or undefined
 * @property {boolean} [dflt_empty] - also use the dflt value for empty properties
 * @property {boolean} [required] - if true the target value must not be empty, the check is performed after type conversion,
 *       if an object it checks the target object using `lib.isMatched` at the end
 * @property {boolean} [strict] - perform strict type validation, fail if incoming type is different
 *   - for numeric types return an error if not a number, uses {@link module:lib.isNumeric} before converting
 * @property {string} [errmsg] - return this error message on error or invalid format or required condition,
 *  it may contain @..@ placeholders refering properties from the field object, the final message will be
 *  processed by {@link module:lib.toTemplate}. Any properties listed here can be used like @label@, @max@, @max_date||date@
 * @property {number} [min] - minimum length for the target data, returns an error if smaller
 * @property {number} [max] -  maximum length alowed, returns an error if longer
 * @property {boolean} [trunc] - if true and longer than max just truncate the value instead of returning an error or skipping
 * @property {string} [separator] - for list type default separator is `,|`, for map type default is `:;`
 * @property {string} [delimiter] - map type contains elements separated by , by default, use another if commas are expected
 * @property {regexp|string} [regexp] - validate input against this regexp and return an error if not matched when required
 * or errmsg is set otherwise ignore, for list type it uses the logic from {@link module:lib.split}
 * @property {regexp|string} [no_regexp] - validate the input against this regexp and return an error if matched,
 * for list type it uses the logic from {@link module:lib.split}
 * @property {string} [map_type] - for maps convert each value to this type
 * @property {array|object|string|number|bool} [no_value] - if the target value equals then ignore the parameter,
 *   - a list of values to be silently ignored, strict equality
 *   - an object { name [, value] } where `name` refers to already validated item,
 *       ignored if the named property is equal to the this value,
 *       or if the `value` property is defined to its value
 * @property {boolean} [ignore] - if true skip validation of this item
 * @property {boolean} [optional] - for date types, if true do not assign the current time for empty values
 * @property {boolean} [base64] - decode from base64 for json and text values
 * @property {any} [value] - assign this value unconditionally
 * @property {array} [values] - a list of allowed only values, if not present raise an error
 * @property {array} [values_map] - an array map of pairs, replace matching first item with the second
 * @property {array} [required_values] - a list of required values in lists, at least one must be present or error
 * @property {object} [params] - an object with schema to validate for json/obj/array types, options is passed
 * @property {boolean} [empty] - if true and the target value is empty return as empty, by default empty values are ignored
 * @property {boolean} [set_empty] - to be used with `empty`, instead of skipping set with this value at the end
 * @property {boolean} [not_empty] - if true and the target value is empty after type conversion return an error
 * @property {boolean} [keep_empty] - for list type keep empty items in the list, default is skip empty items
 * @property {int} [min_list] - min allowed length of the target array for list/map types, returns error if less
 * @property {int} [max_list] - max allowed length of the target array for list/map types, returns error if longer
 * @property {number} [min_num] - min allowed number after convertion by toNumber, for numbers and mtime
 * @property {number} [max_num] - max allowed number after convertion by toNumber, for numbers and mtime
 * @property {number|Date} [min_date] - min allowed date after convertion by toDate, can be a Date or number
 * @property {number|Date} [max_date] - max allowed date after convertion by toDate, can be a Date or number
 * @property {string} [label] - alternative name to use in error messages instead of the internal property name, if not set the name is used.
 * @property {string} [data_type] - convert each value or item into this type, used by string/list types
 * @property {string|RegExp} [strip] - a regexp with characters to strip from the final value
 * @property {boolean} [upper] - transform to upper case
 * @property {boolean} [lower] - transform to lower case
 * @property {boolean} [cap] - capitalize the value
 * @property {boolean} [trim] - trim the final value if a string
 * @property {string|RegExp} [strip] - strip from the value, string means only once
 * @property {object} [replace] - an object map with characters to be replaced with other values
 */

/**
 * Process incoming query and convert/validate parameters according to the type definition,
 * the schema contains the definition of the paramaters against which to
 * validate incoming data. The processing order is defined by the schema.
 *
 * It is an object with property names and definitoons that at
 * least must specify the type, all other options are type specific.
 *
 * This validation serves 2 purposes:
 * - verify error conditions for the converted fields
 * - convert incoming user data into desired types, means the schema is not strict (no `strict` flag) in the sense that all
 *   incoming data must be of desired type, all transformations like strip/replace.... are run in the order as defined in
 *   the schema object to control order of changes
 *
 * For example if we need a numeric code from a user sent, it is ok to receive it as string and convert,
 * if there are no more conditions check we work with the number.
 * If there are range checks then in case of error we will notify the user or service about it.
 *
 * @param {object} query - request query object, usually req.context.query or req.context.body
 * @param {object} schema - an object in format: { name: {@link module:lib.ValidateOptions}, ...}
 * @param {object} [options] - options can define the following properties to customize convertion:
 * @param {boolean} [options.strict] - return an error for unrecognized parameters or type not as in the schema, no convertion
 * @param {boolean} [options.set_null] - if the value is equal this or any value if an array then set property to null, useful to reset lists, maps...
 * @param {boolean} [options.existing] - skip properties if not present in the query
 * @param {string} [options.prefix] - prefix to be used when searching for the parameters in the query, only properties with this prefix will be processed. The resulting
 *  object will not have this prefix in the properties.
 * @param {string} [options.dprefix] - prefix to use when checking for defaults, defaults are checks in this order: dprefix+name, name, *.type, *
 * @param {object} [options.defaults] - to pass realtime or other custom options for the validation or convertion utilities as the first argument if not defined in the definition,
 *  this is the place to customize/add/override global parameter conditions without changing it.
 *  Exact parameter name is used or a wildcard in the format
 *   `*.type` where type is any valid type supported or just `*` for all parameters. Special default '**' is always applied to all parameters.
 * @return {{err:object, data:object, schema:object}} an object with properties:
 * - `data` - validated properties, in case of an error contains only fields validated up to the failed one, may not be present at all
 * - `err` - on error it is an object { status, message, name, code },
 * - `details` - on error this is the schema object used in validation for the item, may be not present
 *
 * @example <caption>User login form validation</caption>
 *
 * api.app.post("/login", (context) => {
 *
 *     const { err, data } = api.validate(context, {
 *         login: { type: "email", required: 1 },
 *         password: { required: 1 },
 *         code: { type: "int", min_num: 100000 },
 *     });
 *     if (err) return lib.tryCall(callback, err);
 *
 * });
 *
 * @example <caption>Show most fields at once for review purposes</caption>
 *
 * const { err, data } = lib.validate(context.context.body, {
 *        id: { type: "int" },
 *        uid: { type: "uuid" },
 *        count: { type: "int", min: 1, max: 10, dflt: 5 },
 *        age: { type: "int", min_num: 10, max_num: 99 },
 *        name: { type: "string", max: 32, trunc: 1 },
 *        pair: { type: "map", map_type: "int" },
 *        code: { type: "string", regexp: /^[a-z]-[0-9]+$/, errmsg: "Valid code is required for @label@" },
 *        start: { type: "token", required: 1 },
 *        email: { type: "list", data_type: "email", no_value: ["a@a"] },
 *        email1: { type: "email", required: { email: null } },
 *        data: { type: "json", data_type: "obj" },
 *        mtime: { type: "mtime", name: "timestamp" },
 *        date: { type: "date", min_date: new Date(2000,1,1) },
 *        flag: { type: "bool", no_value: false },
 *        descr: { no_value: { name: "name", value: "test" }, replace: { "<": "!" } },
 *        internal: { ignore: 1 },
 *        tm: { type: "timestamp", optional: 1 },
 *        ready: { value: "ready" },
 *        state: { values: [ "ok","bad","good" ] },
 *        status: { value: [ "ok","done" ] },
 *        obj: { type: "obj", params: { id: { type: "int" }, name: {} } },
 *        arr: { type: "array", params: { id: { type: "int" }, name: {} } },
 *        ssn: { type: "string", regexp: /^[0-9]{3}-[0-9]{3}-[0-9]{4}$/, errmsg: "Valid SSN is required for @label@" },
 *        phone: { type: "list", data_type: "number" },
 *        }, {
 *        defaults: {
 *            start: { secret: req.user.secret },
 *            name: { dflt: "test" },
 *            count: { max: 100 },
 *            email: { ignore: req.user.roles != "admin" },
 *            "*.string": { max: 255 },
 *            "*": { max_list: 255 },
 *            "**" : { max: 512 }
 *        });
 *
 * if (err) return context.reply(err);
 *
 * @memberof module:lib
 * @method validate
 */
lib.validate = function(query, schema, options)
{
    const data = lib.objCreate(), dflts = options?.defaults, required = [];
    let item, opts, dopts, p, n, v, e, old, value;

    const onError = (opts, name, value, errmsg, extra) => {
        const message = lib.toTemplate(opts.errmsg || errmsg, [{ label: opts.label || name, name, value }, opts]);
        const err = { status: 400, message, name, code: "validate" };
        if (extra) Object.assign(err, extra);
        return { err, data, details: opts };
    };

    if (options?.strict) {
        for (const name in query) {
            if (schema?.[name] === undefined) {
                return { err: { status: 400, message: options?.errmsg?.unknown || "Unknown parameter: " + name, code: "unknown" } }
            }
        }
    }

    for (const name in schema) {
        if (lib.badProperties.has(name)) continue;
        item = schema[name];
        switch (this.typeName(item)) {
        case "undefined":
            continue;
        case "object":
            if (item.ignore) continue;
            break;
        default:
            item = { value: item };
        }
        opts = Object.assign(lib.objCreate(), item)
        dopts = dflts ? (options?.dprefix ? dflts?.[options.dprefix + name] : null) ||
                dflts[name] ||
                dflts[`${name}.${opts.type}`] ||
                dflts[`*.${opts.type || "string"}`] ||
                dflts['*'] : undefined;

        for (const p in dopts) if (opts[p] === undefined) opts[p] = dopts[p];
        for (const p in dflts?.["**"]) if (opts[p] === undefined) opts[p] = dflts["**"][p];
        if (opts.ignore) continue;

        opts.name = n = opts.name || name;
        p = options?.prefix ? options.prefix + name : name;
        if (lib.badProperties.has(p)) continue;
        if (options?.existing) {
            if (!lib.isObject(query) || !(p in query)) continue;
        }

        v = query?.[p];
        if (options?.set_null && (options.set_null === v || lib.includes(options.set_null, v))) {
            data[n] = null;
            continue;
        }
        if (v === undefined || (opts.dflt_empty && this.isEmpty(v))) {
            v = opts.dflt;
        }
        if (opts.value !== undefined) {
            let val = opts.value;
            switch (this.typeName(val)) {
            case "object":
                val = [ val ];
            case "array":
                for (const i in val) {
                    const cond = val[i];
                    if (cond && this.isTrue(cond.name ? data[cond.name] : v, cond.value, cond.op, cond.type || opts.type)) {
                        v = cond.set;
                        break;
                    }
                }
                break;

            default:
                v = val;
            }
        }
        old = v;
        logger.dev("validate:", name, n, typeof v, "VAL:", v, "OPTS:", opts, "DOPTS:", dopts);

        value = undefined;

        switch (opts.type) {
        case "boolean":
        case "bool":
            if (v === undefined) break;
            value = this.toBool(v, opts.dflt);
            break;

        case "real":
        case "float":
        case "double":
        case "decimal":
            if (v === undefined) break;
            if (opts.strict && !lib.isNumeric(v)) {
                return onError(opts, name, v, "@label@ must be a number");
            }
            opts.float = 1;
            value = this.toNumber(v, opts);
            break;

        case "int":
        case "smallint":
        case "long":
        case "short":
        case "bigint":
        case "counter":
        case "clock":
        case "now":
        case "random":
        case "timeout":
        case "ttl":
            opts.float = 0;
        case "number":
            if (v === undefined) break;
            if (opts.strict && !lib.isNumeric(v)) {
                return onError(opts, name, v, "@label@ must be a number");
            }
            value = this.toNumber(v, opts);
            break;

        case "regexp":
            if (typeof v !== "string" || !v) break;
            if (opts.max > 0 && v.length > opts.max) {
                return onError(opts, name, v, "@label@ is too long, the max length is @max@");
            }
            value = this.toRegexp(v, opts);
            break;

        case "set":
            opts.unique = true;
        case "list":
            if (!v && !opts.empty) break;
            if (opts.strict && !Array.isArray(v)) {
                return onError(opts, name, v, "@label@ must be an Array");
            }
            v = this.split(v, opts.separator, opts);

            if (Array.isArray(opts.no_value)) {
                v = v.filter((x) => (!opts.no_value.includes(x)));
            }
            if (Array.isArray(opts.values)) {
                const err = v.find(x => !opts.values.includes(x));
                if (err) {
                    return onError(opts, name, err, "invalid value in @label@")
                }
            }
            if (opts.min_list > 0 && v.length < opts.min_list) {
                return onError(opts, name, v, "@label@ is too short, the min size is @min_list@");
            }
            if (opts.max_list > 0 && v.length > opts.max_list) {
                if (!opts.trunc) {
                    return onError(opts, name, v, "@label@ is too long, the max size is @max_list@")
                }
                v = v.slice(0, opts.max_list);
            }
            if (Array.isArray(opts.required_values) && !v.some(x => opts.required_values.includes(x))) {
                return onError(opts, name, v, "missing value in @label@")
            }
            if (!v?.length && !opts.empty) break;
            if (v && opts.flatten) v = this.arrayFlatten(v);
            value = v || [];
            break;

        case "map":
            if (!v && !opts.empty) break;
            v = lib.toMap(v, opts);
            if (v === null) {
                return onError(opts, name, v, "@label@ is too long, the max size is @max_list@")
            }
            if (!this.isEmpty(v) || opts.empty) value = v;
            break;

        case "obj":
            if (!v && !opts.empty) break;
            e = this.validate(v || lib.empty, opts.params, options);
            if (e.err) return onError(opts, name, v, e.err.message);
            v = e.data;
            if (opts.max > 0 && lib.objSize(v) > opts.max) {
                return onError(opts, name, v, "@label@ is too large, the max size is @max@")
            }
            if (!this.isEmpty(v) || opts.empty) value = v;
            break;

        case "object":
            if (!lib.isObject(v)) break;
            if (opts.params) {
                e = this.validate(v, opts.params, options);
                if (e.err) return onError(opts, name, v, e.err.message);
                v = e.data;
            }
            if (opts.max > 0 && lib.objSize(v) > opts.max) {
                return onError(opts, name, v, "@label@ is too large, the max size is @max@")
            }
            if (!this.isEmpty(v) || opts.empty) value = v;
            break;

        case "array":
            if (!v && !opts.empty) break;
            v = lib.isArray(v, []);
            if (opts.params) {
                const list = [];
                for (let a of v) {
                    a = lib.validate(a, opts.params, options)
                    if (a.err) return onError(opts, name, v, a.err.message);
                    list.push(a.data);
                }
                v = list;
            }
            if (opts.min_list > 0 && v.length < opts.min_list) {
                return onError(opts, name, v, "@label@ is too short, the min length is @min_list@")
            }
            if (opts.max_list > 0 && v.length > opts.max_list) {
                if (!opts.trunc) {
                    return onError(opts, name, v, "@label@ is too long, the max length is @max_list@")
                }
                v = v.slice(0, opts.max_list);
            }
            if (v.length || opts.empty) value = v;
            break;

        case "token":
            if (!v) break;
            if (opts.max > 0 && v.length > opts.max) {
                return onError(opts, name, v, "@label@ is too long, the max length is @max@");
            }
            value = this.base64ToJson(v, opts.secret);
            break;

        case "mtime":
            if (!v) break;
            v = this.toDate(v, opts.dflt);
            if (v.getTime()) {
                if (opts.min_date && v < opts.min_date) {
                    return onError(opts, name, v, "@label@ is too soon, the earliest date is @min_date||date@");
                }
                if (opts.max_date && v > opts.max_date) {
                    return onError(opts, name, v, "@label@ is too late, the latest date is @max_date||date@");
                }
                value = v.getTime();
            }
            break;

        case "date":
        case "time":
            if (!v) break;
            v = this.toDate(v, opts.dflt);
            if (v.getTime()) {
                if (opts.min_date && v < opts.min_date) {
                    return onError(opts, name, v, "@label@ is too soon, the earliest date is @min_date||date@");
                }
                if (opts.max_date && v > opts.max_date) {
                    return onError(opts, name, v, "@label@ is too late, the latest date is @max_date||date@");
                }
                value = v;
            }
            break;

        case "datetime":
            if (!opts.optional && (!v || (typeof v === "boolean" && v))) v = Date.now();
            if (!v) break;
            v = this.toDate(v, opts.dflt);
            if (v.getTime()) {
                if (opts.min_date && v < opts.min_date) {
                    return onError(opts, name, v, "@label@ is too soon, the earliest date is @min_date||date@");
                }
                if (opts.max_date && v > opts.max_date) {
                    return onError(opts, name, v, "@label@ is too late, the latest date is @max_date||date@");
                }
                value = this.strftime(v, opts.format || "%Y/%m/%d %H:%M");
            }
            break;

        case "timestamp":
            if (!opts.optional && (!v || (typeof v === "boolean" && v))) v = Date.now();
            if (!v) break;
            v = this.toDate(v, opts.dflt, true);
            if (v.getTime()) {
                if (opts.min_date && v < opts.min_date) {
                    return onError(opts, name, v, "@label@ is too soon, the earliest date is @min_date||date@");
                }
                if (opts.max_date && v > opts.max_date) {
                    return onError(opts, name, v, "@label@ is too late, the latest date is @max_date||date@");
                }
                value = opts.format ? this.strftime(v, opts.format) : v.toISOString();
            }
            break;

        case "json":
            if (typeof v !== "string") break;
            if (opts.max > 0 && v.length > opts.max) {
                return onError(opts, name, v, "@label@ is too long, the max length is @max@");
            }
            if (opts.base64) {
                v = Buffer.from(v, "base64").toString();
            }
            v = this.jsonParse(v, opts);
            if (opts.params) {
                const e = this.validate(v, opts.params, options);
                if (e.err) return onError(opts, name, v, e.err.message);
                v = e.data;
            }
            if (v || opts.empty) value = v;
            break;

        default:
            if (typeof v === "undefined" || v === null) break;
            v = typeof v === "string" ? v : String(v);

            switch (opts.type) {
            case "symbol":
            case "email":
            case "phone":
            case "e164":
            case "url":
            case "uuid":
                if (v) {
                    v = this.toValue(v.trim(), opts.type, opts);
                }
                break;
            }
            if (opts.trim) {
                v = v.trim();
            }
            if (opts.base64) {
                v = Buffer.from(v, "base64").toString();
            }

            if (opts.max && v.length > opts.max) {
                if (!opts.trunc) {
                    return onError(opts, name, v, "@label@ is too long, the max length is @max@");
                }
                v = v.substr(0, opts.max);
            }
            if (opts.min > 0 && v.length < opts.min) {
                return onError(opts, name, v, "@label@ is too short, the min length is @min@");
            }

            if (opts.no_regexp) {
                const rx = lib.toRegexp(opts.no_regexp);
                if (!rx || lib.testRegexp(v, rx)) {
                    if (!opts.required && opts.errmsg) {
                        return onError(opts, name, v, "invalid characters in @label@", { pattern: opts.no_regexp });
                    }
                    break;
                }
            } else

            if (opts.regexp) {
                const rx = lib.toRegexp(opts.regexp);
                if (!rx || !lib.testRegexp(v, rx)) {
                    if (!opts.required && opts.errmsg) {
                        return onError(opts, name, v, "invalid characters in @label@", { pattern: opts.regexp });
                    }
                    break;
                }
            }

            // Run all transforms in the order of definition
            for (const p in opts) {
                switch (p) {
                case "replace":
                    for (const p in opts.replace) {
                        v = v.replaceAll(p, opts.replace[p]);
                    }
                    break;
                case "strip":
                    v = v.replace(opts.strip, "");
                    break;
                case "upper":
                    v = v.toUpperCase();
                    break;
                case "lower":
                    v = v.toLowerCase();
                    break;
                case "camel":
                    v = lib.toCamel(v, opts.camel);
                    break;
                case "cap":
                    v = lib.toTitle(v, opts.cap);
                    break;
                case "data_type":
                    v = lib.toValue(v, opts.data_type, opts);
                    break;
                }
                if (typeof v !== "string") break;
            }
            if (v === "" && !opts.empty) break;
            value = v;
            break;
        }
        v = value ?? data[n];

        if (lib.isEmpty(v)) {
            if (opts.set_empty !== undefined) {
                v = value = opts.set_empty;
            }
            if (opts.not_empty && !lib.isEmpty(old)) {
                return onError(opts, name, v, "@label@ is invalid")
            }
        } else {
            switch (opts.type) {
            case "set":
            case "list":
                break;

            default:
                if (typeof v === "number") {
                    if (typeof opts.max_num === "number" && v > opts.max_num) {
                        return onError(opts, name, v, "@label@ is too large, the max value is @max_num@");
                    }
                    if (typeof opts.min_num === "number" && v < opts.min_num) {
                        return onError(opts, name, v, "@label@ is too small, the min value is @min_num@");
                    }
                }
                if (Array.isArray(opts.values) && !opts.values.includes(v)) {
                    return onError(opts, name, v, "@label@ does not allow @value@");
                } else

                // Delete if equal to a special value(s)
                if (v === opts.no_value || Array.isArray(opts.no_value) && opts.no_value.includes(v)) {
                    value = undefined;
                } else

                if (typeof opts.no_value?.name === "string") {
                    if (v === data[opts.no_value.name] || v === opts.no_value.value) {
                        value = undefined
                    }
                } else

                if (lib.isArray(opts.values_map)) {
                    for (let i = 0; i < opts.values_map.length - 1; i += 2) {
                        if (v === opts.values_map[i]) {
                            v = value = opts.values_map[i + 1];
                            break;
                        }
                    }
                }
            }
        }

        // Return an error if required, delay checks for complex conditions
        if (opts.required && this.isEmpty(value)) {
            if (typeof opts.required !== "object") {
                return onError(opts, name, v, "@label@ is required");
            }
            required.push(opts);
        }
        if (value !== undefined) data[n] = value;
    }
    // Delayed required checks against all properties
    for (const req of required) {
        if (this.isMatched(data, req.required)) {
            return onError(opts, req.name, v, "@label@ is required");
        }
    }
    return { data };
}

