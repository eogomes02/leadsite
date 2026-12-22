import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const algorithm = "aes-256-gcm";
const ivLength = 12;

export function encryptSecret(plaintext: string, key: Uint8Array): string {
  assertKey(key);
  const iv = randomBytes(ivLength);
  const cipher = createCipheriv(algorithm, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function decryptSecret(envelope: string, key: Uint8Array): string {
  assertKey(key);
  const [version, ivText, tagText, ciphertextText, extra] = envelope.split(".");
  if (version !== "v1" || !ivText || !tagText || ciphertextText === undefined || extra !== undefined) {
    throw new Error("Formato de segredo inválido.");
  }
  const iv = Buffer.from(ivText, "base64url");
  const tag = Buffer.from(tagText, "base64url");
  if (iv.length !== ivLength || tag.length !== 16) throw new Error("Formato de segredo inválido.");
  const decipher = createDecipheriv(algorithm, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(ciphertextText, "base64url")), decipher.final()]).toString("utf8");
}

function assertKey(key: Uint8Array) {
  if (key.byteLength !== 32) throw new Error("A chave de cifra deve ter 32 bytes.");
}

