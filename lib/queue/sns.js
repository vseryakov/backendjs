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
 * Some scenarios of using SNS for queue/events:
 *
 * Events processing with multiple consumers for the same events:
 *
 * - create a SNS topic with 3 SQS subscriptions
 * - define SNS queue poiting to it
 * - define 3 SQS queues poiting to same queues from the SNS topic
 * - define 3 event handlers listening on these 3 SQS queues
 * - use: publish to sns queue -> ebent goes into 3 SQS queue -> 3 event handlers process same event independently
 *
 * Backup of events:
 * - create a SNS topic with 2 SQS subscriptions
 * - define SQS queue for primary usage
 * - publish events or jobs to the queue
 * - second queue keeps all events and jobs, purged naturally after timeout,
 *   can be used for replay or troubleshooting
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
