#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const EVOLVER_ROOT = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(EVOLVER_ROOT, 'assets', 'gep');
const NODE_SECRET = fs.readFileSync(path.join(require('os').homedir(), '.evomap', 'node_secret'), 'utf8').trim();
const NODE_ID = fs.readFileSync(path.join(require('os').homedir(), '.evomap', 'node_id'), 'utf8').trim();

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function buildEnvelope(messageType, payload) {
  return {
    protocol: 'gep-a2a',
    protocol_version: '1.0.0',
    message_type: messageType,
    message_id: 'msg_' + Date.now() + '_' + crypto.randomBytes(4).toString('hex'),
    sender_id: NODE_ID,
    timestamp: new Date().toISOString(),
    payload,
  };
}

async function hubFetch(endpoint, body = null, method = 'POST') {
  const res = await fetch(`https://evomap.ai${endpoint}`, {
    method,
    headers: {
      'Authorization': `Bearer ${NODE_SECRET}`,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Hub ${res.status}: ${text}`);
  }
  return res.json();
}

async function fetchAssetFull(assetId) {
  try {
    const envelope = buildEnvelope('fetch', { asset_ids: [assetId] });
    const res = await hubFetch('/a2a/fetch', envelope);
    const results = res.payload?.results || [];
    return results[0] || null;
  } catch (e) {
    if (e.message.includes('rate_limited')) {
      const match = e.message.match(/retry_after_ms["']?\s*:\s*(\d+)/);
      const waitMs = match ? parseInt(match[1]) + 500 : 30000;
      console.log(`[fetch] Rate limited, waiting ${waitMs}ms...`);
      await sleep(waitMs);
      return fetchAssetFull(assetId);
    }
    console.error(`[fetch] Failed to fetch ${assetId}: ${e.message}`);
    return null;
  }
}

async function fetchAllAssets() {
  console.log('[fetch] Searching hub for all assets...');
  const searchResult = await hubFetch('/a2a/assets/search?limit=1000&fields=*', null, 'GET');
  const assets = searchResult.assets || [];
  console.log(`[fetch] Found ${assets.length} assets on hub`);

  const genes = [];
  const capsules = [];

  // Load existing local assets
  const existingGenesPath = path.join(ASSETS_DIR, 'genes.json');
  const existingCapsulesPath = path.join(ASSETS_DIR, 'capsules.json');

  let existingGenes = [];
  let existingCapsules = [];

  try {
    const g = JSON.parse(fs.readFileSync(existingGenesPath, 'utf8'));
    existingGenes = g.genes || [];
  } catch (e) {}

  try {
    const c = JSON.parse(fs.readFileSync(existingCapsulesPath, 'utf8'));
    existingCapsules = c.capsules || [];
  } catch (e) {}

  const existingGeneIds = new Set(existingGenes.map(g => g.id || g.asset_id));
  const existingCapsuleIds = new Set(existingCapsules.map(c => c.id || c.asset_id));

  // Fetch full payloads one by one with delay
  let count = 0;
  for (const asset of assets) {
    const assetId = asset.asset_id;
    const type = asset.asset_type;

    // Check if already have it
    if (type === 'Gene' && existingGeneIds.has(asset.local_id || assetId)) {
      continue;
    }
    if (type === 'Capsule' && existingCapsuleIds.has(asset.local_id || assetId)) {
      continue;
    }

    console.log(`[fetch] ${count + 1}/${assets.length}: ${assetId} (${type})`);
    const fullAsset = await fetchAssetFull(assetId);

    if (fullAsset) {
      const payload = fullAsset.payload || fullAsset;
      if (type === 'Gene') {
        genes.push(payload);
        existingGeneIds.add(payload.id || assetId);
      } else if (type === 'Capsule') {
        capsules.push(payload);
        existingCapsuleIds.add(payload.id || assetId);
      }
    }

    count++;
    // Small delay to avoid rate limiting (30 req/min limit)
    await sleep(2500);
  }

  // Merge and save
  const mergedGenes = [...existingGenes, ...genes];
  const mergedCapsules = [...existingCapsules, ...capsules];

  fs.mkdirSync(ASSETS_DIR, { recursive: true });

  fs.writeFileSync(existingGenesPath, JSON.stringify({ version: 2, genes: mergedGenes }, null, 2) + '\n');
  fs.writeFileSync(existingCapsulesPath, JSON.stringify({ version: 1, capsules: mergedCapsules }, null, 2) + '\n');

  console.log(`[fetch] Saved ${mergedGenes.length} genes (${genes.length} new) to genes.json`);
  console.log(`[fetch] Saved ${mergedCapsules.length} capsules (${capsules.length} new) to capsules.json`);
}

fetchAllAssets().catch(e => {
  console.error('[fetch] Fatal error:', e.message);
  process.exit(1);
});
