/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const logger = require(__dirname + '/../logger');
const app = require(__dirname + '/../app');
const lib = require(__dirname + '/../lib');
const aws = require(__dirname + '/../aws');

/**
 * Read all parameters from a file for a given profile
 * @param {string} file
 * @param {string} profile
 * @param {function} callback
 * @memberof module:aws
 * @method readCredentialsProfile
 */
aws.readCredentialsProfile = function(file, profile, callback)
{
    lib.readFile(file, { list: "\n" }, (_err, lines) => {
        var state = 0, data = {};
        for (let i = 0; i < lines.length; i++) {
            const [key, value] = lib.split(lines[i], "=");

            if (state === 0) {
                if (key?.[0] === '[' && key.at(-1) === "]" &&
                    (profile === key.slice(1, -1) || profile === key.slice(9, -1))) {
                    state = 1;
                }
            } else

            if (state === 1) {
                if (key?.[0] === '[') break;
                if (key) data[key] = value;
            }
        }
        callback(data);
    });
}

/**
 * Read key and secret from the AWS SDK credentials or config file, if no profile is given in the config or command line only the default peofile
 * will be loaded. Supports login sessions created via `aws login`.
 * @param {string} profile
 * @param {function} callback
 * @memberof module:aws
 * @method readCredentials
 */
aws.readCredentials = function(profile, callback)
{
    var creds = {};

    lib.parallel([
        function(next) {
            aws.readCredentialsProfile(`${process.env.HOME || process.env.BKJS_HOME}/.aws/credentials`, profile, (data) => {
                creds.key = data.aws_access_key_id;
                creds.secret = data.aws_secret_access_key;
                creds.token = data.aws_session_token;
                creds.region = data.region;
                if (creds.key && creds.secret) {
                    creds.profile = profile;
                    logger.debug('readCredentials:', creds.key, creds.region);
                }
                next(null, creds);
            });
        },

        function(next) {
            aws.readCredentialsProfile(`${process.env.HOME || process.env.BKJS_HOME}/.aws/config`, profile, (data) => {
                if (!data.login_session) {
                    return next(null, creds);
                }

                const file = `${process.env.HOME || process.env.BKJS_HOME}/.aws/login/cache/${lib.hash(data.login_session, "sha256", "hex")}.json`
                lib.readFile(file, { json: 1 }, (err, cache) => {
                    const expiresAt = lib.toDate(cache?.accessToken?.expiresAt).getTime();
                    if (expiresAt > Date.now()) {
                        creds.key = cache?.accessToken?.accessKeyId;
                        creds.secret = cache?.accessToken?.secretAccessKey;
                        creds.token = cache?.accessToken?.sessionToken;
                        creds.accountId = cache?.accessToken?.accountId;
                        creds.tokenExpiration = expiresAt;
                        creds.profile = profile;
                        creds.region = data.region;
                        creds.accountId = data["account-id"];
                        logger.debug('readCredentials:', creds.key, creds.accountId, cache?.accessToken?.expiresAt);
                    }
                    next(err, creds);
                });
            });
        },
    ], callback);

}

/**
 * Read and apply configuration from an S3 bucket, AWS Secrets Manager and AWS Systems Manager
 * Parameter Store, based on `aws.configS3File`, `aws.configSecrets` and `aws.configParameters`.
 * When `aws.configS3Interval` is set the config is reloaded periodically.
 * @memberof module:aws
 * @method readConfig
 * @param {function} [callback]
 * @example <caption>Use config from S3 bucket, different for each run mode,
 * running `-app-roles production` and `-app-roles dev` will use different config files</caption>
 *
 * # local config pointing to S3 config bkjs-aws.conf when running in AWS env or bkjs-dev.conf otherwise
 * aws-config-s3-file = s3://mybucket/config/bkjs-@type|dev@.conf
 *
 * # bkjs-production.conf: production config on S3
 * [roles=production]
 * db-dynamodb-pool = default
 * db-pool = dynamodb
 * app-log-level = info
 *
 * # bkjs-dev.conf: development config on S3
 * [roles=dev]
 * db-dynamodb-pool = http://localhost:8181
 * db-pool = dynamodb
 * app-log-level = debug
 *
 * @example <caption>Use secrets manager for api keys, different for dev and prod </caption>
 *
 * # local config pointing to secrets manager
 * aws-config-secrets = bkjs-@runMode@
 *
 * # store 2 secrets as
 *
 * aws secretsmanager create-secret --name bkjs-production --secret-string "my-secret = 12345\nmy-api-key = 9887"
 *
 * aws secretsmanager create-secret --name bkjs-dev --secret-string "my-secret = 0000\nmy-api-key = 00000"
 *
 * @example <caption>To load config periodically setup the interval in the config, readConfig wil be called overriding
 * existing config from all existingh sources
 * </caption>
 *
 * aws-config-s3-interval = 1800000
 *
 */
