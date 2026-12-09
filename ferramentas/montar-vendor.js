// Junta as bibliotecas noble num único módulo em js/vendor/noble.js (site sem build).
import { build } from 'esbuild';
await build({
  entryPoints: [new URL('./vendor-entrada.js', import.meta.url).pathname.replace(/^\/(\w:)/, '$1')],
  bundle: true, format: 'esm', minify: true, legalComments: 'inline', target: 'es2022',
  outfile: new URL('../js/vendor/noble.js', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'),
});
console.log('js/vendor/noble.js pronto');
