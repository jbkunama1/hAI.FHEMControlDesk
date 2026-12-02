import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  FileKey2,
  Globe,
  KeyRound,
  Lock,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import type {UserAccount} from '../types/fhem';
import {
  addTrustedUpstreamCertificate,
  clearImportedCaCertificate,
  fetchAdminTlsStatus,
  fetchPublicTlsInfo,
  generateSelfHostedCertificate,
  importExternalCaCertificate,
  inspectRemoteTlsCertificate,
  removeTrustedUpstreamCertificate,
  type AdminTlsStatus,
  type PublicTlsInfo,
  type RemoteCertInspectionResult,
} from '../lib/tlsClient';

interface TlsCertificateSectionProps {
  currentUser: UserAccount | null;
  requireLogin: boolean;
  defaultFhemHost?: string;
}

type GuideTab = 'android_app' | 'android_sys' | 'ios' | 'server_https';

function formatCertDate(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('de-DE', {day: '2-digit', month: '2-digit', year: 'numeric'});
}

function triggerPemDownload(pem: string, filename: string) {
  const blob = new Blob([pem], {type: 'application/x-x509-ca-cert'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const TlsCertificateSection: React.FC<TlsCertificateSectionProps> = ({
  currentUser,
  requireLogin,
  defaultFhemHost,
}) => {
  const isAdmin = !requireLogin || currentUser?.role === 'admin';
  const [adminStatus, setAdminStatus] = useState<AdminTlsStatus | null>(null);
  const [publicInfo, setPublicInfo] = useState<PublicTlsInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);

  // Generator state
  const [commonName, setCommonName] = useState('FHEM Control Desk');
  const [hostsInput, setHostsInput] = useState('');
  const [forceNewCa, setForceNewCa] = useState(false);
  const [generating, setGenerating] = useState(false);

  // Remote fetch state
  const [remoteUrl, setRemoteUrl] = useState(() =>
    defaultFhemHost ? `https://${defaultFhemHost}:8443` : ''
  );
  const [fetchingRemote, setFetchingRemote] = useState(false);
  const [remoteResult, setRemoteResult] = useState<RemoteCertInspectionResult | null>(null);

  // Manual PEM import state
  const [importPem, setImportPem] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Guide & clipboard state
  const [guideTab, setGuideTab] = useState<GuideTab>('android_app');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadStatus = async () => {
    setLoading(true);
    if (isAdmin) {
      const res = await fetchAdminTlsStatus();
      if (res.ok) {
        setAdminStatus(res.status);
        setPublicInfo(res.status);
        if (!hostsInput) {
          const browserHost = typeof window !== 'undefined' ? window.location.hostname : '';
          const defaults = Array.from(
            new Set([
              ...(res.status.serverCert?.sans || []),
              ...res.status.detectedLocalAddresses,
              ...(browserHost ? [browserHost] : []),
            ])
          ).filter((h) => h && h !== 'localhost' && h !== '127.0.0.1');
          setHostsInput(defaults.join(', '));
        }
      } else {
        const pub = await fetchPublicTlsInfo();
        setPublicInfo(pub);
      }
    } else {
      const pub = await fetchPublicTlsInfo();
      setPublicInfo(pub);
    }
    setLoading(false);
  };

  useEffect(() => {
    void loadStatus();
  }, [isAdmin]);

  const effectiveInfo = adminStatus || publicInfo;

  const copyToClipboard = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1600);
  };

  const directDownloadUrl = useMemo(() => {
    if (typeof window === 'undefined') return '/api/tls/ca.crt';
    return `${window.location.origin}/api/tls/ca.crt`;
  }, []);

  const androidXmlSnippet = useMemo(() => {
    const hosts = (effectiveInfo?.serverCert?.sans || [])
      .filter((h) => h !== 'localhost' && h !== '127.0.0.1')
      .slice(0, 6);
    const domainEntries =
      hosts.length > 0
        ? hosts.map((h) => `        <domain includeSubdomains="true">${h}</domain>`).join('\n')
        : '        <domain includeSubdomains="true">192.168.178.15</domain>';
    return `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
${domainEntries}
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
            <certificates src="@raw/fhem_control_desk_ca" />
        </trust-anchors>
    </domain-config>
</network-security-config>`;
  }, [effectiveInfo?.serverCert?.sans]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setFeedback(null);
    const parsedHosts = hostsInput
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await generateSelfHostedCertificate({
      commonName: commonName.trim() || 'FHEM Control Desk',
      hosts: parsedHosts,
      forceNewCa,
    });
    setGenerating(false);
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setForceNewCa(false);
      setFeedback({ok: true, text: res.message});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleFetchRemote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!remoteUrl.trim()) return;
    setFetchingRemote(true);
    setFeedback(null);
    setRemoteResult(null);
    const res = await inspectRemoteTlsCertificate(remoteUrl.trim());
    setFetchingRemote(false);
    if (res.ok) {
      setRemoteResult(res.result);
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleAdoptRemoteAsPhoneCa = async () => {
    if (!remoteResult) return;
    setImporting(true);
    const res = await importExternalCaCertificate(remoteResult.recommendedCaPem);
    setImporting(false);
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setFeedback({ok: true, text: res.message});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleTrustRemoteForUpstream = async () => {
    if (!remoteResult) return;
    setImporting(true);
    const res = await addTrustedUpstreamCertificate(
      remoteResult.recommendedCaPem,
      remoteResult.leaf.commonName || remoteUrl.trim()
    );
    setImporting(false);
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setFeedback({ok: true, text: res.message});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleImportPem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importPem.trim()) return;
    setImporting(true);
    setFeedback(null);
    const res = await importExternalCaCertificate(importPem.trim());
    setImporting(false);
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setImportPem('');
      setFeedback({ok: true, text: res.message});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportPem(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleRemoveImportedCa = async () => {
    const res = await clearImportedCaCertificate();
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setFeedback({ok: true, text: 'Importiertes CA-Zertifikat entfernt.'});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  const handleRemoveTrustedUpstream = async (fingerprint: string) => {
    const res = await removeTrustedUpstreamCertificate(fingerprint);
    if (res.ok) {
      setAdminStatus(res.status);
      setPublicInfo(res.status);
      setFeedback({ok: true, text: 'Upstream-Zertifikat aus dem Trust-Store entfernt.'});
    } else {
      setFeedback({ok: false, text: res.message});
    }
  };

  return (
    <div className="space-y-5">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs font-medium ${
            feedback.ok
              ? 'border-emerald-300/70 bg-emerald-500/10 text-emerald-800 dark:border-emerald-500/40 dark:text-emerald-300'
              : 'border-red-300/70 bg-red-500/10 text-red-800 dark:border-red-500/40 dark:text-red-300'
          }`}
        >
          {feedback.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <span className="flex-1">{feedback.text}</span>
        </div>
      )}

      {/* 1. ACTIVE CERTIFICATE & 1-CLICK MOBILE DOWNLOAD CARD */}
      <div className="rounded-2xl border theme-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                effectiveInfo?.available
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'theme-tonal'
              }`}
            >
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                  HTTPS-Zertifikat für Handy & eigene App
                </h2>
                <span
                  className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                    effectiveInfo?.available
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  }`}
                >
                  {loading
                    ? 'Prüfe…'
                    : effectiveInfo?.available
                      ? effectiveInfo.source === 'imported'
                        ? 'Importierte CA aktiv'
                        : effectiveInfo.source === 'env'
                          ? 'Server-Zertifikat (.env)'
                          : 'Eigene Root-CA aktiv'
                      : 'Noch kein Zertifikat'}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Lade das öffentliche Root-CA-Zertifikat mit einem Klick auf dein Smartphone herunter oder binde es direkt in deine eigene Android-/iOS-App ein, damit die HTTPS-Anmeldung ohne Zertifikatsfehler funktioniert.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Aktualisieren
          </button>
        </div>

        {effectiveInfo?.available && effectiveInfo.caCert ? (
          <>
            {/* 1-Click Download Buttons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              <a
                href="/api/tls/ca.crt"
                download="fhem-control-desk-ca.crt"
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold text-center"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>Zertifikat (.crt)</span>
              </a>

              <a
                href="/api/tls/ca.mobileconfig"
                download="fhem-control-desk-ca.mobileconfig"
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl theme-tonal px-3.5 text-xs font-semibold text-center hover:opacity-90"
              >
                <Smartphone className="h-4 w-4 shrink-0" />
                <span>iOS Profil (.mobileconfig)</span>
              </a>

              <a
                href="/api/tls/ca.cer"
                download="fhem-control-desk-ca.cer"
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 text-center"
              >
                <FileKey2 className="h-4 w-4 shrink-0" />
                <span>DER-Format (.cer)</span>
              </a>

              <a
                href="/api/tls/android-network-security-config.xml"
                download="network_security_config.xml"
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200 text-center"
              >
                <Code2 className="h-4 w-4 shrink-0" />
                <span>Android App-XML</span>
              </a>
            </div>

            {/* Certificate Metadata Box */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-2xl border theme-border bg-[var(--m3-canvas)]/70 p-4 text-xs">
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Aktives Root-CA / Download-Zertifikat
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {effectiveInfo.caCert.commonName}
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Gültig bis: <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{formatCertDate(effectiveInfo.caCert.validTo)}</span>
                  {effectiveInfo.caCert.isCa ? ' · Typ: Root-CA' : ' · Typ: Server-Zertifikat'}
                </div>
                <div className="pt-1">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">SHA-256 Fingerabdruck</div>
                  <code className="block break-all font-mono text-[10px] text-slate-700 dark:text-slate-300">
                    {effectiveInfo.caCert.fingerprint256}
                  </code>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Server-Zertifikat & HTTPS-Listener
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-semibold ${
                      effectiveInfo.httpsListening
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200/80 text-slate-600 dark:bg-white/10 dark:text-slate-300'
                    }`}
                  >
                    <Lock className="h-3 w-3" />
                    {effectiveInfo.httpsListening && effectiveInfo.httpsPort
                      ? `HTTPS aktiv auf Port ${effectiveInfo.httpsPort}`
                      : 'HTTPS via Reverse Proxy oder HTTPS_PORT'}
                  </span>
                </div>
                {effectiveInfo.serverCert?.sans && effectiveInfo.serverCert.sans.length > 0 && (
                  <div className="pt-1">
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mb-1">
                      Enthaltene IPs & Domains (SAN):
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {effectiveInfo.serverCert.sans.map((san) => (
                        <span
                          key={san}
                          className="rounded-md border theme-border bg-[var(--m3-surface)] px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:text-slate-300"
                        >
                          {san}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Direct Phone Download Link (works before login!) */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-2xl border theme-border px-4 py-3 text-xs">
              <div className="min-w-0">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Direktlink für das Handy (funktioniert auch vor dem Login &amp; per HTTP)
                </div>
                <code className="block truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {directDownloadUrl}
                </code>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => copyToClipboard('direct-url', directDownloadUrl)}
                  className="flex min-h-[36px] items-center gap-1.5 rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
                >
                  {copiedId === 'direct-url' ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedId === 'direct-url' ? 'Kopiert' : 'Link kopieren'}
                </button>
                {isAdmin && adminStatus?.hasImportedCa && (
                  <button
                    type="button"
                    onClick={() => void handleRemoveImportedCa()}
                    className="flex min-h-[36px] items-center gap-1 rounded-xl border border-red-300/70 px-3 text-xs font-semibold text-red-600 hover:bg-red-500/10 dark:border-red-500/40 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Import zurücksetzen
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="rounded-2xl border border-dashed theme-border p-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Es ist noch kein Zertifikat auf dem Server hinterlegt. Erzeuge unten mit einem Klick eine eigene <strong>Root-CA + Server-Zertifikat</strong> oder rufe das Zertifikat deines bestehenden Reverse Proxys (Caddy, Nginx, FritzBox) ab — danach erscheint der 1-Klick-Download hier und auch direkt auf dem Anmeldebildschirm.
          </div>
        )}
      </div>

      {/* 2. GENERATE OWN ROOT CA + SERVER CERT (ADMIN ONLY) */}
      {isAdmin && (
        <form onSubmit={handleGenerate} className="rounded-2xl border theme-surface p-5 space-y-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl theme-tonal">
              <KeyRound className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Eigenes HTTPS-Zertifikat &amp; Root-CA erzeugen
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Erstellt eine eigene 10-Jahres-Root-CA sowie ein signiertes Server-Zertifikat (820 Tage, iOS-/Android-konform) mit allen angegebenen IP-Adressen und Hostnamen (SAN).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                Name der Zertifizierungsstelle (CN)
              </label>
              <input
                type="text"
                value={commonName}
                onChange={(e) => setCommonName(e.target.value)}
                placeholder="FHEM Control Desk"
                className="min-h-[42px] w-full rounded-xl border theme-border bg-white px-3.5 text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                IPs &amp; Hostnamen für HTTPS (kommagetrennt)
              </label>
              <input
                type="text"
                value={hostsInput}
                onChange={(e) => setHostsInput(e.target.value)}
                placeholder="z. B. 192.168.178.15, fhem.fritz.box, mein-pi.local"
                className="min-h-[42px] w-full rounded-xl border theme-border bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
              />
            </div>
          </div>

          {adminStatus?.detectedLocalAddresses && adminStatus.detectedLocalAddresses.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Erkannte Server-Adressen:</span>
              {adminStatus.detectedLocalAddresses.map((addr) => (
                <button
                  key={addr}
                  type="button"
                  onClick={() => {
                    const current = hostsInput
                      .split(/[\s,;]+/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (!current.includes(addr)) {
                      setHostsInput([...current, addr].join(', '));
                    }
                  }}
                  className="rounded-lg border theme-border px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-[var(--accent-ring)] dark:text-slate-300"
                >
                  + {addr}
                </button>
              ))}
            </div>
          )}

          {adminStatus?.hasServerKeyPair && (
            <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={forceNewCa}
                onChange={(e) => setForceNewCa(e.target.checked)}
                className="h-4 w-4 rounded accent-[var(--accent-primary)]"
              />
              <span>
                Komplett neue Root-CA erstellen (Standard: bestehende Root-CA behalten, damit Handys das Zertifikat nicht neu installieren müssen)
              </span>
            </label>
          )}

          <button
            type="submit"
            disabled={generating}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl theme-btn-primary px-5 text-xs font-semibold disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {generating
              ? 'Erzeuge X.509-Zertifikate…'
              : adminStatus?.hasServerKeyPair && !forceNewCa
                ? 'Server-Zertifikat mit IPs aktualisieren'
                : 'Root-CA & HTTPS-Zertifikat erzeugen'}
          </button>
        </form>
      )}

      {/* 3. FETCH FROM EXISTING HTTPS SERVER OR IMPORT PEM (ADMIN ONLY) */}
      {isAdmin && (
        <div className="rounded-2xl border theme-surface p-5 space-y-5">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl theme-tonal">
              <Globe className="h-5 w-5" />
            </span>
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                Vorhandenes Zertifikat abrufen oder importieren
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Nutzt du bereits einen Reverse Proxy (Caddy, Nginx Proxy Manager, FritzBox) oder HTTPS direkt auf FHEM? Hol dir das Zertifikat direkt vom Server oder lade eine <code className="font-mono">.crt</code>/<code className="font-mono">.pem</code>-Datei hoch.
              </p>
            </div>
          </div>

          {/* Fetch remote HTTPS cert */}
          <form onSubmit={handleFetchRemote} className="space-y-2.5">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">
              Zertifikat von HTTPS-Adresse abrufen
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="z. B. https://192.168.178.15:8443 oder https://fhem.example.de"
                className="min-h-[42px] flex-1 rounded-xl border theme-border bg-white px-3.5 font-mono text-xs text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
              />
              <button
                type="submit"
                disabled={fetchingRemote || !remoteUrl.trim()}
                className="flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl theme-btn-primary px-4 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                {fetchingRemote ? 'Rufe ab…' : 'Zertifikat abrufen'}
              </button>
            </div>
          </form>

          {remoteResult && (
            <div className="rounded-2xl border theme-border bg-[var(--m3-canvas)]/70 p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    Abgerufen: {remoteResult.leaf.commonName}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Aussteller: {remoteResult.leaf.issuer} · Gültig bis {formatCertDate(remoteResult.leaf.validTo)} · Kette: {remoteResult.chainLength} Zertifikat(e)
                  </div>
                </div>
                <span className="rounded-lg theme-tonal px-2 py-0.5 font-mono text-[10px] font-semibold">
                  {remoteResult.recommendedCa.isCa ? 'CA-Zertifikat gefunden' : 'Selbstsigniert / Leaf'}
                </span>
              </div>

              <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 break-all">
                SHA-256: {remoteResult.recommendedCa.fingerprint256}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleAdoptRemoteAsPhoneCa()}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-btn-primary px-3.5 text-xs font-semibold"
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  Als Handy-Download übernehmen
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleTrustRemoteForUpstream()}
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-tonal px-3.5 text-xs font-semibold"
                >
                  <Server className="h-3.5 w-3.5" />
                  Für FHEM-Verbindung vertrauen
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerPemDownload(
                      remoteResult.recommendedCaPem,
                      `${(remoteResult.leaf.commonName || 'server').replace(/[^a-zA-Z0-9._-]/g, '_')}.crt`
                    )
                  }
                  className="flex min-h-[38px] items-center gap-1.5 rounded-xl theme-surface-alt px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  Direkt als .crt laden
                </button>
              </div>
            </div>
          )}

          {/* Upload / Paste PEM */}
          <form onSubmit={handleImportPem} className="space-y-2.5 border-t theme-border pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Öffentliches CA-Zertifikat hochladen oder als PEM einfügen (z. B. Caddy <code className="font-mono">root.crt</code>)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".crt,.pem,.cer,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[34px] items-center gap-1.5 rounded-xl theme-surface-alt px-3 text-xs font-semibold text-slate-700 hover:opacity-85 dark:text-slate-200"
              >
                <Upload className="h-3.5 w-3.5" />
                .crt / .pem Datei wählen
              </button>
            </div>
            <textarea
              rows={4}
              value={importPem}
              onChange={(e) => setImportPem(e.target.value)}
              placeholder="-----BEGIN CERTIFICATE-----&#10;...&#10;-----END CERTIFICATE-----"
              spellCheck={false}
              className="w-full rounded-xl border theme-border bg-white p-3 font-mono text-[11px] text-slate-900 focus:border-[var(--accent-ring)] focus:outline-none dark:bg-[var(--m3-canvas)] dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={importing || !importPem.trim()}
              className="min-h-[40px] rounded-xl theme-tonal px-4 text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              {importing ? 'Speichere…' : 'Als öffentliches Download-Zertifikat speichern'}
            </button>
          </form>

          {/* Trusted Upstream FHEM CAs */}
          {adminStatus && adminStatus.trustedUpstreamCas.length > 0 && (
            <div className="border-t theme-border pt-4 space-y-2.5">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Vertraute FHEM-Upstream-Zertifikate ({adminStatus.trustedUpstreamCas.length})
              </div>
              <div className="divide-y theme-border rounded-2xl border theme-border bg-[var(--m3-canvas)]/50">
                {adminStatus.trustedUpstreamCas.map((item) => (
                  <div key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {item.label}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        Gültig bis {formatCertDate(item.summary.validTo)} · {item.summary.fingerprint256.slice(0, 35)}…
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveTrustedUpstream(item.id)}
                      aria-label={`Zertifikat ${item.label} entfernen`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-red-500/12 hover:text-red-600 dark:hover:text-red-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. STEP-BY-STEP INTEGRATION GUIDE FOR SELF-BUILT MOBILE APP, ANDROID, IOS & SERVER */}
      <div className="rounded-2xl border theme-surface p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
            Integration auf dem Handy &amp; in deiner selbst erstellten App
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Wichtiger Hinweis: Selbst erstellte Android-Apps (Android 7+) ignorieren benutzerinstallierte Zertifikate standardmäßig, solange keine <code className="font-mono">network_security_config.xml</code> eingebunden ist.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 rounded-2xl theme-surface-alt p-1">
          {(
            [
              {id: 'android_app', label: 'Eigene Android-App'},
              {id: 'android_sys', label: 'Android / Browser'},
              {id: 'ios', label: 'iPhone / iPad'},
              {id: 'server_https', label: 'Server-HTTPS (.env)'},
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setGuideTab(tab.id)}
              className={`min-h-[38px] rounded-xl px-2 text-xs font-semibold transition-colors ${
                guideTab === tab.id
                  ? 'bg-[var(--m3-surface)] text-slate-900 shadow-xs dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {guideTab === 'android_app' && (
          <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                Lade oben <strong>Zertifikat (.crt)</strong> herunter und speichere es in deinem Android-Projekt unter{' '}
                <code className="font-mono text-slate-900 dark:text-slate-100">app/src/main/res/raw/fhem_control_desk_ca.crt</code>.
              </li>
              <li>
                Speichere die folgende Datei unter{' '}
                <code className="font-mono text-slate-900 dark:text-slate-100">app/src/main/res/xml/network_security_config.xml</code>{' '}
                (oder lade sie oben per <strong>Android App-XML</strong> direkt herunter):
              </li>
            </ol>

            <div className="relative">
              <button
                type="button"
                onClick={() => copyToClipboard('android-xml', androidXmlSnippet)}
                className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
              >
                {copiedId === 'android-xml' ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                {copiedId === 'android-xml' ? 'Kopiert' : 'Kopieren'}
              </button>
              <pre className="overflow-x-auto rounded-xl bg-[#0B0E14] p-3.5 pr-24 font-mono text-[11px] leading-relaxed text-emerald-300">
                {androidXmlSnippet}
              </pre>
            </div>

            <div className="rounded-xl border theme-border bg-[var(--m3-canvas)]/70 p-3 space-y-1.5">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                3. In <code className="font-mono">AndroidManifest.xml</code> im <code className="font-mono">&lt;application&gt;</code>-Tag eintragen:
              </div>
              <code className="block break-all font-mono text-[11px] text-slate-800 dark:text-slate-200">
                android:networkSecurityConfig=&quot;@xml/network_security_config&quot;
              </code>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                Hinweis für WebView-Apps: Mit <code className="font-mono">&lt;certificates src=&quot;user&quot; /&gt;</code> und <code className="font-mono">@raw/fhem_control_desk_ca</code> akzeptieren Android WebView, OkHttp, Capacitor und Flutter dein Zertifikat sofort — auch für Session-Cookies beim Login!
              </p>
            </div>
          </div>
        )}

        {guideTab === 'android_sys' && (
          <ol className="list-decimal pl-5 space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              Öffne den Direktlink <code className="font-mono">{directDownloadUrl}</code> am Handy (im Heimnetz ggf. über HTTP Port 3000) und tippe auf <strong>Zertifikat (.crt)</strong>.
            </li>
            <li>
              Öffne auf dem Android-Handy: <strong>Einstellungen → Sicherheit &amp; Datenschutz → Weitere Sicherheitseinstellungen → Verschlüsselung &amp; Anmeldedaten → Zertifikat installieren → CA-Zertifikat</strong>.
            </li>
            <li>
              Tippe auf <em>„Trotzdem installieren“</em> und wähle die heruntergeladene Datei <code className="font-mono">fhem-control-desk-ca.crt</code> aus.
            </li>
            <li>
              Starte den Browser / die PWA einmal neu. Ab sofort gilt die HTTPS-Verbindung als vertrauenswürdig und du kannst dich normal anmelden.
            </li>
          </ol>
        )}

        {guideTab === 'ios' && (
          <ol className="list-decimal pl-5 space-y-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              Öffne diese Seite in <strong>Safari</strong> auf dem iPhone/iPad und tippe oben auf <strong>iOS Profil (.mobileconfig)</strong> → <em>„Zulassen“</em>.
            </li>
            <li>
              Öffne <strong>Einstellungen → Profil geladen</strong> (ganz oben) → <strong>Installieren</strong>.
            </li>
            <li>
              <strong>Wichtig auf iOS:</strong> Öffne danach <strong>Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen</strong> und aktiviere den Schalter für <em>„FHEM Control Desk Root CA“</em>.
            </li>
            <li>
              Danach akzeptieren Safari, Home-Screen-PWAs und eigene iOS-Apps das HTTPS-Zertifikat vollständig.
            </li>
          </ol>
        )}

        {guideTab === 'server_https' && (
          <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <p>
              Um direkt auf dem FHEM Control Desk Server natives HTTPS mit dem erzeugten Zertifikat zu aktivieren, ergänze in deiner <code className="font-mono">.env</code> einfach:
            </p>
            <pre className="overflow-x-auto rounded-xl bg-[#0B0E14] p-3.5 font-mono text-[11px] leading-relaxed text-emerald-300">
{`HTTPS_PORT="3443"
# Optional eigene Dateien statt der erzeugten Zertifikate aus DATA_DIR/certs:
# TLS_CERT_PATH="/pfad/zu/fullchain.pem"
# TLS_KEY_PATH="/pfad/zu/privkey.pem"
# TLS_CA_CERT_PATH="/pfad/zu/root.crt"`}
            </pre>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              <strong>Tipp für 100% automatisches Vertrauen ohne Zertifikats-Installation:</strong> Wenn du eine Domain (Let&apos;s Encrypt über Caddy / Nginx Proxy Manager) oder <strong>Tailscale HTTPS</strong> (<code className="font-mono">tailscale serve --bg 3000</code>) nutzt, vertraut jedes Smartphone und jede eigene App dem Zertifikat automatisch ohne manuelle Installation.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
