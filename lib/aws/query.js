/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const util = require('node:util');
const url = require('node:url');
const logger = require(__dirname + '/../logger');
const lib = require(__dirname + '/../lib');
const aws = require(__dirname + '/../aws');

/**
 * Internal wrapper around {@link module:lib.fetch} that applies per-service default retry settings.
 * @memberof module:aws
 * @method fetch
 * @param {string} url - request URL
 * @param {object} options - fetch options (endpoint, action, retryCount...)
 * @param {function} callback - `(err, request)`
 */
aws.fetch = function(url, options, callback)
{
    if (!options.retryCount) options.retryCount = this.retryCount[options.endpoint];
    if (!options.retryOnError && options.retryCount) options.retryOnError = aws.retryOnError;

    logger.debug(options.action, options.endpoint, url, options);
    lib.fetch(url, options, callback);
}

/**
 * Default retry predicate, called in the context of a request; retries on throttling/unavailable errors.
 * @memberof module:aws
 * @method retryOnError
 * @returns {boolean} true if the request should be retried
 */
aws.retryOnError = function()
{
    return /ServiceUnavailable|ThrottlingException|RequestThrottled|SlowDown/.test(this.data)
}

/**
 * Extract an Error object from a parsed AWS response, honouring `req.ignore_error`.
 * @memberof module:aws
 * @method parseError
 * @param {object} req - the request object with parsed `obj`, `status`, `data`
 * @returns {Error|undefined} the error, or undefined if ignored
 */
aws.parseError = function(req)
{
    var err;

    if (req.obj) {
        const error = req.obj.Response?.Errors?.Error;
        if (error?.Message) {
            err = lib.newError({ message: error.Message, code: error.Code || error.Type, status: req.status });
        } else

        if (req.obj.ErrorResponse?.Error?.Message) {
            const { Message, Code, Type } = req.obj.ErrorResponse.Error;
            err = lib.newError({ message: Message, code: Code || Type, status: req.status });
        } else

        if (req.obj.Error?.Message) {
            const { Message, Code, Type } = req.obj.Error;
            err = lib.newError({ message: Message, code: Code || Type, status: req.status });
        } else

        if (req.obj.__type || req.obj.Type || req.obj.code) {
            const code = lib.split(req.obj.__type || req.obj.Type || req.obj.code, "#").pop();
            err = lib.newError({ message: req.obj.Message || req.obj.message, code, status: req.status });
        }
    }
    if (err && lib.isFunc(req.ignore_error?.test) && req.ignore_error.test(err?.code)) return;

    if (!err) {
        err = lib.newError({ message: "Error " + req.status + " " + req.data, status: req.status });
    }
    if (req.action) {
        err.action = req.action;
    }
    logger.dev("parseError:", aws.name, req, err);
    return err;
}

/**
 * Parse AWS response and try to extract error code and message, convert XML into an object.
 * @memberof module:aws
 * @method parseXMLResponse
 */
aws.parseXMLResponse = function(err, req, callback)
{
    if (!err && req.data) {
        if (!req.obj) {
            req.obj = lib.xmlParse(req.data);
        }
        if (req.status < 200 || req.status >= 400) {
            err = this.parseError(req);
        }
    }
    req.logger(err ? req.logger_error || "error" : "debug", "queryEndpoint:", req.postdata, req.data);
    if (typeof callback === "function") callback(err, req.obj, req);
}

/**
 * URI-escape a string per AWS Signature V4 rules.
 * @memberof module:aws
 * @method uriEscape
 * @param {string} str - string to escape
 * @returns {string} the escaped string
 */
