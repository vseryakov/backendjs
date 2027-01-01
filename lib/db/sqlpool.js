/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/../logger');
const lib = require(__dirname + '/../lib');
const sql = require(__dirname + '/sql');
const DbPool = require(__dirname + '/pool');

exports.defaults = {
    config: {
        sql: true,
        schema: [],
        parameter: "$",
        separator: ",",
        features: {
            list_ops: true,
            limit: 25,
            not_null: true,
            auto: true,
            ifexists: true,
        },
        typesMap: {
            real: "real", float: "float", number: "numeric", numeric: "numeric", decimal: "numeric",
            bigint: "bigint", smallint: "smallint", int: "bigint", int32: "bigint", int64: "bigint",
            now: "bigint", mtime: "bigint", clock: "bigint",
            ttl: "bigint", timeout: "bigint", random: "bigint", counter: "bigint",
            list: "varchar", set: "varchar", obj: "json", array: "json", object: "json",
            bool: "boolean",
            text: "varchar", string: "varchar", str: "varchar", keyword: "varchar",
            uuid: "varchar", suuid: "varchar", sfuuid: "varchar", email: "varchar",
            url: "varchar", phone: "varchar", e164: "varchar",
            "": "varchar",
        },
        opsMap: {
            begins_with: 'like%', ne: "<>", eq: '=', le: '<=', lt: '<', ge: '>=', gt: '>'
        },
        keywords: new Set([
            'ABORT','ACTION','ADD','AFTER','ALL','ALTER','ANALYZE','AND','AS','ASC','ATTACH','AUTOINCREMENT',
            'BEFORE','BEGIN','BETWEEN','BY',
            'CASCADE','CASE','CAST','CHECK','COLLATE','COLUMN','COMMIT','CONFLICT','CONSTRAINT','COUNT','CREATE','CROSS','CURRENT_DATE','CURRENT_TIME','CURRENT_TIMESTAMP',
            'DATABASE','DEFAULT','DEFERRABLE','DEFERRED','DELETE','DESC','DETACH','DISTINCT','DROP',
            'EACH','ELSE','END','ESCAPE','EXCEPT','EXCLUSIVE','EXISTS','EXPLAIN',
            'FAIL','FOR','FOREIGN','FROM','FULL',
            'GLOB','GROUP',
            'HAVING',
            'IF','IGNORE','IMMEDIATE','IN','INDEX','INDEXED','INITIALLY','INNER','INSERT','INSTEAD','INTERSECT','INTO','IS','ISNULL',
            'JOIN',
            'KEY',
            'LEFT','LIKE','LIMIT',
            'MATCH',
            'NATURAL','NO','NOT','NOTNULL','NULL',
            'OF','OFFSET','ON','OR',"ORDER","OUTER","PLAN","PRAGMA","PRIMARY",
            "QUERY",
            "RAISE","RECURSIVE","REFERENCES","REGEXP","REINDEX","RELEASE","RENAME","REPLACE","RESTRICT","RIGHT","ROLLBACK","ROW",
            "SAVEPOINT","SELECT","SET",
            "TABLE","TEMP","TEMPORARY","THEN","TO","TRANSACTION","TRIGGER",
            "UNION","UNIQUE","UPDATE","USER","USING",
            "VACUUM","VALUES","VIEW","VIRTUAL",
            "WHEN","WHERE","WITH","WITHOUT"
        ])
    },
};

/**
 * Create a database pool for SQL like databases, see {@link dbPool}
 * @param {object} options - an object defining the pool, the following properties define the pool:
 * @param {string} options.pool - pool name/type, if not specified the SQLite is used
 * @param {int} options.max - max number of clients to be allocated in the pool, 25 default for SQL but can be set to 0 for drivers like Rqlite or RDS Data.
 * @param {int} options.idle - after how many milliseconds an idle client will be destroyed
 * @param {object} [defaults] - an object with default pool methods for init and shutdown and other properties, see {@link Pool}
 */
class SqlPool extends DbPool {

    constructor(options, defaults)
    {
        // SQL databases cannot support unlimited connections, keep reasonable default to keep it from overloading
        if (options.max !== 0 && !lib.isPositive(options.max)) options.max = 25;

        super(options, lib.extend({}, exports.defaults, defaults));
    }

