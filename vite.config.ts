import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const file = (path: string) => fileURLToPath(new URL(`./web/${path}`, import.meta.url));

const partials: Plugin = {
  name: 'partials',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html.replace(/^( *)<partial name="(\w+)"><\/partial>\n/gm, (_, pad: string, name: string) =>
        readFileSync(file(`partials/${name}.html`), 'utf8').replace(/^(?=.)/gm, pad),
      ),
  },
};

export default defineConfig({
  root: 'web',
  base: './',
  plugins: [partials],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    rolldownOptions: { input: { index: file('index.html'), tutorial: file('tutorial/index.html'), docs: file('docs/index.html') } },
  },
});
