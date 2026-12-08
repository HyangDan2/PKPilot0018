import type { ProductEdition } from './product';

export const BETA_BASE_PATH = '/PKPilot0018/beta/';
const BETA_URL = `https://hyangdan2.github.io${BETA_BASE_PATH}`;

/** Paths do not partition browser storage. Give the public preview its own keys. */
export function withBetaPreview(edition: ProductEdition, base?: string): ProductEdition {
  if (edition.EDITION_ID !== 'public' || base?.trim().split('/').filter(Boolean).join('/') !== 'PKPilot0018/beta') return edition;
  return {
    ...edition,
    APP_NAME: `${edition.APP_NAME} Beta`,
    APP_NAME_LOCAL: `${edition.APP_NAME_LOCAL} 베타`,
    BASE_PATH: BETA_BASE_PATH,
    CANONICAL_URL: BETA_URL,
    OG_IMAGE: `${BETA_URL}og-image.png`,
    STORAGE_NAMESPACE: edition.EXPORT_FILE_PREFIX + '.beta.',
  };
}
