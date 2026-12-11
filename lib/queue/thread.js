/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2024
 */
'use strict';

const lib = require(__dirname + "/../lib");
const QueueClient = require(__dirname + "/client");
const modules = require(__dirname + "/../modules");

/**
 * Client that uses worker threads to process jobs.
 *
 * When used as the system queue for broadcasting all published messages are
 * sent both to the current process and all threads in the queue.
 *
 * Each thread queue is independent from other such queues with its own threads.
 *
 * @param {int} [options.workers=1] how many worker threads to keep running
 * @param {int} [options.replPort] - starting REPL port
 * @param {int} [options.pingInterval] - how often to ping workers, ms
 * @param {int} [options.killInterval] - kill dead worker after this time of no pings, ms
 *
 * @example
 *
 * queue-threads = thread://?bk-workers=3&bk-pingInterval=30000
 *
 * queue-threads = thread://
 * queue-threads-options = workers:3, pingInterval:30000
 *
 * @memberOf module:queue
 */

class WorkerThreadQueueClient extends QueueClient {
    _worker = 0;

    constructor(name, queueName, options) {
        super(name, queueName, options);

        if (!lib.isWorkerOrThread) {
            this.pool = new lib.WorkerPool({
                threads: true,
                name: this.queueName,
                count: this.options.workers || 1,
                replPort: this.options.replPort,
                pingInterval: this.options.pingInterval,
                killInterval: this.options.killInterval,
            });
            this.pool.start();
            this.emit("ready");
        } else {
            this.emit("ready");
        }

        if (lib.isWorkerThread) {
            process.on("worker:job", modules.jobs.processJobMessage.bind(modules.jobs, "worker"));
        }
    }

    close() {
        super.close();
        this.pool?.stop();
    }

    publish(subject, msg, _options, callback) {
        if (!msg?.__op) {
            msg = lib.objCreate({ __op: subject }, msg);
        }
        process.emit(msg.__op, msg);
        this.pool?.broadcast(msg);
        lib.tryCall(callback);
    }

    listen(_options, _callback) {}

    submit(msg, _options, callback) {
        var err;
        if (this.pool?.workers?.length) {
            msg.__op = "worker:job";
            lib.notifyWorker(this.workers[this._worker++ % this.workers.length], msg);
        } else {
            err = { status: 404, message: "no threads available" }
        }

        lib.tryCall(callback, err);
    }

}

module.exports = WorkerThreadQueueClient;
