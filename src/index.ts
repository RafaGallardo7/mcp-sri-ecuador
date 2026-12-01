#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { crearServidor } from "./server.js";

const ambiente = process.env.SRI_AMBIENTE === "produccion" ? "produccion" : "pruebas";

const server = crearServidor({ ambientePorDefecto: ambiente });
await server.connect(new StdioServerTransport());

// stdout es el canal MCP: los logs van a stderr.
console.error(`mcp-sri-ecuador listo (ambiente por defecto: ${ambiente})`);