aws.uriEscape = function(str)
{
    str = encodeURIComponent(str);
    str = str.replace(/[^A-Za-z0-9_.~\-%]+/g, escape);
    return str.replace(/[!'()*]/g, (ch) => ('%' + ch.charCodeAt(0).toString(16).toUpperCase()));
}

/**
 * URI-escape each segment of a path per AWS Signature V4 rules.
 * @memberof module:aws
 * @method uriEscapePath
 * @param {string} path - the path to escape
 * @returns {string} the escaped path
 */
aws.uriEscapePath = function(path)
{
    return path ? lib.isString(path).split('/').map(aws.uriEscape).join('/') : "/";
}

/**
 * Return a region supported by the service, falling back to the first supported region if needed.
 * @memberof module:aws
 * @method getServiceRegion
 * @param {string} service - service endpoint name
 * @param {string} region - desired region
 * @returns {string} the region to use
 */
aws.getServiceRegion = function(service, region)
{
    return aws.regions[service] && aws.regions[service].indexOf(region) === -1 ? aws.regions[service][0] : region;
}

/**
 * Copy region/endpoint/credentials properties from options into the target object.
 * @memberof module:aws
 * @method getServiceCredentials
 * @param {object} obj - destination object
 * @param {object} options - source options
 * @returns {object} the destination object
 */
aws.getServiceCredentials = function(obj, options)
{
    for (const p in options) {
        if (/^(region|endpoint|credentials|endpoint_(protocol|host|path))$/.test(p)) {
            obj[p] = options[p];
        }
    }
    return obj;
}

/**
 * Specific endpoint url if it is different from the common endpoint.region.amazonaws.com
 * @param {object} req - service request descriptor
 * @param {string} req.region - must be set for correct resolution
 * @param {string} [req.path] - wil be used if not empty instead of any other endpoint paths
 * @param {object} options
 * @param {string} [options.endpoint] - full endpoint url to use instead of defaults AWS endpoint
 * @param {string} [options.endpoint_protocol] - endpoint protocol, takes precedence over full url proto
 * @param {string} [options.endpoint_host] - endpoint host, takes precedence over full url host
 * @param {string} [options.endpoint_path] - endpoint path, takes precedence over full url path
 * @memberof module:aws
 * @method getServiceEndpoint
 */
aws.getServiceEndpoint = function(req, options)
{
    let url = lib.isString(options?.endpoint) ||
              lib.isObject(this.endpoint, lib.isString(this.endpoint)) ||
              lib.isString(this.endpoints[req.endpoint + "-" + req.region]) ||
              lib.isString(this.endpoints[req.endpoint]);

    if (url) url = URL.parse(url);

    const protocol = options?.endpoint_protocol || url?.protocol || 'https';
    const host = options?.endpoint_host || url?.host || (req.endpoint + '.' + req.region + '.amazonaws.com');
    const pathname = req.path || options?.endpoint_path || url?.pathanme || '/';

    return { protocol, host, pathname };
}

/**
 * Build a {@link module:lib.fetch} options object by merging service request fields and user options.
 * @memberof module:aws
 * @method getServiceOptions
 * @param {object} req - service request descriptor
 * @param {object} options - user options
 * @returns {object} the fetch options
 */
aws.getServiceOptions = function(req, options)
{
    return {
        method: req?.method || options?.method || "POST",
        query: req?.query || options?.query,
        postdata: req?.postdata,
        headers: req?.headers || lib.objCreate(),
        quiet: options?.quiet,
        logger_error: req?.logger_error || options?.logger_error,
        ignore_error: req?.ignore_error || options?.ignore_error,
        retryCount: req?.retryCount || options?.retryCount,
        retryTimeout: req?.retryTimeout || options?.retryTimeout,
        retryOnError: req?.retryOnError || options?.retryOnError,
        httpTimeout: req?.httpTimeout || options?.httpTimeout,
        credentials: req?.credentials || options?.credentials,
        signer: req?.signer || this.signer,
        action: req?.action,
        service: req?.service,
        endpoint: req?.endpoint,
        region: req?.region,
    };
}

function trimAll(str) {
    return lib.toString(str).trim().replace(/\s+/g, ' ');
}

/**
 * Build AWS Signature Version 4 headers for a request.
 *
 * Populates/overwrites required signing headers in `headers` (e.g. `host`, `x-amz-date`,
 * optional `content-type`, `content-length`, `x-amz-security-token`) and sets
 * `headers.Authorization`. If `options` is provided, signing details are also written into it.
 *
 * @memberof module:aws
 * @method signQuery
 * @param {string} region AWS region (e.g. `us-east-1`).
 * @param {string} service AWS service name (e.g. `s3`, `ec2`, `execute-api`).
 * @param {string} host Request host (e.g. `s3.amazonaws.com` or `bucket.s3.us-east-1.amazonaws.com`).
 * @param {string} method HTTP method (e.g. `GET`, `POST`, `PUT`, `DELETE`).
 * @param {string} path Request path, may include query string (e.g. `/path` or `/path?a=1&b=2`).
 * @param {string|Buffer|null} body Request payload. If provided, will be hashed for signing and may
 * set `content-type`/`content-length` if missing.
 * @param {Object.<string,string|number|boolean>} headers Mutable headers object to sign; updated in-place.
 * @param {Object} [credentials] AWS credentials to use; defaults to `aws` when not provided.
 * @param {string} credentials.key AWS access key id.
 * @param {string} credentials.secret AWS secret access key.
 * @param {string} [credentials.token] AWS session token (for temporary credentials); sets `x-amz-security-token`.
 * @param {Object} [options] Optional output/input options.
 * @param {Date} [options.now] Overrides current time used for signing.
 * @param {boolean} [options.no_escape] - do not escape the path, it is already encoded properly
 * @param {string} [options.signedHeaders] Output: semicolon-separated list of signed header names.
 * @param {string} [options.credential] Output: credential scope string (`<accessKeyId>/<scope>`).
 * @param {string} [options.canonStr] Output: canonical request string used for signing.
 * @param {string} [options.signature] Output: computed signature hex string.
 * @returns {object} as { path, date, isoDate, signature }
 */
aws.signQuery = function(region, service, host, method, path, body, headers, credentials, options)
{
    const now = util.types.isDate(options?.now) ? options.now : new Date();
    const isoDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const date = isoDate.substr(0, 8);

    if (!credentials) credentials = this;
    if (!headers) headers = lib.objCreate();

    headers.host = host;
    headers['x-amz-date'] = isoDate;
    if (body && !headers['content-type']) {
        headers['content-type'] = 'application/x-www-form-urlencoded; charset=utf-8';
    }
    if (body && !lib.toNumber(headers['content-length'])) {
        headers['content-length'] = Buffer.byteLength(body, 'utf8');
    }
    if (credentials.token) {
        headers["x-amz-security-token"] = credentials.token;
    }

    const hash = headers["x-amz-content-sha256"] || lib.hash(body || '', "sha256", "hex");

    const credStr = [ date, region, service, 'aws4_request' ].join('/');

    const [ pathname, query ] = lib.isString(path).split('?', 2);

    path = options?.no_escape ? pathname : aws.uriEscapePath(pathname);

    headers.Authorization = undefined;

    const hdrs = Object.keys(headers).filter(x => !lib.isEmpty(headers[x]));

    const signedHeaders = hdrs.map(key => (key.toLowerCase())).
                               sort().
                               join(';');

    const canonHeaders = hdrs.sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)).
                              map(key => (key.toLowerCase() + ':' + trimAll(headers[key]))).
                              join('\n');

    const canonStr = [ method, path, query || '', canonHeaders + '\n', signedHeaders, hash].join('\n');

    const strToSign = [ 'AWS4-HMAC-SHA256', isoDate, credStr, lib.hash(canonStr, "sha256", "hex") ].join('\n');

    const sigKey = lib.sign(credentials.secret, credentials.key + "," + credStr, "sha256", "hex");

    let kCredentials = aws._sigCache.map[sigKey];
    if (!kCredentials) {
        const kDate = lib.sign('AWS4' + credentials.secret, date, "sha256", "binary");
        const kRegion = lib.sign(kDate, region, "sha256", "binary");
        const kService = lib.sign(kRegion, service, "sha256", "binary");
        kCredentials = lib.sign(kService, 'aws4_request', "sha256", "binary");
        aws._sigCache.map[sigKey] = kCredentials;
        aws._sigCache.list.push(sigKey);
        if (aws._sigCache.list.length > 25) {
            delete aws._sigCache.map[aws._sigCache.list.shift()];
        }
    }
    const signature = lib.sign(kCredentials, strToSign, "sha256", "hex");

    const credential = credentials.key + '/' + credStr;

    headers.Authorization = [
        'AWS4-HMAC-SHA256 Credential=' + credential,
        'SignedHeaders=' + signedHeaders,
        'Signature=' + signature
    ].join(', ');

    if (query) path += "?" + query;

    return {
        method,
        path,
        date,
        isoDate,
        signedHeaders,
        credential,
        canonStr,
        signature,
    };
}

