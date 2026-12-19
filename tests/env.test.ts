import { describe, expect, it } from 'vitest';
import { resolveAppUrl } from '../server/env';

describe('endereço do app', () => {
  it('usa APP_URL quando é válido', () => {
    expect(resolveAppUrl({ APP_URL: 'https://meu.app/' })).toBe('https://meu.app');
  });
  it('se APP_URL vier vazio ou quebrado, usa o domínio do Railway', () => {
    expect(resolveAppUrl({ APP_URL: 'https://', RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' })).toBe('https://x.up.railway.app');
    expect(resolveAppUrl({ RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' })).toBe('https://x.up.railway.app');
  });
  it('sem nada, usa o endereço local', () => {
    expect(resolveAppUrl({})).toBe('http://localhost:5173');
  });
});
