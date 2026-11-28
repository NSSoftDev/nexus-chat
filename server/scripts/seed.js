/**
 * Seeds the demo workspace:  REDIS_URL=redis://localhost:6379 npm run seed
 * Removes every key under REDIS_PREFIX (default "nexus:") first.
 * Every demo account uses the password from DEMO_PASSWORD in @nexus/shared.
 */
import Redis from 'ioredis';
import { DEMO_PASSWORD } from '@nexus/shared';
import { loadConfig } from '../src/config.js';
import { makeKeys } from '../src/keys.js';
import { seedWorkspace } from '../src/seed.js';

const config = loadConfig();
const redis = new Redis(config.redisUrl);
try {
  const stats = await seedWorkspace(redis, makeKeys(config.keyPrefix));
  console.log(`Seeded ${stats.users} users, ${stats.rooms} rooms, ${stats.messages} messages, ${stats.files} files under "${config.keyPrefix}".`);
  console.log(`Sign in as maxim / ${DEMO_PASSWORD} (any team member works).`);
} finally {
  await redis.quit();
}
