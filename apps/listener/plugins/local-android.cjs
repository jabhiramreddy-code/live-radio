// eslint-disable-next-line @typescript-eslint/no-require-imports -- Expo loads this config plugin as CommonJS.
const { withAndroidManifest } = require("expo/config-plugins");
module.exports = (config) =>
  withAndroidManifest(config, (manifest) => {
    manifest.modResults.manifest.application[0].$[
      "android:usesCleartextTraffic"
    ] = "true";
    return manifest;
  });
