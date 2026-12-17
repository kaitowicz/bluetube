#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

const API_BASE = 'https://www.virustotal.com/api/v3';
const LARGE_FILE_BYTES = 32 * 1024 * 1024;
const POLL_ATTEMPTS = Math.max(1, Number.parseInt(process.env.VT_POLL_ATTEMPTS || '90', 10));
const POLL_INTERVAL_MS = Math.max(1, Number.parseInt(process.env.VT_POLL_INTERVAL_SECONDS || '20', 10)) * 1000;

const apiKey = process.env.VIRUSTOTAL_API_KEY || '';
const assetPath = process.env.ASSET_PATH || '';
const releaseTag = process.env.RELEASE_TAG || '';
const version = process.env.VERSION || releaseTag.replace(/^v/, '');
const fileName = process.env.FILE_NAME || (assetPath ? basename(assetPath) : '');
const releaseUrl = process.env.RELEASE_URL || '';
const outputPath = process.env.OUTPUT_PATH || 'docs/virustotal.json';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function totalStats(stats) {
  if (!stats || typeof stats !== 'object') return 0;
  return Object.values(stats).reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
}

async function vtFetch(url, options = {}) {
  const headers = { ...(options.headers || {}), 'x-apikey': apiKey };
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url, { ...options, headers });
    if (response.status === 429 && attempt <= 5) {
      const retryAfter = Number.parseInt(response.headers.get('retry-after') || '', 10);
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : Math.min(60_000, 15_000 * attempt);
      console.log(`VirusTotal ograniczył liczbę zapytań (429). Ponawiam po ${Math.ceil(waitMs / 1000)} s...`);
      await response.arrayBuffer().catch(() => {});
      await sleep(waitMs);
      continue;
    }
    return response;
  }
}

async function readJson(response, context) {
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`${context}: odpowiedź nie jest JSON (HTTP ${response.status}): ${text.slice(0, 300)}`);
  }
  if (!response.ok) {
    const message = body?.error?.message || body?.error || text.slice(0, 300);
    const error = new Error(`${context}: HTTP ${response.status}${message ? ` — ${message}` : ''}`);
    error.status = response.status;
    throw error;
  }
  return body;
}

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

async function getFileReport(hash) {
  const response = await vtFetch(`${API_BASE}/files/${hash}`, {
    signal: AbortSignal.timeout(120_000),
  });
  if (response.status === 404) {
    await response.arrayBuffer().catch(() => {});
    return null;
  }
  const body = await readJson(response, 'Pobieranie raportu pliku');
  return body.data || null;
}

async function uploadFile(path) {
  const size = statSync(path).size;
  let uploadUrl = `${API_BASE}/files`;

  if (size > LARGE_FILE_BYTES) {
    const response = await vtFetch(`${API_BASE}/files/upload_url`, {
      signal: AbortSignal.timeout(60_000),
    });
    const body = await readJson(response, 'Pobieranie adresu uploadu dla dużego pliku');
    if (!body.data || typeof body.data !== 'string') {
      throw new Error('VirusTotal nie zwrócił adresu uploadu dla dużego pliku.');
    }
    uploadUrl = body.data;
  }

  const form = new FormData();
  form.append('file', new Blob([readFileSync(path)]), basename(path));
  console.log(`Wysyłanie ${basename(path)} (${(size / 1024 / 1024).toFixed(1)} MB) do VirusTotal...`);

  const response = await vtFetch(uploadUrl, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(15 * 60_000),
  });
  const body = await readJson(response, 'Wysyłanie pliku do VirusTotal');
  const analysisId = body?.data?.id;
  if (!analysisId) throw new Error('VirusTotal nie zwrócił identyfikatora analizy.');
  return analysisId;
}

async function waitForAnalysis(analysisId) {
  for (let attempt = 1; attempt <= POLL_ATTEMPTS; attempt += 1) {
    const response = await vtFetch(`${API_BASE}/analyses/${encodeURIComponent(analysisId)}`, {
      signal: AbortSignal.timeout(60_000),
    });
    const body = await readJson(response, 'Sprawdzanie analizy VirusTotal');
    const status = body?.data?.attributes?.status;
    console.log(`Analiza VirusTotal: ${status || 'brak statusu'} (${attempt}/${POLL_ATTEMPTS})`);
    if (status === 'completed') return body.data.attributes;
    if (attempt < POLL_ATTEMPTS) await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`Analiza VirusTotal nie zakończyła się w wyznaczonym czasie (${POLL_ATTEMPTS} prób).`);
}

async function waitForFileReport(hash) {
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    const file = await getFileReport(hash);
    if (file && totalStats(file.attributes?.last_analysis_stats) > 0) return file;
    if (attempt < 12) await sleep(5000);
  }
  throw new Error('Brak statystyk skanu w raporcie VirusTotal po zakończeniu analizy.');
}

async function main() {
  for (const [name, value] of [
    ['VIRUSTOTAL_API_KEY', apiKey],
    ['ASSET_PATH', assetPath],
    ['RELEASE_TAG', releaseTag],
    ['VERSION', version],
    ['FILE_NAME', fileName],
  ]) {
    if (!value) throw new Error(`Brak wymaganej zmiennej środowiskowej: ${name}.`);
  }

  const size = statSync(assetPath).size;
  const hash = await sha256File(assetPath);
  console.log(`Plik: ${fileName} (${(size / 1024 / 1024).toFixed(1)} MB), SHA-256: ${hash}`);

  let file = await getFileReport(hash);
  let uploaded = false;

  if (file && totalStats(file.attributes?.last_analysis_stats) > 0) {
    console.log('VirusTotal ma już raport dla tego pliku (ten sam SHA-256). Używam gotowego wyniku.');
  } else {
    file = null;
    const analysisId = await uploadFile(assetPath);
    await waitForAnalysis(analysisId);
    file = await waitForFileReport(hash);
    uploaded = true;
  }

  const attributes = file.attributes || {};
  const stats = attributes.last_analysis_stats || {};
  const total = totalStats(stats);
  if (total <= 0) throw new Error('Raport VirusTotal nie zawiera statystyk silników.');

  const malicious = Number(stats.malicious) || 0;
  const suspicious = Number(stats.suspicious) || 0;
  const detections = malicious + suspicious;
  const scanDate = attributes.last_analysis_date
    ? new Date(attributes.last_analysis_date * 1000).toISOString()
    : new Date().toISOString();

  const result = {
    package: 'kaitowicz.bluetube',
    version,
    tag: releaseTag,
    file_name: fileName,
    file_size: Number.isFinite(attributes.size) ? attributes.size : size,
    sha256: hash,
    scan_date: scanDate,
    updated_at: new Date().toISOString(),
    detections,
    malicious,
    suspicious,
    total,
    stats,
    report_url: `https://www.virustotal.com/gui/file/${hash}`,
    release_url: releaseUrl,
    uploaded,
  };

  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
  console.log(`Zapisano ${outputPath}: ${detections}/${total} wykryć, wersja ${version}, skan ${scanDate}.`);
}

main().catch((error) => {
  console.error(`Błąd skanowania VirusTotal: ${error.message}`);
  process.exit(1);
});
