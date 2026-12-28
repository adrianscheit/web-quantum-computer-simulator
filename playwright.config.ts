import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: './e2e',
    testMatch: '**/*.e2e.ts',
    timeout: 30_000,
    fullyParallel: true,
    reporter: [['list']],
    use: {
        trace: 'on-first-retry',
    },
    projects: [
        {
            name: 'dev-chromium',
            use: {
                browserName: 'chromium',
                viewport: { width: 1280, height: 800 },
                baseURL: 'http://localhost:4173',
            },
        },
        {
            name: 'preview-chromium',
            use: {
                browserName: 'chromium',
                viewport: { width: 1280, height: 800 },
                baseURL: 'http://localhost:4174',
            },
        },
    ],
    webServer: [
        {
            command: 'bun run dev',
            url: 'http://localhost:4173/',
            reuseExistingServer: !process.env.CI,
            timeout: 30_000,
            env: { PORT: '4173' },
        },
        {
            command: 'bun run build && bun run preview',
            url: 'http://localhost:4174/',
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
            env: { PORT: '4174' },
        },
    ],
});
