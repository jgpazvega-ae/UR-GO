// Two bundles, as the PolyScope X web archive expects: presenter (main.js) and behavior worker (ur-go-app.worker.js).
const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');
const TerserPlugin = require('terser-webpack-plugin');

const out = path.resolve(__dirname, 'dist/ur-go-frontend');

module.exports = [
  {
    name: 'main',
    entry: './src/index.js',
    mode: 'production',
    output: { path: out, filename: 'main.js' },
    plugins: [new CopyPlugin({ patterns: [{ from: './src/contribution.json' }, { from: './src/assets', to: path.join(out, 'assets') }] })],
  },
  {
    name: 'ur-go-app',
    entry: './src/ur-go-app/ur-go-app.behavior.worker.js',
    mode: 'production',
    output: { path: out, filename: 'ur-go-app.worker.js' },
    optimization: { minimize: true, minimizer: [new TerserPlugin({ terserOptions: { format: { comments: false } }, extractComments: false })] },
  },
];
