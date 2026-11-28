/**
 * Entry point: `node src/index.js`. Run several instances behind a load balancer
 * with the same REDIS_URL to get a cluster (see docker-compose.yml).
 */
import { loadConfig } from './config.js';
import { createNode } from './server.js';

const config = loadConfig();
const node = await createNode(config);

node.httpServer.listen(config.port, () => {
  console.log(`Nexus node ${config.nodeId} listening on :${config.port} (redis ${config.redisUrl.replace(/\/\/.*@/, '//***@')})`);
});

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, closing connections…`);
  const force = setTimeout(() => process.exit(1), 10000);
  force.unref();
  await node.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
