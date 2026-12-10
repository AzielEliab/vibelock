/**
 * VibeLock hosted runtime (Cloudflare Worker).
 * Ports scoring heuristics as far as JS allows.
 * Risk assessment, not a liveness proof. Hosted is not a live mic.
 * /v1/mesh/* PROXY to aziel-runtime via AZIEL_RUNTIME (or HTTPS fallback).
 * Author: Aziel Eliab only.
 */
import { classifyV1Path, doorTargetUrl } from "./door.js";
import { meshOpenApiPaths, meshPointer, stampQnsCd, isMeshLiveNodesPath, QNS_CD_SPEC } from "./mesh.js";

function runtimeCors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version, mcp-session-id, User-Agent, Authorization",
  };
}

function runtimeJson(body, status = 200) {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...runtimeCors() },
  });
}

async function sha256Hex(bytes) {
  const data = bytes instanceof Uint8Array ? bytes : new TextEncoder().encode(String(bytes));
  const dig = await crypto.subtle.digest("SHA-256", data);
  const arr = new Uint8Array(dig);
  let out = "";
  for (let i = 0; i < arr.length; i++) out += arr[i].toString(16).padStart(2, "0");
  return out;
}

async function readJsonBody(request) {
  const ct = (request.headers.get("content-type") || "").toLowerCase();
  if (request.method === "GET" || request.method === "HEAD") return {};
  const text = await request.text();
  if (!text || !text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("JSON body required");
    err.status = 400;
    throw err;
  }
}

function utcNow() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

const AI_ASSISTANTS = [
  "ChatGPT (GPT Actions / OpenAI)",
  "Grok (xAI)",
  "Venice",
  "Claude (Anthropic)",
  "Cursor (MCP)",
  "Glama (MCP)",
  "Perplexity",
  "Microsoft Copilot / Bing",
  "Google Gemini / Vertex",
  "Mistral",
  "Meta AI",
  "Apple Intelligence surfaces",
  "Amazon Q tooling",
  "DuckAssist",
  "You.com",
  "Cohere",
  "other MCP/OpenAPI-capable assistants",
];

function aiHowTo(base) {
  const openapi = base + "/openapi.json";
  const health = base + "/v1/health";
  return {
    assistants: AI_ASSISTANTS,
    chatgpt_actions: [
      "Open GPT Editor → Actions → Import from URL",
      "Paste " + openapi,
      "Authentication: None",
      "Allow GET /v1/health and the listed POST /v1 routes",
      "Test GET /v1/health, then a sample POST from the spec",
    ],
    grok_xai_tools: [
      "Add an HTTP / OpenAPI tool pointing at " + openapi,
      "Or register GET /v1/health, GET /openapi.json, and the product POSTs",
      "No API key. CORS is *",
    ],
    venice_http_tools: [
      "Add an HTTP tool with method, URL, and JSON body from " + openapi,
      "Start with GET " + health,
      "Then call the product POST listed in the spec",
    ],
    mcp: [
      "POST https://aziel-runtime.vibelock.workers.dev/mcp",
      "Cursor, Glama, and other MCP clients use the catalog — no per-crawler install packages",
      "Catalog MCP mesh_* + FragGate slug=mesh. This Worker /mcp is a pointer, not a second MCP.",
    ],
    mcp_catalog: "https://aziel-runtime.vibelock.workers.dev/mcp",
    this_worker_mcp: base + "/mcp",
    mesh: meshPointer(),
    mesh_body: { slug: "mesh", op: "status", payload: {} },
    notes: [
      "Import OpenAPI from /openapi.json or connect the MCP catalog.",
      "Do not invent per-crawler install steps.",
      "GET /download still serves the gzip tarball and increments the counter.",
      "/v1, /openapi.json, /ai, /mcp, and /v1/mesh/* do not increment DOWNLOADS.",
      "Suite mesh /v1/mesh/* PROXY to aziel-runtime via AZIEL_RUNTIME. Default OFF. QNM-BUILD-1.0 live|locked|isolated. QNS-CD-1.0 photon QNS1 packet transfer is a hub cite / Worker mesh cross-map only. No Node Gate. No auto-heal. No public qnsd proxy. Not anonymity.",
      "Author: Aziel Eliab only.",
    ],
  };
}

