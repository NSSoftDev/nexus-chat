/**
 * Redis key layout. All keys live under one prefix (default "nexus:").
 *
 *   user:{id}                 hash   profile + password hash
 *   users                     set    all user ids
 *   room:{id}                 hash   id, type, name, topic, createdAt
 *   room:{id}:members         set    member ids
 *   room:{id}:messages        stream message history (id = stream id)
 *   room:{id}:read            hash   userId → last read stream id
 *   user:{id}:rooms           set    rooms of the user
 *   dedupe:{room}:{user}:{c}  string stream id of an already stored client message
 *   file:{id}                 hash   name, mime, size, owner, data (binary)
 *   file:{id}:rooms           set    rooms the file was shared in (access control)
 *   presence                  hash   userId → open socket count across the cluster
 *   node:{id}:sockets         hash   socketId → userId for one node (crash cleanup)
 *   node:{id}:stats           hash   connections, cpu, memory, startedAt
 *   nodes                     zset   nodeId → last heartbeat (ms)
 *   metrics:in:{sec}          string messages received in that second (TTL 2 min)
 *   metrics:out:{sec}         string deliveries in that second (TTL 2 min)
 *   metrics:latency           list   last 1000 server processing times, ms
 *   ops:log                   stream operational log (capped)
 *   rl:{bucket}:{who}:{win}   string rate-limit counter
 *   lock:{name}               string short-lived mutex
 */
export function makeKeys(prefix) {
  const k = (s) => `${prefix}${s}`;
  return {
    prefix,
    user: (id) => k(`user:${id}`),
    users: () => k('users'),
    userRooms: (id) => k(`user:${id}:rooms`),
    room: (id) => k(`room:${id}`),
    members: (id) => k(`room:${id}:members`),
    messages: (id) => k(`room:${id}:messages`),
    read: (id) => k(`room:${id}:read`),
    dedupe: (roomId, userId, clientId) => k(`dedupe:${roomId}:${userId}:${clientId}`),
    file: (id) => k(`file:${id}`),
    fileRooms: (id) => k(`file:${id}:rooms`),
    presence: () => k('presence'),
    nodeSockets: (id) => k(`node:${id}:sockets`),
    nodeStats: (id) => k(`node:${id}:stats`),
    nodes: () => k('nodes'),
    metricsIn: (sec) => k(`metrics:in:${sec}`),
    metricsOut: (sec) => k(`metrics:out:${sec}`),
    latency: () => k('metrics:latency'),
    opsLog: () => k('ops:log'),
    rate: (bucket, who, win) => k(`rl:${bucket}:${who}:${win}`),
    lock: (name) => k(`lock:${name}`),
  };
}
