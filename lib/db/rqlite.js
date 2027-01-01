/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const sqlPool = require(__dirname + '/sqlpool');
const sqlitePool = require(__dirname + '/sqlite');

exports.defaults = {
    type: "rqlite",
    config: {
        parameter: "?",
        typesMap: { bool: "int" },
        features: {
            upsert: 1,
            bulk: 100,
            transactions: 1,
            multi: 1,
        },
    },
};

class RqliteClient {

    constructor(url) {
        this.url = url;
    }

    query(req, callback) {
        if (typeof req === "string") req = { text: req };

        let postdata, cmd = req.options?.queue ? "execute": "request";

        if (req.op === "bulk") {
            cmd = "execute";
            postdata = req.query.map(x => {
                var text = [x.text];
                if (x.values?.length) text.push(...x.values);
                return text;
            })
        } else {
            postdata = Array.isArray(req.text) ? [req.text] :
                       lib.isArray(req.values) ? [[req.text, ...req.values]] :
                       [req.text];
        }

        logger.dev("query:", "rqlite", cmd, req.text, req.values, req.options?.debug ? postdata : "");

        const opts = {
            url: `${this.url}/db/${cmd}`,
            method: "POST",
            query: {
                timings: 1,
            },
            postdata,
            retryCount: req.options?.retryCount || req.config?.retryCount,
            retryTimeout: req.options?.retryTimeout || req.config?.retryTimeout,
            retryOnError() { return this.status === 429 || this.status >= 500 },
        };

        if (req.options?.arrays) {
            opts.query.qualify_columns = 1;
        } else {
            opts.query.associative = 1;
        }
        if (req.options?.queue) opts.query.queue = 1;
        if (req.options?.transaction) opts.query.transaction = 1;

        lib.fetch(opts, (err, rc) => {
            const results = rc.obj?.results;
            const result = results?.[0];
            const info = {
                affected_rows: result?.rows_affected || req.options?.returning && results?.at(-1)?.rows?.length || 0,
                last_rowid: result?.last_insert_id,
                time: rc.obj?.time,
            };
            if (req.options?.debug) {
                info.results = results;
            }
            if (!err && rc.status >= 400) {
                err = { status: rc.status, message: rc.data };
            }
            if (!err && (result?.error_v2 || result?.error) && results?.length === 1) {
                err = {
                    status: 400,
                    message: result.error_v2?.error || result.error,
                    sqlite: result.error_v2?.sqlite
                };
            }
            if (!err) {
                if (req.op === "bulk" && results?.length) {
                    return callback(err, req.query.filter((x, i) => {
                        x.error = results?.[i]?.error;
                        return x.error;
                    }), info);
                }
                if (req.options?.arrays && result?.values?.length) {
                    info.columns = result.columns.map(x => { const [table,name] = x.split("."); return { table, name } });
                    info.tables = req.options.$tables;
                    result.rows = result.values;
                }
            }
            callback(err, result?.rows || [], info);
        });
    }
}

/**
 * Rqlite database pool
 *
 * Configuration:
 *  - `db-rqlite-pool=default` - connect to local Rqlite server
 *
 *  - `db-rqlite-pool=http://rhost:4001` - connect to remote Rqlite server
 */
class RqlitePool extends sqlPool.Pool {

    constructor(options)
    {
        super(options, exports.defaults);
        if (this.url === "default") this.url = "http://127.0.0.1:4001";
    }

    openDb(callback)
    {
        callback(null, new RqliteClient(this.url));
    }

    closeDb(_client, callback)
    {
        lib.tryCall(callback);
    }

    prepare(req)
    {
        if (req.options.returning === "*") {
            req.options.returning = Object.keys(req.columns);
        }
        super.prepare(req);
    }

    cacheColumns(client, options, callback)
    {
        sqlitePool.Pool.sqliteCacheColumns.call(this, client, options, callback);
    }

    queryBulk(client, req, callback)
    {
        client.query(req, callback);
    }

    queryTransact(client, req, callback)
    {
        client.query(req, callback);
    }
}

exports.Pool = RqlitePool;