/**
 * Default request signer, called in the context of an HTTP request to apply Signature V4 headers.
 * @memberof module:aws
 * @method signer
 */
aws.signer = function()
{
    aws.signQuery(this.region || aws.region, this.service || this.endpoint, this.hostname, this.method, this.path, this.postdata, this.headers, this.credentials);
}

/**
 * AWS generic query interface
 * @param {string} endpoint - AWS service endpoint (e.g. 'ec2', 'email')
 * @param {string} version - Service version (e.g. `2011-01-02`)
 * @param {string} action - API-specific action to perform (e.g., `DescribeStacks`, `CreateStack`).
 * @param {Object} obj - API-specific parameters as an object.
 * @param {Object} options - Optional configuration object, all capitalized options are passed as is and take
 * priority because they are in native format
 * @param {string} [options.region] - AWS region (e.g., `"us-east-1"`).
 * @param {string} [options.endpoint] - custom endpoint for local env or alternatives
 * @param {number} [options.retryTimeout] - Request timeout in milliseconds.
 * @param {number} [options.retryCount] - Max request retries
 * @param {Function} callback - Callback function with:
 *   signature `(err, data, request)` where:
 *   - `err`: Error object if request fails.
 *   - `data`: Response object from AWS.
 *   - `request`: Full fetch Request object
 * @memberof module:aws
 * @method queryEndpoint
 */
