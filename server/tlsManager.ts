import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';

export interface ParsedCertSummary {
  subject: string;
  commonName: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  fingerprint256: string;
  serialNumber: string;
  isCa: boolean;
  sans: string[];
}

export interface PublicTlsInfo {
  available: boolean;
  source: 'generated' | 'imported' | 'env' | 'none';
  caCert: ParsedCertSummary | null;
  serverCert: ParsedCertSummary | null;
  httpsListening: boolean;
  httpsPort: number | null;
  downloadPaths: {
    crt: string;
    cer: string;
    mobileconfig: string;
    androidXml: string;
  };
}

export interface TrustedUpstreamEntry {
  id: string;
  label: string;
  pem: string;
  addedAt: string;
  summary: ParsedCertSummary;
}

export interface AdminTlsStatus extends PublicTlsInfo {
  detectedLocalAddresses: string[];
  hasServerKeyPair: boolean;
  serverCertSource: 'generated' | 'env' | 'none';
  hasImportedCa: boolean;
  trustedUpstreamCas: Array<{
    id: string;
    label: string;
    addedAt: string;
    summary: ParsedCertSummary;
  }>;
  envHttpsPort: number | null;
}

// =============================================================================
// Minimal, RFC 5280-compliant ASN.1 DER encoder for X.509 v3 Root CA & Server
// TLS Certificates (pure Node.js crypto, zero external binaries or npm deps)
// =============================================================================

function encodeDerLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len]);
  const bytes: number[] = [];
  let n = len;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), encodeDerLength(content.length), content]);
}

function derSequence(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items));
}

function derInteger(buf: Buffer): Buffer {
  // Ensure positive two's complement representation
  let trimmed = buf;
  while (trimmed.length > 1 && trimmed[0] === 0x00 && (trimmed[1] & 0x80) === 0) {
    trimmed = trimmed.subarray(1);
  }
  if (trimmed.length === 0) {
    trimmed = Buffer.from([0x00]);
  } else if (trimmed[0] & 0x80) {
    trimmed = Buffer.concat([Buffer.from([0x00]), trimmed]);
  }
  return derTag(0x02, trimmed);
}

function derSmallInt(value: number): Buffer {
  if (value === 0) return derTag(0x02, Buffer.from([0x00]));
  const bytes: number[] = [];
  let n = value;
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n >>= 8;
  }
  return derInteger(Buffer.from(bytes));
}

function derBitString(buf: Buffer, unusedBits = 0): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), buf]));
}

function derOctetString(buf: Buffer): Buffer {
  return derTag(0x04, buf);
}

function derNull(): Buffer {
  return Buffer.from([0x05, 0x00]);
}

function derBoolean(val: boolean): Buffer {
  return Buffer.from([0x01, 0x01, val ? 0xff : 0x00]);
}

