import { loadConfig } from './config/env.js';
import { createApp } from './app.js';

const config = loadConfig();
const runtime = await createApp({ config });
const server = runtime.app.listen(config.port, () => {
  console.log(`Visitor Photo Slideshow API listening on http://localhost:${config.port}`);
});

const shutdown = () => {
  server.close(() => {
    runtime.close();
    process.exit(0);
  });
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
