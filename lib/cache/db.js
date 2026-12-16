//  Author: Vlad Seryakov vseryakov@gmail.com
//  Sep 2013
//
 
const lib = require(__dirname + '/../lib');
const db = require(__dirname + '/../db');
const CacheClient = require(__dirname + "/client");

/**
 * Cache client using a database for locking
 *
 *
 * ### To create bk_lock table run as:
 * ```
 * bksh -db-create-tables -cache-default db://
 * ```
 *
 * or with custom lock table name
 * ```
 * bksh -db-create-tables -cache-default db://?bk-table=mylock
 * ```
 * @memberOf module:cache
 */
'use strict';

class DBCacheClient extends CacheClient {

    table = "bk_lock"
    columns = {
        name: { primary: 1 },                              // lock name
        key: {},                                           // lock uuid
        ctime: { type: "now", read_only: true },           // create time
        etime: { type: "bigint" },                         // expiration time in the future
    }

    constructor(name, queueName, options) {
        super(name, queueName, options);
        this.emit("ready");
        this.table = this.options.table || this.table;
        db.describeTables({ [this.table]: this.columns });
    }

    lock(name, options, callback) {
        const key = lib.uuid();
        const opts = {
            query: {
                etime_$lt: options?.set ? undefined : Date.now(),
            },
            returning: "*",
            first: 1,
        };
        const row = {
            name,
            key,
            etime: options?.ttl > 0 ? Date.now() + options.ttl : undefined,
        };
        db.incr(this.table, row, opts, (err, res) => {
            callback(err, res?.key === key);
        });
    }

    unlock(name, options, callback) {
        db.del(this.table, { name }, callback);
    }

}

module.exports = DBCacheClient;