const PRODUCT = "vibelock";
const SKILL_MARKDOWN = "---\nname: VibeLock\ndescription: Use when calling VibeLock hosted /v1 or installing the local package for physics + A/V deepfake detection. This Worker /v1/mesh/* PROXY to aziel-runtime via AZIEL_RUNTIME. Suite mesh default OFF. QNM-BUILD-1.0 live|locked|isolated. QNS-CD-1.0 photon QNS1 packet transfer is a hub cite / Worker mesh cross-map only (not Softwares-tab; no public qnsd proxy). No Node Gate. No auto-heal. Not anonymity. Author Aziel Eliab.\n---\n\n# VibeLock\n\nPhysics + A/V deepfake detection. Risk assessment, not courtroom proof. Author: **Aziel Eliab**.\n\n**THIS IS:** a multi-signal detector \u2014 vocal-tract / vibration physics, experimental linguistic proxies (not speech-to-text), spatial image artifacts, temporal video flicker/flow, unnatural pitch/phase shifts, and talking-head A/V sync (local CLI + hosted advisory `/v1/analyze` and `/v1/detect`).\n\nFile deepfake path: local `vibelock detect file.mp4` / `file.mp3` (also WAV, M4A, MOV, WebM, MKV, OGG, AVI when `ffmpeg` is on PATH; uncompressed PCM inside MP4 without ffmpeg). Hosted `/v1` does **not** decode container bytes and does **not** increment downloads. The product UI decodes common audio/video in the browser, then posts measurements.\n\nChannels in every report: `physics` (heuristic), `linguistics` (experimental), `vibration` (measurement only when a body-coupled track or caller-supplied metrics exist; otherwise `insufficient`), `related` (spatial / temporal / A/V, heuristic). No accuracy percentage. Audio forensic heuristic thresholds are uncalibrated engineering defaults. Missing evidence is insufficient, not a pass.\n\n**THIS IS NOT:** courtroom proof, a liveness detector, a live microphone, face recognition, or a claim that physics cannot be forged. Hosted `/v1` does not increment downloads or views.\n\nAlways send `User-Agent: Mozilla/5.0`. Cloudflare Workers may 403 an empty agent.\n\nThe Worker homepage is a full product UI (title `VibeLock \u2014 Aziel Eliab`):\nin-browser analyze against `/v1/analyze`, plus counted download,\none-click install, and the suite Live Nodes strip (`GET /v1/mesh`).\nhttps://vibelock-download-tracker.vibelock.workers.dev/\n\n## Call these URLs\n\n- Worker OpenAPI: https://vibelock-download-tracker.vibelock.workers.dev/openapi.json\n- Catalog OpenAPI: https://aziel-runtime.vibelock.workers.dev/openapi.json\n- MCP: `POST https://aziel-runtime.vibelock.workers.dev/mcp`\n- This Worker MCP pointer: `GET https://vibelock-download-tracker.vibelock.workers.dev/mcp`\n- Live skill (this markdown): `GET https://vibelock-download-tracker.vibelock.workers.dev/v1/skill`\n- Suite mesh: `GET https://vibelock-download-tracker.vibelock.workers.dev/v1/mesh` (PROXY; default OFF; QNS-CD-1.0 cross-map on the Live Nodes payload)\n\nOps (do **not** increment downloads or views):\n\n- `GET /v1/health` \u2014 liveness\n- `GET /v1/skill` \u2014 this file\n- `POST /v1/analyze` \u2014 advisory score from audio features/PCM and/or visual/pitch/A/V/linguistics features. Does not decode MP4/MP3 bytes.\n- `POST /v1/detect` \u2014 same engine, deepfake-oriented request body. Same channel report.\n- `GET /v1/mesh` \u2014 PROXY suite mesh status. Default OFF. QNM live|locked|isolated. QNS-CD-1.0 photon QNS1 packet transfer is stamped as a hub cite / Worker mesh cross-map (`qns_cd`). Never enables. No Node Gate. No auto-heal. No public qnsd proxy.\n- `GET /v1/mesh/nodes` \u2014 PROXY Live Nodes roster (5-minute presence). Same QNS-CD-1.0 cross-map.\n- `POST /v1/mesh/{enable,disable,join,heartbeat,leave,broadcast}` \u2014 PROXY. Bearer required to enable. Not AnonBroadcast. Not qnsd.\n- `GET /mcp` \u2014 OpenAPI/MCP pointer (catalog MCP + FragGate `slug=mesh`). Not a second MCP.\n\nQNS-CD-1.0 is **not** a Softwares-tab product. Local qnsd is coded in [qnm-node](https://github.com/AzielEliab/qnm-node). Runtime cites + catalog field live in [aziel-runtime](https://github.com/AzielEliab/aziel-runtime). Pair custody is [AZInterface](https://github.com/AzielEliab/azinterface). This Worker only cites the cross-map on mesh status / Live Nodes.\n\nWorks with ChatGPT (GPT Actions / OpenAI), Grok (xAI), Venice, Claude (Anthropic), Cursor (MCP), Glama (MCP), Perplexity, Microsoft Copilot / Bing, Google Gemini / Vertex, Mistral, Meta AI, Apple Intelligence surfaces, Amazon Q tooling, DuckAssist, You.com, Cohere, and other MCP/OpenAPI-capable assistants.\n\nImport OpenAPI as a custom tool (ChatGPT: GPT Actions; Grok/xAI: HTTP/OpenAPI tool; Venice: HTTP tools). MCP clients (Cursor, Glama, and others): POST the catalog. Catalog MCP `mesh_*` + FragGate `slug=mesh`. No per-crawler install packages.\n\n## Example\n\n```bash\ncurl -s -A 'Mozilla/5.0' https://vibelock-download-tracker.vibelock.workers.dev/v1/health\ncurl -s -A 'Mozilla/5.0' https://vibelock-download-tracker.vibelock.workers.dev/v1/skill\ncurl -s -A 'Mozilla/5.0' https://vibelock-download-tracker.vibelock.workers.dev/v1/mesh\ncurl -s -A 'Mozilla/5.0' -X POST https://vibelock-download-tracker.vibelock.workers.dev/v1/detect \\\n  -H 'content-type: application/json' \\\n  -d '{\"features\":{\"rms\":0.08,\"zcr\":0.07},\"visual\":{\"blockiness\":1.8,\"noise_cv\":0.7},\"pitch\":{\"f0_jump\":8.5}}'\n```\n\n## Local (after one-click install)\n\n```bash\ncurl -fsSL https://vibelock-download-tracker.vibelock.workers.dev/install.sh | bash\nvibelock ui\nvibelock doctor\nvibelock detect path/to/media.png\n```\n\nThen open http://127.0.0.1:8760 (loopback only). WAV, PNG, PPM, `.vlvd`, and \u2014 with ffmpeg \u2014 MP3/MP4 and other common A/V containers. Uncompressed PCM MP4 works without ffmpeg.\n\nCounted download (gzip HTTP 200, no 302): https://vibelock-download-tracker.vibelock.workers.dev/download?asset=vibelock-0.3.0.tar.gz\nGitHub: https://github.com/AzielEliab/vibelock\n\nPaper: DOI https://doi.org/10.5281/zenodo.21431610 \u00b7 https://zenodo.org/records/21431610 \u00b7 Apache-2.0. Forks welcome.\n";
const VERSION = "0.3.0";
const BASE = "https://vibelock-download-tracker.vibelock.workers.dev";
const MOTTO = "Sound can be forged. Pixels can be forged. Physics is harder to fake.";
const LABEL = "Media authenticity advisory (audio, image, and video), not courtroom proof.";
const HOSTED_NOTE = "Hosted endpoint is not a live microphone and does not decode MP4/MP3 container bytes. Desktop `vibelock detect file` stays local. Send features, limited PCM, or browser-extracted visual/linguistics metrics.";
const LINGUISTIC_NOTE = "Experimental heuristic (not speech-to-text, not a language ID, not an accuracy rate).";
const MAX_PCM_BYTES = 65536;
const MAX_SAMPLES = 32000;
const AUDIO_WEIGHTS = {
  spectral: 0.16,
  phase_continuity: 0.20,
  formant: 0.20,
  decay: 0.14,
  temporal: 0.12,
  buzz: 0.07,
  pitch: 0.11,
  syllable_rhythm: 0.05,
  pause_structure: 0.04,
  linguistic_transition: 0.04,
};
const VISUAL_WEIGHTS = {
  spatial_freq: 0.22,
  noise: 0.18,
  block: 0.12,
  chroma: 0.16,
  blend: 0.16,
  lighting: 0.16,
};
const TEMPORAL_WEIGHTS = {
  flicker: 0.28,
  motion: 0.26,
  identity: 0.24,
  interp: 0.22,
};
const AV_WEIGHT = 0.15;

function clip01(x) { return Math.min(1, Math.max(0, Number(x) || 0)); }
function logisticScore(value, good, bad) {
  if (good === bad) return 0.5;
  let t = (value - bad) / (good - bad);
  t = clip01(t);
  return t * t * (3.0 - 2.0 * t);
}
function num(v, d) {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function b64ToBytes(b64) {
  const s = String(b64).replace(/\s+/g, "");
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function pcmToFloat(bytes, dtype) {
  if (dtype === "f32") {
    if (bytes.byteLength % 4 !== 0) throw new Error("pcm_b64 f32 length invalid");
    const aligned = bytes.byteOffset % 4 === 0 ? bytes : bytes.slice();
    return new Float32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / 4);
  }
  if (bytes.byteLength % 2 !== 0) throw new Error("pcm_b64 int16 length invalid");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = bytes.byteLength / 2;
  const x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = view.getInt16(i * 2, true) / 32768;
  return x;
}

function rmsOf(x) {
  if (!x.length) return 0;
  let s = 0;
  for (let i = 0; i < x.length; i++) s += x[i] * x[i];
  return Math.sqrt(s / x.length);
}

function zcrOf(x) {
  if (x.length < 2) return 0;
  let c = 0;
  for (let i = 1; i < x.length; i++) {
    if ((x[i] >= 0 && x[i - 1] < 0) || (x[i] < 0 && x[i - 1] >= 0)) c++;
  }
  return c / (x.length - 1);
}

function peakOf(x) {
  let p = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > p) p = a;
  }
  return p;
}