aws.readConfig = function(callback)
{
    const interval = this.configS3Interval > 0 ? this.configS3Interval * 60000 + lib.randomShort() : 0;
    if (interval > 0) {
        aws._configTimer = setInterval(this.readConfig.bind(this), interval).unref();
    }

    lib.everyParallel([
        function(next) {
            if (!aws.key || !/^s3:\/\//.test(aws.configS3File)) return next();
            const file = lib.toTemplate(aws.configS3File, [app.env, app]);
            aws.s3GetFile(file, { httpTimeout: 1000 }, (_err, rc) => {
                logger.debug("readConfigS3:", file, "status:", rc.status, "length:", rc.size);
                if (rc.status === 200) {
                    app.parseConfig(rc.data, 0, "aws-s3");
                }
                next();
            });

        },

        function(next) {
            if (!aws.key || !aws.configParameters) return next();
            aws.ssmGetParametersByPath(aws.configParameters, (_err, params) => {
                var argv = [];
                for (const i in params) {
                    argv.push("-" + params[i].Name.split("/").pop(), params[i].Value);
                }
                app.parseArgs(argv, 0, "aws-config");
                next();
            });
        },

        function(next) {
            if (!aws.key || !aws.configSecrets?.length) return next();
            const filters = aws.configSecrets.map(x => lib.toTemplate(x, [app.env, app]));
            aws.batchGetSecretValue({ filters }, (_err, list) => {
                app.parseConfig(list.map(x => x.SecretString).join("\n"), 0, "aws-secrets");
                next();
            });
        },
    ], callback);
}

/**
 * Retrieve EC2 instance metadata from the given metadata path (or full URL). Uses IMDSv2 token if available.
 * @memberof module:aws
 * @method getInstanceMeta
 * @param {string} path - metadata path, e.g. `/latest/meta-data/instance-id`, or a full URL
 * @param {object} [options] - options merged into the fetch request (httpTimeout, retryCount, noparse...)
 * @param {function} callback - `(err, data)` where data is the metadata value or `""` if not found
 */
aws.getInstanceMeta = function(path, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    const opts = Object.assign({
        noparse: 1,
        httpTimeout: 200,
        quiet: true,
        retryCount: 2,
        retryTimeout: 100,
        errorCount: 0,
        retryOnError() { return this.status >= 400 && this.status !== 404 && this.status !== 529 },
    }, options);

    if (!lib.rxUrl.test(path)) path = `http://${this.metaHost}${path}`;
    if (this.metaToken) opts.headers = { "X-aws-ec2-metadata-token": this.metaToken };

    lib.fetch(path, opts, (err, params) => {
        if ([200, 404, 529].indexOf(params.status) === -1) logger.error('getInstanceMeta:', path, params.status, params.data, err);
        if (typeof callback === "function") callback(err, params.status === 200 ? params.obj || params.data : "");
    });
}

/**
 * Retrieve an IMDSv2 session token and cache it in `aws.metaToken`, scheduling automatic refresh.
 * @memberof module:aws
 * @method getInstanceMetaToken
 * @param {function} [callback] - `(err, token)`
 */
aws.getInstanceMetaToken = function(callback)
{
    var opts = {
        method: "PUT",
        headers: { "X-aws-ec2-metadata-token-ttl-seconds": 21600 },
        noparse: 1,
        httpTimeout: 200,
        quiet: true,
        retryCount: 3,
        retryTimeout: 100,
        retryOnError() { return this.status >= 400 && this.status !== 404 && this.status !== 529 },
    }
    lib.fetch(`http://${aws.metaHost}/latest/api/token`, opts, (err, params) => {
        if ([200, 529].indexOf(params.status) === -1) logger.error('getInstanceMetaToken:', params.uri, params.status, params.data, err);
        if (params.status === 200) {
            if (params.data) aws.metaToken = params.data;
        } else {
            aws.metaRetries = lib.toNumber(aws.metaRetries) + 1;
            if (aws.metaRetries > 2) params.status = 0;
        }
        if (params.status === 200 || params.status >= 500) {
            const timeout = params.status === 200 ? 21000000 : 1000 * aws.metaRetries;
            clearTimeout(aws._metaTimer);
            aws._metaTimer = setTimeout(aws.getInstanceMetaToken.bind(aws), timeout).unref();
        }
        if (typeof callback === "function") callback(err, params.status === 200 ? params.data : "");
    });
}

/**
 * Retrieve temporary credentials from the EC2/ECS instance profile, store them on `aws` (key/secret/token)
 * and schedule automatic refresh before expiration.
 * @memberof module:aws
 * @method getInstanceCredentials
 * @param {string} [path] - explicit credentials metadata path/URL, otherwise derived from the IAM profile
 * @param {function} [callback]
 */
aws.getInstanceCredentials = function(path, callback)
{
    if (typeof path === "function") callback = path, path = null;

    lib.series([
        function(next) {
            if (path || aws.iamProfile) return next();
            aws.getInstanceMeta("/latest/meta-data/iam/security-credentials/", (err, data) => {
                if (!err && data) aws.iamProfile = data;
                next(err);
            });
        },

        function(next) {
            if (!path) path = "/latest/meta-data/iam/security-credentials/" + aws.iamProfile;
            aws.getInstanceMeta(path, (err, data) => {
                if (!err && data) {
                    const obj = lib.jsonParse(data, { data_type: "obj", logger: "info" });
                    if (obj.AccessKeyId && obj.SecretAccessKey) {
                        aws.key = obj.AccessKeyId;
                        aws.secret = obj.SecretAccessKey;
                        aws.token = obj.Token;
                        aws.tokenExpiration = lib.toDate(obj.Expiration).getTime();
                        logger.debug("getInstanceCredentials:", app.role, aws.key, lib.strftime(aws.tokenExpiration), "interval:", lib.toDuration(aws.tokenExpiration - Date.now()));
                    }
                }
                // Refresh if not set or expire soon
                var timeout = Math.min(aws.tokenExpiration - Date.now(), 3600000);
                timeout = timeout < 300000 ? 30000 : timeout <= 30000 ? 1000 : timeout - 300000;
                clearTimeout(aws._credTimer);
                aws._credTimer = setTimeout(aws.getInstanceCredentials.bind(aws, path), timeout).unref();
                next(err);
            });
        },
    ], callback, true);

}

/**
 * Detect the AWS environment and populate {@link module:app.env} and `aws` with instance/task identity,
 * region, credentials, key pair and tags from EC2/ECS metadata.
 * @memberof module:aws
 * @method getInstanceInfo
 * @param {object} [options]
 * @param {function} [callback]
 */
aws.getInstanceInfo = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    lib.series([
        function(next) {
            // ECS containers do not use instance metadata
            var uri = process.env.AWS_CONTAINER_CREDENTIALS_FULL_URI || process.env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI;
            if (!uri) return next();

            app.env.type = "aws";
            aws.metaHost = "169.254.170.2";
            aws.region = app.env.region = process.env.AWS_DEFAULT_REGION || process.env.AWS_REGION;

            aws.getInstanceCredentials(uri, (err) => {
                aws.getTaskDetails(() => {
                    logger.debug('getInstanceInfo:', aws.name, app.env, err);
                    return typeof callback === "function" && callback();
                });
            });
        },

        function(next) {
            aws.getInstanceMetaToken(() => { next() });
        },

        function(next) {
            aws.getInstanceMeta("/latest/dynamic/instance-identity/document", (err, data) => {
                if (!err && data) {
                    data = lib.jsonParse(data, { data_type: "obj", logger: "error" });
                    app.env.type = "aws";
                    app.env.id = data.instanceId;
                    app.env.image = data.imageId;
                    app.env.instance_type = data.instanceType;
                    app.env.region = data.region;
                    app.env.zone = data.availabilityZone;
                    aws.accountId = data.accountId;
                    aws.zone = data.availabilityZone;
                    if (!aws.region) aws.region = data.region;
                }
                next(err);
            });
        },

        function(next) {
            if (aws.keyName) return next();
            aws.getInstanceMeta("/latest/meta-data/public-keys/", (err, data) => {
                if (!err && data) aws.keyName = data.substr(2);
                next();
            });
        },

        function(next) {
            // If access key is configured then skip profile meta
            if (aws.key) return next();
            aws.getInstanceCredentials(next);
        },

        function(next) {
            if (app.env.tag) return next();
            aws.getInstanceMeta("/latest/meta-data/tags/instance/Name", (err, data) => {
                if (!err && data) app.env.tag = data;
                next(err);
            });
        },

        function(next) {
            if (app.env.tag || !aws.secret || !app.env.id) return next();
            aws.getInstanceDetails(next);
        },

    ], (err) => {
        logger.debug('getInstanceInfo:', aws.name, app.env, 'profile:', aws.iamProfile, 'expire:', aws.tokenExpiration, err);
        if (typeof callback === "function") callback();
    }, true);
}

