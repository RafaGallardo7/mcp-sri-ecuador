import { describe, expect, it } from "vitest";
import worker from "../src/worker.js";

const env = { SRI_AMBIENTE: "pruebas" };

function rpc(method: string, params: unknown = {}, id = 1) {
  return new Request("https://mcp.example.com/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "Mcp-Protocol-Version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

describe("worker (Streamable HTTP)", () => {
  it("portada con información del servidor", async () => {
    const r = await worker.fetch(new Request("https://mcp.example.com/"), env);
    const info = await r.json();
    expect(r.status).toBe(200);
    expect(info).toMatchObject({ nombre: "mcp-sri-ecuador", endpoint: "https://mcp.example.com/mcp" });
  });

  it("solo expone herramientas públicas (nada de firma ni emisión)", async () => {
    const r = await worker.fetch(rpc("tools/list"), env);
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("*");
    const { result } = (await r.json()) as { result: { tools: Array<{ name: string }> } };
    expect(result.tools.map((t) => t.name).sort()).toEqual([
      "sri_consultar_autorizacion",
      "sri_generar_clave_acceso",
      "sri_generar_factura_xml",
      "sri_generar_nota_credito_xml",
      "sri_generar_retencion_xml",
      "sri_generar_ride",
      "sri_validar_clave_acceso",
      "sri_validar_identificacion",
    ]);
  });

  it("ejecuta una herramienta", async () => {
    const r = await worker.fetch(
      rpc("tools/call", { name: "sri_validar_identificacion", arguments: { identificacion: "1792146739001" } }),
      env,
    );
    const { result } = (await r.json()) as { result: { content: Array<{ text: string }> } };
    expect(JSON.parse(result.content[0]!.text)).toMatchObject({ valido: true, tipoContribuyente: "sociedad_privada" });
  });

  it("también responde bajo el prefijo /sri (mcp.oneprotech.com/sri)", async () => {
    const home = await worker.fetch(new Request("https://mcp.oneprotech.com/sri"), env);
    expect(await home.json()).toMatchObject({ endpoint: "https://mcp.oneprotech.com/sri/mcp" });

    const req = rpc("tools/list");
    const r = await worker.fetch(new Request("https://mcp.oneprotech.com/sri/mcp", req), env);
    const { result } = (await r.json()) as { result: { tools: unknown[] } };
    expect(result.tools).toHaveLength(8);

    const otro = await worker.fetch(new Request("https://mcp.oneprotech.com/sri/otra"), env);
    expect(otro.status).toBe(404);
  });

  it("responde CORS en preflight y 404 en otras rutas", async () => {
    const pre = await worker.fetch(new Request("https://mcp.example.com/mcp", { method: "OPTIONS" }), env);
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-headers")).toMatch(/Mcp-Session-Id/);
    const otro = await worker.fetch(new Request("https://mcp.example.com/otra"), env);
    expect(otro.status).toBe(404);
  });
});

describe("módulo principal del Worker", () => {
  it("solo exporta `default` (Cloudflare trata cada export como un entrypoint)", async () => {
    const modulo = await import("../src/worker.js");
    expect(Object.keys(modulo)).toEqual(["default"]);
  });
});
