const http = require('node:http');
const { timingSafeEqual } = require('node:crypto');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { reads, edits } = require('./mcp-tools.cjs');

const host = '127.0.0.1';
const maxBody = 128 * 1024;

function createServer({ version, allowEdits, invoke }) {
  const server = new McpServer({ name: 'panoradesk-360', version });
  for (const [name, [description, inputSchema]] of Object.entries(allowEdits ? { ...reads, ...edits } : reads)) {
    const readOnly = Object.hasOwn(reads, name);
    server.registerTool(name, {
      description, inputSchema,
      annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: false },
    }, async (args) => {
      const result = await invoke(name, args);
      if (name === 'get_scene_image') {
        return { content: [{ type: 'image', data: result, mimeType: 'image/jpeg' }] };
      }
      return { content: [{ type: 'text', text: JSON.stringify(result) }] };
    });
  }
  return server;
}

async function listen({ port, token, version, getAccess, invoke }) {
  const expected = Buffer.from('Bearer ' + token);
  const listener = http.createServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const end = (code) => res.writeHead(code).end();
    const authority = host + ':' + listener.address()?.port;
    if (req.url !== '/mcp') return end(404);
    if (req.headers.host !== authority || (req.headers.origin && req.headers.origin !== 'http://' + authority)) return end(403);
    const auth = Buffer.from(req.headers.authorization || '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return end(401);
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return end(405);
    }
    if (Number(req.headers['content-length']) > maxBody) return end(413);
    const access = getAccess();
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > maxBody) return end(413);
        chunks.push(chunk);
      }
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return end(400);
      }
      // Stateless transports keep separate clients and concurrent calls isolated.
      const server = createServer({
        version, allowEdits: access.allowEdits,
        invoke: (name, args) => invoke(name, args, access),
      });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.once('close', () => { void server.close().catch(() => {}); });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch {
      if (!res.headersSent) end(500);
      else res.end();
    }
  });
  listener.maxConnections = 16;
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(port, host, resolve);
  });
  return {
    url: 'http://' + host + ':' + listener.address().port + '/mcp',
    close() {
      listener.close();
      listener.closeAllConnections();
    },
  };
}
module.exports = { listen };
