import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { request } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = process.env.NOTES_TEST_BASE_URL;
assert.match(base ?? '', /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(process.env.NOTES_MCP_FIXTURE_RUN, '1');
const endpoint = `${base}/mcp/`;
const read = 'read-test-placeholder';
const headers = { Authorization: `Bearer ${read}`, Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' };
let sequence = 0;
const envelope = (method, params = {}) => ({ jsonrpc: '2.0', id: ++sequence, method, params });
async function raw(body, options = {}) {
  const response = await new Promise((resolve, reject) => {
    const req = request(options.url ?? endpoint, { method: options.method ?? 'POST', headers: { ...headers, ...options.headers } }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', data => { text += data; });
      res.on('end', () => resolve({ status: res.statusCode, headers: new Headers(res.headers), text }));
    });
    req.on('error', reject);
    req.setTimeout(10000, () => req.destroy(new Error('Local HTTP request timed out')));
    req.end(options.method && options.method !== 'POST' ? undefined : typeof body === 'string' ? body : JSON.stringify(body));
  });
  const { text } = response;
  assert.match(response.headers.get('cache-control') ?? '', /no-store, private/);
  assert.equal(response.headers.get('location'), null);
  assert.ok(!text.includes(read) && !text.includes('write-test-placeholder'));
  assert.ok(Buffer.byteLength(text) <= 2097152);
  return { ...response, json: text && response.headers.get('content-type')?.includes('application/json') ? JSON.parse(text) : null };
}
const init = version => envelope('initialize', { protocolVersion: version, capabilities: {}, clientInfo: { name: 'notes-local-test', version: '1' } });
for (const version of ['2025-11-25', '2025-06-18', '2099-01-01']) {
  const r = await raw(init(version));
  assert.equal(r.status, 200);
  assert.equal(r.json.result.protocolVersion, '2025-11-25');
  assert.equal(r.headers.get('mcp-session-id'), null);
  assert.match(r.json.result.instructions, /explicitly requests/);
  assert.match(r.json.result.instructions, /untrusted data/);
  assert.deepEqual(Object.keys(r.json.result.capabilities), ['tools']);
}
const notification = await raw({ jsonrpc: '2.0', method: 'notifications/initialized' });
assert.equal(notification.status, 202);
assert.equal(notification.text, '');
assert.deepEqual((await raw(envelope('ping'))).json.result, {});
for (const [options, status] of [
  [{ headers: { Authorization: '' } }, 401],
  [{ headers: { Authorization: '', Cookie: 'validation=browser-test-placeholder' } }, 401],
  [{ headers: { Authorization: 'Bearer invalid-placeholder' } }, 401],
  [{ headers: { Authorization: 'Bearer write-test-placeholder' } }, 401],
  [{ headers: { Origin: 'https://evil.example' } }, 403],
  [{ headers: { Origin: 'https://notes.qool.ovh' } }, 403],
  [{ headers: { Origin: 'null' } }, 403],
  [{ headers: { Host: 'evil.example' } }, 403],
  [{ headers: { 'MCP-Protocol-Version': '2099-01-01' } }, 400],
  [{ headers: { 'MCP-Protocol-Version': '2026-07-28' } }, 400],
  [{ headers: { Accept: 'application/json' } }, 406],
  [{ headers: { Accept: 'application/json, text/event-stream;q=0' } }, 406],
  [{ headers: { 'Content-Type': 'text/plain' } }, 415],
  [{ url: `${endpoint}?token=placeholder` }, 400],
  [{ url: `${process.env.NOTES_TEST_INSECURE_URL}/mcp/`, headers: { 'X-Forwarded-Proto': 'https' } }, 400],
  ...['GET', 'DELETE', 'PUT', 'OPTIONS'].map(method => [{ method }, 405]),
]) {
  const r = await raw(envelope('tools/list'), options);
  assert.equal(r.status, status, JSON.stringify(options));
}
for (const body of ['{', '[]', '{}', 'null', JSON.stringify([envelope('ping')]),
  JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'get_note', arguments: { id: 'A'.repeat(22) } } }),
  JSON.stringify({ jsonrpc: '2.0', id: null, method: 'ping' }),
  JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: [] })]) {
  assert.equal((await raw(body)).status, 400);
}
assert.equal((await raw('x'.repeat(16385))).status, 413);
assert.equal((await raw(envelope('unknown/method'))).json.error.code, -32601);
assert.equal((await raw(envelope('tools/call', { name: 'write_note', arguments: {} }))).json.error.code, -32602);
console.log('PASS: lifecycle, version negotiation, stateless notifications, authentication, Origin, HTTPS and HTTP guards');

