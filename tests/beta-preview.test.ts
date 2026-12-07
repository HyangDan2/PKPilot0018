import { describe, expect, it } from 'vitest';
import { BETA_BASE_PATH, withBetaPreview } from '../src/config/betaPreview';
import { PUBLIC_EDITION } from '../src/config/editions/public';
import { ENTERPRISE_EDITION } from '../src/config/editions/enterprise';
import { htmlTokens, manifestFor } from '../src/config/editionMeta';
import { namespacedKey, STORAGE_KEY } from '../src/config/storageNamespace';

describe('Pages beta preview', () => {
  it('preserves public/enterprise/portable configurations off the beta route', () => {
    expect(withBetaPreview(PUBLIC_EDITION, '/PKPilot0018/')).toBe(PUBLIC_EDITION);
    expect(withBetaPreview(PUBLIC_EDITION, './')).toBe(PUBLIC_EDITION);
    expect(withBetaPreview(ENTERPRISE_EDITION, BETA_BASE_PATH)).toBe(ENTERPRISE_EDITION);
  });

  it('isolates every durable key and agrees with the beta shell and manifest', () => {
    const beta = withBetaPreview(PUBLIC_EDITION, BETA_BASE_PATH);
    const tokens = htmlTokens(beta);
    expect(tokens['%PRODUCT_TITLE%']).toContain('Statelia Beta');
    expect(tokens['%PRODUCT_CANONICAL%']).toBe('https://hyangdan2.github.io/PKPilot0018/beta/');
    expect(manifestFor(beta).scope).toBe('./');
    for (const name of Object.values(STORAGE_KEY)) {
      expect(namespacedKey(name, beta.STORAGE_NAMESPACE)).toBe('statelia.beta.' + name);
      expect(namespacedKey(name, PUBLIC_EDITION.STORAGE_NAMESPACE)).toBe(name);
    }
    expect(tokens['%PRODUCT_SETTINGS_KEY%']).toBe(namespacedKey(STORAGE_KEY.settings, beta.STORAGE_NAMESPACE));
  });
});
