import { describe, expect, it } from 'vitest';
import { isNewer, normalizeVersion } from '../lib/version';

describe('normalizeVersion', () => {
  it('strips a leading v and surrounding whitespace', () => {
    expect(normalizeVersion(' v1.2.0 ')).toBe('1.2.0');
    expect(normalizeVersion('V2.0.0')).toBe('2.0.0');
    expect(normalizeVersion('1.0.2')).toBe('1.0.2');
  });
});

// Mirrors the Android UpdaterTest so both ends agree on update detection.
describe('isNewer', () => {
  it('detects newer versions', () => {
    expect(isNewer('1.0.2', '1.1.0')).toBe(true);
    expect(isNewer('1.0.2', 'v1.0.3')).toBe(true);
    expect(isNewer('1.0', '1.0.1')).toBe(true);
    expect(isNewer('1.0.2', '2.0.0')).toBe(true);
    expect(isNewer('1.0.2', '1.0.2.1')).toBe(true);
  });

  it('does not flag equal or older versions', () => {
    expect(isNewer('1.1.0', '1.1.0')).toBe(false);
    expect(isNewer('1.1.0', 'v1.1.0')).toBe(false);
    expect(isNewer('1.1.0', '1.0.9')).toBe(false);
    // Shorter candidate with equal prefix is not newer (1.1 vs 1.1.0).
    expect(isNewer('1.1.0', '1.1')).toBe(false);
  });

  it('is conservative when versions are not numeric', () => {
    expect(isNewer('1.0.2', 'beta-9')).toBe(false);
    expect(isNewer('snapshot', '1.0')).toBe(false);
    expect(isNewer('', '1.0')).toBe(false);
  });

  it('supports the ahead-of-release check (arguments swapped)', () => {
    // A TV running a side-loaded 1.2.0 while the latest release is 1.1.1.
    expect(isNewer('1.1.1', '1.2.0')).toBe(true);
  });
});
