// Config plugin: signs release builds with the keystore described in
// mobile/keystore.properties (created by scripts/make-keystore.mts, never
// committed). Without that file, release builds keep the debug key (fine for
// tests, but such an APK cannot be updated by a properly signed one).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// sharelite-release-signing';

const SIGNING = `
    ${MARKER}
    def slProps = new Properties()
    def slFile = rootProject.file('../keystore.properties')
    if (slFile.exists()) slFile.withInputStream { slProps.load(it) }
    signingConfigs {
        if (slFile.exists()) {
            sharelite {
                storeFile rootProject.file('../' + slProps['storeFile'])
                storePassword slProps['storePassword']
                keyAlias slProps['keyAlias']
                keyPassword slProps['keyPassword']
            }
        }
    }
`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents;
    if (!gradle.includes(MARKER)) {
      gradle = gradle.replace(/(\n\s*signingConfigs \{)/, `${SIGNING}$1`);
      gradle = gradle.replace(
        /(release \{[\s\S]*?)signingConfig signingConfigs\.debug/,
        '$1signingConfig(slFile.exists() ? signingConfigs.sharelite : signingConfigs.debug)',
      );
    }
    cfg.modResults.contents = gradle;
    return cfg;
  });
};
