import { describe, expect, it, vi } from "vitest";
import { llamaAlSri, MAX_CUERPO_BYTES, type Env, type LimitadorTasa } from "../src/servidorPublico.js";
import worker from "../src/worker.js";

const URL_MCP = "https://mcp.oneprotech.com/sri/mcp";

function rpc(method: string, params: unknown = {}, ip = "1.2.3.4", id = 1) {
  return new Request(URL_MCP, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "Mcp-Protocol-Version": "2025-06-18",
      "CF-Connecting-IP": ip,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
}

/** Limitador en memoria con la misma semántica que el binding de Cloudflare. */
function limitador(max: number): LimitadorTasa & { limit: ReturnType<typeof vi.fn> } {
  const cuentas = new Map<string, number>();
  return {
    limit: vi.fn(async ({ key }: { key: string }) => {
      const n = (cuentas.get(key) ?? 0) + 1;
      cuentas.set(key, n);
      return { success: n <= max };
    }),
  };
}

const consultaSri = { name: "sri_consultar_autorizacion", arguments: { claveAcceso: "1".repeat(49) } };

describe("límite de uso por IP", () => {
  it("responde 429 con Retry-After al superar el límite general", async () => {
    const env: Env = { LIMITE_GENERAL: limitador(2) };
    expect((await worker.fetch(rpc("tools/list"), env)).status).toBe(200);
    expect((await worker.fetch(rpc("tools/list"), env)).status).toBe(200);
    const r = await worker.fetch(rpc("tools/list"), env);
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(await r.json()).toMatchObject({ error: { message: expect.stringMatching(/Demasiadas solicitudes/) } });
  });

  it("cuenta por IP: otra IP no se ve afectada", async () => {
    const env: Env = { LIMITE_GENERAL: limitador(1) };
    await worker.fetch(rpc("tools/list", {}, "1.1.1.1"), env);
    expect((await worker.fetch(rpc("tools/list", {}, "1.1.1.1"), env)).status).toBe(429);
    expect((await worker.fetch(rpc("tools/list", {}, "2.2.2.2"), env)).status).toBe(200);
  });

  it("aplica el límite del SRI solo a las herramientas que consultan al SRI", async () => {
    const LIMITE_SRI = limitador(0);
    const env: Env = { LIMITE_SRI };
    const local = await worker.fetch(
      rpc("tools/call", { name: "sri_validar_identificacion", arguments: { identificacion: "1792146739001" } }),
      env,
    );
    expect(local.status).toBe(200);
    expect(LIMITE_SRI.limit).not.toHaveBeenCalled();

    const r = await worker.fetch(rpc("tools/call", consultaSri), env);
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ error: { message: expect.stringMatching(/consultas al SRI/) } });
  });

  it("detecta llamadas al SRI dentro de lotes JSON-RPC", () => {
    expect(llamaAlSri({ method: "tools/call", params: consultaSri })).toBe(true);
    expect(llamaAlSri([{ method: "tools/list" }, { method: "tools/call", params: consultaSri }])).toBe(true);
    expect(llamaAlSri({ method: "tools/call", params: { name: "sri_generar_factura_xml" } })).toBe(false);
    expect(llamaAlSri(null)).toBe(false);
  });
});

describe("límites de tamaño y formato", () => {
  it("rechaza con 413 un cuerpo mayor al máximo (aunque no declare Content-Length)", async () => {
    const enorme = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "a".repeat(MAX_CUERPO_BYTES) } });
    const r = await worker.fetch(
      new Request(URL_MCP, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: enorme }),
      {},
    );
    expect(r.status).toBe(413);
  });

  it("rechaza con 413 por Content-Length declarado sin leer el cuerpo", async () => {
    const req = rpc("tools/list");
    const headers = new Headers(req.headers);
    headers.set("Content-Length", String(MAX_CUERPO_BYTES + 1));
    const r = await worker.fetch(new Request(URL_MCP, { method: "POST", headers, body: "{}" }), {});
    expect(r.status).toBe(413);
  });

  it("rechaza JSON inválido con 400", async () => {
    const r = await worker.fetch(
      new Request(URL_MCP, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: "{no es json" }),
      {},
    );
    expect(r.status).toBe(400);
  });

  it("los esquemas rechazan campos demasiado largos o listas excesivas", async () => {
    const base = {
      fechaEmision: "2026-12-01",
      secuencial: 1,
      emisor: { ruc: "1792146739001", razonSocial: "X", dirMatriz: "Cuenca" },
      comprador: { tipoIdentificacion: "consumidorFinal", identificacion: "9999999999999", razonSocial: "CF" },
    };
    const item = { codigoPrincipal: "A", descripcion: "P", cantidad: 1, precioUnitario: 1 };
    const casos = [
      { ...base, items: [{ ...item, descripcion: "x".repeat(301) }] },
      { ...base, items: [{ ...item, codigoPrincipal: "x".repeat(26) }] },
      { ...base, items: Array.from({ length: 501 }, () => item) },
      { ...base, items: [item], infoAdicional: Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`c${i}`, "v"])) },
    ];
    for (const args of casos) {
      const r = await worker.fetch(rpc("tools/call", { name: "sri_generar_factura_xml", arguments: args }), {});
      const { result, error } = (await r.json()) as { result?: { isError?: boolean }; error?: unknown };
      expect(result?.isError === true || error !== undefined).toBe(true);
    }
  });

  it("la clave de acceso a consultar debe tener exactamente 49 dígitos", async () => {
    const r = await worker.fetch(
      rpc("tools/call", { name: "sri_consultar_autorizacion", arguments: { claveAcceso: "123" } }),
      {},
    );
    const { result } = (await r.json()) as { result: { isError?: boolean } };
    expect(result.isError).toBe(true);
  });
});

describe("cabeceras y página para navegadores", () => {
  it("incluye cabeceras de seguridad en respuestas MCP", async () => {
    const r = await worker.fetch(rpc("tools/list"), {});
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("strict-transport-security")).toMatch(/max-age=/);
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
  });

  it("al abrir /mcp en un navegador muestra una página HTML en vez de un error", async () => {
    const r = await worker.fetch(new Request(URL_MCP, { headers: { Accept: "text/html,application/xhtml+xml" } }), {});
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/text\/html/);
    const html = await r.text();
    expect(html).toContain("https://mcp.oneprotech.com/sri/mcp");
    expect(html).toContain("sri_consultar_autorizacion");
  });

  it("la portada responde HTML a navegadores y JSON a clientes", async () => {
    const html = await worker.fetch(new Request("https://mcp.oneprotech.com/sri", { headers: { Accept: "text/html" } }), {});
    expect(html.headers.get("content-type")).toMatch(/text\/html/);
    const json = await worker.fetch(new Request("https://mcp.oneprotech.com/sri"), {});
    expect(await json.json()).toMatchObject({ privacidad: expect.stringMatching(/no guarda/) });
  });
});

describe("privacidad", () => {
  it("el Worker no escribe en consola los datos de la solicitud", async () => {
    const espias = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    await worker.fetch(
      rpc("tools/call", { name: "sri_validar_identificacion", arguments: { identificacion: "1710034065" } }),
      {},
    );
    const escrito = espias.flatMap((e) => e.mock.calls.flat().map(String)).join(" ");
    expect(escrito).not.toContain("1710034065");
    espias.forEach((e) => e.mockRestore());
  });
});