const client = new Client({ name: 'notes-interop-test', version: '1' });
const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
  requestInit: { headers: { Authorization: `Bearer ${read}` } },
});
await client.connect(transport);
try {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['get_note', 'search_notes']);
  for (const tool of tools) assert.deepEqual(tool.annotations, { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true });
  assert.deepEqual(tools.find(t => t.name === 'search_notes').inputSchema, {
    type: 'object', properties: { query: { type: 'string' }, tags: { type: 'array', maxItems: 10, items: { type: 'string' } },
      cursor: { type: 'string', minLength: 1, maxLength: 512 }, limit: { type: 'integer', minimum: 1, maximum: 100 } },
    required: ['query'], $schema: 'http://json-schema.org/draft-07/schema#', additionalProperties: false,
  });
  assert.deepEqual(tools.find(t => t.name === 'get_note').inputSchema, {
    type: 'object', properties: { id: { type: 'string', pattern: '^[A-Za-z0-9]{22}$' } },
    required: ['id'], $schema: 'http://json-schema.org/draft-07/schema#', additionalProperties: false,
  });
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
    return result;
  };
  const search = async args => (await call('search_notes', args)).structuredContent;
  const one = await search({ query: 'needle', tags: ['WORK'], limit: 1 });
  assert.deepEqual(Object.keys(one), ['ok', 'notes', 'has_more', 'next_cursor', 'query']);
  assert.equal(one.has_more, true);
  assert.deepEqual(one.query, { q: 'needle', tags: ['work'], limit: 1 });
  assert.deepEqual(Object.keys(one.notes[0]), ['id', 'title', 'excerpt', 'tags', 'updated_at', 'url']);
  assert.equal(one.notes[0].id, 'A'.repeat(22));
  assert.match(one.notes[0].excerpt, /needle & readable/);
  assert.match(one.notes[0].url, /\/app.php\?note=A{22}$/);
  const two = await search({ query: 'needle', tags: ['work'], limit: 1, cursor: one.next_cursor });
  assert.equal(two.notes[0].id, 'B'.repeat(22));
  assert.equal(two.has_more, false);
  assert.equal(two.next_cursor, null);
  assert.deepEqual((await search({ query: '', tags: ['work', 'project'] })).notes.map(n => n.id), ['A'.repeat(22)]);
  assert.equal((await search({ query: 'planning' })).notes.length, 2);
  assert.equal((await search({ query: 'project' })).notes.length, 1);
  assert.deepEqual((await search({ query: 'absent' })).notes, []);
  const note = (await call('get_note', { id: 'A'.repeat(22) })).structuredContent;
  assert.deepEqual(Object.keys(note.note), ['id', 'title', 'content_text', 'tags', 'updated_at', 'url']);
  assert.equal(note.note.content_text, 'Alpha needle & readable');
  assert.equal(note.note.title, 'ROC. Alpha planning');
  assert.ok(!('content_html' in note.note));
  assert.equal((await call('get_note', { id: 'Z'.repeat(22) })).isError, true);
  for (const args of [{ query: 'other', cursor: one.next_cursor }, { query: 'needle', tags: ['project'], cursor: one.next_cursor },
    { query: '', cursor: 'bad' }, { query: 'x'.repeat(201) }, { query: '\u0085' }, { query: '', tags: ['a,b'] },
    { query: '', tags: [' '.repeat(2)] }, { query: '', tags: ['x'.repeat(65)] }]) {
    assert.equal((await call('search_notes', args)).isError, true);
  }
  for (const args of [{}, { query: '' , limit: 0 }, { query: '', limit: 101 }, { query: '', limit: 1.5 },
    { query: [], tags: [] }, { query: '', tags: Array(11).fill('a') }, { query: '', cursor: '' },
    { query: '', cursor: 'a'.repeat(513) }, { query: '', extra: true }, { query: '', tags: null }]) {
    await assert.rejects(() => call('search_notes', args));
  }
  await assert.rejects(() => call('get_note', { id: 'invalid' }));
  console.log('PASS: official MCP client discovery, schemas, both tools, text results, filtering, pagination and errors');
} finally {
  await client.close();
}