/**
 * Get the current instance details via {@link module:aws.ec2DescribeInstances}, caching them in `aws.instance`.
 * @memberof module:aws
 * @method getInstanceDetails
 * @param {object} [options]
 * @param {function} [callback] - `(err, instance)`
 */
aws.getInstanceDetails = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    if (aws.instance?.instanceId === app.env.id) {
        return lib.tryCall(callback, null, aws.instance);
    }
    aws.ec2DescribeInstances({ instanceId: app.env.id, retryCount: 3 }, (err, list) => {
        if (!err && list.length) {
            aws.instance = list[0];
            app.env.tag = aws.instance.name;
        }
        lib.tryCall(callback, err, aws.instance);
    });
}

/**
 * If running inside ECS, pull the task metadata and populate `aws.task` and {@link module:app.env}
 * (task, service, container, ip...). No-op otherwise.
 * @memberof module:aws
 * @method getTaskDetails
 * @param {object} [options]
 * @param {function} [callback] - `(err, task)`
 */
aws.getTaskDetails = function(options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    var uri = process.env.ECS_CONTAINER_METADATA_URI_V4;
    if (!uri) return lib.tryCall(callback, null, aws.task);

    aws.getInstanceMeta(`${uri}/task`, { noparse: 0 }, (err, rc) => {
        if (!err && rc) {
            aws.task = rc;
            const arn = lib.split(rc.TaskARN, /[:/]/);
            aws.accountId = arn[4];
            app.env.task = rc.Family;
            app.env.task_id = arn.at(-1);
            app.env.service = rc.ServiceName;
            app.env.zone = aws.zone = rc.AvailabilityZone;

            for (const i in rc.Containers) {
                const c = rc.Containers[i];
                if (c.KnownStatus === "RUNNING") {
                    app.env.container = c.DockerName;
                    app.env.container_id = c.DockerId;
                    app.env.container_image = lib.split(c.Image, "/").pop();
                    for (const j in c.Networks) {
                        if (c.Networks[j].NetworkMode === "awsvpc") {
                            app.env.ip = String(c.Networks[j].IPv4Addresses);
                            app.env.netdev = "eth" + c.Networks[j].AttachmentIndex;
                            break;
                        }
                    }
                    break;
                }
            }
        }
        lib.tryCall(callback, err, aws.task);
    });
}