function envelopeStats(x, hop) {
  const hopN = Math.max(1, hop | 0);
  const nWin = Math.max(8, hopN * 2);
  const env = [];
  for (let i = 0; i + nWin <= x.length; i += hopN) {
    let s = 0;
    for (let j = 0; j < nWin; j++) s += x[i + j] * x[i + j];
    env.push(Math.sqrt(s / nWin));
  }
  if (env.length < 2) return { var: 0, maxJump: 0, n: env.length };
  const mean = env.reduce((a, b) => a + b, 0) / env.length;
  let v = 0;
  let maxJump = 0;
  for (let i = 0; i < env.length; i++) v += (env[i] - mean) * (env[i] - mean);
  for (let i = 1; i < env.length; i++) {
    const j = Math.abs(Math.log((env[i] + 1e-8) / (env[i - 1] + 1e-8)));
    if (j > maxJump) maxJump = j;
  }
  return { var: v / env.length, maxJump, n: env.length };
}

function coarseCentroid(x, sr) {
  // 8-band energy via simple downsample folding (not an FFT).
  const bands = new Float64Array(8);
  const step = Math.max(1, Math.floor(x.length / 2048));
  for (let i = 0; i < x.length; i += step) {
    const s = Math.abs(x[i]);
    const t = i / sr;
    const k = Math.min(7, Math.floor((i / x.length) * 8));
    bands[k] += s;
  }
  let tot = 0, wsum = 0;
  for (let k = 0; k < 8; k++) { tot += bands[k]; wsum += bands[k] * (k + 0.5); }
  if (tot <= 0) return 0;
  return (wsum / tot) / 8;
}

function featuresFromPcm(x, sr) {
  const rms = rmsOf(x);
  const zcr = zcrOf(x);
  const peak = peakOf(x);
  const crest = peak / (rms + 1e-12);
  const env = envelopeStats(x, Math.max(1, Math.round(0.01 * sr)));
  const centroid = coarseCentroid(x, sr);
  const pitch = pitchFromPcm(x, sr);
  return { rms, zcr, peak, crest, rms_var: env.var, env_jump: env.maxJump, centroid, n_samples: x.length, sample_rate: sr, ...pitch };
}

function checksFromFeatures(f) {
  const notes = [LABEL, HOSTED_NOTE];
  const checks = [];
  const rms = num(f.rms, NaN);
  const zcr = num(f.zcr, NaN);
  const peak = num(f.peak, NaN);
  const crest = num(f.crest, peak / (rms + 1e-12));
  const rmsVar = num(f.rms_var, num(f.zcr_var, 0));
  const envJump = num(f.env_jump, num(f.flux, 0));
  const centroid = num(f.centroid, num(f.spectral_centroid, 0.4));
  const fine = num(f.fine_var, num(f.spectral_flatness, 0.15));
  const formantJump = num(f.formant_jump_hz, num(f.median_jump_hz, 40));
  const decayTau = num(f.decay_tau_s, 0.02);
  const buzzRatio = num(f.buzz_ratio, num(f.peak_to_med, 4));

  let specScore = logisticScore(fine, 0.08, 0.005);
  const specHigh = logisticScore(fine, 0.25, 1.60);
  specScore = clip01(Math.min(specScore, specHigh));
  let specCode = null;
  if (fine < 0.012 || fine > 1.20) { specCode = "SPECTRAL_UNNATURAL"; specScore = Math.min(specScore, 0.40); }
  if (centroid > 0 && (centroid < 0.08 || centroid > 0.92)) {
    specCode = specCode || "SPECTRAL_UNNATURAL";
    specScore = Math.min(specScore, 0.45);
  }
  checks.push({ name: "spectral", score: specScore, reason_code: specCode, metrics: { fine_var: fine, centroid }, note: "Log-spectral stand-in from provided features or coarse centroid." });

  const zcrScore = Number.isFinite(zcr) ? clip01(Math.min(logisticScore(zcr, 0.08, 0.002), logisticScore(zcr, 0.12, 0.45))) : 0.5;
  let phaseCode = null;
  let phaseScore = zcrScore;
  if (Number.isFinite(zcr) && zcr > 0.35) { phaseCode = "PHASE_DISCONTINUITY"; phaseScore = Math.min(phaseScore, 0.35); }
  else if (Number.isFinite(zcr) && zcr < 0.004 && Number.isFinite(rms) && rms > 0.02) { phaseCode = "PHASE_OVERFLAT"; phaseScore = Math.min(phaseScore, 0.40); }
  checks.push({ name: "phase_continuity", score: phaseScore, reason_code: phaseCode, metrics: { zcr }, note: "ZCR stand-in for Hilbert phase (JS has no Hilbert)." });

  let formScore = logisticScore(formantJump, 50.0, 150.0);
  let formCode = null;
  if (formantJump > 110) { formCode = "FORMANT_UNSTABLE"; formScore = Math.min(formScore, 0.35); }
  checks.push({ name: "formant", score: clip01(formScore), reason_code: formCode, metrics: { median_jump_hz: formantJump }, note: "Formant jump if provided; otherwise a mid default (not LPC)." });

  let decayScore = logisticScore(decayTau, 0.02, 0.20);
  let decayCode = null;
  if (decayTau > 0.08 || decayTau < 0.001) { decayCode = "DECAY_IMPLAUSIBLE"; decayScore = Math.min(decayScore, 0.4); }
  checks.push({ name: "decay", score: clip01(decayScore), reason_code: decayCode, metrics: { decay_tau_s: decayTau }, note: "Anatomical decay window 1–80 ms when tau is provided." });

  let tempScore = logisticScore(envJump, 0.4, 2.5);
  let tempCode = null;
  if (envJump > 1.8) { tempCode = "TEMPORAL_SPLICE"; tempScore = Math.min(tempScore, 0.35); }
  checks.push({ name: "temporal", score: clip01(tempScore), reason_code: tempCode, metrics: { env_jump: envJump, rms_var: rmsVar }, note: "Envelope jump stand-in for coincident RMS/flux splices." });

  let buzzScore = logisticScore(buzzRatio, 6.0, 20.0);
  let buzzCode = null;
  if (buzzRatio > 12) { buzzCode = "VOCODER_BUZZ"; buzzScore = Math.min(buzzScore, 0.40); }
  checks.push({ name: "buzz", score: clip01(buzzScore), reason_code: buzzCode, metrics: { peak_to_med: buzzRatio }, note: "Modulation-spectrum peak ratio if provided." });

  const f0Jump = num(f.f0_jump, num(f.max_semitone_jump, 1.2));
  const f0Cv = num(f.f0_cv, 0.04);
  let pitchScore = clip01(Math.min(logisticScore(f0Jump, 1.8, 9.0), logisticScore(f0Cv, 0.035, 0.004)));
  let pitchCode = null;
  if (f0Jump > 7) { pitchCode = "PITCH_JUMP"; pitchScore = Math.min(pitchScore, 0.22); }
  else if (f0Cv < 0.008) { pitchCode = "PITCH_OVERFLAT"; pitchScore = Math.min(pitchScore, 0.28); }
  checks.push({ name: "pitch", score: pitchScore, reason_code: pitchCode, metrics: { f0_jump: f0Jump, f0_cv: f0Cv }, note: "F0 contour jump / flatness if provided or estimated from PCM." });

  if (Number.isFinite(rms) && rms < 1e-6) {
    notes.push("Near-silent RMS; score is a risk assessment on a weak signal.");
  }
  return { checks, notes };
}

