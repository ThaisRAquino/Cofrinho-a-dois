import argon2 from 'argon2';

export const PASSWORD_MIN = 10;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

/** Hash fixo usado quando o e-mail não existe, para o tempo de resposta não revelar quem tem conta. */
let dummyHash: Promise<string> | null = null;
export function dummyVerify(plain: string): Promise<boolean> {
  dummyHash ??= hashPassword('senha-que-nao-existe-' + Math.random());
  return dummyHash.then((h) => verifyPassword(h, plain));
}
