import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import forge from "node-forge";
import { C14nCanonicalization } from "xml-crypto";
import { escaparXml } from "./xml.js";

/**
 * Firma XAdES-BES "enveloped" tal como la exige el SRI para comprobantes offline:
 * C14N inclusivo, RSA-SHA1 y digests SHA1, con referencias a SignedProperties,
 * al certificado (KeyInfo) y al comprobante (#comprobante).
 */

const NS_DS = "http://www.w3.org/2000/09/xmldsig#";
const NS_ETSI = "http://uri.etsi.org/01903/v1.3.2#";
const ALG_C14N = "http://www.w3.org/TR/2001/REC-xml-c14n-20010315";
const ALG_RSA_SHA1 = "http://www.w3.org/2000/09/xmldsig#rsa-sha1";
const ALG_SHA1 = "http://www.w3.org/2000/09/xmldsig#sha1";
const ALG_ENVELOPED = "http://www.w3.org/2000/09/xmldsig#enveloped-signature";

// OIDs PKCS#12 (RFC 7292) para las bolsas de claves y certificados.
const OID_KEY_BAG = "1.2.840.113549.1.12.10.1.1";
const OID_SHROUDED_KEY_BAG = "1.2.840.113549.1.12.10.1.2";
const OID_CERT_BAG = "1.2.840.113549.1.12.10.1.3";

export interface Certificado {
  privateKey: forge.pki.rsa.PrivateKey;
  certificate: forge.pki.Certificate;
}

export interface InfoCertificado {
  titular: string;
  emisor: string;
  serial: string;
  validoDesde: string;
  validoHasta: string;
  vigente: boolean;
}

export interface OpcionesFirma {
  /** Fecha de firma (por defecto, ahora). */
  fechaFirma?: Date;
  /** Permite firmar con un certificado caducado (solo para pruebas). */
  permitirCaducado?: boolean;
}

/**
 * Lee un archivo .p12/.pfx. Usa node-forge porque los certificados del BCE y de varias
 * entidades ecuatorianas usan cifrados heredados (RC2/3DES) que OpenSSL 3 ya no abre por defecto.
 * Si el .p12 trae varios certificados, elige el que corresponde a la clave privada.
 */
export function cargarCertificado(p12: Buffer | string, clave: string): Certificado {
  const der = typeof p12 === "string" ? readFileSync(p12) : p12;
  let pkcs12: forge.pkcs12.Pkcs12Pfx;
  try {
    const asn1 = forge.asn1.fromDer(forge.util.createBuffer(der.toString("binary")));
    pkcs12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, clave);
  } catch (e) {
    throw new Error(`No se pudo abrir el certificado .p12 (¿clave incorrecta?): ${(e as Error).message}`);
  }

  const bolsas = (tipo: string): forge.pkcs12.Bag[] => pkcs12.getBags({ bagType: tipo })[tipo] ?? [];
  const llaves = [...bolsas(OID_SHROUDED_KEY_BAG), ...bolsas(OID_KEY_BAG)]
    .map((b) => b.key as forge.pki.rsa.PrivateKey | undefined)
    .filter((k): k is forge.pki.rsa.PrivateKey => Boolean(k));

  const certificados = bolsas(OID_CERT_BAG)
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c));

  for (const privateKey of llaves) {
    const certificate = certificados.find((c) => {
      const pub = c.publicKey as forge.pki.rsa.PublicKey;
      return pub.n?.equals(privateKey.n) && pub.e?.equals(privateKey.e);
    });
    if (certificate) return { privateKey, certificate };
  }
  throw new Error("El .p12 no contiene un par certificado/clave privada RSA");
}

export function describirCertificado(cert: forge.pki.Certificate, ahora = new Date()): InfoCertificado {
  const nombre = (attrs: forge.pki.CertificateField[]) =>
    attrs.find((a) => a.shortName === "CN")?.value ?? attrs.map((a) => `${a.shortName}=${a.value}`).join(", ");
  return {
    titular: String(nombre(cert.subject.attributes)),
    emisor: String(nombre(cert.issuer.attributes)),
    serial: BigInt(`0x${cert.serialNumber}`).toString(),
    validoDesde: cert.validity.notBefore.toISOString(),
    validoHasta: cert.validity.notAfter.toISOString(),
    vigente: ahora >= cert.validity.notBefore && ahora <= cert.validity.notAfter,
  };
}

function sha1Base64(texto: string): string {
  const md = forge.md.sha1.create();
  md.update(texto, "utf8");
  return forge.util.encode64(md.digest().bytes());
}

function bigIntegerABase64(n: forge.jsbn.BigInteger): string {
  let hex = n.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  return forge.util.encode64(forge.util.hexToBytes(hex));
}