function visualChecks(v) {
  v = v || {};
  const checks = [];
  const peak = num(v.spec_peak_ratio, num(v.freq_peak, 3.0));
  const lattice = num(v.lattice_ratio, 1.1);
  let freqScore = clip01(Math.min(logisticScore(peak, 3.2, 14.0), logisticScore(lattice, 1.15, 3.4)));
  let freqCode = null;
  if (peak > 8.5 || lattice > 2.2) { freqCode = "FREQ_FINGERPRINT"; freqScore = Math.min(freqScore, 0.28); }
  checks.push({ name: "spatial_freq", score: freqScore, reason_code: freqCode, metrics: { spec_peak_ratio: peak, lattice_ratio: lattice }, note: "2-D FFT lattice / axial peaks." });

  const cv = num(v.noise_cv, num(v.tile_std_cv, 0.2));
  const cs = num(v.center_surround, 1.1);
  let noiseScore = clip01(Math.min(logisticScore(cv, 0.22, 0.85), logisticScore(cs, 1.15, 3.2)));
  let noiseCode = null;
  if (cv > 0.62 || cs > 2.15) { noiseCode = "NOISE_INCONSISTENT"; noiseScore = Math.min(noiseScore, 0.28); }
  checks.push({ name: "noise", score: noiseScore, reason_code: noiseCode, metrics: { noise_cv: cv, center_surround: cs }, note: "Tile residual-std mismatch." });

  const block = num(v.blockiness, num(v.boundary_interior, 1.05));
  let blockScore = logisticScore(block, 1.05, 1.85);
  let blockCode = null;
  if (block > 1.55) { blockCode = "BLOCK_ARTIFACT"; blockScore = Math.min(blockScore, 0.32); }
  checks.push({ name: "block", score: clip01(blockScore), reason_code: blockCode, metrics: { blockiness: block }, note: "8x8 boundary vs interior." });

  const chroma = num(v.chroma_spread, num(v.illuminant_var, 0.001));
  let chromaScore = logisticScore(chroma, 0.0008, 0.012);
  let chromaCode = null;
  if (chroma > 0.0065) { chromaCode = "CHROMA_INCONSISTENT"; chromaScore = Math.min(chromaScore, 0.30); }
  checks.push({ name: "chroma", score: clip01(chromaScore), reason_code: chromaCode, metrics: { chroma_spread: chroma }, note: "Local gray-world illuminant spread." });

  const seam = num(v.seam_frac, 0.15);
  const jump = num(v.color_jump, 0.04);
  let blendScore = clip01(Math.min(logisticScore(seam, 0.18, 0.62), logisticScore(jump, 0.04, 0.28)));
  let blendCode = null;
  if ((seam > 0.42 && jump > 0.10) || seam > 0.72) { blendCode = "BLEND_BOUNDARY"; blendScore = Math.min(blendScore, 0.26); }
  checks.push({ name: "blend", score: blendScore, reason_code: blendCode, metrics: { seam_frac: seam, color_jump: jump }, note: "Hard seam + color jump." });

  const rough = num(v.shade_rough, 2e-6);
  let lightScore = logisticScore(rough, 1.5e-6, 8e-5);
  let lightCode = null;
  if (rough > 4.5e-5) { lightCode = "LIGHTING_INCONSISTENT"; lightScore = Math.min(lightScore, 0.32); }
  checks.push({ name: "lighting", score: clip01(lightScore), reason_code: lightCode, metrics: { shade_rough: rough }, note: "Low-frequency shading roughness." });
  return checks;
}

function temporalChecks(t) {
  t = t || {};
  const checks = [];
  const flick = num(t.flicker, num(t.max_dmean, 0.01));
  let fScore = logisticScore(flick, 0.012, 0.09);
  let fCode = null;
  if (flick > 0.055) { fCode = "TEMPORAL_FLICKER"; fScore = Math.min(fScore, 0.24); }
  checks.push({ name: "flicker", score: clip01(fScore), reason_code: fCode, metrics: { flicker: flick }, note: "Frame-to-frame mean jump." });

  const flow = num(t.flow_rough, num(t.motion, 0.3));
  let mScore = logisticScore(flow, 0.35, 2.2);
  let mCode = null;
  if (flow > 1.55) { mCode = "MOTION_INCONSISTENT"; mScore = Math.min(mScore, 0.28); }
  checks.push({ name: "motion", score: clip01(mScore), reason_code: mCode, metrics: { flow_rough: flow }, note: "Block-flow roughness." });

  const idj = num(t.identity_jump, num(t.still_hist_l1, 0.08));
  let iScore = logisticScore(idj, 0.08, 0.55);
  let iCode = null;
  if (idj > 0.32) { iCode = "IDENTITY_FLICKER"; iScore = Math.min(iScore, 0.26); }
  checks.push({ name: "identity", score: clip01(iScore), reason_code: iCode, metrics: { identity_jump: idj }, note: "Center histogram jump on still pairs." });

  const interp = num(t.rel_residual, 0.5);
  let pScore = logisticScore(interp, 0.55, 0.08);
  let pCode = null;
  if (interp < 0.16) { pCode = "INTERP_ARTIFACT"; pScore = Math.min(pScore, 0.30); }
  checks.push({ name: "interp", score: clip01(pScore), reason_code: pCode, metrics: { rel_residual: interp }, note: "Odd-frame blend residual." });
  return checks;
}

function avCheck(a) {
  a = a || {};
  const corr = num(a.av_corr, num(a.corr, 0.5));
  const hasDelay = a.delay_s != null && a.delay_s !== "" && Number.isFinite(Number(a.delay_s));
  const delay = hasDelay ? Math.abs(Number(a.delay_s)) : null;
  let score = logisticScore(corr, 0.55, 0.05);
  if (delay != null) score = clip01(0.65 * score + 0.35 * logisticScore(delay, 0.04, 0.22));
  else score = clip01(score);
  let code = null;
  if (corr < 0.12 || (delay != null && delay > 0.16)) { code = "AV_SYNC_FAIL"; score = Math.min(score, 0.22); }
  const metrics = { av_corr: corr };
  if (delay != null) metrics.delay_s = delay;
  const note = hasDelay
    ? "Audio RMS vs mouth-proxy motion, including the provided delay."
    : "Audio RMS vs mouth-proxy motion. delay_s was omitted, so latency was not scored.";
  return { name: "av_sync", score, reason_code: code, metrics, note };
}

