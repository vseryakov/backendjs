/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/../logger');
const aws = require(__dirname + '/../aws');
const QueueClient = require(__dirname + "/client");


/**
 * Queue client using AWS SNS.
 *
 * The URL must look like: `sns://ARN`.
 *
 * @example
 *
 * queue-events=sns://
 * queue-events=sns://topic
 *
 * @memberOf module:queue
 */

class SNSQueueClient extends QueueClient {

    constructor(name, queueName, options) {
        super(name, queueName, options);
        this.emit("ready");
    }

    submit(event, options, callback) {
        logger.dev("submit:", this.url, event, options);

        const arn = `arn:aws:sns:${options.region || aws.region}:${this.options.account || aws.accountId}:${options.topic || this.hostname}`;
        aws.snsPublish(arn, event, callback);
    }
}

module.exports = SNSQueueClient;