/** Formato RFC 2253 (orden inverso), el que usan las implementaciones aceptadas por el SRI. */
function nombreEmisor(cert: forge.pki.Certificate): string {
  return [...cert.issuer.attributes]
    .reverse()
    .map((a) => `${a.shortName ?? a.type}=${a.value}`)
    .join(",");
}

/** Fecha ISO con el desfase local, p. ej. 2026-12-01T09:30:00-05:00. */
function fechaIsoLocal(fecha: Date): string {
  const pad = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, "0");
  const offset = -fecha.getTimezoneOffset();
  const signo = offset >= 0 ? "+" : "-";
  return (
    `${fecha.getFullYear()}-${pad(fecha.getMonth() + 1)}-${pad(fecha.getDate())}` +
    `T${pad(fecha.getHours())}:${pad(fecha.getMinutes())}:${pad(fecha.getSeconds())}` +
    `${signo}${pad(offset / 60)}:${pad(offset % 60)}`
  );
}

const c14n = new C14nCanonicalization();
const parser = () => new DOMParser();

function canonicalizar(xml: string): string {
  const doc = parser().parseFromString(xml, "text/xml");
  return c14n.process(doc.documentElement as unknown as Parameters<C14nCanonicalization["process"]>[0], {});
}

/** Canonicaliza un fragmento de la firma como lo verá el validador: con ds y etsi en contexto. */
function canonicalizarFragmento(xml: string): string {
  const conNs = xml.replace(/^<([\w:]+)/, `<$1 xmlns:ds="${NS_DS}" xmlns:etsi="${NS_ETSI}"`);
  return canonicalizar(conNs);
}

/** Firma un comprobante (XML con raíz id="comprobante") y devuelve el XML firmado. */
export function firmarComprobante(xml: string, certificado: Certificado, opciones: OpcionesFirma = {}): string {
  const { certificate, privateKey } = certificado;
  const fecha = opciones.fechaFirma ?? new Date();

  if (!opciones.permitirCaducado) {
    const info = describirCertificado(certificate, fecha);
    if (!info.vigente) {
      throw new Error(`El certificado no está vigente (válido del ${info.validoDesde} al ${info.validoHasta})`);
    }
  }

  const xmlSinDeclaracion = xml.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
  if (!/^<\w+[^>]*\sid="comprobante"/.test(xmlSinDeclaracion)) {
    throw new Error('El elemento raíz del comprobante debe tener id="comprobante"');
  }
  if (xmlSinDeclaracion.includes(":Signature")) throw new Error("El comprobante ya está firmado");

  const n = Math.floor(Math.random() * 900_000) + 100_000;
  const idFirma = `Signature${n}`;
  const idSignedProps = `${idFirma}-SignedProperties${n}`;
  const idCertificado = `Certificate${n}`;
  const idReferencia = `Reference-ID-${n}`;

  // 1. Digest del comprobante (transformación enveloped + C14N).
  const digestComprobante = sha1Base64(canonicalizar(xmlSinDeclaracion));

  // 2. KeyInfo con el certificado y la clave pública.
  const certDer = forge.asn1.toDer(forge.pki.certificateToAsn1(certificate)).getBytes();
  const certBase64 = forge.util.encode64(certDer);
  const pub = certificate.publicKey as forge.pki.rsa.PublicKey;
  const keyInfo =
    `<ds:KeyInfo Id="${idCertificado}">` +
    `<ds:X509Data><ds:X509Certificate>${certBase64}</ds:X509Certificate></ds:X509Data>` +
    `<ds:KeyValue><ds:RSAKeyValue><ds:Modulus>${bigIntegerABase64(pub.n)}</ds:Modulus>` +
    `<ds:Exponent>${bigIntegerABase64(pub.e)}</ds:Exponent></ds:RSAKeyValue></ds:KeyValue>` +
    `</ds:KeyInfo>`;

  // 3. Propiedades firmadas XAdES.
  const mdCert = forge.md.sha1.create();
  mdCert.update(certDer);
  const signedProperties =
    `<etsi:SignedProperties Id="${idSignedProps}">` +
    `<etsi:SignedSignatureProperties>` +
    `<etsi:SigningTime>${fechaIsoLocal(fecha)}</etsi:SigningTime>` +
    `<etsi:SigningCertificate><etsi:Cert><etsi:CertDigest>` +
    `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${forge.util.encode64(mdCert.digest().bytes())}</ds:DigestValue>` +
    `</etsi:CertDigest><etsi:IssuerSerial>` +
    `<ds:X509IssuerName>${escaparXml(nombreEmisor(certificate))}</ds:X509IssuerName>` +
    `<ds:X509SerialNumber>${BigInt(`0x${certificate.serialNumber}`).toString()}</ds:X509SerialNumber>` +
    `</etsi:IssuerSerial></etsi:Cert></etsi:SigningCertificate>` +
    `</etsi:SignedSignatureProperties>` +
    `<etsi:SignedDataObjectProperties>` +
    `<etsi:DataObjectFormat ObjectReference="#${idReferencia}">` +
    `<etsi:Description>contenido comprobante</etsi:Description>` +
    `<etsi:MimeType>text/xml</etsi:MimeType>` +
    `</etsi:DataObjectFormat></etsi:SignedDataObjectProperties>` +
    `</etsi:SignedProperties>`;

  // 4. SignedInfo con las tres referencias.
  const signedInfo =
    `<ds:SignedInfo Id="Signature-SignedInfo${n}">` +
    `<ds:CanonicalizationMethod Algorithm="${ALG_C14N}"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="${ALG_RSA_SHA1}"></ds:SignatureMethod>` +
    `<ds:Reference Id="SignedPropertiesID${n}" Type="http://uri.etsi.org/01903#SignedProperties" URI="#${idSignedProps}">` +
    `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${sha1Base64(canonicalizarFragmento(signedProperties))}</ds:DigestValue>` +
    `</ds:Reference>` +
    `<ds:Reference URI="#${idCertificado}">` +
    `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${sha1Base64(canonicalizarFragmento(keyInfo))}</ds:DigestValue>` +
    `</ds:Reference>` +
    `<ds:Reference Id="${idReferencia}" URI="#comprobante">` +
    `<ds:Transforms><ds:Transform Algorithm="${ALG_ENVELOPED}"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="${ALG_SHA1}"></ds:DigestMethod>` +
    `<ds:DigestValue>${digestComprobante}</ds:DigestValue>` +
    `</ds:Reference>` +
    `</ds:SignedInfo>`;

  // 5. Firma RSA-SHA1 del SignedInfo canonicalizado.
  const mdInfo = forge.md.sha1.create();
  mdInfo.update(canonicalizarFragmento(signedInfo), "utf8");
  const signatureValue = forge.util.encode64(privateKey.sign(mdInfo));

  const firma =
    `<ds:Signature xmlns:ds="${NS_DS}" xmlns:etsi="${NS_ETSI}" Id="${idFirma}">` +
    signedInfo +
    `<ds:SignatureValue Id="SignatureValue${n}">${signatureValue}</ds:SignatureValue>` +
    keyInfo +
    `<ds:Object Id="${idFirma}-Object${n}">` +
    `<etsi:QualifyingProperties Target="#${idFirma}">${signedProperties}</etsi:QualifyingProperties>` +
    `</ds:Object>` +
    `</ds:Signature>`;

  // La firma va como último hijo de la raíz, sin tocar ningún otro byte del comprobante.
  const cierre = xmlSinDeclaracion.lastIndexOf("</");
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    xmlSinDeclaracion.slice(0, cierre) +
    firma +
    xmlSinDeclaracion.slice(cierre)
  );
}

