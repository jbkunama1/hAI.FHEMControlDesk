import {getActiveSessionToken} from './profileClient';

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

export interface RemoteCertInspectionResult {
  leaf: ParsedCertSummary;
  leafPem: string;
  recommendedCa: ParsedCertSummary;
  recommendedCaPem: string;
  chainLength: number;
}

function buildAdminHeaders(json = true): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'FHEM-Control-Desk',
  };
  if (json) headers['Content-Type'] = 'application/json';
  const token = getActiveSessionToken();
  if (token) headers['X-Session-Token'] = token;
  return headers;
}

export async function fetchPublicTlsInfo(): Promise<PublicTlsInfo | null> {
  try {
    const res = await fetch('/api/tls/public-info', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {Accept: 'application/json'},
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {ok?: boolean; info?: PublicTlsInfo};
    return data.ok && data.info ? data.info : null;
  } catch {
    return null;
  }
}

export async function fetchAdminTlsStatus(): Promise<
  {ok: true; status: AdminTlsStatus} | {ok: false; message: string}
> {
  try {
    const res = await fetch('/api/admin/tls', {
      method: 'GET',
      credentials: 'same-origin',
      headers: buildAdminHeaders(false),
    });
    const data = (await res.json()) as {ok?: boolean; status?: AdminTlsStatus; message?: string};
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'TLS-Status konnte nicht geladen werden.'};
    }
    return {ok: true, status: data.status};
  } catch {
    return {ok: false, message: 'Server nicht erreichbar.'};
  }
}

export async function generateSelfHostedCertificate(params: {
  commonName?: string;
  hosts: string[];
  forceNewCa?: boolean;
}): Promise<
  | {ok: true; status: AdminTlsStatus; reusedExistingCa: boolean; message: string}
  | {ok: false; message: string}
> {
  try {
    const res = await fetch('/api/admin/tls/generate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAdminHeaders(true),
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      status?: AdminTlsStatus;
      reusedExistingCa?: boolean;
      message?: string;
    };
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'Zertifikat konnte nicht erzeugt werden.'};
    }
    return {
      ok: true,
      status: data.status,
      reusedExistingCa: Boolean(data.reusedExistingCa),
      message: data.message || 'HTTPS-Zertifikat erfolgreich erzeugt.',
    };
  } catch {
    return {ok: false, message: 'Netzwerkfehler beim Erzeugen des Zertifikats.'};
  }
}

export async function importExternalCaCertificate(
  pem: string
): Promise<{ok: true; status: AdminTlsStatus; message: string} | {ok: false; message: string}> {
  try {
    const res = await fetch('/api/admin/tls/import-ca', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAdminHeaders(true),
      body: JSON.stringify({pem}),
    });
    const data = (await res.json()) as {ok?: boolean; status?: AdminTlsStatus; message?: string};
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'Import fehlgeschlagen.'};
    }
    return {
      ok: true,
      status: data.status,
      message: data.message || 'Zertifikat importiert.',
    };
  } catch {
    return {ok: false, message: 'Netzwerkfehler beim Import.'};
  }
}

export async function clearImportedCaCertificate(): Promise<
  {ok: true; status: AdminTlsStatus} | {ok: false; message: string}
> {
  try {
    const res = await fetch('/api/admin/tls/imported-ca', {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: buildAdminHeaders(false),
    });
    const data = (await res.json()) as {ok?: boolean; status?: AdminTlsStatus; message?: string};
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'Entfernen fehlgeschlagen.'};
    }
    return {ok: true, status: data.status};
  } catch {
    return {ok: false, message: 'Netzwerkfehler.'};
  }
}

export async function inspectRemoteTlsCertificate(
  targetUrl: string
): Promise<{ok: true; result: RemoteCertInspectionResult} | {ok: false; message: string}> {
  try {
    const res = await fetch('/api/admin/tls/fetch-remote', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAdminHeaders(true),
      body: JSON.stringify({targetUrl}),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      result?: RemoteCertInspectionResult;
      message?: string;
    };
    if (!res.ok || !data.ok || !data.result) {
      return {ok: false, message: data.message || 'Zertifikat konnte nicht abgerufen werden.'};
    }
    return {ok: true, result: data.result};
  } catch {
    return {ok: false, message: 'Netzwerkfehler beim Abrufen des Zertifikats.'};
  }
}

export async function addTrustedUpstreamCertificate(
  pem: string,
  label?: string
): Promise<{ok: true; status: AdminTlsStatus; message: string} | {ok: false; message: string}> {
  try {
    const res = await fetch('/api/admin/tls/trust-upstream', {
      method: 'POST',
      credentials: 'same-origin',
      headers: buildAdminHeaders(true),
      body: JSON.stringify({pem, label}),
    });
    const data = (await res.json()) as {ok?: boolean; status?: AdminTlsStatus; message?: string};
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'Speichern fehlgeschlagen.'};
    }
    return {ok: true, status: data.status, message: data.message || 'Zertifikat als vertrauenswürdig gespeichert.'};
  } catch {
    return {ok: false, message: 'Netzwerkfehler.'};
  }
}

export async function removeTrustedUpstreamCertificate(
  fingerprint: string
): Promise<{ok: true; status: AdminTlsStatus} | {ok: false; message: string}> {
  try {
    const res = await fetch(`/api/admin/tls/trust-upstream/${encodeURIComponent(fingerprint)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
      headers: buildAdminHeaders(false),
    });
    const data = (await res.json()) as {ok?: boolean; status?: AdminTlsStatus; message?: string};
    if (!res.ok || !data.ok || !data.status) {
      return {ok: false, message: data.message || 'Entfernen fehlgeschlagen.'};
    }
    return {ok: true, status: data.status};
  } catch {
    return {ok: false, message: 'Netzwerkfehler.'};
  }
}
