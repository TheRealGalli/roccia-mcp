const fs = require('node:fs');
const { buildSync } = require('esbuild');

buildSync({
  absWorkingDir: __dirname,
  nodePaths: process.env.NODE_PATH?.split(require("node:path").delimiter),
  entryPoints: ['main.jsx'],
  bundle: true,
  minify: true,
  format: 'esm',
  legalComments: 'inline',
  banner: {js:'/*! React, React DOM, Scheduler\n' + fs.readFileSync(__dirname+'/React-LICENSE','utf8') + '*/'},
  outfile: '../../src/roccia_music/studio/web/js/showcase.js'
});
