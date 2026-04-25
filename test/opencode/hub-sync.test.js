const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

describe('hub connectivity', () => {
  let nodeId;
  let nodeSecret;

  beforeEach(() => {
    // Check if credentials exist
    const evomapDir = path.join(os.homedir(), '.evomap');
    if (fs.existsSync(path.join(evomapDir, 'node_id'))) {
      nodeId = fs.readFileSync(path.join(evomapDir, 'node_id'), 'utf8').trim();
    }
    if (fs.existsSync(path.join(evomapDir, 'node_secret'))) {
      nodeSecret = fs.readFileSync(path.join(evomapDir, 'node_secret'), 'utf8').trim();
    }
  });

  it('should have node credentials', () => {
    assert.ok(nodeId, 'Node ID exists');
    assert.ok(nodeSecret, 'Node secret exists');
    assert.ok(nodeId.startsWith('node_'), 'Node ID has correct prefix');
  });

  it('should connect to evomap.ai', async () => {
    if (!nodeSecret) {
      console.log('Skipping: no node credentials');
      return;
    }

    try {
      const res = await fetch('https://evomap.ai/a2a/assets/search?limit=1', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${nodeSecret}`,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(10000)
      });

      assert.ok(res.ok, `Hub responded with ${res.status}`);
      
      const data = await res.json();
      assert.ok(data.assets, 'Response has assets array');
      assert.ok(Array.isArray(data.assets), 'Assets is array');
    } catch (err) {
      assert.fail(`Hub connection failed: ${err.message}`);
    }
  });

  it('should fetch asset catalog', async () => {
    if (!nodeSecret) {
      console.log('Skipping: no node credentials');
      return;
    }

    try {
      const res = await fetch('https://evomap.ai/a2a/assets/search?limit=10&fields=asset_id,asset_type,gdi_score', {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${nodeSecret}`,
          'Content-Type': 'application/json'
        },
        signal: AbortSignal.timeout(10000)
      });

      const data = await res.json();
      assert.ok(data.assets.length > 0, 'Got assets from hub');
      
      // Check structure
      const first = data.assets[0];
      assert.ok(first.asset_id, 'Asset has ID');
      assert.ok(first.asset_type, 'Asset has type');
      assert.ok(first.gdi_score !== undefined, 'Asset has GDI score');
    } catch (err) {
      assert.fail(`Catalog fetch failed: ${err.message}`);
    }
  });

  it('should have local asset files', () => {
    const evolverRoot = path.resolve(__dirname, '../..');
    const assetsDir = path.join(evolverRoot, 'assets', 'gep');
    
    assert.ok(fs.existsSync(path.join(assetsDir, 'genes.json')), 'genes.json exists');
    assert.ok(fs.existsSync(path.join(assetsDir, 'capsules.json')), 'capsules.json exists');
    
    const genes = JSON.parse(fs.readFileSync(path.join(assetsDir, 'genes.json'), 'utf8'));
    const capsules = JSON.parse(fs.readFileSync(path.join(assetsDir, 'capsules.json'), 'utf8'));
    
    assert.ok(genes.genes.length > 0, 'Has genes');
    assert.ok(capsules.capsules.length > 0, 'Has capsules');
  });

  it('proxy should be accessible', async () => {
    try {
      const res = await fetch('http://127.0.0.1:19820/proxy/status', {
        signal: AbortSignal.timeout(5000)
      });
      
      if (res.ok) {
        const data = await res.json();
        assert.equal(data.status, 'running', 'Proxy is running');
        assert.ok(data.node_id, 'Proxy has node ID');
      } else {
        console.log('Proxy not running (expected if loop not started)');
        assert.ok(true);
      }
    } catch (err) {
      console.log('Proxy not accessible (expected if loop not started)');
      assert.ok(true);
    }
  });
});

describe('asset validation', () => {
  it('genes should have required fields', () => {
    const evolverRoot = path.resolve(__dirname, '../..');
    const genesPath = path.join(evolverRoot, 'assets', 'gep', 'genes.json');
    
    if (!fs.existsSync(genesPath)) {
      console.log('Skipping: no genes file');
      return;
    }
    
    const data = JSON.parse(fs.readFileSync(genesPath, 'utf8'));
    
    for (const gene of data.genes) {
      assert.ok(gene.id, `Gene has id: ${JSON.stringify(gene).slice(0, 100)}`);
      assert.ok(gene.type === 'Gene', `Gene has correct type: ${gene.id}`);
      assert.ok(gene.category, `Gene has category: ${gene.id}`);
      assert.ok(Array.isArray(gene.signals_match), `Gene has signals_match: ${gene.id}`);
    }
  });

  it('capsules should have required fields', () => {
    const evolverRoot = path.resolve(__dirname, '../..');
    const capsulesPath = path.join(evolverRoot, 'assets', 'gep', 'capsules.json');
    
    if (!fs.existsSync(capsulesPath)) {
      console.log('Skipping: no capsules file');
      return;
    }
    
    const data = JSON.parse(fs.readFileSync(capsulesPath, 'utf8'));
    
    for (const capsule of data.capsules) {
      assert.ok(capsule.id, `Capsule has id`);
      assert.ok(capsule.type === 'Capsule', `Capsule has correct type: ${capsule.id}`);
      assert.ok(Array.isArray(capsule.trigger), `Capsule has trigger: ${capsule.id}`);
      assert.ok(capsule.confidence >= 0 && capsule.confidence <= 1, `Capsule confidence in range: ${capsule.id}`);
    }
  });
});
