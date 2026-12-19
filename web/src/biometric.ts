import { startRegistration } from '@simplewebauthn/browser';
import { post } from './api';

const KEY = 'cofrinho-digital';

/** O aparelho tem leitor de digital/rosto que o navegador pode usar? */
export async function biometricAvailable(): Promise<boolean> {
  const P = (window as any).PublicKeyCredential;
  if (!P?.isUserVerifyingPlatformAuthenticatorAvailable) return false;
  try {
    return await P.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Este aparelho já tem a digital ativada para esta pessoa? (guardado só neste aparelho) */
export function biometricOnThisDevice(userId: string) {
  try {
    return localStorage.getItem(KEY) === userId;
  } catch {
    return false;
  }
}

export function forgetBiometricOnThisDevice() {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ok */
  }
}

function deviceName(ua: string) {
  if (/iphone/i.test(ua)) return 'iPhone';
  if (/ipad/i.test(ua)) return 'iPad';
  if (/android/i.test(ua)) return /mobile/i.test(ua) ? 'Celular Android' : 'Tablet Android';
  if (/mac os/i.test(ua)) return 'Mac';
  if (/windows/i.test(ua)) return 'Computador Windows';
  return 'Aparelho';
}

/** Cadastra a digital deste aparelho (o celular abre o leitor sozinho). */
export async function registerBiometric(userId: string) {
  const options = await post('/api/auth/biometric/register/options');
  const response = await startRegistration({ optionsJSON: options });
  await post('/api/auth/biometric/register/verify', { response, deviceName: deviceName(navigator.userAgent) });
  try {
    localStorage.setItem(KEY, userId);
  } catch {
    /* ok */
  }
}
