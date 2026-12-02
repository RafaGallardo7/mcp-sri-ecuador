/**
 * Despliegue remoto en Cloudflare Workers (Streamable HTTP, sin estado).
 * Solo expone las herramientas públicas: aquí nunca se cargan ni se piden certificados de firma.
 *
 * Seguridad del servidor público:
 * - Límite de uso por IP (general y más estricto para las consultas que llegan al SRI).
 * - Límite de tamaño de la solicitud (además de los límites de cada campo en los esquemas).
 * - Cabeceras de seguridad en todas las respuestas.
 * - Privacidad: el Worker no registra cuerpos de solicitud ni respuestas (no hay console.log de datos).
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { Ambiente } from "./core/catalogos.js";
import { crearServidorPublico } from "./herramientas/publicas.js";
import {
  cabeceras,
  conCabeceras,
  contarLlamadasAlSri,
  contarMensajes,
  errorJsonRpc,
  excedeLimite,
  MAX_CUERPO_BYTES,
  MAX_MENSAJES_LOTE,
  normalizarRuta,
  paginaHtml,
  portada,
  type Env,
} from "./servidorPublico.js";

export type { Env } from "./servidorPublico.js";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { ruta, base } = normalizarRuta(url.pathname);

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cabeceras() });
    if (ruta === "/" && request.method === "GET") return portada(request, url.origin + base);
    if (ruta !== "/mcp") {
      return new Response("No encontrado", { status: 404, headers: cabeceras({ "Content-Type": "text/plain; charset=utf-8" }) });
    }

    // Un navegador que abre /mcp no habla MCP: se le muestra la página informativa.
    const accept = request.headers.get("Accept") ?? "";
    if (request.method === "GET" && !accept.includes("text/event-stream")) return paginaHtml(url.origin + base);

    const ip = request.headers.get("CF-Connecting-IP") ?? "desconocida";
    if (await excedeLimite(env.LIMITE_GENERAL, ip)) {
      return errorJsonRpc(429, "Demasiadas solicitudes. Intenta de nuevo en un minuto.", { "Retry-After": "60" });
    }

    let cuerpoTexto: string | undefined;
    if (request.method === "POST") {
      const declarado = Number(request.headers.get("Content-Length") ?? "0");
      if (declarado > MAX_CUERPO_BYTES) return errorJsonRpc(413, `La solicitud supera ${MAX_CUERPO_BYTES / 1024} KB.`);
      cuerpoTexto = await request.text();
      if (new TextEncoder().encode(cuerpoTexto).length > MAX_CUERPO_BYTES) {
        return errorJsonRpc(413, `La solicitud supera ${MAX_CUERPO_BYTES / 1024} KB.`);
      }
      let cuerpo: unknown;
      try {
        cuerpo = JSON.parse(cuerpoTexto);
      } catch {
        return errorJsonRpc(400, "JSON inválido.");
      }
      const mensajes = contarMensajes(cuerpo);
      if (mensajes > MAX_MENSAJES_LOTE) {
        return errorJsonRpc(400, `Un lote admite hasta ${MAX_MENSAJES_LOTE} mensajes.`);
      }
      // La primera unidad del límite general ya se consumió arriba; el resto del lote cuenta aparte.
      if (mensajes > 1 && (await excedeLimite(env.LIMITE_GENERAL, ip, mensajes - 1))) {
        return errorJsonRpc(429, "Demasiadas solicitudes. Intenta de nuevo en un minuto.", { "Retry-After": "60" });
      }
      const alSri = contarLlamadasAlSri(cuerpo);
      if (alSri > 0 && (await excedeLimite(env.LIMITE_SRI, ip, alSri))) {
        return errorJsonRpc(429, "Demasiadas consultas al SRI. Intenta de nuevo en un minuto.", { "Retry-After": "60" });
      }
    }

    // Sin estado: un servidor y un transporte por solicitud.
    const ambiente: Ambiente = env.SRI_AMBIENTE === "produccion" ? "produccion" : "pruebas";
    const server = crearServidorPublico({ ambientePorDefecto: ambiente });
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const reenviada =
      cuerpoTexto === undefined
        ? request
        : new Request(request.url, { method: request.method, headers: request.headers, body: cuerpoTexto });
    return conCabeceras(await transport.handleRequest(reenviada));
  },
};