function linguisticsChecks(L) {
  const checks = [];
  if (!L || typeof L !== "object") {
    return { checks, status: "insufficient", note: LINGUISTIC_NOTE + " No linguistics measurements were provided." };
  }
  if (L.speech_like === false) {
    return { checks, status: "insufficient", note: LINGUISTIC_NOTE + " Signal was not speech-like enough for these proxies." };
  }
  const dur = num(L.duration_s, 0);
  if (dur > 0 && dur < 0.45) {
    return { checks, status: "insufficient", note: LINGUISTIC_NOTE + " Clip shorter than 0.45s." };
  }
  const ratio = num(L.syllable_peak_ratio, NaN);
  const cv = num(L.interval_cv, NaN);
  const nInt = num(L.n_intervals, 0);
  if (Number.isFinite(ratio) && Number.isFinite(cv) && nInt >= 4 && ratio >= 4) {
    let score = Math.min(0.75, logisticScore(cv, 0.18, 0.02));
    let code = null;
    if (ratio >= 5 && cv < 0.07) { code = "LINGUISTIC_RHYTHM_METRONOME"; score = Math.min(score, 0.32); }
    checks.push({
      name: "syllable_rhythm",
      score: clip01(score),
      reason_code: code,
      metrics: { syllable_peak_ratio: ratio, interval_cv: cv, n_intervals: nInt },
      note: LINGUISTIC_NOTE + " 2–8 Hz envelope peak and pulse spacing.",
    });
  }
  const nPauses = num(L.n_pauses, 0);
  const pauseCv = num(L.pause_cv, NaN);
  if (nPauses >= 3 && Number.isFinite(pauseCv)) {
    let score = logisticScore(pauseCv, 0.35, 0.04);
    let code = null;
    if (pauseCv < 0.06) { code = "LINGUISTIC_PAUSE_FLAT"; score = Math.min(score, 0.34); }
    checks.push({
      name: "pause_structure",
      score: clip01(score),
      reason_code: code,
      metrics: { n_pauses: nPauses, pause_cv: pauseCv },
      note: LINGUISTIC_NOTE + " Coefficient of variation of silence runs.",
    });
  }
  const med = num(L.transition_median, NaN);
  if (Number.isFinite(med)) {
    let score = Math.min(0.75, logisticScore(med, 0.07, 0.012));
    let code = null;
    if (med < 0.02) { code = "LINGUISTIC_TRANSITION_FROZEN"; score = Math.min(score, 0.30); }
    checks.push({
      name: "linguistic_transition",
      score: clip01(score),
      reason_code: code,
      metrics: { transition_median: med, frozen_frac: num(L.frozen_frac, 0) },
      note: LINGUISTIC_NOTE + " Median normalized spectral flux.",
    });
  }
  if (!checks.length) {
    return { checks, status: "insufficient", note: LINGUISTIC_NOTE + " No syllable pulses, pause runs, or transition measurement to score." };
  }
  return { checks, status: "fired", note: LINGUISTIC_NOTE + " Fired from supplied measurements." };
}

function pcmLinguistics(x, sr) {
  const duration_s = x.length / Math.max(1, sr);
  if (duration_s < 0.45) return { speech_like: false, duration_s };
  let zc = 0;
  for (let i = 1; i < x.length; i++) {
    if ((x[i] >= 0 && x[i - 1] < 0) || (x[i] < 0 && x[i - 1] >= 0)) zc++;
  }
  const zcr = zc / Math.max(1, x.length - 1);
  if (zcr < 0.008 || zcr > 0.35) return { speech_like: false, duration_s, zcr };
  const hop = Math.max(1, Math.round(0.01 * sr));
  const win = Math.max(hop, Math.round(0.025 * sr));
  const env = [];
  for (let i = 0; i + win <= x.length; i += hop) {
    let s = 0;
    for (let j = 0; j < win; j++) s += x[i + j] * x[i + j];
    env.push(Math.sqrt(s / win));
  }
  let peakHz = 0;
  let peakRatio = 0;
  if (env.length >= 16) {
    const mean = env.reduce((a, b) => a + b, 0) / env.length;
    const band = [];
    const freqs = [];
    for (let k = 0; k < env.length; k++) {
      const f = k / (env.length * 0.01);
      if (f < 2 || f > 8) continue;
      let re = 0, im = 0;
      for (let n = 0; n < env.length; n++) {
        const w = 0.5 * (1 - Math.cos((2 * Math.PI * n) / Math.max(1, env.length - 1)));
        const ang = (2 * Math.PI * k * n) / env.length;
        re += (env[n] - mean) * w * Math.cos(ang);
        im -= (env[n] - mean) * w * Math.sin(ang);
      }
      band.push(Math.hypot(re, im));
      freqs.push(f);
    }
    if (band.length) {
      let bi = 0;
      for (let i = 1; i < band.length; i++) if (band[i] > band[bi]) bi = i;
      const sorted = band.slice().sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)] + 1e-12;
      peakHz = freqs[bi];
      peakRatio = band[bi] / med;
    }
  }
  const peaks = [];
  const maxE = env.reduce((m, v) => Math.max(m, v), 0);
  const thr = 0.45 * maxE;
  for (let i = 1; i + 1 < env.length; i++) {
    if (env[i] >= env[i - 1] && env[i] > env[i + 1] && env[i] >= thr) {
      if (peaks.length && (i - peaks[peaks.length - 1]) * 0.01 < 0.08) {
        if (env[i] > env[peaks[peaks.length - 1]]) peaks[peaks.length - 1] = i;
        continue;
      }
      peaks.push(i);
    }
  }
  const intervals = [];
  for (let i = 1; i < peaks.length; i++) intervals.push((peaks[i] - peaks[i - 1]) * 0.01);
  let intervalCv = 0;
  if (intervals.length) {
    const mean = intervals.reduce((a, b) => a + b, 0) / intervals.length;
    let v = 0;
    for (const d of intervals) v += (d - mean) * (d - mean);
    intervalCv = Math.sqrt(v / intervals.length) / (mean + 1e-9);
  }
  // Normalized spectral flux on a short frame grid. Same idea as the Python check.
  const nWin = Math.max(64, Math.round(0.025 * sr));
  const hopA = Math.max(1, Math.round(0.01 * sr));
  const deltas = [];
  let prev = null;
  const nfft = 64;
  for (let i = 0; i + nWin <= x.length && deltas.length < 80; i += hopA) {
    const mag = new Float64Array(nfft / 2 + 1);
    for (let k = 0; k <= nfft / 2; k++) {
      let re = 0, im = 0;
      for (let n = 0; n < nWin; n += Math.max(1, Math.floor(nWin / nfft))) {
        const ang = (2 * Math.PI * k * n) / nfft;
        re += x[i + n] * Math.cos(ang);
        im -= x[i + n] * Math.sin(ang);
      }
      mag[k] = Math.hypot(re, im);
    }
    let norm = 0;
    for (let k = 0; k < mag.length; k++) norm += mag[k] * mag[k];
    norm = Math.sqrt(norm) + 1e-12;
    for (let k = 0; k < mag.length; k++) mag[k] /= norm;
    if (prev) {
      let d = 0;
      for (let k = 0; k < mag.length; k++) {
        const diff = mag[k] - prev[k];
        d += diff * diff;
      }
      deltas.push(Math.sqrt(d));
    }
    prev = mag;
  }
  let transition = NaN;
  if (deltas.length >= 8) {
    const sorted = deltas.slice().sort((a, b) => a - b);
    transition = sorted[Math.floor(sorted.length / 2)];
  }
  const out = {
    speech_like: true,
    duration_s,
    syllable_hz: peakHz,
    syllable_peak_ratio: peakRatio,
    interval_cv: intervalCv,
    n_intervals: Math.max(0, intervals.length),
  };
  if (Number.isFinite(transition)) out.transition_median = transition;
  return out;
}

