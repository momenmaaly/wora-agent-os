/**
 * Container health probe for the durable worker.
 *
 * It reads the persisted worker heartbeat instead of checking whether PID 1
 * merely exists. Exit 0 only while the heartbeat is within three worker
 * intervals; stale, stopped and never-started workers exit 1 so Docker can
 * restart them.
 */
import { readWorkerHealth, workerHealthExitCode } from '../os/worker-health.js';

const health = readWorkerHealth();
console.log(JSON.stringify({ event: 'worker.health', ...health }));
process.exit(workerHealthExitCode(health));
