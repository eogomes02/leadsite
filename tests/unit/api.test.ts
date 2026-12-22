import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError, errorResponse, parseJsonBody } from "../../lib/security/api";

function jsonRequest(value: string) {
  return new Request("http://127.0.0.1:3210/api/test", { method: "POST", body: value });
}

describe("JSON API input helpers", () => {
  it("parses a valid body and formats standard errors", async () => {
    const parsed = await parseJsonBody(jsonRequest("{\"name\":\"Loja\"}"), z.object({ name: z.string() }));
    expect(parsed).toEqual({ name: "Loja" });
    const response = errorResponse(409, "conflict", "Já existe.");
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: { code: "conflict", message: "Já existe." } });
  });

  it("rejects declared and streamed bodies that exceed the byte limit", async () => {
    const declared = new Request("http://127.0.0.1:3210/api/test", {
      method: "POST", headers: { "content-length": "10" }, body: "{}",
    });
    await expect(parseJsonBody(declared, z.unknown(), 5)).rejects.toMatchObject({ status: 413, code: "body_too_large" });
    await expect(parseJsonBody(jsonRequest("{\"a\":1}"), z.unknown(), 3)).rejects.toMatchObject({ status: 413, code: "body_too_large" });
  });

  it("distinguishes absent bodies, malformed JSON, and schema failures", async () => {
    await expect(parseJsonBody(new Request("http://127.0.0.1:3210/api/test"), z.unknown()))
      .rejects.toMatchObject({ status: 400, code: "invalid_body" });
    await expect(parseJsonBody(jsonRequest("{"), z.unknown()))
      .rejects.toMatchObject({ status: 400, code: "invalid_body" });
    await expect(parseJsonBody(jsonRequest("{}"), z.object({ required: z.string() })))
      .rejects.toMatchObject({ status: 400, code: "invalid_input" });
  });

  it("keeps explicit API errors intact", async () => {
    const error = new ApiError(422, "invalid_state", "Estado inválido.");
    expect(error).toMatchObject({ status: 422, code: "invalid_state" });
    const schema = z.string().transform(() => { throw error; });
    await expect(parseJsonBody(jsonRequest("\"value\""), schema)).rejects.toBe(error);
  });
});

