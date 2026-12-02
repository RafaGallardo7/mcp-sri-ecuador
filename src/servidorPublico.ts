/**
 * Utilidades del servidor público (Cloudflare Workers): límites, cabeceras y página informativa.
 * Viven fuera de worker.ts porque Workers trata cada export del módulo principal como un entrypoint.
 */
import { VERSION } from "./herramientas/comun.js";

/** Binding de rate limiting de Cloudflare Workers. */
export interface LimitadorTasa {
  limit(opciones: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  SRI_AMBIENTE?: string;
  /** Límite general por IP. */
  LIMITE_GENERAL?: LimitadorTasa;
  /** Límite para llamadas que consultan al SRI. */
  LIMITE_SRI?: LimitadorTasa;
}

/** Tamaño máximo del cuerpo de una solicitud MCP (una factura grande ocupa ~20 KB). */
export const MAX_CUERPO_BYTES = 64 * 1024;

/** Máximo de mensajes JSON-RPC en un lote. MCP ya no usa lotes; se admiten pocos por compatibilidad. */
export const MAX_MENSAJES_LOTE = 10;

/** Herramientas que generan tráfico hacia los servidores del SRI. */
const HERRAMIENTAS_SRI = new Set(["sri_consultar_autorizacion"]);

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, Retry-After",
  "Access-Control-Max-Age": "86400",
};

const SEGURIDAD: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};

export function cabeceras(extra: Record<string, string> = {}): Headers {
  return new Headers({ ...CORS, ...SEGURIDAD, ...extra });
}

export function conCabeceras(respuesta: Response): Response {
  const headers = new Headers(respuesta.headers);
  for (const [k, v] of Object.entries({ ...CORS, ...SEGURIDAD })) headers.set(k, v);
  return new Response(respuesta.body, { status: respuesta.status, statusText: respuesta.statusText, headers });
}

export function errorJsonRpc(status: number, mensaje: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: mensaje }, id: null }), {
    status,
    headers: cabeceras({ "Content-Type": "application/json; charset=utf-8", ...extra }),
  });
}

/**
 * El mismo Worker responde en dos lugares:
 * - https://mcp-sri-ecuador.<cuenta>.workers.dev/mcp
 * - https://mcp.oneprotech.com/sri/mcp  (ruta compartida con otros MCPs de OneProTech)
 * Se quita el prefijo /sri para que el resto del código no dependa del dominio.
 */
const PREFIJO = "/sri";

export function normalizarRuta(pathname: string): { ruta: string; base: string } {
  if (pathname === PREFIJO || pathname.startsWith(`${PREFIJO}/`)) {
    return { ruta: pathname.slice(PREFIJO.length) || "/", base: PREFIJO };
  }
  return { ruta: pathname, base: "" };
}

const HERRAMIENTAS = [
  ["sri_generar_clave_acceso", "Clave de acceso de 49 dígitos (módulo 11)"],
  ["sri_validar_clave_acceso", "Verifica y desglosa una clave de acceso"],
  ["sri_validar_identificacion", "Valida cédula o RUC"],
  ["sri_generar_factura_xml", "XML de factura 1.1.0 con IVA calculado"],
  ["sri_generar_nota_credito_xml", "XML de nota de crédito 1.1.0"],
  ["sri_generar_retencion_xml", "XML de comprobante de retención 2.0.0"],
  ["sri_generar_ride", "RIDE en PDF de factura, nota de crédito o retención"],
  ["sri_consultar_autorizacion", "Consulta la autorización de un comprobante en el SRI"],
] as const;

