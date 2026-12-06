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
  site: process.env.SITE_URL ?? 'https://tapplack-docs.vercel.app',
  integrations: [
    starlight({
      title: 'Tapplack Agent',
      description:
        'Usage documentation for Tapplack Agent — a terminal command center for AI-assisted software tasks.',
      favicon: '/favicon.svg',
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/soteenstudio/atma-agent',
        },
      ],
      customCss: ['./src/styles/custom.css'],
      editLink: {
        baseUrl: 'https://github.com/soteenstudio/atma-agent/edit/main/docs/',
      },
      sidebar: [
        {
          label: 'Start here',
          items: [
            { label: 'Overview', slug: '' },
            { label: 'Install', slug: 'start/install' },
            { label: 'Quickstart', slug: 'start/quickstart' },
            { label: 'How it works', slug: 'start/concepts' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { label: 'Interactive session', slug: 'guides/session' },
            { label: 'Running tasks', slug: 'guides/tasks' },
            { label: 'Providers & models', slug: 'guides/providers' },
            { label: 'Agents', slug: 'guides/agents' },
            { label: 'Workflows', slug: 'guides/workflows' },
            { label: 'Skills', slug: 'guides/skills' },
            { label: 'Human approval', slug: 'guides/approval' },
            { label: 'Configuration', slug: 'guides/configuration' },
            { label: 'Safety & permissions', slug: 'guides/safety' },
            { label: 'Runs & artifacts', slug: 'guides/runs' },
            { label: 'Troubleshooting', slug: 'guides/troubleshooting' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'CLI commands', slug: 'reference/cli' },
            { label: 'Slash commands', slug: 'reference/slash-commands' },
            { label: 'Config file', slug: 'reference/config' },
            { label: 'Environment variables', slug: 'reference/environment' },
            { label: 'Keyboard shortcuts', slug: 'reference/keyboard' },
          ],
        },
      ],
    }),
  ],
});
