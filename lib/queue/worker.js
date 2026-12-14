/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2024
 */
'use strict';

const lib = require(__dirname + "/../lib");
const QueueClient = require(__dirname + "/client");
const modules = require(__dirname + "/../modules");
const logger = require(__dirname + "/../logger");

/**
 * Client that uses workers to process jobs. Works with processes or threads.
 *
 * When used as the system queue for broadcasting all published messages are
 * sent both to the current process and jobs workers.
 *
 * @memberOf module:queue
 */

class WorkerQueueClient extends QueueClient {
    jobs = new Set()

    constructor(name, queueName, options) {
        super(name, queueName, options);
        this.emit("ready");

        if (lib.isWorkerOrThread) {
            process.on("worker:job", (msg) => {
                modules.jobs.processJobMessage(this.queueName, msg, () => {
                    lib.notifyServer(msg);
                });
            });
        }
    }

    publish(subject, msg, _options, callback) {
        if (!msg?.__op) {
            msg = lib.objCreate({ __op: subject }, msg);
        }
        process.emit(msg.__op, msg);
        modules.jobs.workerPool?.broadcast(msg);
        lib.tryCall(callback);
    }

    listen(_options, _callback) {}

    submit(msg, _options, callback) {
        const workers = modules.jobs.workerPool?.workers;
        if (!workers?.length) {
            return lib.tryCall(callback, { status: 404, message: "no workers available" });
        }

        const worker = workers.find(w => !w.running_jobs || w.running_jobs < this.options.queueCount);
        if (!worker) {

            this.jobs.add(msg);

            logger.debug("submit:", this.queueName, "size:", this.jobs.size, msg);

        } else {
            this.jobs.delete(msg);
            lib.objIncr(worker, "running_jobs");

            msg.__op = "worker:job";
            modules.jobs.workerPool.send(worker, msg, this.checkJobs.bind(this, worker));

            logger.debug("submit:", this.queueName, worker.id, "running:", worker.running_jobs, "size:", this.jobs.size, msg);
        }

        lib.tryCall(callback);
    }

    checkJobs(worker) {
        logger.debug("checkJobs:", this.queueName, worker.id, "running:", worker.running_jobs, "size:", this.jobs.size)

        lib.objIncr(worker, "running_jobs", -1);
        if (!this.jobs.size) return;

        this.submit(this.jobs.values().next().value);
    }

}

module.exports = WorkerQueueClient;
