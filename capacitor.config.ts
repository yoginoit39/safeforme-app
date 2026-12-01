import type { CapacitorConfig } from '@capacitor/cli';

/** Store builds: the same web app, bundled inside a native Android or iOS shell. */
const config: CapacitorConfig = {
  appId: 'io.github.yoginoit39.greenlit',
  appName: 'Greenlit',
  webDir: 'dist',
  backgroundColor: '#fff7e8',
  android: { backgroundColor: '#fff7e8' },
  ios: {
    backgroundColor: '#fff7e8',
    contentInset: 'never',
    // Named one by one: the Android label reader (Google ML Kit) has no Swift package, and iOS
    // reads labels with Apple Vision through the small plugin kept in plugins/label-text.
    includePlugins: ['@capacitor/app', '@capacitor/haptics', '@capacitor/filesystem', '@capacitor/share', 'greenlit-label-text'],
  },
};

export default config;