aws.queryEndpoint = function(endpoint, version, action, obj, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    // Limit to the suppported region per endpoint
    const region = aws.getServiceRegion(endpoint, options?.region || this.region || 'us-east-1');

    obj = Object.assign({ Action: action, Version: version }, obj);

    for (const p in options) {
        if (p[0] >= 'A' && p[0] <= 'Z') obj[p] = options[p];
    }

    const body = [];
    for (const p in obj) {
        if (obj[p] !== undefined && obj[p] !== null && obj[p] !== "") {
            body.push(p + "=" + lib.encodeURIComponent(obj[p]));
        }
    }

    const req = { region, action, endpoint, postdata: body.sort().join("&") };
    const uri = url.format(aws.getServiceEndpoint(req, options));
    const opts = aws.getServiceOptions(req, options);

    aws.fetch(uri, opts, (err, rc) => {
        aws.parseXMLResponse(err, rc, callback);
    });
}

/**
 * Async version of {@link module:aws.queryEndpoint}
 * @returns {Promise(object)} - { err, data, request }
 * @async
 * @memberof module:aws
 * @method aqueryEndpoint
 */
aws.aqueryEndpoint = function(endpoint, version, action, obj, options)
{
    return new Promise((resolve, _reject) => {
        aws.queryEndpoint(endpoint, version, action, obj, options, (err, data, request) => {
            resolve({ err, data, request })
        })
    })
}

/**
 * Executes an AWS service query for the specified action
 * @memberof module:aws
 * @method queryService
 * @param {object} req
 * @param {string} req.endpoint - AWS service endpoint (e.g., 'asm', 'ecr', ...)
 * @param {string} [req.service] - AWS service to use in the Signature, default is to use endpoint, (e.g. "ses")
 * @param {string} [req.target] - Namespace for the AWS service API (e.g., 'AmazonSSM', 'CertificateManager'),
 * this is sent in the X-Amz-Target header
 * @param {string} [req.action] - AWS API action to perform (e.g., 'PutItem', 'GetItem')
 * @param {string} [req.path] - custom path to use in the request url
 * @param {boolean} [req.native] - capitalized properties from options will be set in the obj, original object is not changed
 * @param {string} [req.json] - amz-json version, default is 1.1, old services use 1.0
 * @param {Object} obj - Request body object containing action parameters
 * @param {Object} [options] - Optional configuration options, (retryTimeout, retryCount, etc., see {@link module:lib.fetch})
 * @param {string} [options.region] - AWS region, overrides library/default region
 * @param {string} [options.endpoint] - custom endpoint for local env or alternatives
 * @param {Function} callback - Callback function with signature:  (err, obj, request) where
 *   - err contains the error (if any)
 *   - obj {Object} Parsed API response object
 *   - request - full request object from lib.fetch
 * @example
 * aws.queryService({
 *     endpoint: "ecs",
 *     target: "AmazonEC2ContainerServiceV20141113",
 *     action: 'DescribeTasks' },
 *    { cluster: 'MyCluster' }, (err, response) => { ... });
 */
aws.queryService = function(req, obj, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    const region = aws.getServiceRegion(req.endpoint, options?.region || this.region || 'us-east-1');

    const headers = req.headers || lib.objCreate();

    if (!headers['content-type']) {
        headers['content-type'] = `application/x-amz-json-${req.json || 1.1}; charset=utf-8`
    }
    if (req.target && req.action) {
        headers['x-amz-target'] = req.target + "." + req.action;
    }

    // All capitalized options are passed as is and take priority because they are in native format
    if (req.native) {
        for (const p in options) {
            if (p[0] >= 'A' && p[0] <= 'Z') {
                obj[p] = options[p];
            }
        }
    }

    req = Object.assign({ region, headers, postdata: lib.stringify(obj) }, req);
    const uri = url.format(aws.getServiceEndpoint(req, options));
    const opts = aws.getServiceOptions(req, options);

    aws.fetch(uri, opts, (err, rc) => {
        if (rc.status < 200 || rc.status >= 399) err = aws.parseError(rc);
        rc.logger(err ? rc.logger_error || "error" : "debug", "queryService:", err, "postdata:", rc.postdata, "data:", rc.data);
        if (typeof callback === "function") callback(err, rc.obj, rc);
    });
}

