import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.projectultron.commandcenter',
  appName: 'PROJECT ULTRON',
  webDir: 'public',
  bundledWebRuntime: false,
  server: { androidScheme: 'https' }
};

export default config;
