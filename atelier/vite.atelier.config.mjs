// Added by the atelier container, next to the app's own config
import { defineConfig, mergeConfig } from 'vite';
import appConfig from './vite.config';

export default defineConfig(async env => {
  const config = typeof appConfig === 'function' ? await appConfig(env) : appConfig;
  return mergeConfig(config, {
    server: {
      host: true,
      port: Number(process.env.FRONTEND_PORT),
      strictPort: true,
      // The container is only reached through the reverse proxy
      allowedHosts: true,
      // Behind the proxy, the browser reaches the HMR websocket on the public port
      hmr: process.env.HMR_CLIENT_PORT ? { clientPort: Number(process.env.HMR_CLIENT_PORT) } : undefined
    }
  });
});
