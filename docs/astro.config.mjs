// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';

/**
 * Tapplack Agent documentation.
 *
 * The site is fully static: `pnpm build` writes `docs/dist`, which Vercel can
 * serve as-is. Set `SITE_URL` when deploying to a custom domain.
 */
export default defineConfig({
  site: process.env.SITE_URL ?? 'https://tapplack-agent.soteenstudio.my.id',
  integrations: [
    starlight({
      title: 'Tapplack Agent',
      description:
        'Usage documentation for Tapplack Agent — a terminal command center for AI-assisted software tasks.',
      favicon: '/favicon.svg',
      defaultLocale: 'root',
      locales: {
        root: { label: 'English', lang: 'en' },
        id: { label: 'Indonesia', lang: 'id' },
      },
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/soteenstudio/atma-agent',
        },
      ],
      customCss: ['./src/styles/custom.css'],
      components: {
        Head: './src/components/Head.astro',
      },
      editLink: {
        baseUrl: 'https://github.com/soteenstudio/atma-agent/edit/main/docs/',
      },
      sidebar: [
        {
          label: 'Start here',
          translations: { id: 'Mulai di sini' },
          items: [
            { label: 'Overview', translations: { id: 'Ikhtisar' }, slug: '' },
            {
              label: 'Install',
              translations: { id: 'Instalasi' },
              slug: 'start/install',
            },
            {
              label: 'Quickstart',
              translations: { id: 'Mulai cepat' },
              slug: 'start/quickstart',
            },
            {
              label: 'How it works',
              translations: { id: 'Cara kerjanya' },
              slug: 'start/concepts',
            },
          ],
        },
        {
          label: 'Guides',
          translations: { id: 'Panduan' },
          items: [
            {
              label: 'Interactive session',
              translations: { id: 'Sesi interaktif' },
              slug: 'guides/session',
            },
            {
              label: 'Running tasks',
              translations: { id: 'Menjalankan tugas' },
              slug: 'guides/tasks',
            },
            {
              label: 'Providers & models',
              translations: { id: 'Provider & model' },
              slug: 'guides/providers',
            },
            {
              label: 'Agents',
              translations: { id: 'Agen' },
              slug: 'guides/agents',
            },
            {
              label: 'Workflows',
              translations: { id: 'Alur kerja' },
              slug: 'guides/workflows',
            },
            {
              label: 'Skills',
              translations: { id: 'Skill' },
              slug: 'guides/skills',
            },
            {
              label: 'Human approval',
              translations: { id: 'Persetujuan manusia' },
              slug: 'guides/approval',
            },
            {
              label: 'v0.2026.2 features',
              translations: { id: 'Fitur v0.2026.2' },
              slug: 'guides/v0-2026-2',
            },
            {
              label: 'Configuration',
              translations: { id: 'Konfigurasi' },
              slug: 'guides/configuration',
            },
            {
              label: 'Safety & permissions',
              translations: { id: 'Keamanan & izin' },
              slug: 'guides/safety',
            },
            {
              label: 'Runs & artifacts',
              translations: { id: 'Run & artefak' },
              slug: 'guides/runs',
            },
            {
              label: 'Troubleshooting',
              translations: { id: 'Pemecahan masalah' },
              slug: 'guides/troubleshooting',
            },
          ],
        },
        {
          label: 'Reference',
          translations: { id: 'Referensi' },
          items: [
            {
              label: 'CLI commands',
              translations: { id: 'Perintah CLI' },
              slug: 'reference/cli',
            },
            {
              label: 'Slash commands',
              translations: { id: 'Perintah slash' },
              slug: 'reference/slash-commands',
            },
            {
              label: 'Config file',
              translations: { id: 'File konfigurasi' },
              slug: 'reference/config',
            },
            {
              label: 'Environment variables',
              translations: { id: 'Variabel lingkungan' },
              slug: 'reference/environment',
            },
            {
              label: 'Keyboard shortcuts',
              translations: { id: 'Pintasan keyboard' },
              slug: 'reference/keyboard',
            },
          ],
        },
      ],
    }),
  ],
});