/**
 * Código numérico estable (8 dígitos) para la clave de acceso: el mismo comprobante
 * (emisor, tipo, ambiente, establecimiento, punto de emisión, secuencial y fecha) da siempre el mismo código.
 *
 * Así, si una emisión se corta después de que el SRI recibió el comprobante y se reintenta,
 * se genera la MISMA clave de acceso y el SRI responde "clave registrada" (error 43) en vez de
 * aceptar un segundo comprobante con el mismo número.
 *
 * Es un HMAC-SHA256 con una clave secreta derivada de la clave privada del certificado: nadie
 * que no tenga la firma puede predecir las claves de acceso (que dan acceso al comprobante en el SRI).
 */
export function codigoNumericoEstable(
  certificado: Certificado,
  datos: {
    tipoComprobante: string;
    ruc: string;
    ambiente: string;
    establecimiento: string;
    puntoEmision: string;
    secuencial: string | number;
    fechaEmision: Date | string;
  },
): string {
  const secreto = forge.md.sha256.create();
  secreto.update(`mcp-sri-ecuador/codigo-numerico/v1:${certificado.privateKey.d.toString(16)}`);
  const hmac = forge.hmac.create();
  hmac.start("sha256", secreto.digest().bytes());
  const fecha =
    datos.fechaEmision instanceof Date ? datos.fechaEmision.toISOString().slice(0, 10) : datos.fechaEmision.trim();
  hmac.update(
    forge.util.encodeUtf8([
      datos.tipoComprobante,
      datos.ruc.trim(),
      datos.ambiente,
      String(datos.establecimiento).trim().padStart(3, "0"),
      String(datos.puntoEmision).trim().padStart(3, "0"),
      String(datos.secuencial).trim().padStart(9, "0"),
      fecha,
    ].join("|")),
  );
  const hex = hmac.digest().toHex();
  return String(Number(BigInt(`0x${hex.slice(0, 15)}`) % 100_000_000n)).padStart(8, "0");
}
