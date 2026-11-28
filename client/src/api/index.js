/**
 * Picks the backend adapter at build time:
 *   VITE_API_MODE=http (default) → Node.js API (REST + Socket.io)
 *   VITE_API_MODE=demo           → in-browser demo (static hosting)
 */
import { httpApi } from './http.js';
import { demoApi } from './demo.js';

export const api = import.meta.env.VITE_API_MODE === 'demo' ? demoApi : httpApi;
export const isDemo = api.mode === 'demo';
export { ApiError } from './http.js';