function info(origen: string) {
  return {
    nombre: "mcp-sri-ecuador",
    version: VERSION,
    descripcion: "Servidor MCP público para la facturación electrónica del SRI (Ecuador).",
    endpoint: `${origen}/mcp`,
    herramientas: HERRAMIENTAS.map(([nombre]) => nombre),
    nota: "La firma y emisión de comprobantes solo están disponibles en la instalación local, con tu propio certificado.",
    privacidad: "Este servidor no guarda ni registra los datos que envías (RUC, facturas, claves de acceso).",
    limites: "60 solicitudes por minuto por IP; 10 consultas al SRI por minuto por IP; 64 KB por solicitud.",
    codigo: "https://github.com/RafaGallardo7/mcp-sri-ecuador",
  };
}

function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function paginaHtml(origen: string): Response {
  const i = info(origen);
  const filas = HERRAMIENTAS.map(([n, d]) => `<li><code>${n}</code> — ${escaparHtml(d)}</li>`).join("");
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MCP SRI Ecuador · OneProTech</title><style>
body{font:16px/1.6 system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;color:#1f2937;background:#fff}
h1{font-size:1.6rem;margin-bottom:.2rem}code,pre{background:#f3f4f6;border-radius:6px}code{padding:2px 6px}
pre{padding:12px;overflow:auto}.muted{color:#6b7280}.box{border:1px solid #e5e7eb;border-radius:10px;padding:16px;margin:18px 0}
a{color:#2563eb}</style></head><body>
<h1>🇪🇨 MCP SRI Ecuador</h1><p class="muted">Servidor MCP público · v${escaparHtml(i.version)} · por OneProTech</p>
<div class="box"><strong>Endpoint MCP</strong><pre>${escaparHtml(i.endpoint)}</pre>
<p>Esta URL es para clientes MCP, no para abrirla en el navegador. En Claude: <em>Settings → Connectors → Add custom connector</em> y pégala (sin inicio de sesión).</p></div>
<h2>Herramientas</h2><ul>${filas}</ul>
<p class="muted">${escaparHtml(i.nota)} ${escaparHtml(i.privacidad)} Límites: ${escaparHtml(i.limites)}</p>
<p><a href="${escaparHtml(i.codigo)}">Código fuente en GitHub</a></p></body></html>`;
  return new Response(html, { headers: cabeceras({ "Content-Type": "text/html; charset=utf-8" }) });
}

export function portada(request: Request, origen: string): Response {
  if ((request.headers.get("Accept") ?? "").includes("text/html")) return paginaHtml(origen);
  return new Response(JSON.stringify(info(origen), null, 2), {
    headers: cabeceras({ "Content-Type": "application/json; charset=utf-8" }),
  });
}

const esLlamadaAlSri = (m: unknown): boolean => {
  if (!m || typeof m !== "object") return false;
  const { method, params } = m as { method?: unknown; params?: { name?: unknown } };
  return method === "tools/call" && typeof params?.name === "string" && HERRAMIENTAS_SRI.has(params.name);
};

/** Cantidad de mensajes del cuerpo JSON-RPC (1 si no es un lote). */
export function contarMensajes(cuerpo: unknown): number {
  return Array.isArray(cuerpo) ? cuerpo.length : 1;
}

/** Cuántas llamadas del cuerpo JSON-RPC (objeto o lote) consultan al SRI. */
export function contarLlamadasAlSri(cuerpo: unknown): number {
  return (Array.isArray(cuerpo) ? cuerpo : [cuerpo]).filter(esLlamadaAlSri).length;
}

/** Indica si el cuerpo JSON-RPC (objeto o lote) llama a alguna herramienta que consulta al SRI. */
export function llamaAlSri(cuerpo: unknown): boolean {
  return contarLlamadasAlSri(cuerpo) > 0;
}

/**
 * Consume `veces` unidades del límite (una por mensaje): así un lote no puede esquivar el límite por IP.
 * Devuelve true si alguna excede el límite.
 */
export async function excedeLimite(limitador: LimitadorTasa | undefined, clave: string, veces = 1): Promise<boolean> {
  if (!limitador) return false;
  for (let i = 0; i < veces; i++) {
    const { success } = await limitador.limit({ key: clave });
    if (!success) return true;
  }
  return false;
}

