import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { createServer, getServerPort } from '@devvit/web/server';
import { triggers } from './routes/triggers.ts';

const app = new Hono();
const internal = new Hono();

internal.route('/triggers', triggers);
app.route('/internal', internal);

app.get('/', (c) => c.text('Bluety app server'));

serve({
  fetch: app.fetch,
  createServer,
  port: getServerPort(),
});
