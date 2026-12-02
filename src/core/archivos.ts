import { mkdir, writeFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

/**
 * Guarda un PDF generado por el servidor en el equipo del usuario.
 * Solo acepta rutas que terminen en .pdf, para que una herramienta no pueda
 * sobrescribir otros tipos de archivo (configuraciones, scripts, etc.).
 */
export async function guardarPdf(ruta: string, datos: Uint8Array): Promise<string> {
  const absoluta = resolve(ruta);
  if (extname(absoluta).toLowerCase() !== ".pdf") throw new Error("rutaSalida debe terminar en .pdf");
  await mkdir(dirname(absoluta), { recursive: true });
  await writeFile(absoluta, datos);
  return absoluta;
}
