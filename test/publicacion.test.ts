import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERSION } from "../src/herramientas/comun.js";

const leer = (ruta: string) => JSON.parse(readFileSync(new URL(ruta, import.meta.url), "utf8"));
const pkg = leer("../package.json");
const servidor = leer("../server.json");

describe("metadatos de publicación", () => {
  it("la versión es la misma en package.json, server.json y el servidor MCP", () => {
    expect(servidor.version).toBe(pkg.version);
    expect(servidor.packages[0].version).toBe(pkg.version);
    expect(VERSION).toBe(pkg.version);
  });

  it("mcpName coincide con el nombre del registro y el paquete npm", () => {
    expect(pkg.mcpName).toBe(servidor.name);
    expect(servidor.name).toMatch(/^io\.github\.RafaGallardo7\/[a-zA-Z0-9._-]+$/);
    expect(servidor.packages[0].identifier).toBe(pkg.name);
  });

  it("la descripción del registro respeta el límite de 100 caracteres", () => {
    expect(servidor.description.length).toBeLessThanOrEqual(100);
  });

  it("el binario existe y se publica", () => {
    expect(pkg.bin["mcp-sri-ecuador"]).toBe("dist/index.js");
    expect(pkg.files).toContain("dist");
  });

  it("la clave del certificado está marcada como secreta", () => {
    const vars = servidor.packages[0].environmentVariables as { name: string; isSecret: boolean }[];
    expect(vars.find((v) => v.name === "SRI_P12_PASSWORD")?.isSecret).toBe(true);
  });
});
