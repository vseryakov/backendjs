/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const sqlPool = require(__dirname + '/sqlpool');
const pg = require(__dirname + "/../../dist/pg");

exports.defaults = {
    type: "pg",
};

class PgClient {
    constructor(client) {
        this.pg = client;
    }

    query(req, callback) {
        if (typeof req === "string") req = { text: req };
        logger.dev("query:", "pg", req.text, req.values);

        if (req.options?.alias) {
            this.pg.query({ text: req.text, values: req.values, rowMode: "array" }, (err, res) => {
                const cols = res?.fields, tables = {};
                const rows = res?.rows?.map(row => {
                    const obj = lib.objCreate();
                    for (let i = 0; i < cols.length; i++) {
                        const col = cols[i];
                        if (obj[col.name] === undefined) {
                            obj[col.name] = row[i];
                        } else {
                            let table = tables[col.tableID];
                            if (!table) {
                                tables[col.tableID] = table = req.options.$tables?.[Object.keys(tables).length];
                            }
                            obj[`${table}_${col.name}`] = row[i];
                        }
                    }
                    return obj;
                });
                callback(null, rows || [], { affected_rows: res?.rowCount });
            });
        } else {
            this.pg.query(req.text, req.values, (err, res) => {
                callback(err, res?.rows || [], { affected_rows: res?.rowCount });
            });
        }
    }
}

/**
 * PostgreSQL wire compatible pool based on the SqlPool, it does not have any PG specific config or types,
 * uses default SqlPool config. Can be used directly with databases like CockroachDB, RDS, DSQL, ....
 *
 * Configuration:
 *  - `db-pg-pool=default` - connect to local PostgreSQL postgres database as user postgres
 *
 *  - `db-pg-pool=postgresql://postgres@dbhost/dbname` - connect to remote PostgreSQL server
 */
class PgPool extends sqlPool.Pool {

    constructor(options, defaults)
    {
        pg?.types?.setTypeParser(pg.types.builtins.INT8, (val) => {
            try {
                return val?.length > 16 ? BigInt(val) : Number.parseInt(val, 10);
            } catch (_e) {
                return val;
            }
        });

        super(options, lib.extend({}, exports.defaults, defaults));
    }

    openDb(callback)
    {
        if (this.url === "default") {
            this.url = "postgresql://postgres@127.0.0.1/postgres";
        }
        const client = new pg.Client(/:\/\//.test(this.url) ? { connectionString: this.url } : this.connect);
        client.connect((err) => {
            if (err) {
                logger.error('openDb:', this.name, err);
                callback(err);
            } else {
                logger.dev('openDb:', this.name);
                client.on('error', logger.error.bind(logger, this.name));
                client.on('notice', logger.log.bind(logger, this.name));
                client.on('notification', logger.info.bind(logger, this.name));
                callback(err, new PgClient(client));
            }
        });
    }

    closeDb(client, callback)
    {
        logger.debug('closeDb:', this.name);
        client.pg.end(callback);
    }

}

exports.Pool = PgPool;
