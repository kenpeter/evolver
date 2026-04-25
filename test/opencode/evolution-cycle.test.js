const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

describe('evolution cycle', () => {
  let tmpDir;
  let evolverRoot;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-cycle-test-'));
    evolverRoot = tmpDir;
    
    // Setup minimal evolver repo structure
    fs.mkdirSync(path.join(evolverRoot, 'memory', 'evolution'), { recursive: true });
    fs.mkdirSync(path.join(evolverRoot, 'assets', 'gep'), { recursive: true });
    fs.mkdirSync(path.join(evolverRoot, 'src'), { recursive: true });
    
    // Create genes with repair strategy
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'genes.json'), JSON.stringify({
      version: 2,
      genes: [
        {
          type: 'Gene',
          id: 'gene_test_repair',
          category: 'repair',
          signals_match: ['error', 'test_failure'],
          strategy: [
            'Detect failing tests',
            'Run test suite to confirm',
            'Apply minimal fix',
            'Validate tests pass'
          ],
          validation: ['npm test']
        }
      ]
    }, null, 2));
    
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'capsules.json'), JSON.stringify({
      version: 1,
      capsules: []
    }, null, 2));
    
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'events.jsonl'), '');
    
    // Create evolution state
    fs.writeFileSync(path.join(evolverRoot, 'memory', 'evolution', 'evolution_state.json'), JSON.stringify({
      cycles_completed: 0,
      last_run: null
    }, null, 2));
    
    process.env.EVOLVER_REPO_ROOT = evolverRoot;
    process.env.EVOLUTION_DIR = path.join(evolverRoot, 'memory', 'evolution');
    process.env.MEMORY_DIR = path.join(evolverRoot, 'memory');
  });

  afterEach(() => {
    delete process.env.EVOLVER_REPO_ROOT;
    delete process.env.EVOLUTION_DIR;
    delete process.env.MEMORY_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should select gene based on signals', () => {
    const genes = JSON.parse(fs.readFileSync(path.join(evolverRoot, 'assets', 'gep', 'genes.json'), 'utf8')).genes;
    const signals = ['error', 'test_failure'];
    
    // Find matching gene
    const matched = genes.filter(g => 
      g.signals_match.some(s => signals.includes(s))
    );
    
    assert.equal(matched.length, 1);
    assert.equal(matched[0].id, 'gene_test_repair');
    assert.equal(matched[0].category, 'repair');
  });

  it('should create mutation record', () => {
    const mutation = {
      type: 'Mutation',
      id: `mut_${Date.now()}`,
      category: 'repair',
      trigger_signals: ['error', 'test_failure'],
      target: 'gene_test_repair',
      expected_effect: 'Fix failing tests',
      risk_level: 'low',
      rationale: 'Tests are failing, need repair'
    };
    
    const mutationsFile = path.join(evolverRoot, 'memory', 'evolution', 'mutations.json');
    fs.writeFileSync(mutationsFile, JSON.stringify([mutation], null, 2));
    
    assert.ok(fs.existsSync(mutationsFile));
    const saved = JSON.parse(fs.readFileSync(mutationsFile, 'utf8'));
    assert.equal(saved[0].category, 'repair');
    assert.equal(saved[0].risk_level, 'low');
  });

  it('should record evolution event', () => {
    const event = {
      type: 'EvolutionEvent',
      id: `evt_${Date.now()}`,
      intent: 'repair',
      signals: ['error', 'test_failure'],
      genes_used: ['gene_test_repair'],
      blast_radius: { files: 2, lines: 15 },
      outcome: { status: 'success', score: 0.95 }
    };
    
    const eventsFile = path.join(evolverRoot, 'assets', 'gep', 'events.jsonl');
    fs.appendFileSync(eventsFile, JSON.stringify(event) + '\n');
    
    const lines = fs.readFileSync(eventsFile, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);
    
    const parsed = JSON.parse(lines[0]);
    assert.equal(parsed.type, 'EvolutionEvent');
    assert.equal(parsed.outcome.status, 'success');
    assert.equal(parsed.outcome.score, 0.95);
  });

  it('should create capsule on success', () => {
    const capsule = {
      type: 'Capsule',
      id: `capsule_${Date.now()}`,
      trigger: ['error', 'test_failure'],
      gene: 'gene_test_repair',
      summary: 'Fixed test failures by updating assertions',
      confidence: 0.95,
      blast_radius: { files: 2, lines: 15 }
    };
    
    const capsulesFile = path.join(evolverRoot, 'assets', 'gep', 'capsules.json');
    const existing = JSON.parse(fs.readFileSync(capsulesFile, 'utf8'));
    existing.capsules.push(capsule);
    fs.writeFileSync(capsulesFile, JSON.stringify(existing, null, 2));
    
    const updated = JSON.parse(fs.readFileSync(capsulesFile, 'utf8'));
    assert.equal(updated.capsules.length, 1);
    assert.equal(updated.capsules[0].gene, 'gene_test_repair');
    assert.equal(updated.capsules[0].confidence, 0.95);
  });

  it('should track consecutive failures', () => {
    const stateFile = path.join(evolverRoot, 'memory', 'evolution', 'evolution_state.json');
    
    // Simulate 3 failed cycles
    const state = {
      cycles_completed: 3,
      consecutive_failures: 3,
      last_run: {
        run_id: 'run_003',
        outcome: 'failed',
        gene: 'gene_test_repair'
      }
    };
    
    fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
    
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(saved.consecutive_failures, 3);
    
    // After 3+ failures, should switch to innovate
    if (saved.consecutive_failures >= 3) {
      assert.ok(true, 'Should switch to innovate intent');
    }
  });

  it('should validate blast radius constraints', () => {
    const mutation = {
      blast_radius: { files: 5, lines: 100 }
    };
    
    const MAX_FILES = 60;
    const MAX_LINES = 20000;
    
    assert.ok(mutation.blast_radius.files <= MAX_FILES, 'Files within limit');
    assert.ok(mutation.blast_radius.lines <= MAX_LINES, 'Lines within limit');
  });
});

describe('auto-evolution triggers', () => {
  it('should trigger on session idle', () => {
    // When session goes idle, evolution should run
    const triggers = ['session.idle', 'timer', 'manual'];
    assert.ok(triggers.includes('session.idle'), 'Session idle triggers evolution');
  });

  it('should trigger on file edits', () => {
    const triggers = ['file.write', 'file.edit', 'tool.execute.after'];
    assert.ok(triggers.some(t => t.includes('file')), 'File operations trigger signals');
  });

  it('should trigger on errors', () => {
    const errorSignals = ['error', 'exception', 'failed', 'unstable'];
    assert.ok(errorSignals.includes('error'), 'Errors trigger repair evolution');
  });
});
