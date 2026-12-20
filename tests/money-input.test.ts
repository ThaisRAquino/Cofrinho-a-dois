import { describe, expect, it } from 'vitest';
import { centsToField, maskMoney, parseMoney } from '../web/src/money';

describe('campo de valor (como nos apps de banco)', () => {
  it('cada número digitado entra pela direita e o campo já mostra pontos e vírgula', () => {
    let text = '';
    for (const d of '445000') {
      const c = maskMoney(text, text + d);
      text = centsToField(c);
    }
    expect(text).toBe('4.450,00');
  });
  it('apagar tira o último número', () => {
    expect(maskMoney('4.450,00', '4.450,0')).toBe(44500);
    expect(maskMoney('0,05', '0,0')).toBe(null);
    expect(maskMoney('0,05', '')).toBe(null);
  });
  it('colar um valor vale como reais', () => {
    expect(maskMoney('', '120')).toBe(12000);
    expect(maskMoney('', '350,90')).toBe(35090);
    expect(maskMoney('', 'R$ 1.234,56')).toBe(123456);
    expect(maskMoney('', '1500.50')).toBe(150050);
    expect(maskMoney('1.500,00', '4000')).toBe(400000);
    expect(maskMoney('', '5')).toBe(5);
  });
  it('lê valores com vírgula', () => {
    expect(parseMoney('1.234,56')).toBe(123456);
  });
});
