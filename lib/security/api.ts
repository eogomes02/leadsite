import { ZodError, type ZodType } from "zod";

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
    this.name = "ApiError";
  }
}

export function errorResponse(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

export async function parseJsonBody<T>(request: Request, schema: ZodType<T>, maxBytes = 1_000_000): Promise<T> {
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (declaredLength > maxBytes) throw new ApiError(413, "body_too_large", "A solicitação excede o limite permitido.");
  if (!request.body) throw new ApiError(400, "invalid_body", "Envie os dados em formato JSON.");

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new ApiError(413, "body_too_large", "A solicitação excede o limite permitido.");
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  try {
    const json = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    return schema.parse(json);
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (error instanceof ZodError) throw new ApiError(400, "invalid_input", "Confira os campos enviados.");
    throw new ApiError(400, "invalid_body", "Envie os dados em formato JSON válido.");
  }
}