function channelReport(checks, flags) {
  const groups = {
    physics: ["spectral", "phase_continuity", "formant", "decay", "temporal", "buzz", "pitch"],
    linguistics: ["syllable_rhythm", "pause_structure", "linguistic_transition"],
    vibration: ["coherence", "transfer", "phase_latency"],
    related: ["spatial_freq", "noise", "block", "chroma", "blend", "lighting", "flicker", "motion", "identity", "interp", "av_sync"],
  };
  const evidence = { physics: "heuristic", linguistics: "experimental", vibration: "measurement", related: "heuristic" };
  const picked = { physics: [], linguistics: [], vibration: [], related: [] };
  for (const c of checks) {
    for (const name of Object.keys(groups)) {
      if (groups[name].includes(c.name)) picked[name].push(c);
    }
  }
  function fired(name, list, note) {
    const codes = [];
    const names = [];
    for (const c of list) {
      if (!names.includes(c.name)) names.push(c.name);
      if (c.reason_code && !codes.includes(c.reason_code)) codes.push(c.reason_code);
    }
    return { name, status: "fired", evidence: evidence[name], reason_codes: codes, checks: names, note };
  }
  function quiet(name, status, note) {
    return { name, status, evidence: "none", reason_codes: [], checks: [], note };
  }
  const out = [];
  if (picked.physics.length) {
    out.push(fired("physics", picked.physics, "Heuristic DSP on supplied audio features or limited PCM. Not a measured accuracy rate."));
  } else if (flags.audio) {
    out.push(quiet("physics", "insufficient", "Audio features were present but no physics check ran."));
  } else {
    out.push(quiet("physics", "not_applicable", "No audio features, so vocal-tract physics checks did not run."));
  }
  if (picked.linguistics.length && flags.linguistics === "fired") {
    out.push(fired("linguistics", picked.linguistics, flags.linguisticsNote));
  } else if (flags.audio) {
    out.push(quiet("linguistics", "insufficient", flags.linguisticsNote || "Linguistics evidence was insufficient."));
  } else {
    out.push(quiet("linguistics", "not_applicable", "No audio features, so linguistic proxies did not run."));
  }
  if (flags.vibration && picked.vibration.length) {
    out.push(fired("vibration", picked.vibration, "Body-coupled metrics were supplied. The local transfer prior is synthetic, not a human dataset."));
  } else {
    out.push(quiet("vibration", "insufficient", flags.vibrationNote || "No body-coupled vibration metrics were submitted. Stereo is not treated as vibration."));
  }
  if (picked.related.length) {
    out.push(fired("related", picked.related, "Spatial, temporal, or A/V metrics that were actually supplied. Heuristic."));
  } else if (flags.related) {
    out.push(quiet("related", "insufficient", "Visual fields were present but no related check ran."));
  } else {
    out.push(quiet("related", "not_applicable", "No image or frame metrics, so spatial, temporal, and A/V sync checks did not run."));
  }
  return out;
}

function pitchFromPcm(x, sr) {
  const hop = Math.max(64, Math.round(0.01 * sr));
  const win = Math.max(128, Math.round(0.04 * sr));
  const f0s = [];
  for (let i = 0; i + win <= x.length; i += hop) {
    let bestLag = 0, best = -1;
    const lo = Math.max(1, Math.round(sr / 350));
    const hi = Math.min(win - 2, Math.round(sr / 70));
    for (let lag = lo; lag <= hi; lag++) {
      let s = 0;
      for (let k = 0; k < win - lag; k++) s += x[i + k] * x[i + k + lag];
      if (s > best) { best = s; bestLag = lag; }
    }
    if (bestLag > 0) f0s.push(sr / bestLag);
  }
  if (f0s.length < 4) return { f0_jump: 1.2, f0_cv: 0.04 };
  let maxSt = 0;
  for (let i = 1; i < f0s.length; i++) {
    const st = Math.abs(12 * Math.log2(f0s[i] / f0s[i - 1]));
    if (st > maxSt) maxSt = st;
  }
  const mean = f0s.reduce((a, b) => a + b, 0) / f0s.length;
  let v = 0;
  for (let i = 0; i < f0s.length; i++) v += (f0s[i] - mean) * (f0s[i] - mean);
  return { f0_jump: maxSt, f0_cv: Math.sqrt(v / f0s.length) / (mean + 1e-9) };
}

function combine(checks) {
  const weights = { ...AUDIO_WEIGHTS, ...VISUAL_WEIGHTS, ...TEMPORAL_WEIGHTS, av_sync: AV_WEIGHT };
  let nume = 0, den = 0;
  for (const [name, w] of Object.entries(weights)) {
    const vals = checks.filter((c) => c.name === name).map((c) => c.score);
    if (!vals.length) continue;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    nume += w * mean;
    den += w;
  }
  let score = clip01(den > 0 ? nume / den : 0);
  const codes = [];
  for (const c of checks) {
    if (c.reason_code && !codes.includes(c.reason_code)) codes.push(c.reason_code);
  }
  const smoking = new Set([
    "FREQ_FINGERPRINT", "NOISE_INCONSISTENT", "BLEND_BOUNDARY", "CHROMA_INCONSISTENT",
    "TEMPORAL_FLICKER", "IDENTITY_FLICKER", "INTERP_ARTIFACT", "PITCH_JUMP",
    "PHASE_SHIFT_UNNATURAL", "AV_SYNC_FAIL",
  ]);
  const nSmoke = codes.filter((c) => smoking.has(c)).length;
  if (nSmoke >= 2) score = Math.min(score, 0.26);
  else if (nSmoke === 1) score = Math.min(score, 0.36);
  let verdict = "inconclusive";
  if (score < 0.42 && codes.length) verdict = "deepfake";
  else if (score >= 0.55) verdict = "consistent";
  return { score, reason_codes: codes, verdict };
}

function openapiDoc() {
  return {
    openapi: "3.1.0",
    info: {
      title: "VibeLock Runtime API",
      version: VERSION,
      summary: MOTTO,
      description: LABEL + " " + HOSTED_NOTE + " Suite mesh /v1/mesh/* PROXY to aziel-runtime (AZIEL_RUNTIME). Default OFF. QNM-BUILD-1.0 live|locked|isolated. QNS-CD-1.0 hub cite / Worker mesh cross-map only. No Node Gate. No auto-heal. No public qnsd proxy. Not anonymity. Aziel Eliab only.",
    },
    servers: [{ url: BASE }],
    paths: {
      "/v1/health": { get: { operationId: "vibelockHealth", summary: "Liveness", responses: { "200": { description: "OK" } } } },
      ...meshOpenApiPaths(),
      "/mcp": {
        get: { operationId: "vibelockMcpPointer", summary: "OpenAPI/MCP pointer (catalog MCP + suite mesh). Not a second MCP.", responses: { "200": { description: "MCP pointer JSON" } } },
      },
      "/v1/analyze": {
        post: {
          operationId: "vibelockAnalyze",
          summary: "Deepfake risk assessment. Channels: physics (heuristic), linguistics (experimental, not STT), vibration (only if body-coupled metrics are sent), related (spatial/temporal/A/V). Does not decode MP4/MP3 bytes and does not claim an accuracy rate.",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    features: { type: "object", properties: { rms: { type: "number" }, zcr: { type: "number" }, f0_jump: { type: "number" } }, additionalProperties: true },
                    visual: { type: "object", additionalProperties: true, description: "Spatial metrics: spec_peak_ratio, noise_cv, blockiness, chroma_spread, seam_frac" },
                    video: { type: "object", additionalProperties: true, description: "Temporal metrics: flicker, flow_rough, identity_jump, rel_residual" },
                    pitch: { type: "object", additionalProperties: true },
                    av: { type: "object", properties: { av_corr: { type: "number" }, delay_s: { type: "number" } } },
                    pcm_b64: { type: "string", description: "Limited int16 LE (default) or f32 PCM, not a container and not a live mic" },
                    rate: { type: "integer" },
                    sample_rate: { type: "integer" },
                    pcm_dtype: { type: "string", enum: ["int16", "f32"] },
                    linguistics: {
                      type: "object",
                      additionalProperties: true,
                      description: "Experimental proxies: syllable_peak_ratio, interval_cv, n_intervals, n_pauses, pause_cv, transition_median, speech_like, duration_s. Not speech-to-text. Omit or set speech_like false to leave the channel insufficient.",
                    },
                    vibration: {
                      type: "object",
                      additionalProperties: true,
                      description: "Caller-supplied body-coupled metrics (coherence, transfer_residual, delay_s). If omitted, the vibration channel is insufficient. Stereo is not vibration.",
                    },
                    filename: { type: "string" },
                    format: { type: "string", description: "Client-reported container name (mp3, mp4, wav, ...). Ignored as bytes; the Worker does not decode containers." },
                  },
                },
              },
            },
          },
          responses: { "200": { description: "Risk assessment (not a liveness proof)" } },
        },
      },
      "/v1/detect": {
        post: {
          operationId: "vibelockDetect",
          summary: "Same engine as /v1/analyze. File deepfakes: local vibelock detect on mp4/mp3; hosted accepts decoded features/PCM only.",
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", additionalProperties: true } } } },
          responses: { "200": { description: "Deepfake risk assessment" } },
        },
      },
    },
  };
}

