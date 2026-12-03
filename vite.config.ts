/// <reference types="vitest/config" />
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import { defineConfig, type Plugin } from 'vite';

/* Versión de `package.json` inyectada en el bundle como `__APP_VERSION__`
   (la lee `SettingsView` para «Acerca de»). `resolveJsonModule` no está activo,
   así que en vez de importar el JSON se lee con `node:fs`. */
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  version?: string;
};

/**
 * Vite has written the real filenames (including any split chunks) by this hook.
 * Keep the manifest inside sw.js so the browser sees a new worker on every build
 * whose shell bytes or worker logic changed.
 */
function offlineShell(): Plugin {
  const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('base64');
  const list = (dir: string, prefix: string): string[] =>
    readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
      const name = `${prefix}/${entry.name}`;
      return entry.isDirectory() ? list(dir, name) : [name];
    });

  return {
    name: 'pulso-offline-shell',
    apply: 'build',
    writeBundle: {
      order: 'post',
      handler(output) {
        if (!output.dir) throw new Error('Expected a build output directory for the offline shell.');
        const dir = output.dir;
        const path = join(dir, 'sw.js');
        // Read the template from source even if another output uses the same directory.
        const worker = readFileSync(new URL('./public/sw.js', import.meta.url), 'utf8');
        const files = [
          'index.html', 'manifest.webmanifest', 'icon.svg', 'icons/icon.svg',
          'icons/icon-192.png', 'icons/icon-512.png', ...list(dir, 'assets'),
        ].sort();
        const manifest = files.map((file) => [
          file, `sha256-${digest(readFileSync(join(dir, file)))}`,
        ]);
        const version = createHash('sha256').update(worker).update(JSON.stringify(manifest)).digest('hex');
        writeFileSync(path, worker
          .replace("'__PULSO_BUILD_ID__'", JSON.stringify(version))
          .replace('/* __PULSO_BUILD_SHELL__ */ []', JSON.stringify(manifest)));
      },
    },
  };
}

export default defineConfig({
  plugins: [preact(), offlineShell()],
  /* rutas relativas: el build también funciona abriendo dist/index.html o desde un subdirectorio */
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version ?? '2.0'),
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    /* Sin sourcemaps: incluso 'hidden' deja los .map en dist/ y el workflow
       sube dist/ entero a GitHub Pages, así que el código fuente quedaría
       accesible por URL. */
    sourcemap: false,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
