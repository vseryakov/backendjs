/*
 *  Author: Vlad Seryakov vseryakov@gmail.com
 *  backendjs 2018
 */
'use strict';

const lib = require(__dirname + '/../lib');
const os = require('node:os');
const v8 = require('node:v8');
const perf_hooks = require("node:perf_hooks");


lib._gc = { count: 0, time: 0 };

/**
 * Return GC stats if enabled is true, starts if not running, if not enabled stops the observer
 * @return {object}
 * @memberof module:lib
 * @method gcStats
 */
lib.gcStats = function(enabled)
{
    if (!enabled) {
        if (lib._gc.observer) lib._gc.observer.disconnect();
        lib._gc.observer = undefined;
    } else {
        if (!lib._gc.observer) {
            lib._gc.observer = new PerformanceObserver(list => {
                for (const e of list.getEntries()) {
                    lib._gc.count++;
                    lib._gc.time += e.duration;
                }
            });
            lib._gc.observer.observe({ type: 'gc' });
        }
    }
    const { count, time } = lib._gc;
    lib._gc.count = lib._gc.time = 0;
    return { count, time };
}

lib._elu = perf_hooks.performance.eventLoopUtilization();
lib._proc_cpu = { usage: process.cpuUsage(), time: process.uptime() * 1000 };
lib._host_cpu = cpuStats();

function cpuStats()
{
    const cpus = os.cpus();
    var idle = 0, total = 0;
    for (const cpu of cpus) {
        idle += cpu.times.idle;
        for (const p in cpu.times) total += cpu.times[p];
    }
    return [idle/cpus.length, total/cpus.length];
}

/**
 * Return CPU process stats in an object
 * @return {object}
 * @memberof module:lib
 * @method cpuStats
 */
lib.cpuStats = function()
{
    var now = Date.now();

    var elu = perf_hooks.performance.eventLoopUtilization(this._elu);
    this._elu = perf_hooks.performance.eventLoopUtilization();

    const usage = process.cpuUsage(this._proc_cpu.usage);
    const pcpu = (usage.system/1000 + usage.user/1000) / (now - this._proc_cpu.time) * 100;
    this._proc_cpu.usage = process.cpuUsage();
    this._proc_cpu.time = now;

    const stats = cpuStats();
    const cpu = lib.toNumber(100 - (stats[0] - this._host_cpu[0]) / (stats[1] - this._host_cpu[1]) * 100, { min: 0, max: 100 });
    this._host_cpu = stats;

    return {
        timestamp: now,
        pid: process.pid,
        eventloop_util: lib.toNumber(elu.utilization*100, { digits: 2 }),
        proc_cpu_util: lib.toNumber(pcpu, { digits: 2 }),
        host_cpu_util: lib.toNumber(cpu, { digits: 2 }),
    };
}

/**
 * @return {object}
 * @memberof module:lib
 * @method memoryStats
 */
lib.memoryStats = function()
{
    return {
        proc_mem_util: lib.toNumber(process.memoryUsage.rss() / os.totalmem() * 100, { digits: 2 }),
        proc_mem_rss: process.memoryUsage.rss(),
        host_mem_used: os.totalmem() - os.freemem(),
        host_mem_util: lib.toNumber((os.totalmem() - os.freemem())/os.totalmem()*100, { digits: 2 }),
    };
}

/**
 * @return {object}
 * @memberof module:lib
 * @method heapStats
 */
lib.heapStats = function()
{
    var heap = v8.getHeapStatistics();
    var nspace, ospace;
    v8.getHeapSpaceStatistics().forEach((x) => {
        if (x.space_name === 'new_space') nspace = x; else
        if (x.space_name === 'old_space') ospace = x;
    });

    return {
        proc_heap_total: heap.total_heap_size,
        proc_heap_used: heap.used_heap_size,
        proc_heap_malloc: heap.malloced_memory,
        proc_heap_external: heap.external_memory,
        proc_heap_native: heap.number_of_native_contexts,
        proc_heap_detached: heap.number_of_detached_contexts,
        proc_heap_new_space: nspace?.space_used_size,
        proc_heap_old_space: ospace?.space_used_size,
    };
}

/**
 * Return network stats for the instance, if not netdev is given it uses eth0 (Linux)
 * @param {string} netdev
 * @param {function} [callback] - if given pass stats via callback
 * @return {object}
 * @memberof module:lib
 * @method networkStats
 */
lib.networkStats = function(netdev, callback)
{
    function _parse(data) {
        var eth = data.map((x) => (lib.split(x," "))).filter((x) => (x[0] === netdev + ":")).pop();
        if (!eth) return;
        const now = eth.now = Date.now();
        stats.net_rx_bytes = lib.toNumber(eth[1]) - (lib._eth?.net_rx_bytes ?? 0);
        stats.net_rx_packets = lib.toNumber(eth[2]) - (lib._eth?.net_rx_packets ?? 0);
        stats.net_rx_errors = lib.toNumber(eth[3]) - (lib._eth?.net_rx_errors ?? 0);
        stats.net_rx_dropped = lib.toNumber(eth[4]) - (lib._eth?.net_rx_dropped ?? 0);
        stats.net_tx_bytes = lib.toNumber(eth[9]) - (lib._eth?.net_tx_bytes ?? 0);
        stats.net_tx_packets = lib.toNumber(eth[10]) - (lib._eth?.net_tx_packets ?? 0);
        stats.net_tx_errors = lib.toNumber(eth[11]) - (lib._eth?.net_tx_errors ?? 0);
        stats.net_tx_dropped = lib.toNumber(eth[12]) - (lib._eth?.net_tx_dropped ?? 0);
        if (lib._eth) {
            const t = (now - lib._eth.now)/1000;
            stats.net_rx_rate = lib.toNumber((stats.net_rx_bytes - lib.toNumber(lib._eth[1])) / t, { digits: 2 });
            stats.net_tx_rate = lib.toNumber((stats.net_tx_bytes - lib.toNumber(lib._eth[9])) / t, { digits: 2 });
        }
        lib._eth = eth;
    }

    const stats = {};

    if (os.type() === "Linux") {

        /*
         * Inter-|   Receive                                                |  Transmit
         * face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
         */

        netdev = netdev || "eth0";

        if (typeof callback === "function") {
            return this.readFile("/proc/net/dev", { list: "\n" }, (err, data) => {
                _parse(data);
                callback(err, stats);
            });
        }

        _parse(this.readFileSync("/proc/net/dev", { list: "\n" }));

    } else {
        if (typeof callback === "function") {
            return callback(null, stats);
        }
    }

    return stats;
}

