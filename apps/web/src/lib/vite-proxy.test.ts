import { afterEach, describe, expect, it } from 'vitest';
import type { ProxyOptions, UserConfig } from 'vite';
import viteConfig from '../../vite.config';

describe('Vite API Proxy config (NFR-02)', () => {
  const originalTarget = process.env.API_PROXY_TARGET;

  afterEach(() => {
    if (originalTarget === undefined) {
      delete process.env.API_PROXY_TARGET;
    } else {
      process.env.API_PROXY_TARGET = originalTarget;
    }
  });

  it('chuyển tiếp X-Forwarded-For (xfwd: true) cho /api với đích mặc định và API_PROXY_TARGET của Docker Compose', async () => {
    delete process.env.API_PROXY_TARGET;
    const resolveConfig = async (): Promise<UserConfig> => {
      if (typeof viteConfig === 'function') {
        return await viteConfig({
          command: 'serve',
          mode: 'development',
          isSsrBuild: false,
          isPreview: false,
        });
      }
      return await viteConfig;
    };

    const defaultCfg = await resolveConfig();
    const defaultProxy = defaultCfg.server?.proxy?.['/api'] as ProxyOptions | undefined;
    expect(defaultProxy).toMatchObject({
      target: 'http://localhost:3000',
      xfwd: true,
    });

    process.env.API_PROXY_TARGET = 'http://api:3000';
    const dockerCfg = await resolveConfig();
    const dockerProxy = dockerCfg.server?.proxy?.['/api'] as ProxyOptions | undefined;
    expect(dockerProxy).toMatchObject({
      target: 'http://api:3000',
      xfwd: true,
    });
  });
});
