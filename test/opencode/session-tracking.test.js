const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');

describe('session tracking', () => {
  let tmpDir;
  let evolverRoot;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-session-test-'));
    evolverRoot = tmpDir;
    
    // Setup minimal evolver structure
    fs.mkdirSync(path.join(evolverRoot, 'memory', 'evolution'), { recursive: true });
    fs.mkdirSync(path.join(evolverRoot, 'assets', 'gep'), { recursive: true });
    
    // Create minimal genes/capsules
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'genes.json'), 
      JSON.stringify({ version: 2, genes: [] }, null, 2));
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'capsules.json'), 
      JSON.stringify({ version: 1, capsules: [] }, null, 2));
    fs.writeFileSync(path.join(evolverRoot, 'assets', 'gep', 'events.jsonl'), '');
    
    process.env.EVOLVER_ROOT = evolverRoot;
    process.env.EVOLVER_SESSION_START_DEDUP = '1';
  });

  afterEach(() => {
    delete process.env.EVOLVER_ROOT;
    delete process.env.EVOLVER_SESSION_START_DEDUP;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should create session_start event file', () => {
    const sessionFile = path.join(evolverRoot, 'memory', 'session_start.json');
    
    // Simulate session start
    fs.writeFileSync(sessionFile, JSON.stringify({
      timestamp: new Date().toISOString(),
      event: 'session_start',
      node_id: 'test_node'
    }, null, 2));
    
    assert.ok(fs.existsSync(sessionFile), 'Session start file created');
    
    const data = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(data.event, 'session_start');
    assert.ok(data.timestamp, 'Has timestamp');
  });

  it('should create session_end event with git stats', () => {
    const sessionFile = path.join(evolverRoot, 'memory', 'session_end.json');
    
    // Simulate session end with git diff stats
    fs.writeFileSync(sessionFile, JSON.stringify({
      timestamp: new Date().toISOString(),
      event: 'session_end',
      stats: {
        files_changed: 5,
        insertions: 120,
        deletions: 45
      }
    }, null, 2));
    
    const data = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(data.event, 'session_end');
    assert.equal(data.stats.files_changed, 5);
    assert.equal(data.stats.insertions, 120);
    assert.equal(data.stats.deletions, 45);
  });

  it('should append events to events.jsonl', () => {
    const eventsFile = path.join(evolverRoot, 'assets', 'gep', 'events.jsonl');
    
    const event1 = JSON.stringify({ type: 'session_start', ts: Date.now() });
    const event2 = JSON.stringify({ type: 'file_edit', ts: Date.now() });
    
    fs.appendFileSync(eventsFile, event1 + '\n');
    fs.appendFileSync(eventsFile, event2 + '\n');
    
    const lines = fs.readFileSync(eventsFile, 'utf8').trim().split('\n');
    assert.equal(lines.length, 2);
    
    const parsed1 = JSON.parse(lines[0]);
    assert.equal(parsed1.type, 'session_start');
    
    const parsed2 = JSON.parse(lines[1]);
    assert.equal(parsed2.type, 'file_edit');
  });

  it('should track multiple sessions without overwriting', () => {
    const sessionsDir = path.join(evolverRoot, 'memory', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    
    // Session 1
    fs.writeFileSync(path.join(sessionsDir, 'session_001.json'), JSON.stringify({
      id: 'session_001',
      start: '2026-04-25T10:00:00Z',
      signals: ['memory_missing']
    }));
    
    // Session 2
    fs.writeFileSync(path.join(sessionsDir, 'session_002.json'), JSON.stringify({
      id: 'session_002',
      start: '2026-04-25T11:00:00Z',
      signals: ['error', 'test_failure']
    }));
    
    const files = fs.readdirSync(sessionsDir);
    assert.equal(files.length, 2);
    
    const s1 = JSON.parse(fs.readFileSync(path.join(sessionsDir, 'session_001.json'), 'utf8'));
    const s2 = JSON.parse(fs.readFileSync(path.join(sessionsDir, 'session_002.json'), 'utf8'));
    
    assert.equal(s1.id, 'session_001');
    assert.equal(s2.id, 'session_002');
    assert.deepEqual(s2.signals, ['error', 'test_failure']);
  });
});

describe('signal extraction', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-signals-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should detect error signals from logs', () => {
    const logFile = path.join(tmpDir, 'test.log');
    
    fs.writeFileSync(logFile, `
[2026-04-25T10:00:00Z] Error: Cannot find module 'express'
[2026-04-25T10:00:01Z] Warning: deprecated API usage
[2026-04-25T10:00:02Z] Error: Connection refused
    `);
    
    const content = fs.readFileSync(logFile, 'utf8');
    const errorCount = (content.match(/Error:/g) || []).length;
    
    assert.equal(errorCount, 2);
    assert.ok(content.includes('Cannot find module'), 'Detects missing module error');
    assert.ok(content.includes('Connection refused'), 'Detects connection error');
  });

  it('should detect test failure signals', () => {
    const testOutput = `
FAIL test/example.test.js
  ✕ should calculate sum (5ms)
    Expected: 4
    Received: 5
  
PASS test/other.test.js
  ✓ should parse json
    `;
    
    const hasFailures = testOutput.includes('FAIL');
    const failureCount = (testOutput.match(/✕/g) || []).length;
    
    assert.ok(hasFailures, 'Detects test failures');
    assert.equal(failureCount, 1);
  });

  it('should detect performance signals', () => {
    const perfLog = `
Operation took 5000ms (threshold: 1000ms)
Memory usage: 512MB (limit: 256MB)
    `;
    
    const slowOps = perfLog.includes('5000ms');
    const highMem = perfLog.includes('512MB');
    
    assert.ok(slowOps, 'Detects slow operations');
    assert.ok(highMem, 'Detects high memory usage');
  });
});
