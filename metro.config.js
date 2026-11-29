const { getDefaultConfig } = require('expo/metro-config');
const { withUniwindConfig } = require('uniwind/metro');

const config = getDefaultConfig(__dirname);

// bundle .epub fixtures as assets so the app can require() them
config.resolver.assetExts.push('epub');
config.transformer.babelTransformerPath = require.resolve('./scripts/reader-browser-transform.cjs');

module.exports = withUniwindConfig(config, {
  cssEntryFile: './global.css',
  dtsFile: './uniwind-types.d.ts',
});