/**
 * Async version of {@link module:aws.queryService}
 * @returns {Promise(object)} - { err, data, request }
 * @async
 * @memberof module:aws
 * @method aqueryService
 */
aws.aqueryService = function(req, obj, options)
{
    return new Promise((resolve, _reject) => {
        aws.queryService(req, obj, options, (err, data, request) => {
            resolve({ err, data, request })
        })
    })
}

/**
 * Generic async wrapper around sync queryXXXX methods during runtime, wrap inside a Promise
 * @param {function} callback - sync method to wrap inside a Promise, it runs in aws module context
 * @param {string} action - API specific action
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryEndpoint} or
 * {@link module:aws.queryService} (region, retryCount, retryTimeout, endpoint...)
 * @returns {Promise(object)} - { err, data, request }
 * @async
 * @memberof module:aws
 * @method aqueryService
 * @example
 * // Not all query methods have their async version so this is a runtime solution
 * await aws.aqueryMethod(aws.queryECR, "DescribeImages");
 *
 * await aws.aqueryMethod(aws.querySecrets, "GetSecretValue", { secretId: "my/secret" });
 */
aws.aqueryMethod = function(callback, action, obj, options)
{
    return new Promise((resolve, _reject) => {
        callback.call(aws, action, obj, options, (err, data, request) => {
            resolve({ err, data, request })
        })
    })
}

/**
 * AWS IAM API request, thin wrapper around {@link module:aws.queryEndpoint}.
 * @memberof module:aws
 * @method queryIAM
 * @param {string} action - IAM API action, e.g. `ListUsers`, `CreateRole`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryEndpoint} (region, retryCount, retryTimeout, endpoint...)
 * @param {function} callback - `(err, data, request)`
 */
aws.queryIAM = function(action, obj, options, callback)
{
    this.queryEndpoint("iam", '2010-05-08', action, obj, options, callback);
}

/**
 * AWS IAM API request, async version of {@link module:aws.queryIAM}.
 * @memberof module:aws
 * @method aqueryIAM
 * @async
 * @param {string} action - IAM API action
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options
 * @returns {Promise<object>} - `{ err, data, request }`
 */
aws.aqueryIAM = function(action, obj, options)
{
    return this.aqueryEndpoint("iam", '2010-05-08', action, obj, options);
}

/**
 * AWS STS (Security Token Service) API request.
 * @memberof module:aws
 * @method querySTS
 * @param {string} action - STS API action, e.g. `AssumeRole`, `GetCallerIdentity`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryEndpoint}
 * @param {function} callback - `(err, data, request)`
 */
aws.querySTS = function(action, obj, options, callback)
{
    this.queryEndpoint("sts", '2011-06-15', action, obj, options, callback);
}

/**
 * AWS STS API request, async version of {@link module:aws.querySTS}.
 * @memberof module:aws
 * @method aquerySTS
 * @async
 * @param {string} action - STS API action
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options
 * @returns {Promise<object>} - `{ err, data, request }`
 */
aws.aquerySTS = function(action, obj, options)
{
    return this.aqueryEndpoint("sts", '2011-06-15', action, obj, options);
}

/**
 * Makes a request to AWS CloudFormation API.
 * @memberof module:aws
 * @function queryCFN
 * @param {string} action - The CloudFormation API action to perform (e.g., `DescribeStacks`, `CreateStack`).
 * @param {Object} obj - API-specific parameters as an object.
 * @param {Object} options - Optional configuration object
 * @param {string} [options.region] - AWS region (e.g., `"us-east-1"`).
 * @param {number} [options.retryTimeout] - Request timeout in milliseconds.
 * @param {number} [options.retryCount] - Max request retries
 * @param {Function} callback - Callback function with:
 *   signature `(err, data)` where:
 *   - `err`: Error object if request fails.
 *   - `data`: Response object from AWS.
 * @example
 * ```js
 * aws.queryCFN(
 *   'CreateStack',
 *   {StackName: 'MyStack', Body: stackTemplate}, // obj
 *   {region: 'us-west-2'},                     // options
 *   (err, result) => { ... }                  // callback
 * )
 */
