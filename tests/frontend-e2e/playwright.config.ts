import { defineConfig } from '@playwright/test';

const mockRpcPort = Number(process.env.MOCK_RPC_PORT ?? 8545);
const webPort = Number(process.env.WEB_PREVIEW_PORT ?? 4173);
const baseURL = process.env.WEB_BASE_URL ?? `http://127.0.0.1:${webPort}`;
const mockRpcUrl = process.env.MOCK_RPC_URL ?? `http://127.0.0.1:${mockRpcPort}`;

export default defineConfig({
  testDir: './specs',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  expect: {
    timeout: 10_000,
    toHaveScreenshot: { maxDiffPixelRatio: 0.01 },
  },
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: process.env.WEB_BASE_URL
    ? [
        {
          command: 'node mocks/sorobanRpcMock.mjs',
          url: `${mockRpcUrl}/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
          env: {
            MOCK_RPC_PORT: String(mockRpcPort),
          },
        },
      ]
    : [
        {
          command: 'node mocks/sorobanRpcMock.mjs',
          url: `${mockRpcUrl}/health`,
          reuseExistingServer: !process.env.CI,
          timeout: 30_000,
          env: {
            MOCK_RPC_PORT: String(mockRpcPort),
          },
        },
        {
          command: `npm --prefix ../../apps/web run build && npm --prefix ../../apps/web run preview -- --host 127.0.0.1 --port ${webPort} --strictPort`,
          url: baseURL,
          reuseExistingServer: !process.env.CI,
          timeout: 120_000,
          env: {
            VITE_SOROBAN_RPC_URL: mockRpcUrl,
          },
        },
      ],
  projects: [
    {
      name: 'desktop',
      use: { viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile',
      use: {
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
