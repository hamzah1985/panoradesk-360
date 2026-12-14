const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { listen } = require('../electron/mcp-server.cjs');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { imageFile, replacementFile, zipDestination } = require('../electron/mcp-files.cjs');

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
  const replace = { name: 'replace_scene_image', arguments: { projectId: 'demo', sceneId: 's1', filePath: 'E:/Renders/21.1.jpg' } };
  assert.ok(!(await client.callTool(replace)).isError);
  assert.deepEqual(calls.at(-1).args, replace.arguments);
  assert.ok((await client.callTool({ name: 'import_scenes', arguments: { projectId: 'demo' } })).isError);
  assert.ok((await client.callTool({ name: 'set_project_image', arguments: { projectId: 'demo', kind: 'logo', filePath: 'file.exe' } })).isError);
  access = { allowEdits: false };
  assert.ok((await client.callTool(replace)).isError);
  assert.ok((await update({ name: 'Denied' })).isError);
  assert.deepEqual(calls.map(c => c.name), ['get_project', 'update_scene', 'replace_scene_image']);
  server.close();
  await assert.rejects(fetch(server.url, { headers }));
});

test('file tools use explicit paths or an unambiguous source, without guessing', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'panoradesk-files-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const scene = { id: 's1', name: '21.1' };
  const project = { scenes: [scene, { id: 's2', sourcePath: path.join(folder, '3.1.jpg') }] };
  const load = filePath => replacementFile(project, { sceneId: scene.id, filePath });
  const one = path.join(folder, '21.1.JPG');
  const two = path.join(folder, '21.1.webp');
  await assert.rejects(load(), /unique/);
  await fs.writeFile(one, 'fixture');
  assert.equal(await load(), await fs.realpath(one));
  await fs.writeFile(two, 'fixture');
  await assert.rejects(load(), /unique/);
  scene.sourcePath = one;
  assert.equal(await load(), await fs.realpath(one));
  assert.equal(await load(two), await fs.realpath(two));
  await assert.rejects(load(path.join(folder, 'missing.png')), /missing/);
  for (const file of ['relative.jpg', '//server/share/file.jpg', 'https://example.org/demo.png', path.join(folder, 'project.json')]) {
    await assert.rejects(imageFile(file));
  }
  assert.equal(path.dirname(await zipDestination(folder, 'tour')), path.join(folder, 'exports'));
  await assert.rejects(zipDestination(folder, 'tour', one), /ZIP/);
});
