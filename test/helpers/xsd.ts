import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = new URL("../../scripts/validar_xsd.py", import.meta.url).pathname;

/** true si hay Python con lxml para validar contra los XSD oficiales (en CI siempre lo hay). */
export const hayValidadorXsd = (() => {
  for (const py of ["python3", "python"]) {
    const r = spawnSync(py, ["-c", "import lxml"], { encoding: "utf8" });
    if (r.status === 0) return py;
  }
  return undefined;
})();

/** Valida un XML contra el XSD oficial de su tipo. Devuelve los errores (vacío si es válido). */
export function validarContraXsd(xml: string): string[] {
  if (!hayValidadorXsd) throw new Error("No hay python con lxml");
  const dir = mkdtempSync(join(tmpdir(), "xsd-"));
  try {
    const archivo = join(dir, "comprobante.xml");
    writeFileSync(archivo, xml);
    const r = spawnSync(hayValidadorXsd, [SCRIPT, archivo], { encoding: "utf8" });
    if (r.status === 0) return [];
    return (r.stdout + r.stderr).split("\n").filter((l) => l.trim().length > 0 && !l.startsWith("✗"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