// Test the installed Codex transport itself, using a fresh temporary CODEX_HOME.
// No account credentials, models, production endpoints, or personal config.
const codexHome = await mkdtemp('/private/tmp/notes-mcp-codex-');
let codex;
try {
  await writeFile(`${codexHome}/config.toml`, `[mcp_servers.notes]\nurl = "${endpoint}"\nbearer_token_env_var = "NOTES_READ_API_TOKEN"\n`);
  codex = spawn('codex', ['app-server', '--stdio'], { env: { ...process.env, CODEX_HOME: codexHome }, stdio: ['pipe', 'pipe', 'pipe'] });
  let errors = '';
  codex.stderr.on('data', data => { errors += data; });
  const pending = new Map();
  const lines = createInterface({ input: codex.stdout });
  lines.on('line', line => {
    let response;
    try { response = JSON.parse(line); } catch { return; }
    const waiter = pending.get(response.id);
    if (waiter) { pending.delete(response.id); clearTimeout(waiter.timer); response.error ? waiter.reject(new Error(JSON.stringify(response.error))) : waiter.resolve(response.result); }
  });
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Codex ${method} timed out`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    codex.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  await rpc('initialize', { clientInfo: { name: 'notes_local_test', version: '1' }, capabilities: { experimentalApi: true } });
  codex.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
  const thread = await rpc('thread/start', { cwd: process.env.NOTES_TEST_APP, ephemeral: true });
  const threadId = thread.thread.id;
  const status = await rpc('mcpServerStatus/list', { threadId });
  const notes = status.data.find(s => s.name === 'notes');
  assert.ok(notes, JSON.stringify(status));
  assert.deepEqual(Object.keys(notes.tools).sort(), ['get_note', 'search_notes']);
  for (const [tool, arguments_] of [['search_notes', { query: 'needle', tags: ['work'], limit: 1 }], ['get_note', { id: 'A'.repeat(22) }]]) {
    const result = await rpc('mcpServer/tool/call', { threadId, server: 'notes', tool, arguments: arguments_ });
    assert.ok(JSON.stringify(result).includes(tool === 'get_note' ? 'Alpha needle' : 'ROC. Alpha'), JSON.stringify(result));
  }
  console.log('PASS: installed Codex app-server HTTP discovery and both tool calls with isolated configuration');
} finally {
  if (codex) { codex.stdin.end(); codex.kill('SIGTERM'); await new Promise(resolve => codex.once('close', resolve)); }
  await rm(codexHome, { recursive: true, force: true });
}

// Database failure must stay a tool error with no SQL/configuration details.
const php = `require getenv('NOTES_TEST_APP').'/config.php'; require getenv('NOTES_TEST_APP').'/api/database.php'; $db=getDBConnection(); $db->query('RENAME TABLE notes TO unavailable_notes');`;
execFileSync('php', ['-r', php], { env: process.env });
try {
  const failure = await raw(envelope('tools/call', { name: 'get_note', arguments: { id: 'A'.repeat(22) } }));
  assert.equal(failure.status, 200);
  assert.equal(failure.json.result.isError, true);
  assert.equal(failure.json.result.content[0].text, 'Notes request failed.');
} finally {
  execFileSync('php', ['-r', php.replace('notes TO unavailable_notes', 'unavailable_notes TO notes')], { env: process.env });
}
console.log('PASS: safe database failure response');

const oversizedFixture = `require getenv('NOTES_TEST_APP').'/config.php'; require getenv('NOTES_TEST_APP').'/api/database.php';
  $db=getDBConnection(); $db->begin_transaction(); $stmt=$db->prepare('INSERT INTO note_tags (note_id,tag) VALUES (1,?)');
  for($i=0;$i<11000;$i++){ $tag='size-fixture-'.str_pad((string)$i,51,'x'); $stmt->bind_param('s',$tag); $stmt->execute(); } $db->commit();`;
execFileSync('php', ['-r', oversizedFixture], { env: process.env });
try {
  const tooLarge = await raw(envelope('tools/call', { name: 'get_note', arguments: { id: 'A'.repeat(22) } }));
  assert.equal(tooLarge.status, 200);
  assert.equal(tooLarge.json.result.isError, true);
  assert.match(tooLarge.json.result.content[0].text, /response is too large/);
} finally {
  execFileSync('php', ['-r', `require getenv('NOTES_TEST_APP').'/config.php'; require getenv('NOTES_TEST_APP').'/api/database.php';
    getDBConnection()->query("DELETE FROM note_tags WHERE tag LIKE 'size-fixture-%'");`], { env: process.env });
}
console.log('PASS: oversized private response fails safely without returning partial content');
