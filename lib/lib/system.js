/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const logger = require(__dirname + '/../logger');
const os = require('node:os');
const cluster = require("node:cluster");
const net = require('node:net');
const repl = require('node:repl');
const util = require('node:util');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Return current Unix user id
 * @return {int}
 * @memberof module:lib
 * @method getuid
 */
lib.getuid = function()
{
    return typeof process.getuid === "function" ? process.getuid() : -1;
}

/**
 * Return a list of local interfaces, default is all active IPv4 unless `IPv6`` property is set.
 * Skips 169.254 unless `all` is set.
 * @param {object} [options]
 * @return {object[]}
 * @memberof module:lib
 * @method networkInterfaces
 */
lib.networkInterfaces = function(options)
{
    var intf = os.networkInterfaces(), rc = [];
    Object.keys(intf).forEach((x) => {
        intf[x].forEach((y) => {
            if (!y.address || y.internal) return;
            if (y.family !== 'IPv4' && !options?.IPv6) return;
            if (y.address.startsWith("169.254") && !options?.all) return;
            y.dev = x;
            rc.push(y);
        });
    });
    return rc;
}

/**
 * Drop root privileges and switch to a regular user
 * @memberof module:lib
 * @method dropPrivileges
 */
lib.dropPrivileges = function(uid, gid)
{
    logger.debug('dropPrivileges:', uid, gid);
    if (lib.getuid() === 0) {
        if (gid) {
            if (lib.isNumeric(gid)) gid = lib.toNumber(gid);
            try { process.setgid(gid); } catch (e) { logger.error('setgid:', gid, e); }
        }
        if (uid) {
            if (lib.isNumeric(uid)) uid = lib.toNumber(uid);
            try { process.setuid(uid); } catch (e) { logger.error('setuid:', uid, e); }
        }
    }
}

/**
 * Convert an IP address into integer
 * @memberof module:lib
 * @method ip2int
 */
lib.ip2int = function(ip)
{
    return ip.split('.').reduce((int, oct) => (int << 8) + Number.parseInt(oct, 10), 0) >>> 0;
}

/**
 * Convert an integer into IP address
 * @memberof module:lib
 * @method int2ip
 */
lib.int2ip = function(int)
{
    return [(int >>> 24) & 0xFF, (int >>> 16) & 0xFF, (int >>> 8) & 0xFF, int & 0xFF].join('.');
}

/**
 * Return true if the given IP address is within the given CIDR block
 * @memberof module:lib
 * @method inCidr
 */
lib.inCidr = function(ip, cidr)
{
    const [range, bits = 32] = cidr.split('/');
    const mask = ~(2 ** (32 - bits) - 1);
    return (this.ip2int(ip) & mask) === (this.ip2int(range) & mask);
};

/**
 * Return first and last IP addresses for the CIDR block
 * @memberof module:lib
 * @method cidrRange
 */
lib.cidrRange = function(cidr)
{
    const [range, bits = 32] = cidr.split('/');
    const mask = ~(2 ** (32 - bits) - 1);
    return [this.int2ip(this.ip2int(range) & mask), this.int2ip(this.ip2int(range) | ~mask)];
}

/**
 * Extract domain from the host name, takes all host parts except the first one, if toplevel is true return 2 levels only
 * @param {string} host
 * @param {boolean} [toplevel]
 * @return {string}
 * @memberof module:lib
 * @method domainName
 */
lib.domain = function(host, toplevel)
{
    if (typeof host !== "string" || !host) return "";
    const name = this.split(host, '.');
    const colon = name.at(-1).indexOf(":");
    if (colon > 0) {
        name.push(name.pop().slice(0, colon));
    }
    return (toplevel ? name.slice(-2).join(".") : name.length > 2 ? name.slice(1).join('.') : name.join(".")).toLowerCase();
}

/**
 * Create REPL interface with all modules available
 * @param {object} [options]
 * @param {string} [options.file] - load history from file
 * @param {int} [options.size] - how much of history to load in bytes
 * @param {object} [modules] - expose modules in the context
 * @return {REPLServer}
 * @memberof module:lib
 * @method createRepl
 */
lib.createRepl = function(options, modules)
{
    options = lib.objCreate({ prompt: '> ', terminal: true, useGlobal: false, useColors: false }, options);

    const rl = repl.start(options);
    rl.context.lib = lib;
    rl.context.fs = fs;
    rl.context.os = os;
    rl.context.util = util;
    rl.context.path = path;
    rl.context.cluster = cluster;
    rl.historyIndex = 0;
    rl.history = [];
    rl.context.modules = modules;
    for (const p in modules) {
        rl.context[p] = modules[p];
    }

    // Support history
    if (options.file) {
        rl.history = lib.readFileSync(options?.file, { list: '\n', offset: -options.size }).reverse();
        rl.on('line', (code) => {
            if (code) {
                fs.appendFile(options.file, code + '\n', lib.noop);
            } else {
                rl.historyIndex++;
                rl.history.pop();
            }
        });
    }
    return rl;
}

/**
 * Start REPL on given TCP port.
 * @param {object} [options]
 * @param {int} [options.port] - if given start REPL on TCP  socket
 * @param {object} [modules] - expose modules in the context
 * @param {net.Server}
 * @memberof module:lib
 * @method startRepl
 */
lib.startRepl = function(port, options, modules)
{
    if (!(port > 0)) return;

    try {
        const server = net.createServer(socket => {

            const rl = lib.createRepl({ input: socket, output: socket }, modules);
            rl.on('exit', () => {
                socket.end();
            });

        }).on('error', (err) => {
            logger.error('startRepl:', port, options, err);
        }).
        listen(port, options.bind || "127.0.0.1").
        unref();

        logger.info('startRepl:', port, options);

        return server;

    } catch (err) {
        logger.error('startRepl:', port, options, err);
    }
}