aws.queryCFN = function(action, obj, options, callback)
{
    this.queryEndpoint("cloudformation", '2010-05-15', action, obj, options, callback);
}

/**
 * AWS ElastiCache API request.
 * @memberof module:aws
 * @method queryElastiCache
 * @param {string} action - ElastiCache API action, e.g. `DescribeCacheClusters`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryEndpoint}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryElastiCache = function(action, obj, options, callback)
{
    this.queryEndpoint("elasticache", '2014-09-30', action, obj, options, callback);
}

/**
 * AWS Auto Scaling API request.
 * @memberof module:aws
 * @method queryAS
 * @param {string} action - Auto Scaling API action, e.g. `DescribeAutoScalingGroups`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryEndpoint}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryAS = function(action, obj, options, callback)
{
    this.queryEndpoint("autoscaling", '2011-01-01', action, obj, options, callback);
}

/**
 * AWS Rekognition (image/video analysis) API request.
 * @memberof module:aws
 * @method queryRekognition
 * @param {string} action - Rekognition API action, e.g. `DetectLabels`, `DetectFaces`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryRekognition = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "rekognition", target: "RekognitionService", action }, obj, options, callback);
}

/**
 * AWS Certificate Manager (ACM) API request.
 * @memberof module:aws
 * @method queryACM
 * @param {string} action - ACM API action, e.g. `ListCertificates`, `DescribeCertificate`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryACM = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "acm", target: "CertificateManager", action }, obj, options, callback);
}

/**
 * AWS Comprehend (NLP) API request.
 * @memberof module:aws
 * @method queryComprehend
 * @param {string} action - Comprehend API action, e.g. `DetectSentiment`, `DetectEntities`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryComprehend = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "comprehend", target: "Comprehend_20171127", action }, obj, options, callback);
}

/**
 * AWS Transcribe (speech-to-text) API request.
 * @memberof module:aws
 * @method queryTranscribe
 * @param {string} action - Transcribe API action, e.g. `StartTranscriptionJob`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryTranscribe = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "transcribe", target: "Transcribe", action }, obj, options, callback);
}

/**
 * AWS Elastic Container Registry (ECR) API request.
 * @memberof module:aws
 * @method queryECR
 * @param {string} action - ECR API action, e.g. `GetAuthorizationToken`, `DescribeImages`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryECR = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "ecr", target: "AmazonEC2ContainerRegistry_V20150921", action }, obj, options, callback);
}

/**
 * AWS EventBridge (CloudWatch Events) API request.
 * @memberof module:aws
 * @method queryEvents
 * @param {string} action - EventBridge API action, e.g. `PutEvents`, `PutRule`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryEvents = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "events", target: "AWSEvents", action }, obj, options, callback);
}

/**
 * AWS Secrets Manager API request.
 * @memberof module:aws
 * @method querySecrets
 * @param {string} action - Secrets Manager API action, e.g. `GetSecretValue`, `ListSecrets`
 * @param {object} obj - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.querySecrets = function(action, obj, options, callback)
{
    this.queryService({ endpoint: "secretsmanager", target: "secretsmanager", action }, obj, options, callback);
}

/**
 * AWS Secrets Manager API request.
 * @memberof module:aws
 * @method queryRdsData
 * @param {string} action - RDS Data API action, e.g. `Execute`
 * @param {object} postdata - API-specific request parameters
 * @param {object} [options] - request options passed to {@link module:aws.queryService}
 * @param {function} callback - `(err, data, request)`
 */
aws.queryRdsData = function(action, postdata, options, callback)
{
    if (typeof options === "function") callback = options, options = null;

    const region = this.getServiceRegion("rds-data", options?.region || this.region || 'us-east-1');
    const url = `https://rds-data.${region}.amazonaws.com/Execute`;

    const opts = this.getServiceOptions(Object.assign({ region, service: "rds-data", postdata }), options);

    this.fetch(url, opts, (err, rc) => {
        if (rc.status < 200 || rc.status >= 399) err = aws.parseError(rc);
        rc.logger(err ? rc.logger_error || "error" : "debug", "queryRdsData:", err, "postdata:", rc.postdata, "data:", rc.data);
        if (typeof callback === "function") callback(err, rc.obj, rc);
    });
}
