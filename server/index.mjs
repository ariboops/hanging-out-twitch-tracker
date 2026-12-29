import { startServer } from './app.mjs';
import { emailConfigured } from './email.mjs';

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const valueOf = (flag) => {
  const index = args.indexOf(flag);
  return index >= 0 ? args[index + 1] : undefined;
};

const dev = hasFlag('--dev');
const port = Number(valueOf('--port') || process.env.PORT || 3000);
const host = valueOf('--host') || process.env.HOST || '0.0.0.0';

try {
  const handle = await startServer({ dev, port, host });
  console.log(`Hanging Out is running at ${handle.url} (${dev ? 'development' : 'production'} mode).`);
  if (!process.env.TWITCH_CLIENT_ID || !process.env.TWITCH_CLIENT_SECRET) {
    console.log('Twitch keys are not set. Demo data is active. Add TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET for live data.');
  } else {
    console.log('Twitch API keys found. Live data and follow import are active.');
  }
  if (emailConfigured()) {
    console.log('Email password reset is active.');
  } else {
    console.log('Email password reset is off. Add RESEND_API_KEY and EMAIL_FROM to turn it on. Recovery codes still work.');
  }

  const shutdown = async () => {
    try {
      await handle.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
} catch (error) {
  console.error('Could not start Hanging Out:', error.message || error);
  process.exit(1);
}
