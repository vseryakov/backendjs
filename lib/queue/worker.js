/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2024
 */
'use strict';

const lib = require(__dirname + "/../lib");
const QueueClient = require(__dirname + "/client");
const modules = require(__dirname + "/../modules");

/**
 * Client that uses workers to process jobs.
 *
 * When used as the system queue for broadcasting all published messages are
 * sent both to the current process and jobs workers.
 *
 * @memberOf module:queue
 */

class WorkerQueueClient extends QueueClient {
    _worker = 0;

    constructor(options) {
        super(options);
        this.name = "worker";
        this.applyOptions();
        this.emit("ready");

        if (lib.isWorker) {
            process.on("worker:job", modules.jobs.processJobMessage.bind(modules.jobs, "worker"));
        }
    }

    publish(subject, msg, _options, callback) {
        if (!msg?.__op) {
            msg = lib.objCreate({ __op: subject }, msg);
        }
        process.emit(msg.__op, msg);
        lib.notifyWorkers(msg, { worker_type: modules.jobs.name });
        lib.tryCall(callback);
    }

    listen(_options, _callback) {}

    submit(msg, _options, callback) {
        var err;
        const workers = lib.getWorkers({ worker_type: modules.jobs.name })
        if (workers.length) {
            msg.__op = "worker:job";
            lib.notifyWorker(workers[this._worker++ % workers.length], msg);
        } else {
            err = { status: 404, message: "no workers available" }
        }

        lib.tryCall(callback, err);
    }

}

module.exports = WorkerQueueClient;
