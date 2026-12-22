import { randomUUID } from "node:crypto";
import sharp from "sharp";

export async function prepareSiteImage(bytes: Buffer, alt: string) {
  if (!alt.trim() || alt.length > 200 || /[<>]/.test(alt)) throw new Error("Informe um texto alternativo sem HTML para a imagem.");
  if (bytes.length > 10 * 1024 * 1024) throw new Error("A imagem excede 10 MiB.");
  const source = sharp(bytes, { limitInputPixels: 40_000_000, animated: false, failOn: "warning" });
  const metadata = await source.metadata();
  if (!["jpeg", "png", "webp", "avif"].includes(metadata.format ?? "") || (metadata.pages ?? 1) > 1) throw new Error("Use uma foto ou logo estático JPEG, PNG, WebP ou AVIF.");
  const { data, info } = await source.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer({ resolveWithObject: true });
  return { image: { path: `assets/${randomUUID()}.webp`, width: info.width, height: info.height, alt: alt.trim() }, bytes: data };
}

