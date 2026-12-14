const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { listen } = require('../electron/mcp-server.cjs');

test('local MCP connection, permissions, validation and shutdown', async (t) => {
  const token = randomBytes(32).toString('base64url');
  const calls = [];
  let access = { allowEdits: false };
  const server = await listen({
    port: 0, token, version: '1.0.0', getAccess: () => access,
    invoke: async (name, args) => {
      calls.push({ name, args });
      return { projectId: 'demo' };
    },
  });
  const client = new Client({ name: 'editor-test', version: '1.0.0' });
  t.after(async () => { await client.close(); server.close(); });
  const headers = { Authorization: 'Bearer ' + token };
  assert.equal((await fetch(server.url)).status, 401);
  assert.equal((await fetch(server.url, { headers: { ...headers, Origin: 'https://example.org' } })).status, 403);
  await client.connect(new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers } }));
  const names = async () => (await client.listTools()).tools.map(tool => tool.name);
  assert.ok((await names()).includes('get_scene'));
  assert.ok(!(await names()).includes('update_scene'));
  const read = await client.callTool({ name: 'get_project', arguments: {} });
  assert.equal(JSON.parse(read.content[0].text).projectId, 'demo');
  const update = (changes) => client.callTool({
    name: 'update_scene', arguments: { projectId: 'demo', sceneId: 's1', changes },
  });
  assert.ok((await update({ name: 'Test' })).isError);
  access = { allowEdits: true };
  assert.ok((await names()).includes('update_scene'));
  assert.ok((await update({ image: 'arbitrary.jpg' })).isError);
  assert.ok((await update({ initialZoom: 101 })).isError);
  assert.ok(!(await update({ name: 'Test' })).isError);
  access = { allowEdits: false };
  assert.ok((await update({ name: 'Denied' })).isError);
  assert.deepEqual(calls.map(c => c.name), ['get_project', 'update_scene']);
  server.close();
  await assert.rejects(fetch(server.url, { headers }));
});
