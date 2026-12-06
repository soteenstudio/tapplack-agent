// Copyright 2026 SoTeen Studio
// SPDX-License-Identifier: Apache-2.0

/**
 * Minimal scroll reveal.
 *
 * Elements already in the viewport are marked immediately so the page
 * transition owns the entrance. Everything below the fold fades up as it
 * scrolls into view. Runs again after every client-side navigation.
 */

const SELECTOR = '.sl-markdown-content > *';

let observer: IntersectionObserver | undefined;

function setupScrollReveal() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document
      .querySelectorAll<HTMLElement>(SELECTOR)
      .forEach((element) => element.classList.add('is-revealed'));
    return;
  }

  if (!('IntersectionObserver' in window)) {
    document
      .querySelectorAll<HTMLElement>(SELECTOR)
      .forEach((element) => element.classList.add('is-revealed'));
    return;
  }

  observer?.disconnect();

  observer = new IntersectionObserver(
    (entries) => {
      let index = 0;

      for (const entry of entries) {
        if (!entry.isIntersecting) continue;

        const element = entry.target as HTMLElement;
        const delay = Math.min(index++, 3) * 55;

        element.style.setProperty('--reveal-delay', `${delay}ms`);
        element.classList.add('is-revealed');
        observer?.unobserve(element);
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.01 },
  );

  for (const element of document.querySelectorAll<HTMLElement>(SELECTOR)) {
    if (element.classList.contains('is-revealed')) continue;

    const rect = element.getBoundingClientRect();
    if (rect.top < window.innerHeight) {
      // Above the fold: let the page transition handle it.
      element.classList.add('is-revealed');
    } else {
      observer.observe(element);
    }
  }
}

/**
 * Make sure the above-the-fold content is already visible when the view
 * transition takes its snapshot, so pages never cross-fade to an empty body.
 */
function revealAboveTheFold() {
  for (const element of document.querySelectorAll<HTMLElement>(SELECTOR)) {
    if (element.classList.contains('is-revealed')) continue;
    if (element.getBoundingClientRect().top < window.innerHeight) {
      element.classList.add('is-revealed');
    }
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', setupScrollReveal, { once: true });
} else {
  setupScrollReveal();
}

document.addEventListener('astro:after-swap', revealAboveTheFold);
document.addEventListener('astro:page-load', setupScrollReveal);