function derOid(oidStr: string): Buffer {
  const parts = oidStr.split('.').map(Number);
  const out: number[] = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i++) {
    let val = parts[i];
    if (val === 0) {
      out.push(0);
      continue;
    }
    const stack: number[] = [];
    while (val > 0) {
      stack.unshift(val & 0x7f);
      val >>= 7;
    }
    for (let j = 0; j < stack.length - 1; j++) {
      stack[j] |= 0x80;
    }
    out.push(...stack);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtf8String(str: string): Buffer {
  return derTag(0x0c, Buffer.from(str, 'utf8'));
}

function derTime(date: Date): Buffer {
  const year = date.getUTCFullYear();
  const pad = (n: number) => String(n).padStart(2, '0');
  const mm = pad(date.getUTCMonth() + 1);
  const dd = pad(date.getUTCDate());
  const hh = pad(date.getUTCHours());
  const mi = pad(date.getUTCMinutes());
  const ss = pad(date.getUTCSeconds());

  if (year >= 1950 && year <= 2049) {
    const yy = pad(year % 100);
    return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
  }
  return derTag(0x18, Buffer.from(`${year}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function derExplicit(tagNum: number, content: Buffer): Buffer {
  return derTag(0xa0 | tagNum, content);
}

function derName(entries: Array<{oid: string; value: string}>): Buffer {
  return derSequence(
    entries.map((entry) =>
      derSet([derSequence([derOid(entry.oid), derUtf8String(entry.value)])])
    )
  );
}

function derExtension(oid: string, critical: boolean, extnValue: Buffer): Buffer {
  const fields: Buffer[] = [derOid(oid)];
  if (critical) fields.push(derBoolean(true));
  fields.push(derOctetString(extnValue));
  return derSequence(fields);
}

function ipv4ToBuffer(ip: string): Buffer | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return Buffer.from(parts);
}

function ipv6ToBuffer(ip: string): Buffer | null {
  if (net.isIP(ip) !== 6) return null;
  const clean = ip.replace(/^\[|\]$/g, '').split('%')[0];
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const full = [...left, ...Array(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  const buf = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const val = parseInt(full[i], 16);
    if (Number.isNaN(val) || val < 0 || val > 0xffff) return null;
    buf.writeUInt16BE(val, i * 2);
  }
  return buf;
}

function buildSanExtension(hosts: string[]): Buffer {
  const generalNames: Buffer[] = [];
  for (const host of hosts) {
    const ipType = net.isIP(host);
    if (ipType === 4) {
      const buf = ipv4ToBuffer(host);
      if (buf) generalNames.push(derTag(0x87, buf));
    } else if (ipType === 6) {
      const buf = ipv6ToBuffer(host);
      if (buf) generalNames.push(derTag(0x87, buf));
    } else {
      generalNames.push(derTag(0x82, Buffer.from(host, 'ascii')));
    }
  }
  return derExtension('2.5.29.17', false, derSequence(generalNames));
}

function derToPem(der: Buffer, label: string): string {
  const b64 = der.toString('base64');
  const lines = b64.match(/.{1,64}/g) || [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

const SHA256_WITH_RSA_ALG_ID = derSequence([derOid('1.2.840.113549.1.1.11'), derNull()]);

function generateSerialBuffer(): Buffer {
  const buf = crypto.randomBytes(16);
  buf[0] = (buf[0] & 0x7f) | 0x01; // positive and non-zero leading byte
  return buf;
}

function computeSpkiSki(spkiDer: Buffer): Buffer {
  return crypto.createHash('sha1').update(spkiDer).digest();
}

function createSignedX509Certificate(params: {
  subjectEntries: Array<{oid: string; value: string}>;
  issuerEntries: Array<{oid: string; value: string}>;
  subjectPublicKey: crypto.KeyObject;
  issuerPrivateKey: crypto.KeyObject;
  validDays: number;
  extensions: Buffer[];
}): string {
  const now = new Date();
  const notBefore = new Date(now.getTime() - 5 * 60 * 1000); // 5 min clock-skew cushion
  const notAfter = new Date(now.getTime() + params.validDays * 24 * 60 * 60 * 1000);
  const spkiDer = params.subjectPublicKey.export({type: 'spki', format: 'der'}) as Buffer;

  const tbsCertificate = derSequence([
    derExplicit(0, derSmallInt(2)), // X.509 v3
    derInteger(generateSerialBuffer()),
    SHA256_WITH_RSA_ALG_ID,
    derName(params.issuerEntries),
    derSequence([derTime(notBefore), derTime(notAfter)]),
    derName(params.subjectEntries),
    spkiDer,
    derExplicit(3, derSequence(params.extensions)),
  ]);

  const signer = crypto.createSign('sha256');
  signer.update(tbsCertificate);
  signer.end();
  const signature = signer.sign(params.issuerPrivateKey);

  const certDer = derSequence([
    tbsCertificate,
    SHA256_WITH_RSA_ALG_ID,
    derBitString(signature, 0),
  ]);

  return derToPem(certDer, 'CERTIFICATE');
}

export function parseX509Summary(pem: string): ParsedCertSummary {
  const x509 = new crypto.X509Certificate(pem);
  const cnMatch = x509.subject.match(/(?:^|\n)CN=([^\n]+)/);
  const commonName = cnMatch ? cnMatch[1].trim() : x509.subject.replace(/\n/g, ', ');

  const sans: string[] = [];
  if (x509.subjectAltName) {
    for (const part of x509.subjectAltName.split(',')) {
      const clean = part.trim();
      if (clean.startsWith('DNS:')) {
        sans.push(clean.slice(4).trim());
      } else if (clean.startsWith('IP Address:')) {
        sans.push(clean.slice('IP Address:'.length).trim());
      } else if (clean) {
        sans.push(clean);
      }
    }
  }

  return {
    subject: x509.subject.replace(/\n/g, ', '),
    commonName,
    issuer: x509.issuer.replace(/\n/g, ', '),
    validFrom: x509.validFrom,
    validTo: x509.validTo,
    fingerprint256: x509.fingerprint256,
    serialNumber: x509.serialNumber,
    isCa: x509.ca,
    sans,
  };
}

function sanitizeHostList(rawHosts: string[]): string[] {
  const unique = new Set<string>();
  for (const item of rawHosts) {
    const clean = item.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!clean) continue;
    // Strip optional :port unless IPv6 literal
    let hostOnly = clean;
    if (clean.startsWith('[')) {
      const end = clean.indexOf(']');
      hostOnly = end > 0 ? clean.slice(1, end) : clean;
    } else if (clean.includes(':') && net.isIP(clean) !== 6) {
      hostOnly = clean.split(':')[0];
    }

    if (!hostOnly || hostOnly.length > 253) continue;
    if (net.isIP(hostOnly) !== 0) {
      unique.add(hostOnly);
    } else if (/^(\*\.)?[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(hostOnly)) {
      unique.add(hostOnly);
    }
  }
  return Array.from(unique).slice(0, 32);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function extractPemCertificates(rawText: string): string[] {
  const matches = rawText.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g);
  if (!matches) return [];
  return matches.map((block) => `${block.trim()}\n`);
}

function detectLocalAddresses(): string[] {
  const found = new Set<string>();
  try {
    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const addr of entries) {
        if (addr.internal) continue;
        if (addr.family === 'IPv4' && !addr.address.startsWith('169.254.')) {
          found.add(addr.address);
        }
      }
    }
  } catch {
    // ignore OS network interface errors
  }
  try {
    const host = os.hostname().trim().toLowerCase();
    if (host && /^[a-z0-9.-]+$/.test(host)) {
      found.add(host);
      if (!host.includes('.')) {
        found.add(`${host}.local`);
      }
    }
  } catch {
    // ignore
  }
  return Array.from(found);
}

async function atomicWriteFile(filePath: string, data: string | Buffer, mode: number): Promise<void> {
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(tmpPath, data, {mode});
  await fs.rename(tmpPath, filePath);
  await fs.chmod(filePath, mode).catch(() => {});
}

export class TlsManager {
  private readonly certsDir: string;
  private readonly caCertPath: string;
  private readonly caKeyPath: string;
  private readonly serverCertPath: string;
  private readonly serverKeyPath: string;
  private readonly importedCaPath: string;
  private readonly trustedUpstreamPath: string;
  private trustedUpstreamCache: TrustedUpstreamEntry[] = [];

  constructor(dataDir: string) {
    this.certsDir = path.resolve(dataDir, 'certs');
    this.caCertPath = path.join(this.certsDir, 'ca.crt');
    this.caKeyPath = path.join(this.certsDir, 'ca.key');
    this.serverCertPath = path.join(this.certsDir, 'server.crt');
    this.serverKeyPath = path.join(this.certsDir, 'server.key');
    this.importedCaPath = path.join(this.certsDir, 'imported-ca.crt');
    this.trustedUpstreamPath = path.join(this.certsDir, 'trusted-upstream.json');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.certsDir, {recursive: true, mode: 0o700});
    await fs.chmod(this.certsDir, 0o700).catch(() => {});
    await this.loadTrustedUpstreamCache();
  }

  private async readOptionalText(filePath: string): Promise<string | null> {
    try {
      const content = await fs.readFile(filePath, 'utf8');
      return content.trim() ? content : null;
    } catch {
      return null;
    }
  }

  private async loadTrustedUpstreamCache(): Promise<void> {
    const raw = await this.readOptionalText(this.trustedUpstreamPath);
    if (!raw) {
      this.trustedUpstreamCache = [];
      return;
    }
    try {
      const parsed = JSON.parse(raw) as TrustedUpstreamEntry[];
      if (!Array.isArray(parsed)) {
        this.trustedUpstreamCache = [];
        return;
      }
      const valid: TrustedUpstreamEntry[] = [];
      for (const item of parsed) {
        if (item && typeof item.pem === 'string') {
          try {
            const summary = parseX509Summary(item.pem);
            valid.push({
              id: item.id || summary.fingerprint256,
              label: typeof item.label === 'string' && item.label.trim() ? item.label.trim() : summary.commonName,
              pem: item.pem,
              addedAt: item.addedAt || new Date().toISOString(),
              summary,
            });
          } catch {
            // drop corrupt cert entry
          }
        }
      }
      this.trustedUpstreamCache = valid;
    } catch {
      this.trustedUpstreamCache = [];
    }
  }

  getTrustedUpstreamPems(): string[] {
    return this.trustedUpstreamCache.map((entry) => entry.pem);
  }

  async addTrustedUpstreamCa(pemText: string, label?: string): Promise<TrustedUpstreamEntry> {
    await this.init();
    const certs = extractPemCertificates(pemText);
    if (certs.length === 0) {
      throw new Error('Kein gültiges PEM-Zertifikat (BEGIN CERTIFICATE) gefunden.');
    }
    // Prefer CA cert in chain if multiple certs are pasted, else first cert
    let chosenPem = certs[0];
    let chosenSummary = parseX509Summary(certs[0]);
    for (const candidate of certs) {
      const sum = parseX509Summary(candidate);
      if (sum.isCa) {
        chosenPem = candidate;
        chosenSummary = sum;
        break;
      }
    }

    const entry: TrustedUpstreamEntry = {
      id: chosenSummary.fingerprint256,
      label: (label || '').trim().slice(0, 80) || chosenSummary.commonName || 'FHEM-Server Zertifikat',
      pem: chosenPem,
      addedAt: new Date().toISOString(),
      summary: chosenSummary,
    };

    const filtered = this.trustedUpstreamCache.filter(
      (existing) => existing.summary.fingerprint256 !== entry.summary.fingerprint256
    );
    this.trustedUpstreamCache = [entry, ...filtered].slice(0, 30);
    await atomicWriteFile(
      this.trustedUpstreamPath,
      JSON.stringify(this.trustedUpstreamCache, null, 2),
      0o600
    );
    return entry;
  }

  async removeTrustedUpstreamCa(fingerprintOrId: string): Promise<boolean> {
    await this.init();
    const target = fingerprintOrId.trim().toLowerCase();
    const before = this.trustedUpstreamCache.length;
    this.trustedUpstreamCache = this.trustedUpstreamCache.filter(
      (item) =>
        item.id.toLowerCase() !== target &&
        item.summary.fingerprint256.toLowerCase() !== target
    );
    if (this.trustedUpstreamCache.length === before) return false;
    await atomicWriteFile(
      this.trustedUpstreamPath,
      JSON.stringify(this.trustedUpstreamCache, null, 2),
      0o600
    );
    return true;
  }

  async getDownloadableCaCert(): Promise<{
    pem: string;
    der: Buffer;
    source: 'generated' | 'imported' | 'env';
    summary: ParsedCertSummary;
  } | null> {
    // Priority 1: Explicit env TLS_CA_CERT_PATH
    const envCaPath = (process.env.TLS_CA_CERT_PATH || '').trim();
    if (envCaPath) {
      const envPem = await this.readOptionalText(envCaPath);
      if (envPem) {
        const certs = extractPemCertificates(envPem);
        if (certs.length > 0) {
          const x509 = new crypto.X509Certificate(certs[0]);
          return {
            pem: certs[0],
            der: Buffer.from(x509.raw),
            source: 'env',
            summary: parseX509Summary(certs[0]),
          };
        }
      }
    }

    // Priority 2: Admin-imported external CA (e.g. Caddy root.crt, Nginx Proxy Manager, FritzBox)
    const importedPem = await this.readOptionalText(this.importedCaPath);
    if (importedPem) {
      const certs = extractPemCertificates(importedPem);
      if (certs.length > 0) {
        const x509 = new crypto.X509Certificate(certs[0]);
        return {
          pem: certs[0],
          der: Buffer.from(x509.raw),
          source: 'imported',
          summary: parseX509Summary(certs[0]),
        };
      }
    }

    // Priority 3: Built-in generated Root CA
    const generatedCaPem = await this.readOptionalText(this.caCertPath);
    if (generatedCaPem) {
      const certs = extractPemCertificates(generatedCaPem);
      if (certs.length > 0) {
        const x509 = new crypto.X509Certificate(certs[0]);
        return {
          pem: certs[0],
          der: Buffer.from(x509.raw),
          source: 'generated',
          summary: parseX509Summary(certs[0]),
        };
      }
    }

    // Priority 4: Explicit env TLS_CERT_PATH if no separate CA path was given
    const envCertPath = (process.env.TLS_CERT_PATH || '').trim();
    if (envCertPath) {
      const envCertPem = await this.readOptionalText(envCertPath);
      if (envCertPem) {
        const certs = extractPemCertificates(envCertPem);
        if (certs.length > 0) {
          const x509 = new crypto.X509Certificate(certs[certs.length - 1]);
          return {
            pem: certs[certs.length - 1],
            der: Buffer.from(x509.raw),
            source: 'env',
            summary: parseX509Summary(certs[certs.length - 1]),
          };
        }
      }
    }

    return null;
  }

  async getServerTlsCredentials(): Promise<{
    key: string;
    cert: string;
    ca?: string;
    source: 'env' | 'generated';
    serverSummary: ParsedCertSummary;
  } | null> {
    const envCertPath = (process.env.TLS_CERT_PATH || '').trim();
    const envKeyPath = (process.env.TLS_KEY_PATH || '').trim();
    if (envCertPath && envKeyPath) {
      const [cert, key, envCa] = await Promise.all([
        this.readOptionalText(envCertPath),
        this.readOptionalText(envKeyPath),
        process.env.TLS_CA_CERT_PATH ? this.readOptionalText(process.env.TLS_CA_CERT_PATH.trim()) : Promise.resolve(null),
      ]);
      if (cert && key) {
        const certs = extractPemCertificates(cert);
        if (certs.length > 0) {
          return {
            key,
            cert,
            ...(envCa ? {ca: envCa} : {}),
            source: 'env',
            serverSummary: parseX509Summary(certs[0]),
          };
        }
      }
    }

    const [genCert, genKey, genCa] = await Promise.all([
      this.readOptionalText(this.serverCertPath),
      this.readOptionalText(this.serverKeyPath),
      this.readOptionalText(this.caCertPath),
    ]);

    if (genCert && genKey) {
      const certs = extractPemCertificates(genCert);
      if (certs.length > 0) {
        return {
          key: genKey,
          cert: genCa ? `${genCert.trim()}\n${genCa.trim()}\n` : genCert,
          ...(genCa ? {ca: genCa} : {}),
          source: 'generated',
          serverSummary: parseX509Summary(certs[0]),
        };
      }
    }

    return null;
  }

  async generateSelfHostedPki(params: {
    commonName?: string;
    hosts?: string[];
    forceNewCa?: boolean;
  }): Promise<{caSummary: ParsedCertSummary; serverSummary: ParsedCertSummary; reusedExistingCa: boolean}> {
    await this.init();

    const cleanCn = (params.commonName || 'FHEM Control Desk').trim().slice(0, 64) || 'FHEM Control Desk';
    const detected = detectLocalAddresses();
    const mergedHosts = sanitizeHostList([
      ...(params.hosts || []),
      ...detected,
      'localhost',
      '127.0.0.1',
    ]);

    if (mergedHosts.length === 0) {
      throw new Error('Bitte mindestens eine IP-Adresse oder einen Hostnamen angeben.');
    }

    let caPem = !params.forceNewCa ? await this.readOptionalText(this.caCertPath) : null;
    let caKeyPem = !params.forceNewCa ? await this.readOptionalText(this.caKeyPath) : null;
    let reusedExistingCa = false;

    const caIssuerEntries = [
      {oid: '2.5.4.10', value: 'FHEM Control Desk'},
      {oid: '2.5.4.3', value: `${cleanCn} Root CA`},
    ];

    let caKeyObj: crypto.KeyObject;
    let caPubObj: crypto.KeyObject;

    if (caPem && caKeyPem) {
      try {
        const existingCa = new crypto.X509Certificate(caPem);
        caKeyObj = crypto.createPrivateKey(caKeyPem);
        caPubObj = existingCa.publicKey;
        reusedExistingCa = true;
      } catch {
        caPem = null;
        caKeyPem = null;
      }
    }

    if (!caPem || !caKeyPem) {
      const caPair = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
      caKeyObj = caPair.privateKey;
      caPubObj = caPair.publicKey;
      const caSpkiDer = caPubObj.export({type: 'spki', format: 'der'}) as Buffer;
      const caSki = computeSpkiSki(caSpkiDer);

      const caExtensions = [
        // BasicConstraints: critical, CA:TRUE, pathLenConstraint:0
        derExtension('2.5.29.19', true, derSequence([derBoolean(true), derSmallInt(0)])),
        // KeyUsage: critical, keyCertSign (bit 5) + cRLSign (bit 6) -> 0x06 with 1 unused bit
        derExtension('2.5.29.15', true, derBitString(Buffer.from([0x06]), 1)),
        // SubjectKeyIdentifier
        derExtension('2.5.29.14', false, derOctetString(caSki)),
      ];

      caPem = createSignedX509Certificate({
        subjectEntries: caIssuerEntries,
        issuerEntries: caIssuerEntries,
        subjectPublicKey: caPubObj,
        issuerPrivateKey: caKeyObj,
        validDays: 3650, // 10 years
        extensions: caExtensions,
      });

      caKeyPem = caKeyObj.export({type: 'pkcs8', format: 'pem'}).toString();
      await atomicWriteFile(this.caKeyPath, caKeyPem, 0o600);
      await atomicWriteFile(this.caCertPath, caPem, 0o644);
    }

    const parsedCa = new crypto.X509Certificate(caPem);
    const caSpkiDer = parsedCa.publicKey.export({type: 'spki', format: 'der'}) as Buffer;
    const caSki = computeSpkiSki(caSpkiDer);

    // Extract actual CA CN/O for issuer field when reusing an existing CA
    const caCnMatch = parsedCa.subject.match(/(?:^|\n)CN=([^\n]+)/);
    const caOMatch = parsedCa.subject.match(/(?:^|\n)O=([^\n]+)/);
    const actualIssuerEntries = [
      {oid: '2.5.4.10', value: caOMatch ? caOMatch[1].trim() : 'FHEM Control Desk'},
      {oid: '2.5.4.3', value: caCnMatch ? caCnMatch[1].trim() : `${cleanCn} Root CA`},
    ];

    // Generate leaf Server TLS certificate signed by Root CA
    const serverPair = crypto.generateKeyPairSync('rsa', {modulusLength: 2048});
    const serverSpkiDer = serverPair.publicKey.export({type: 'spki', format: 'der'}) as Buffer;
    const serverSki = computeSpkiSki(serverSpkiDer);
    const primaryHost = mergedHosts.find((h) => h !== 'localhost' && h !== '127.0.0.1') || mergedHosts[0];

    const serverExtensions = [
      // BasicConstraints: critical, CA:FALSE
      derExtension('2.5.29.19', true, derSequence([])),
      // KeyUsage: critical, digitalSignature (bit 0) + keyEncipherment (bit 2) -> 0xA0 with 5 unused bits
      derExtension('2.5.29.15', true, derBitString(Buffer.from([0xa0]), 5)),
      // ExtendedKeyUsage: id-kp-serverAuth (1.3.6.1.5.5.7.3.1)
      derExtension('2.5.29.37', false, derSequence([derOid('1.3.6.1.5.5.7.3.1')])),
      // SubjectKeyIdentifier
      derExtension('2.5.29.14', false, derOctetString(serverSki)),
      // AuthorityKeyIdentifier -> [0] IMPLICIT keyIdentifier
      derExtension('2.5.29.35', false, derSequence([derTag(0x80, caSki)])),
      // SubjectAlternativeName (required by Android, iOS, Chrome, Safari)
      buildSanExtension(mergedHosts),
    ];

    const serverPem = createSignedX509Certificate({
      subjectEntries: [
        {oid: '2.5.4.10', value: 'FHEM Control Desk'},
        {oid: '2.5.4.3', value: primaryHost},
      ],
      issuerEntries: actualIssuerEntries,
      subjectPublicKey: serverPair.publicKey,
      issuerPrivateKey: caKeyObj!,
      validDays: 820, // <= 825 days required by Apple iOS / Safari
      extensions: serverExtensions,
    });

    // Self-check with OpenSSL inside Node.js crypto before saving!
    const parsedServer = new crypto.X509Certificate(serverPem);
    if (!parsedServer.verify(parsedCa.publicKey)) {
      throw new Error('Zertifikatsprüfung fehlgeschlagen: Server-Zertifikat konnte nicht gegen Root-CA verifiziert werden.');
    }

    const serverKeyPem = serverPair.privateKey.export({type: 'pkcs8', format: 'pem'}).toString();
    await atomicWriteFile(this.serverKeyPath, serverKeyPem, 0o600);
    await atomicWriteFile(this.serverCertPath, serverPem, 0o644);

    // If user explicitly generated our own Root CA, clear any older imported CA override so download serves this CA
    if (params.forceNewCa) {
      await fs.unlink(this.importedCaPath).catch(() => {});
    }

    return {
      caSummary: parseX509Summary(caPem),
      serverSummary: parseX509Summary(serverPem),
      reusedExistingCa,
    };
  }

  async importExternalCaCert(pemText: string): Promise<ParsedCertSummary> {
    await this.init();
    if (pemText.length > 128 * 1024) {
      throw new Error('Zertifikatsdatei ist zu groß (max. 128 KB).');
    }
    const certs = extractPemCertificates(pemText);
    if (certs.length === 0) {
      throw new Error('Kein gültiges PEM-Zertifikat (-----BEGIN CERTIFICATE-----) gefunden.');
    }
    // Prefer a CA cert from the chain if provided, otherwise use the last (highest) cert in chain
    let chosen = certs[certs.length - 1];
    for (const c of certs) {
      const sum = parseX509Summary(c);
      if (sum.isCa) {
        chosen = c;
        break;
      }
    }
    const summary = parseX509Summary(chosen);
    await atomicWriteFile(this.importedCaPath, chosen, 0o644);
    return summary;
  }

  async clearImportedCaCert(): Promise<void> {
    await fs.unlink(this.importedCaPath).catch(() => {});
  }

  async fetchRemoteTlsCertificate(
    host: string,
    port: number
  ): Promise<{
    leaf: ParsedCertSummary;
    leafPem: string;
    recommendedCa: ParsedCertSummary;
    recommendedCaPem: string;
    chainLength: number;
  }> {
    return new Promise((resolve, reject) => {
      const socket = tls.connect(
        {
          host,
          port,
          servername: net.isIP(host) === 0 ? host : undefined,
          rejectUnauthorized: false, // Intentionally inspecting untrusted/self-signed peer cert
        },
        () => {
          try {
            const peer = socket.getPeerCertificate(true);
            socket.end();
            if (!peer || !peer.raw || peer.raw.length === 0) {
              reject(new Error('Der Zielserver hat kein TLS-Zertifikat ausgeliefert.'));
              return;
            }

            const chainPems: string[] = [];
            const seenFingerprints = new Set<string>();
            let cur: tls.DetailedPeerCertificate | undefined = peer;
            let depth = 0;

            while (cur && cur.raw && cur.raw.length > 0 && depth < 8) {
              const pem = derToPem(cur.raw, 'CERTIFICATE');
              const x509 = new crypto.X509Certificate(pem);
              if (seenFingerprints.has(x509.fingerprint256)) break;
              seenFingerprints.add(x509.fingerprint256);
              chainPems.push(pem);
              if (!cur.issuerCertificate || cur.issuerCertificate === cur) break;
              cur = cur.issuerCertificate;
              depth++;
            }

            const leafPem = chainPems[0];
            const leaf = parseX509Summary(leafPem);
            // Recommend the top-most CA cert in chain (or leaf itself if self-signed)
            const topPem = chainPems[chainPems.length - 1] || leafPem;
            const recommendedCa = parseX509Summary(topPem);

            resolve({
              leaf,
              leafPem,
              recommendedCa,
              recommendedCaPem: topPem,
              chainLength: chainPems.length,
            });
          } catch (err) {
            socket.destroy();
            reject(err);
          }
        }
      );

      socket.setTimeout(7000, () => {
        socket.destroy(new Error('Zeitüberschreitung beim Abrufen des TLS-Zertifikats.'));
      });

      socket.on('error', (err) => {
        reject(new Error(`TLS-Verbindung zu ${host}:${port} fehlgeschlagen (${err.message}).`));
      });
    });
  }

  buildAppleMobileConfig(ca: {der: Buffer; summary: ParsedCertSummary}, hostHint?: string): string {
    const profileUuid = crypto.randomUUID().toUpperCase();
    const certUuid = crypto.randomUUID().toUpperCase();
    const displayName = ca.summary.commonName || 'FHEM Control Desk Root CA';
    const base64Der = ca.der.toString('base64').replace(/(.{64})/g, '$1\n        ').trim();
    const hostDesc = hostHint ? ` für ${hostHint}` : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>PayloadCertificateFileName</key>
      <string>fhem-control-desk-ca.cer</string>
      <key>PayloadContent</key>
      <data>
        ${base64Der}
      </data>
      <key>PayloadDescription</key>
      <string>${escapeXml(`Installiert das Root-Zertifikat${hostDesc} für sicheren HTTPS-Zugriff auf FHEM Control Desk.`)}</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXml(displayName)}</string>
      <key>PayloadIdentifier</key>
      <string>de.fhem.controldesk.ca.${certUuid}</string>
      <key>PayloadType</key>
      <string>com.apple.security.root</string>
      <key>PayloadUUID</key>
      <string>${certUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>${escapeXml(`HTTPS-Zertifikatsprofil für FHEM Control Desk${hostDesc}. Nach der Installation unter Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen aktivieren.`)}</string>
  <key>PayloadDisplayName</key>
  <string>${escapeXml(displayName)}</string>
  <key>PayloadIdentifier</key>
  <string>de.fhem.controldesk.profile.${profileUuid}</string>
  <key>PayloadOrganization</key>
  <string>FHEM Control Desk</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${profileUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
  }

  buildAndroidNetworkSecurityConfig(domains: string[]): string {
    const cleanDomains = sanitizeHostList(domains).filter((d) => d !== 'localhost' && d !== '127.0.0.1');
    const domainLines =
      cleanDomains.length > 0
        ? cleanDomains
            .map((d) => `        <domain includeSubdomains="true">${escapeXml(d)}</domain>`)
            .join('\n')
        : '        <!-- Trage hier die IP oder Domain deines FHEM Control Desk Servers ein -->\n        <domain includeSubdomains="true">192.168.178.15</domain>';

    return `<?xml version="1.0" encoding="utf-8"?>
<!--
  Speichern unter: app/src/main/res/xml/network_security_config.xml
  Zertifikat speichern unter: app/src/main/res/raw/fhem_control_desk_ca.crt
  In AndroidManifest.xml im <application>-Tag ergänzen:
    android:networkSecurityConfig="@xml/network_security_config"
-->
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
            <!-- Erlaubt zusätzlich vom Nutzer unter Android installierte CA-Zertifikate -->
            <certificates src="user" />
        </trust-anchors>
    </base-config>

    <domain-config cleartextTrafficPermitted="true">
${domainLines}
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
            <!-- Fest in deiner App gebündeltes FHEM Control Desk Zertifikat -->
            <certificates src="@raw/fhem_control_desk_ca" />
        </trust-anchors>
    </domain-config>
</network-security-config>
`;
  }

  async getPublicInfo(httpsRuntime: {listening: boolean; port: number | null}): Promise<PublicTlsInfo> {
    const [ca, serverCreds] = await Promise.all([
      this.getDownloadableCaCert(),
      this.getServerTlsCredentials(),
    ]);

    return {
      available: Boolean(ca),
      source: ca?.source || 'none',
      caCert: ca?.summary || null,
      serverCert: serverCreds?.serverSummary || null,
      httpsListening: httpsRuntime.listening,
      httpsPort: httpsRuntime.port,
      downloadPaths: {
        crt: '/api/tls/ca.crt',
        cer: '/api/tls/ca.cer',
        mobileconfig: '/api/tls/ca.mobileconfig',
        androidXml: '/api/tls/android-network-security-config.xml',
      },
    };
  }

  async getAdminStatus(
    httpsRuntime: {listening: boolean; port: number | null},
    envHttpsPort: number | null
  ): Promise<AdminTlsStatus> {
    const [pub, serverCreds, importedPem] = await Promise.all([
      this.getPublicInfo(httpsRuntime),
      this.getServerTlsCredentials(),
      this.readOptionalText(this.importedCaPath),
    ]);

    return {
      ...pub,
      detectedLocalAddresses: detectLocalAddresses(),
      hasServerKeyPair: Boolean(serverCreds),
      serverCertSource: serverCreds?.source || 'none',
      hasImportedCa: Boolean(importedPem),
      trustedUpstreamCas: this.trustedUpstreamCache.map(({id, label, addedAt, summary}) => ({
        id,
        label,
        addedAt,
        summary,
      })),
      envHttpsPort,
    };
  }
}
