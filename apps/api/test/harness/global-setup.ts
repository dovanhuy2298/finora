import { execSync } from 'node:child_process';
import { TEST_DATABASE_URL } from './config';

export default async function globalSetup() {
  execSync('npx prisma migrate deploy', {
    cwd: __dirname + '/../..',
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
    stdio: 'inherit',
  });
}
