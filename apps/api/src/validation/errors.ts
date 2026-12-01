import type { Response } from "express";

export function sendApiError(
  res: Response,
  status: number,
  code: string,
  error: string,
  details?: unknown,
) {
  return res.status(status).json({
    code,
    error,
    ...(details !== undefined ? { details } : {}),
  });
}
