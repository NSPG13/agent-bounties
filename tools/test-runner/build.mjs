import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
const license=readFileSync('node_modules/@jitl/quickjs-singlefile-browser-release-sync/LICENSE','utf8');
await build({entryPoints:['worker.mjs'],platform:'browser',format:'iife',bundle:true,minify:true,legalComments:'inline',banner:{js:'/*!\n'+license+'\n*/'},outfile:process.argv[2]||'test-worker.js',charset:'ascii',supported:{'template-literal':false}});
