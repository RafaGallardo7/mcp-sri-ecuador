import { generateKeyPairSync } from "node:crypto";
import forge from "node-forge";

export interface CertificadoPrueba {
  p12: Buffer;
  clave: string;
  certPem: string;
}

/** Genera un .p12 autofirmado (RSA 2048) para tests. Nunca uses esto para firmar comprobantes reales. */
export function generarP12Prueba(opciones: { clave?: string; vencido?: boolean } = {}): CertificadoPrueba {
  const clave = opciones.clave ?? "clave-de-prueba";
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const key = forge.pki.privateKeyFromPem(privateKey);
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = "0a1b2c3d4e";
  const ahora = new Date();
  if (opciones.vencido) {
    cert.validity.notBefore = new Date(ahora.getFullYear() - 3, 0, 1);
    cert.validity.notAfter = new Date(ahora.getFullYear() - 1, 0, 1);
  } else {
    cert.validity.notBefore = new Date(ahora.getTime() - 24 * 3600 * 1000);
    cert.validity.notAfter = new Date(ahora.getFullYear() + 2, 0, 1);
  }
  const attrs: forge.pki.CertificateField[] = [
    { shortName: "C", value: "EC" },
    { shortName: "O", value: "PRUEBAS & CIA", valueTagClass: forge.asn1.Type.UTF8 as unknown as forge.asn1.Class },
    { shortName: "CN", value: "EMPRESA DE PRUEBA S.A.", valueTagClass: forge.asn1.Type.UTF8 as unknown as forge.asn1.Class },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(key, forge.md.sha256.create());

  const asn1 = forge.pkcs12.toPkcs12Asn1(key, [cert], clave, { algorithm: "3des" });
  const p12 = Buffer.from(forge.asn1.toDer(asn1).getBytes(), "binary");
  return { p12, clave, certPem: forge.pki.certificateToPem(cert) };
}
