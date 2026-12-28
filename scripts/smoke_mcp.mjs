// Read-only, opt-in post-deployment check. Never creates fixtures or prints notes/tokens.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const endpoint = new URL(process.env.NOTES_MCP_URL ?? 'https://notes.qool.ovh/mcp/');
assert.equal(endpoint.protocol, 'https:');
assert.equal(endpoint.pathname, '/mcp/');
assert.ok(!endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash);
const token = process.env.NOTES_READ_API_TOKEN;
const query = process.env.NOTES_SMOKE_QUERY;
assert.ok(token && query?.trim(), 'Provide the read token securely through the environment and a focused NOTES_SMOKE_QUERY.');
const secureFetch = async (url, init) => {
  const response = await fetch(url, { ...init, redirect: 'manual' });
  assert.ok(response.status < 300 || response.status >= 400, 'The configured MCP URL must not redirect.');
  assert.match(response.headers.get('cache-control') ?? '', /no-store/);
  return response;
};
const client = new Client({ name: 'notes-read-only-smoke', version: '1' });
try {
  await client.connect(new StreamableHTTPClientTransport(endpoint, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } }, fetch: secureFetch,
  }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(), ['get_note', 'search_notes']);
  assert.ok(tools.every(t => t.annotations?.readOnlyHint === true));
  const search = await client.callTool({ name: 'search_notes', arguments: { query, limit: 1 } });
  assert.ok(!search.isError && search.structuredContent?.ok);
  const id = search.structuredContent.notes[0]?.id;
  assert.ok(id, 'Use a focused query known to match a note, then rerun the smoke test.');
  const note = await client.callTool({ name: 'get_note', arguments: { id } });
  assert.ok(!note.isError && note.structuredContent?.note.id === id);
  assert.equal(new URL(note.structuredContent.note.url).origin, endpoint.origin);
  console.log('PASS: HTTPS initialization, exactly two read-only tools, search, retrieval, editor URL, no redirect, no-store.');
} catch {
  console.error('MCP smoke test failed. Check deployment, routing, read-token environment and focused query; no private response printed.');
  process.exitCode = 1;
} finally {
  await client.close();
}
