/** Erro com mensagem amigável para mostrar na tela. */
export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (msg = 'Não encontrado.') => new AppError(404, 'not_found', msg);
export const forbidden = (msg = 'Você não tem acesso a isso.') => new AppError(403, 'forbidden', msg);
export const badRequest = (msg: string, details?: unknown) => new AppError(400, 'bad_request', msg, details);
export const conflict = (code: string, msg: string, details?: unknown) => new AppError(409, code, msg, details);
export const unauthorized = (msg = 'Sua sessão expirou. Entre de novo.') => new AppError(401, 'unauthorized', msg);
