import { describe, expect, it } from 'vitest';
import { EIP_VERSION } from '../../src/core/version.js';

describe('EIP version', () => {
  it('has the expected initial version', () => {
    expect(EIP_VERSION).toBe('0.1.0');
  });
});