function vibrationChecks(v) {
  if (!v || typeof v !== "object") return [];
  const checks = [];
  if (v.coherence != null && Number.isFinite(Number(v.coherence))) {
    const c = Number(v.coherence);
    let score = logisticScore(c, 0.6, 0.15);
    let code = null;
    if (c < 0.25) { code = "COHERENCE_LOW"; score = Math.min(score, 0.3); }
    checks.push({
      name: "coherence",
      score: clip01(score),
      reason_code: code,
      metrics: { coherence: c },
      note: "Caller-supplied coherence. This Worker did not recompute it.",
    });
  }
  if (v.transfer_residual != null && Number.isFinite(Number(v.transfer_residual))) {
    const r = Number(v.transfer_residual);
    let score = logisticScore(r, 0.2, 1.4);
    let code = null;
    if (r > 1.0) { code = "TRANSFER_RESIDUAL_HIGH"; score = Math.min(score, 0.3); }
    checks.push({
      name: "transfer",
      score: clip01(score),
      reason_code: code,
      metrics: { transfer_residual: r },
      note: "Caller-supplied transfer residual against a synthetic prior. Not recomputed here.",
    });
  }
  if (v.delay_s != null && Number.isFinite(Number(v.delay_s))) {
    const d = Math.abs(Number(v.delay_s));
    let score = logisticScore(d, 0.02, 0.12);
    let code = null;
    if (d > 0.08) { code = "LATENCY_OUT_OF_BOUNDS"; score = Math.min(score, 0.3); }
    checks.push({
      name: "phase_latency",
      score: clip01(score),
      reason_code: code,
      metrics: { delay_s: d },
      note: "Caller-supplied air/vibration delay. Not recomputed here.",
    });
  }
  return checks;
}

async function handleAnalyze(body) {
  body = body || {};
  if (body.container_b64 || body.file_b64 || body.mp4_b64 || body.mp3_b64 || body.media_b64) {
    return runtimeJson({
      ok: false,
      error: "Hosted /v1 does not decode container bytes. Use local `vibelock detect file.mp4` (ffmpeg or uncompressed PCM), or send pcm_b64 plus visual/video/linguistics features. Nothing was scored.",
      label: LABEL,
      hosted_mic: false,
      decodes_containers: false,
    }, 400);
  }
  let features = body.features && typeof body.features === "object" ? { ...body.features } : null;
  let n_samples = num(features && features.n_samples, 0);
  let sr = num(body.rate, num(body.sample_rate, num(features && features.sample_rate, 16000))) | 0;
  if (sr < 8000 || sr > 48000) sr = 16000;
  let mode = "features";
  let linguistics = (body.linguistics && typeof body.linguistics === "object") ? { ...body.linguistics } : null;
  if (!features && body.pcm_b64) {
    let bytes;
    try { bytes = b64ToBytes(body.pcm_b64); }
    catch { return runtimeJson({ ok: false, error: "pcm_b64 is not valid base64", label: LABEL, hosted_mic: false }, 400); }
    if (bytes.byteLength > MAX_PCM_BYTES) {
      return runtimeJson({ ok: false, error: "pcm too large", max_bytes: MAX_PCM_BYTES, label: LABEL, hosted_mic: false }, 413);
    }
    let x;
    try { x = pcmToFloat(bytes, body.pcm_dtype === "f32" ? "f32" : "int16"); }
    catch (e) { return runtimeJson({ ok: false, error: e.message, label: LABEL, hosted_mic: false }, 400); }
    if (x.length > MAX_SAMPLES) x = x.subarray(0, MAX_SAMPLES);
    features = featuresFromPcm(x, sr);
    n_samples = x.length;
    mode = "pcm_limited";
    if (!linguistics) linguistics = pcmLinguistics(x, sr);
  }
  const visual = (body.visual && typeof body.visual === "object") ? body.visual : (body.image && typeof body.image === "object" ? body.image : null);
  const video = (body.video && typeof body.video === "object") ? body.video : (body.temporal && typeof body.temporal === "object" ? body.temporal : null);
  const av = (body.av && typeof body.av === "object") ? body.av : null;
  const vibration = (body.vibration && typeof body.vibration === "object") ? body.vibration : null;
  const pitchIn = (body.pitch && typeof body.pitch === "object") ? body.pitch : null;
  if (pitchIn && features) Object.assign(features, pitchIn);
  if (!features && !visual && !video && !av && !linguistics && !vibration) {
    return runtimeJson({ ok: false, error: "provide features:{rms,zcr,...} or pcm_b64+rate and/or visual/video/av/linguistics", label: LABEL, hosted_mic: false, listen: "local", decodes_containers: false }, 400);
  }
  const { checks, notes } = features ? checksFromFeatures(features) : { checks: [], notes: [LABEL, HOSTED_NOTE] };
  const vibChecks = vibrationChecks(vibration);
  if (vibChecks.length) checks.push(...vibChecks);
  let linguisticsStatus = "not_applicable";
  let linguisticsNote = "No audio features, so linguistic proxies did not run.";
  if (features || linguistics) {
    const pack = linguisticsChecks(linguistics);
    checks.push(...pack.checks);
    linguisticsStatus = pack.status;
    linguisticsNote = pack.note;
    if (pack.note) notes.push(pack.note);
  }
  if (visual) checks.push(...visualChecks(visual));
  if (video) checks.push(...temporalChecks(video));
  if (av) checks.push(avCheck(av));
  if (!checks.length) {
    return runtimeJson({ ok: false, error: "nothing measurable in that body; nothing was scored", label: LABEL, hosted_mic: false }, 400);
  }
  const comb = combine(checks);
  if (visual) mode = video || av ? "av" : (features ? "av" : "image");
  else if (video) mode = features ? "av" : "video";
  else if (av) mode = "av";
  else if (vibChecks.length && features) mode = "dual_channel";
  const signals = [];
  if (features) signals.push("audio");
  if (vibChecks.length) signals.push("physics");
  if (linguisticsStatus === "fired") signals.push("linguistics");
  if (visual) signals.push("spatial");
  if (video) signals.push("temporal");
  if (av) signals.push("av_sync");
  const channels = channelReport(checks, {
    audio: Boolean(features),
    linguistics: linguisticsStatus,
    linguisticsNote,
    vibration: vibChecks.length > 0,
    vibrationNote: vibChecks.length ? "" : "No body-coupled vibration metrics were submitted. Stereo is not treated as vibration.",
    related: Boolean(visual || video || av),
  });
  return runtimeJson({
    ok: true,
    product: PRODUCT,
    label: LABEL,
    liveness_proof: false,
    hosted_mic: false,
    listen: "local",
    decodes_containers: false,
    accuracy_claim: false,
    mode,
    engine: "deepfake",
    verdict: comb.verdict,
    score: comb.score,
    reason_codes: comb.reason_codes,
    checks,
    features: features || undefined,
    signals,
    channels,
    format: body.format || undefined,
    filename: body.filename || undefined,
    sample_rate: sr,
    n_samples,
    notes,
    motto: MOTTO,
    limitation: LABEL,
    courtroom_proof: false,
    advisory: true,
  });
}

