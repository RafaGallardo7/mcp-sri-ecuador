#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { guardarPdf } from "./core/archivos.js";
import { cargarCertificado } from "./core/firma.js";
import { crearServidor } from "./server.js";

const ambiente = process.env.SRI_AMBIENTE === "produccion" ? "produccion" : "pruebas";
const rutaP12 = process.env.SRI_P12_PATH;
const claveP12 = process.env.SRI_P12_PASSWORD ?? "";

const server = crearServidor({
  ambientePorDefecto: ambiente,
  guardarArchivo: guardarPdf,
  // El certificado se lee al primer uso: la clave nunca pasa por el modelo.
  ...(rutaP12 ? { obtenerCertificado: () => cargarCertificado(rutaP12, claveP12) } : {}),
});
await server.connect(new StdioServerTransport());

// stdout es el canal MCP: los logs van a stderr.
console.error(
  `mcp-sri-ecuador listo (ambiente: ${ambiente}; certificado: ${rutaP12 ? "configurado" : "no configurado"})`,
);
