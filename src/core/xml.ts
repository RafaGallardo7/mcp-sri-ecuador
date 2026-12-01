/** Mini constructor de XML sin dependencias, suficiente para los comprobantes del SRI. */

export type NodoXml = {
  nombre: string;
  atributos?: Record<string, string>;
  hijos?: Array<NodoXml | undefined>;
  texto?: string | number;
};

export function escaparXml(valor: string): string {
  return valor
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Crea un nodo hoja; devuelve undefined si el valor está vacío (campo opcional omitido). */
export function hoja(nombre: string, valor: string | number | undefined | null): NodoXml | undefined {
  if (valor === undefined || valor === null || valor === "") return undefined;
  return { nombre, texto: valor };
}

export function nodo(
  nombre: string,
  hijos: Array<NodoXml | undefined>,
  atributos?: Record<string, string>,
): NodoXml {
  return atributos ? { nombre, hijos, atributos } : { nombre, hijos };
}

function serializarNodo(n: NodoXml, nivel: number): string {
  const sangria = "  ".repeat(nivel);
  const attrs = Object.entries(n.atributos ?? {})
    .map(([k, v]) => ` ${k}="${escaparXml(v)}"`)
    .join("");
  const hijos = (n.hijos ?? []).filter((h): h is NodoXml => h !== undefined);
  if (hijos.length > 0) {
    const interior = hijos.map((h) => serializarNodo(h, nivel + 1)).join("\n");
    return `${sangria}<${n.nombre}${attrs}>\n${interior}\n${sangria}</${n.nombre}>`;
  }
  const texto = n.texto === undefined ? "" : escaparXml(String(n.texto));
  return `${sangria}<${n.nombre}${attrs}>${texto}</${n.nombre}>`;
}

export function serializarXml(raiz: NodoXml): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serializarNodo(raiz, 0)}\n`;
}