function runtimeFetcher(env) {
  if (env && env.AZIEL_RUNTIME && typeof env.AZIEL_RUNTIME.fetch === "function") return env.AZIEL_RUNTIME;
  return null;
}

async function proxyDoor(request, url, env) {
  const dest = doorTargetUrl(url.pathname, request.url, env);
  if (!dest) {
    return runtimeJson({ ok: false, error: "not a door path", path: url.pathname, door: "fraggate" }, 404);
  }
  const headers = new Headers();
  const pass = ["content-type", "accept", "authorization", "user-agent", "mcp-protocol-version", "mcp-session-id", "x-aziel-runtime-token"];
  for (const name of pass) {
    const v = request.headers.get(name);
    if (v) headers.set(name, v);
  }
  if (!headers.has("User-Agent")) headers.set("User-Agent", "Mozilla/5.0 VibeLock/0.3.0");
  let body = null;
  if (request.method !== "GET" && request.method !== "HEAD") {
    body = await request.arrayBuffer();
  }
  const initFor = () => {
    const init = { method: request.method, headers, redirect: "follow" };
    if (body) init.body = body;
    return init;
  };
  try {
    const fetcher = runtimeFetcher(env);
    let res = null;
    if (fetcher) {
      try {
        res = await fetcher.fetch(dest, initFor());
      } catch {
        res = null;
      }
    }
    // Local wrangler service binding 503s when aziel-runtime is not running here.
    // Fall back to HTTPS origin (AZIEL_RUNTIME_ORIGIN / aziel-runtime.vibelock.workers.dev).
    if (!res || res.status === 503) {
      res = await fetch(dest, initFor());
    }
    const outHeaders = new Headers(res.headers);
    for (const [k, v] of Object.entries(runtimeCors())) outHeaders.set(k, v);
    outHeaders.set("X-Aziel-Door", "proxy");
    outHeaders.set("X-Aziel-Door-Origin", dest);
    const method = String(request.method || "GET").toUpperCase();
    const ctype = String(res.headers.get("Content-Type") || "").toLowerCase();
    if (method === "GET" && isMeshLiveNodesPath(url.pathname) && ctype.includes("json")) {
      try {
        const stamped = stampQnsCd(await res.clone().json());
        outHeaders.set("X-Aziel-Qns-Cd", QNS_CD_SPEC);
        outHeaders.delete("content-length");
        return new Response(JSON.stringify(stamped, null, 2), {
          status: res.status,
          statusText: res.statusText,
          headers: outHeaders,
        });
      } catch {
        /* pass through unmodified proxy body */
      }
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: outHeaders });
  } catch (exc) {
    return runtimeJson({
      ok: false,
      error: "fraggate_proxy_failed",
      detail: String(exc).slice(0, 240),
      origin: dest,
      agent_path: "https://aziel-runtime.vibelock.workers.dev/v1/fraggate/call",
      door: "fraggate",
      slug: "vibelock",
    }, 502);
  }
}

function mcpPointer() {
  return {
    ok: true,
    product: PRODUCT,
    pointer: true,
    identity: "Aziel Eliab only",
    author: "Aziel Eliab",
    catalog_mcp: "https://aziel-runtime.vibelock.workers.dev/mcp",
    catalog_openapi: "https://aziel-runtime.vibelock.workers.dev/openapi.json",
    worker_openapi: BASE + "/openapi.json",
    this_worker_mcp: BASE + "/mcp",
    agent_path: "https://aziel-runtime.vibelock.workers.dev/v1/fraggate/call",
    body: { slug: "vibelock", op: "health", payload: {} },
    mesh: meshPointer(),
    mesh_body: { slug: "mesh", op: "status", payload: {} },
    note: "This Worker /mcp is a pointer, not a second MCP. Canonical catalog MCP is POST https://aziel-runtime.vibelock.workers.dev/mcp (FragGate slug vibelock). Catalog MCP mesh_* + FragGate slug=mesh. This Worker /v1/mesh/* PROXY to aziel-runtime via AZIEL_RUNTIME. Suite mesh default OFF. QNM-BUILD-1.0 live|locked|isolated. QNS-CD-1.0 photon QNS1 packet transfer is a hub cite / Worker mesh cross-map only. No Node Gate. No auto-heal. No public qnsd proxy. Not anonymity. Author: Aziel Eliab only.",
    kv_increment: false,
  };
}

export async function handleRuntime(request, url, env) {
  const path = url.pathname;
  const stripped = path.replace(/\/+$/, "") || "/";
  if (stripped === "/mcp") {
    return runtimeJson(mcpPointer());
  }
  const classified = classifyV1Path(path);
  if (classified.kind === "door") {
    return proxyDoor(request, url, env);
  }
  if (path === "/v1/health" && request.method === "GET") {
    return runtimeJson({ ok: true, product: PRODUCT, version: VERSION, label: LABEL, hosted_mic: false, liveness_proof: false, courtroom_proof: false, advisory: true, mesh: meshPointer(), note: "Suite mesh /v1/mesh/* PROXY to aziel-runtime. Default OFF. QNS-CD-1.0 hub cite / Worker mesh cross-map only. No Node Gate. No public qnsd proxy." });
  }

  if (path === "/v1/skill" && request.method === "GET") {
    return new Response(SKILL_MARKDOWN, {
      status: 200,
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-KV-Increment": "false",
        "Access-Control-Allow-Origin": "*",
      },
    });
  }

  if (path === "/openapi.json" && request.method === "GET") return runtimeJson(openapiDoc());
  if (path === "/ai" && request.method === "GET") {
    return runtimeJson({
      product: PRODUCT,
      title: "Use with AI assistants",
      motto: MOTTO,
      label: LABEL,
      openapi: BASE + "/openapi.json",
      health: BASE + "/v1/health",
      mesh: BASE + "/v1/mesh",
      mcp: BASE + "/mcp",
      ...aiHowTo(BASE),
    });
  }
  if (path === "/v1" && request.method === "GET") {
    return runtimeJson({ product: PRODUCT, label: LABEL, endpoints: ["GET /v1/health", "POST /v1/analyze", "POST /v1/detect", "GET /v1/mesh", "GET /openapi.json", "GET /ai", "GET /mcp"], mesh: meshPointer() });
  }
  if ((path === "/v1/analyze" || path === "/v1/detect") && request.method === "POST") {
    let body = {};
    try { body = await readJsonBody(request); } catch (e) { return runtimeJson({ ok: false, error: e.message, label: LABEL }, e.status || 400); }
    return handleAnalyze(body);
  }
  if (path === "/v1/analyze" || path === "/v1/detect") return runtimeJson({ error: "method not allowed" }, 405);
  if (path.startsWith("/v1/")) {
    return runtimeJson({
      error: "not found",
      product: PRODUCT,
      hint: "GET /v1/health GET /v1/skill POST /v1/analyze POST /v1/detect GET /v1/mesh GET /openapi.json GET /mcp",
    }, 404);
  }
  return null;
}
