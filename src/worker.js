import { createApp } from './http/app.js';

const app = createApp();

export default {
  fetch: app.fetch
};
