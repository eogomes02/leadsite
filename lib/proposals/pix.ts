import { z } from "zod";

export type PixKeyType = "cpf" | "cnpj" | "email" | "phone" | "random";
export function normalizePixKey(type: PixKeyType, value: string) {
  const trimmed = value.trim();
  return type === "email" || type === "random" ? trimmed.toLowerCase() : type === "cnpj" ? trimmed.toUpperCase() : trimmed;
}
export function validPixKey(type: PixKeyType, value: string): boolean {
  if (type === "email") return value === value.toLowerCase() && value.length <= 77 && /^[\x21-\x7e]+$/.test(value) && z.email().safeParse(value).success;
  if (type === "phone") return /^\+55[1-9]\d{9,10}$/.test(value);
  if (type === "random") return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
  const pattern = type === "cpf" ? /^\d{11}$/ : /^[A-Z0-9]{12}\d{2}$/;
  if (!pattern.test(value) || /^(\d)\1+$/.test(value)) return false;
  const digit = (base: string, weights: number[]) => { const sum = [...base].reduce((total, char, index) => total + (char.charCodeAt(0) - 48) * weights[index]!, 0); const remainder = sum % 11; return remainder < 2 ? 0 : 11 - remainder; };
  const firstWeights = type === "cpf" ? [10,9,8,7,6,5,4,3,2] : [5,4,3,2,9,8,7,6,5,4,3,2];
  const secondWeights = type === "cpf" ? [11,10,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2];
  return digit(value.slice(0, -2), firstWeights) === Number(value.at(-2)) && digit(value.slice(0, -1), secondWeights) === Number(value.at(-1));
}

export function crc16(value: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(value)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function ascii(value: string, length: number) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 $%*+\-./:]/g, "").trim().toUpperCase().slice(0, length);
}
export function tlv(id: string, value: string) {
  if (!/^\d{2}$/.test(id) || !/^[\x20-\x7e]*$/.test(value) || value.length > 99) throw new Error("Campo Pix inválido.");
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}
export function createPixPayload(input: { type: PixKeyType; key: string; receiver: string; city: string; amountCents: number }) {
  const key = normalizePixKey(input.type, input.key);
  if (!validPixKey(input.type, key)) throw new Error("Chave Pix inválida para o tipo selecionado.");
  const receiver = ascii(input.receiver, 25);
  const city = ascii(input.city, 15);
  if (!receiver || !city) throw new Error("Informe nome do recebedor e cidade do Pix.");
  z.number().int().min(0).max(10_000_000_000).parse(input.amountCents);
  const amount = `${Math.floor(input.amountCents / 100)}.${String(input.amountCents % 100).padStart(2, "0")}`;
  const payload = tlv("00", "01") + tlv("26", tlv("00", "br.gov.bcb.pix") + tlv("01", key))
    + tlv("52", "0000") + tlv("53", "986") + (input.amountCents ? tlv("54", amount) : "")
    + tlv("58", "BR") + tlv("59", receiver) + tlv("60", city) + tlv("62", tlv("05", "***")) + "6304";
  return payload + crc16(payload);
}

