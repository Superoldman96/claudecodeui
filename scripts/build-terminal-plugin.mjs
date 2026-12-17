// Build the pinned upstream sources into the same plugin layout for tsx and
// the staged server. Only these assets ship, never the plugin's node_modules.
import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const source = path.dirname(fileURLToPath(import.meta.resolve('cloudcli-plugin-terminal/package.json')));
const destination = path.resolve(process.argv.includes('--production') ? 'dist-server.next' : '.', 'plugins/web-terminal');
const outDir = path.join(destination, 'dist');
await mkdir(outDir, { recursive: true });

// The host imports a single browser module via a blob URL. Upstream injects
// xterm's CSS from a string and resolves node-pty and ws on the host at runtime.
for (const entry of ['index', 'server']) {
  const server = entry === 'server';
  await build({
    configFile: false,
    publicDir: false,
    resolve: { alias: {
      '@xterm/xterm/css/xterm.css': `${fileURLToPath(import.meta.resolve('@xterm/xterm/css/xterm.css'))}?raw`,
    } },
    build: {
      outDir,
      emptyOutDir: false,
      target: server ? 'node18' : 'es2020',
      ssr: server,
      lib: { entry: path.join(source, `src/${entry}.ts`), formats: ['es'], fileName: () => `${entry}.js` },
    },
  });
}
for (const asset of ['manifest.json', 'icon.svg']) {
  await copyFile(path.join(source, asset), path.join(destination, asset));
}
