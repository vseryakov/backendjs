/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const pgPool = require(__dirname + '/pg');

exports.defaults = {
    type: "postgres",
    config: {
        typesMap: {
            list: "text[]", set: "text[]"
        },
        opsMap: {
            "contains": "&&",
            "not contains": "not &&",
            "all in": "@>",
            "not all in": "not @>",
        },
        features: {
            multi: 1,
            upsert: 1,
            list: 1,
        },
        schema: ['public'],
    },
};

/**
 * PostgreSQL pool based on the SqlPool with Postgres specific types
 *
 * Configuration:
 *  - `db-postgres-pool=default` - connect to local PostgreSQL server
 *
 *  - `db-postgres-pool=postgresql://postgres@dbhost/dbname` - connect to remote PostgreSQL server
 */
class PostgresPool extends pgPool.Pool {

    constructor(options)
    {
        super(options, exports.defaults);
    }

    // Cache indexes using the information_schema
    cacheIndexes(client, _options, callback)
    {
        client.query("SELECT t.relname as table, i.relname as index, indisprimary as pk, json_agg(a.attname ORDER BY a.attnum) as cols "+
                     "FROM pg_class t, pg_class i, pg_index ix, pg_attribute a, pg_catalog.pg_namespace n "+
                     "WHERE t.oid = ix.indrelid and i.oid = ix.indexrelid and a.attrelid = t.oid and n.oid = t.relnamespace and " +
                     "      a.attnum = ANY(ix.indkey) and t.relkind = 'r' and n.nspname not in ('pg_catalog', 'pg_toast') " +
                     "GROUP BY t.relname, i.relname, ix.indisprimary ORDER BY t.relname, i.relname", (err, rows) => {
            if (err) logger.error('cacheIndexes:', this.name, err);
            this.dbkeys = lib.objCreate();
            this.dbindexes = lib.objCreate();
            for (const i in rows) {
                if (rows[i].pk) {
                    this.dbkeys[rows[i].table] = rows[i].cols;
                } else {
                    this.dbindexes[rows[i].index] = rows[i].cols;
                }
            }
            lib.tryCall(callback, err, []);
        });
    }

    prepareUpdateExpr(req, expr)
    {
        switch (expr.type) {
        case "set":
        case "list":

            switch (expr.op) {
            case "add":
                if (Array.isArray(expr.value)) {
                    const array = expr.value.map(value => (req.pool.placeholder(req, value)));
                    expr.text = `${expr.column}=${req.table}.${expr.column}||ARRAY[${array}]`;
                } else {
                    expr.placeholder = req.pool.placeholder(req, expr.value);
                    expr.text = `${expr.column}=${req.table}.${expr.column}||${expr.placeholder}`;
                }
                return;

            case "del":
                if (Array.isArray(expr.value)) {
                    let array = req.table + "." + expr.column;
                    for (let i = 0; i < expr.value.length; i++) {
                        array = `array_remove(${array},${req.pool.placeholder(req, expr.value[i])})`;
                    }
                    expr.text = `${expr.column}=${array}`;
                } else {
                    expr.placeholder = req.pool.placeholder(req, expr.value);
                    expr.text = `${expr.column}=array_remove(${req.table}.${expr.column},${expr.placeholder})`;
                }
                return;
            }
            break;
        }

        super.prepareUpdateExpr(req, expr);
    }

}

exports.Pool = PostgresPool;
