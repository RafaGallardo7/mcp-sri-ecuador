/**
 * Despliegue remoto en Cloudflare Workers (Streamable HTTP, sin estado).
 * Solo expone las herramientas públicas: aquí nunca se cargan ni se piden certificados de firma.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Ambiente } from "./core/catalogos.js";
import { VERSION } from "./herramientas/comun.js";
import { crearServidorPublico } from "./herramientas/publicas.js";

export interface Env {
  SRI_AMBIENTE?: string;
}

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

function conCors(respuesta: Response): Response {
  const headers = new Headers(respuesta.headers);
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v);
  return new Response(respuesta.body, { status: respuesta.status, statusText: respuesta.statusText, headers });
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

function portada(origen: string): Response {
  const info = {
    nombre: "mcp-sri-ecuador",
    version: VERSION,
    descripcion: "Servidor MCP público para la facturación electrónica del SRI (Ecuador).",
    endpoint: `${origen}/mcp`,
    herramientas: [
      "sri_generar_clave_acceso",
      "sri_validar_clave_acceso",
      "sri_validar_identificacion",
      "sri_generar_factura_xml",
      "sri_consultar_autorizacion",
    ],
    nota: "La firma y emisión de comprobantes solo están disponibles en la instalación local, con tu propio certificado.",
    codigo: "https://github.com/RafaGallardo7/mcp-sri-ecuador",
  };
  return new Response(JSON.stringify(info, null, 2), {
    headers: { "Content-Type": "application/json; charset=utf-8", ...CORS },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { ruta, base } = normalizarRuta(url.pathname);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    if (ruta === "/" && request.method === "GET") return portada(url.origin + base);
    if (ruta !== "/mcp") return new Response("No encontrado", { status: 404, headers: CORS });

    // Sin estado: un servidor y un transporte por solicitud.
    const ambiente: Ambiente = env.SRI_AMBIENTE === "produccion" ? "produccion" : "pruebas";
    const server = crearServidorPublico({ ambientePorDefecto: ambiente });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return conCors(await transport.handleRequest(request));
  },
};
