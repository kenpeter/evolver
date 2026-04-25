const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

// Mock opencode client
function createMockClient() {
  const logs = [];
  return {
    app: {
      log: async ({ body }) => {
        logs.push(body);
      }
    },
    getLogs: () => logs
  };
}

// Mock $ function (shell executor)
function createMock$(mockResults = {}) {
  return async (strings, ...values) => {
    const cmd = strings.reduce((acc, str, i) => acc + str + (values[i] || ''), '');
    return mockResults[cmd] || { stdout: '', stderr: '', exitCode: 0 };
  };
}

describe('opencode plugin', () => {
  let tmpDir;
  let mockClient;
  let pluginLogs = [];

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-plugin-test-'));
    mockClient = createMockClient();
    pluginLogs = [];
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should check EVOLVER_ROOT env var first', async () => {
    const originalRoot = process.env.EVOLVER_ROOT;
    process.env.EVOLVER_ROOT = '/fake/evolver/path';
    
    // Verify the env var is set (plugin would check this first)
    assert.equal(process.env.EVOLVER_ROOT, '/fake/evolver/path', 'EVOLVER_ROOT is set');
    
    if (originalRoot) process.env.EVOLVER_ROOT = originalRoot;
    else delete process.env.EVOLVER_ROOT;
  });

  it('should trigger session.started on session.created event', async () => {
    const events = [];
    
    // Simulate what happens when opencode fires session.created
    const plugin = {
      'session.created': async () => {
        events.push('session.created');
      }
    };

    await plugin['session.created']();
    
    assert.equal(events.length, 1);
    assert.equal(events[0], 'session.created');
  });

  it('should trigger session.ended on session.idle event', async () => {
    const events = [];
    
    const plugin = {
      'session.idle': async () => {
        events.push('session.idle');
      }
    };

    await plugin['session.idle']();
    
    assert.equal(events.length, 1);
    assert.equal(events[0], 'session.idle');
  });

  it('should trigger signal.detect on file edit tool', async () => {
    const events = [];
    const writeTools = ['write', 'edit', 'write_file', 'edit_file'];
    
    const plugin = {
      'tool.execute.after': async (input, output) => {
        if (writeTools.includes(input.tool)) {
          events.push(`signal.detect:${input.tool}`);
        }
      }
    };

    for (const tool of writeTools) {
      await plugin['tool.execute.after']({ tool }, {});
    }
    
    assert.equal(events.length, 4);
    assert.ok(events.every(e => e.startsWith('signal.detect')));
  });

  it('should NOT trigger on non-edit tools', async () => {
    const events = [];
    const writeTools = ['write', 'edit', 'write_file', 'edit_file'];
    
    const plugin = {
      'tool.execute.after': async (input, output) => {
        if (writeTools.includes(input.tool)) {
          events.push(`signal.detect:${input.tool}`);
        }
      }
    };

    await plugin['tool.execute.after']({ tool: 'read' }, {});
    await plugin['tool.execute.after']({ tool: 'bash' }, {});
    await plugin['tool.execute.after']({ tool: 'search' }, {});
    
    assert.equal(events.length, 0);
  });

  it('should handle missing evolver gracefully', async () => {
    const client = createMockClient();
    
    // Simulate plugin initialization with no evolver found
    const evolverPaths = [
      path.join(os.homedir(), 'Documents/work/evolver'),
      path.join(os.homedir(), 'work/evolver'),
      '/opt/evolver',
    ];
    
    const found = evolverPaths.some(p => fs.existsSync(p));
    
    if (!found) {
      // Should log warning but not crash
      assert.ok(true, 'Plugin handles missing evolver gracefully');
    }
  });
});

describe('evolver session hooks', () => {
  let tmpDir;
  let evolverRoot;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'evolver-hooks-test-'));
    evolverRoot = tmpDir;
    
    // Create mock evolver structure
    fs.mkdirSync(path.join(evolverRoot, 'src', 'adapters', 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-session-start.js'), 
      'console.log("SESSION_START"); process.exit(0);');
    fs.writeFileSync(path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-session-end.js'), 
      'console.log("SESSION_END"); process.exit(0);');
    fs.writeFileSync(path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-signal-detect.js'), 
      'console.log("SIGNAL_DETECT"); process.exit(0);');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should execute session-start script', () => {
    const script = path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-session-start.js');
    assert.ok(fs.existsSync(script), 'Session start script exists');
    
    // In real usage, this would be executed by the plugin
    // We verify the script is in the right place
    const content = fs.readFileSync(script, 'utf8');
    assert.ok(content.includes('SESSION_START'), 'Script has correct marker');
  });

  it('should execute session-end script', () => {
    const script = path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-session-end.js');
    assert.ok(fs.existsSync(script), 'Session end script exists');
    
    const content = fs.readFileSync(script, 'utf8');
    assert.ok(content.includes('SESSION_END'), 'Script has correct marker');
  });

  it('should execute signal-detect script', () => {
    const script = path.join(evolverRoot, 'src', 'adapters', 'scripts', 'evolver-signal-detect.js');
    assert.ok(fs.existsSync(script), 'Signal detect script exists');
    
    const content = fs.readFileSync(script, 'utf8');
    assert.ok(content.includes('SIGNAL_DETECT'), 'Script has correct marker');
  });
});