    // Call column caching callback with our pool name
    cacheColumns(client, options, callback)
    {
        // Use current database name for schema if not specified
        if (!this.config.schema.length) {
            this.config.schema.push(client.name);
        }

        client.query("SELECT c.table_name,c.column_name,LOWER(c.data_type) AS data_type,c.column_default,c.ordinal_position,c.is_nullable " +
                     "FROM information_schema.columns c,information_schema.tables t " +
                     "WHERE c.table_schema IN (" + sql.valueIn(this.config.schema) + ") AND c.table_name=t.table_name " +
                     (lib.isArray(options?.tables) ? `AND t.table_name IN (${sql.valueIn(options?.tables)})` : "") +
                     "ORDER BY 5", (err, rows) => {
            this.dbcolumns = {};
            for (const i in rows) {
                const table = rows[i].table_name.toLowerCase()
                if (!this.dbcolumns[table]) this.dbcolumns[table] = lib.objCreate();

                // Split type cast and ignore some functions in default value expressions
                let isserial = false, val = rows[i].column_default ? String(rows[i].column_default).replace(/'/g,"").split("::")[0] : null;
                if (val?.startsWith("nextval")) {
                    val = null;
                    isserial = true;
                }
                if (val?.startsWith("ARRAY")) {
                    val = val.replace("ARRAY", "").
                              replaceAll("[", "{").
                              replaceAll("]", "}");
                }

                this.dbcolumns[table][rows[i].column_name.toLowerCase()] = {
                    id: rows[i].ordinal_position,
                    value: val,
                    data_type: rows[i].data_type,
                    isnull: rows[i].is_nullable === "YES",
                    isserial
                };
            }
            lib.tryCall(callback, err);
        });
    }

    /**
     * Prepare for execution, return an object with formatted or transformed SQL query for the database driver of this pool
     * @param {DbRequest} req
     */
    prepare(req)
    {
        switch (req.op) {
        case "list":
        case "select":
        case "search":
            sql.select(req);
            break;

        case "create":
            sql.create(req);
            break;

        case "upgrade":
            sql.upgrade(req);
            break;

        case "drop":
            sql.drop(req);
            break;

        case "get":
            sql.get(req);
            break;

        case "add":
        case "put":
            sql.insert(req);
            break;

        case "incr":
            if (req.config.features.upsert) {
                sql.insert(req);
            } else {
                sql.update(req);
            }
            break;

        case "update":
            if (req.options.upsert && req.config.features.upsert) {
                sql.insert(req);
                break;
            }
        case "updateall":
            sql.update(req);
            break;

        case "del":
        case "delall":
            sql.delete(req);
            break;
        }
    }

    /**
     * Execute a query in req.text
     * @param {object} client
     * @param {DbRequest} req
     * @param {function} callback
     */
    query(client, req, callback)
    {
        logger.debug("query:", "sqlpool", req);

        if (req.op === "bulk") {
            return req.options.transaction ?
                        this.queryTransaction(client, req, callback) :
                        this.queryBulk(client, req, callback);
        }

        if (typeof req.text === "string" && req.text.length) {
            client.query(req, callback);
        } else

        if (lib.isArray(req.text)) {
            // run all at once, driver handles it
            if (req.config.features?.bulk) {
                return client.query(req, callback);
            }
            // or run each separately
            lib.forEachLimit(req.text, req.options.concurrency, (text, next) => {
                client.query({ text, options: req.options }, next);
            }, callback, true);
        } else {
            callback(req.op !== "upgrade" ? lib.newError("sql text missing") : null, []);
        }
    }

    /**
     * Support for pagination, for SQL this is the OFFSET for the next request
     * @param {object} client
     * @param {DbRequest} req
     * @param {object[]} rows
     * @return {object}
     */
    nextToken(_client, req, rows)
    {
        return req.options?.count && rows.length === req.options.count ?
               lib.toNumber(req.options.start) + lib.toNumber(req.options.count) :
               null;
    }

    /**
     * Add an new placeholder for the given value, i.e. $1, ?, ....
     * @param {DbRequest} req
     * @param {any} value - value to added to req.values
     * @return {string}
     */
    placeholder(req, value)
    {
        req.values.push(value);
        return this.config.parameter + req.values.length;
    }

    /**
     * Build expression
     * @param {DbRequest} req
     * @param {string} name - property name
     * @param {any} value - current value
     * @param {DbRequestColumn} [column] - column definition returned by {@link module.db:prepareColumn}
     * @return {string}
     */
    prepareExpr(_req, _name, _value, _column)
    {
    }

    /**
    * SQL SET expression for a column
    * @param {DbRequest} req
    * @param {object} expr
    * @param {string} expr.name - property name
    * @param {string} expr.type - column type
    * @param {string} expr.column - quoted column name to use in SQL
    * @param {any} expr.value - current value
    * @param {string} expr.op - default op
    * @param {string} expr.text - must be set to complete SET statement, if not set this property is skipped
    * @param {string} [expr.placeholder] - set placeholder if needed
    */
    prepareUpdateExpr(req, expr)
    {
        const sep = req.config?.separator || ",";

        switch (expr.op) {
        case "unset":
        case "remove":
            expr.text = expr.column + "=NULL";
            break;

        case "not_exists":
            // Update only if the value is null, otherwise skip
            expr.placeholder = req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=COALESCE(${req.table}.${expr.column},${expr.placeholder})`;
            break;

        case "incr":
            // Increment a number
            expr.placeholder = req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=COALESCE(${req.table}.${expr.column},0)+${expr.placeholder}`;
            break;

        case "add":
            // Add to a list
            const value = Array.isArray(expr.value) ?
                          expr.value.map(value => (req.pool.placeholder(req, value))).join("||','||") :
                          req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=TRIM(COALESCE(${req.table}.${expr.column},'')||'${sep}'||${value},'${sep}')`;
            break;

        case "del":
            // Delete from a list
            let col = req.table + "." + expr.column;
            if (Array.isArray(expr.value)) {
                for (let i = 0; i < expr.value.length; i++) {
                    col = `TRIM(REPLACE(${col},${req.pool.placeholder(req, expr.value[i])},''),'${sep}')`;
                }
                expr.text = `${expr.column}=${col}`;
            } else {
                expr.placeholder = req.pool.placeholder(req, expr.value);
                expr.text = `${expr.column}=TRIM(REPLACE(${col},${expr.placeholder},''),'${sep}')`;
            }
            break;

        case "append":
            // Append to a value
            expr.placeholder = req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=COALESCE(${req.table}.${expr.column},'')||${expr.placeholder}`;
            break;

        case "prepend":
            // Append to a value
            expr.placeholder = req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=${expr.placeholder}||COALESCE(${req.table}.${expr.column},'')`;
            break;

        default:
            expr.placeholder = req.pool.placeholder(req, expr.value);
            expr.text = `${expr.column}=${expr.placeholder}`;
        }
    }

    queryTransaction(client, req, callback)
    {
        if (!req.config?.features?.transactions &&
            !/BEGIN.+TRANSACTION/i.test(req.query[0]?.text)) {
            req.query.splice(0, 0, { text: "BEGIN TRANSACTION" });
        }

        req.options.concurrency = 1;

        this.queryBulk(client, req, (err, errors, info) => {

            if (req.config?.features?.transactions) {
                return callback(err, errors, info);
            }

            const text = `${err || errors?.length ? "ROLLBACK" : "COMMIT"} TRANSACTION`;
            client.query(text, (e) => {
                if (e) {
                    errors.push({ text, error: e });
                }
                callback(err, errors, info);
            });
        }, true);
    }

    queryBulk(client, req, callback)
    {
        var info = { affected_rows: 0 }, errors = [];

        lib.forEachLimit(req.query, req.options.concurrency, (item, next) => {
            client.query(item, (err, _rc, meta) => {
                if (err) {
                    item.error = err;
                    errors.push(item);
                } else

                if (meta?.affected_rows) {
                    info.affected_rows += meta.affected_rows;
                }
                next();
            });
        }, (err) => {
            callback(err, errors, info);
        }, true);
    }
}

exports.Pool = SqlPool;
