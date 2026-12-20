// Asks the running server for its health, with the right Host header. Used by the container's health check.
// Ends with 0 when the answer is 200, with 1 otherwise.
import http from 'node:http';
import { fromEnv } from './config.js';

const config = fromEnv(process.env);
const req = http.get(
  { host: '127.0.0.1', port: config.port, path: '/api/v1/health', headers: { Host: config.appHost }, timeout: 4000 },
  (res) => {
    res.resume();
    process.exit(res.statusCode === 200 ? 0 : 1);
  },
);
req.on('timeout', () => req.destroy(new Error('timeout')));
req.on('error', () => process.exit(1));
