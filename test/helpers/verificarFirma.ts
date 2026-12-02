import { DOMParser } from "@xmldom/xmldom";
import { SignedXml } from "xml-crypto";

const NS_DS = "http://www.w3.org/2000/09/xmldsig#";

/** Verificación independiente con xml-crypto: digests de las referencias y SignatureValue. */
export function verificarFirma(xmlFirmado: string, certPem: string): { valida: boolean; errores: string[] } {
  const doc = new DOMParser().parseFromString(xmlFirmado, "text/xml");
  const nodo = doc.getElementsByTagNameNS(NS_DS, "Signature")[0];
  const sig = new SignedXml({ publicCert: certPem, getCertFromKeyInfo: () => null });
  sig.loadSignature(nodo as unknown as Parameters<SignedXml["loadSignature"]>[0]);
  try {
    return { valida: sig.checkSignature(xmlFirmado), errores: [] };
  } catch (e) {
    return { valida: false, errores: [(e as Error).message] };
  }
}
