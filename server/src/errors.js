/**
 * Domain error with an HTTP status. Thrown by the store, translated to a JSON
 * response by the REST layer and to `{ ok:false, error }` by the socket layer.
 */
export class AppError extends Error {
  constructor(status, message, code = 'error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (msg) => new AppError(400, msg, 'bad_request');
export const unauthorized = (msg = 'Требуется вход') => new AppError(401, msg, 'unauthorized');
export const forbidden = (msg = 'Нет доступа') => new AppError(403, msg, 'forbidden');
export const notFound = (msg = 'Не найдено') => new AppError(404, msg, 'not_found');
export const tooMany = (msg = 'Слишком много запросов, попробуйте позже') => new AppError(429, msg, 'rate_limited');
