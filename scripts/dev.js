import { spawn } from 'node:child_process';

const server = spawn('node', ['--watch', 'server/index.js'], {
  stdio: 'inherit',
  env: { ...process.env, PORT: '3001' },
});

const client = spawn('npx', ['vite', '--port', '5173'], {
  stdio: 'inherit',
});

const shutdown = () => {
  server.kill('SIGTERM');
  client.kill('SIGTERM');
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
