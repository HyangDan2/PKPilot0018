/* ─────────────────────────────────────────────────────────────────────────
   Statelia — official brand artwork (WO-B02)

   The owner's images live in this folder under fixed names. This module is the
   only reader: a file that is present is returned as a bundled URL (hashed in
   the hosted build, inlined as a data URL in the portable build), and a file
   that is absent returns `undefined` so the component draws its text fallback.

   Nothing here draws, recolours or substitutes a logo: WO-B02 forbids
   regenerating the official artwork, and a missing image must degrade to text,
   never to a different mark.
   ───────────────────────────────────────────────────────────────────────── */

/// <reference types="vite/client" />

type Role = 'splash' | 'symbol' | 'wordmark' | 'engine' | 'owner';

const artwork = import.meta.env.VITE_EDITION === 'enterprise'
  ? import.meta.glob('./enterprise-*.{webp,png,jpg,jpeg,svg}', { eager: true, query: '?url', import: 'default' })
  : import.meta.glob(['./*.{webp,png,jpg,jpeg,svg}', '!./enterprise-*'], { eager: true, query: '?url', import: 'default' });

const assetNames: Record<Role, string[]> = import.meta.env.VITE_EDITION === 'enterprise' ? {
  splash: ['enterprise-splash.webp', 'enterprise-splash.png', 'enterprise-splash.jpg'],
  symbol: ['enterprise-symbol.svg', 'enterprise-symbol.png'],
  wordmark: ['enterprise-wordmark.svg', 'enterprise-wordmark.png'],
  engine: ['enterprise-engine.svg', 'enterprise-engine.png'],
  owner: ['enterprise-owner.svg', 'enterprise-owner.png'],
} : {
  splash: ['statelia-splash.webp', 'statelia-splash.png'],
  symbol: ['statelia-symbol.png'],
  wordmark: ['statelia-logo.png'],
  engine: ['sigrdrifa-engine-logo.png'],
  owner: ['hd2lab-logo.png'],
};

/** Missing art degrades to text; an edition never borrows the other edition's artwork. */
export function editionBrandAsset(role: Role): string | undefined {
  return assetNames[role].map((name) => artwork[`./${name}`] as string | undefined).find(Boolean);
}
