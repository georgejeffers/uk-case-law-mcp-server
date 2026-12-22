// Runs the built server over stdio with the real MCP client, against a local stand-in for Find Case Law.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const SERVER = fileURLToPath(new URL('../dist/server.js', import.meta.url));
const fixture = name => readFileSync(new URL(`fixtures/${name}.xml`, import.meta.url), 'utf8');
const UUID = 'd-7c23da9a-9920-44eb-887b-a70f1174c88c';

const requests = [];
let failWith = null;
const upstream = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  requests.push(url);
  if (failWith) return res.writeHead(failWith).end('upstream detail');
  if (url.pathname === '/atom.xml') return res.end(fixture('search'));
  if (url.pathname === '/uksc/2024/1/data.xml') return res.end(fixture('uksc-2024-1'));
  if (url.pathname === '/ewhc/ch/2025/2863/data.xml') {
    return res.end(fixture('uksc-2024-1').replace('[2024] UKSC 1</', '[2025] EWHC 2863 (Ch)</'));
  }
  if (url.pathname === `/id/${UUID}`) return res.writeHead(303, { location: '/ewhc/ch/2025/2863' }).end();
  res.writeHead(404).end('<html>Page not found</html>');
});

let env;
before(async () => {
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  env = { FIND_CASE_LAW_API_URL: `http://127.0.0.1:${upstream.address().port}` };
});
after(() => upstream.close());
beforeEach(() => {
  requests.length = 0;
  failWith = null;
});

const eras = {
  '2025 protocol': { options: {}, version: /^2025-/ },
  '2026-07-28 protocol': { options: { versionNegotiation: { mode: { pin: '2026-07-28' } } }, version: /^2026-07-28$/ },
};

for (const [name, { options, version }] of Object.entries(eras)) {
  describe(name, () => {
    let client;
    const call = (tool, args) => client.callTool({ name: tool, arguments: args });
    const textOf = result => result.content.map(c => c.text).join('');

    before(async () => {
      client = new Client({ name: 'test', version: '1.0.0' }, options);
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [SERVER], env, stderr: 'ignore' }));
    });
    after(() => client.close());

    test('negotiates the expected version', () => {
      assert.match(client.getNegotiatedProtocolVersion(), version);
    });

    test('lists both tools with their schemas', async () => {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map(t => t.name), ['uklaw_search', 'uklaw_get_case']);
      for (const tool of tools) {
        assert.equal(tool.annotations.readOnlyHint, true);
        for (const [key, schema] of Object.entries(tool.inputSchema.properties)) {
          assert.ok(schema.description, `${tool.name}.${key} has a description`);
        }
      }
    });

    test('search sends every filter to the service', async () => {
      const result = await call('uklaw_search', {
        query: 'copyright photograph', party: 'Getty', judge: 'Smith', court: 'high_court', legal_area: 'intellectual_property',
        year_from: 2024, year_to: 2025, sort: 'oldest', limit: 3, page: 2,
      });
      assert.equal(result.isError, undefined);
      const sent = requests[0].searchParams;
      assert.deepEqual(sent.getAll('court'), ['ewhc/ch', 'ewhc/ipec', 'ewhc/pat']);
      assert.deepEqual(Object.fromEntries([...sent].filter(([key]) => key !== 'court')), {
        query: 'copyright photograph', party: 'Getty', judge: 'Smith',
        from_date_0: '1', from_date_1: '1', from_date_2: '2024', to_date_0: '31', to_date_1: '12', to_date_2: '2025',
        order: 'date', per_page: '3', page: '2', minimum_availability: 'document',
      });
      assert.equal(result.structuredContent.results[0].citation, '[2025] EWHC 2863 (Ch)');
      assert.equal(result.structuredContent.next_page, 3);
      assert.match(textOf(result), /1\. \[2025\] EWHC 2863 \(Ch\): Getty Images/);
    });

    test('get_case returns a numbered paragraph', async () => {
      const result = await call('uklaw_get_case', { citation: '[2024] UKSC 1', paragraphs: '3' });
      assert.equal(result.isError, undefined);
      assert.match(textOf(result), /\n\[3\] There is a statutory exception/);
    });

    test('get_case resolves a document UUID', async () => {
      const result = await call('uklaw_get_case', { citation: UUID, paragraphs: '2' });
      assert.match(textOf(result), /Judgment: https:\/\/caselaw\.nationalarchives\.gov\.uk\/ewhc\/ch\/2025\/2863\n/);
    });

    test('get_case finds a citation with the wrong division and says so', async () => {
      const result = await call('uklaw_get_case', { citation: '[2025] EWHC 2863 (Comm)', paragraphs: '2' });
      assert.match(textOf(result), /^Note: you asked for \[2025\] EWHC 2863 \(Comm\)\. The judgment with that number is \[2025\] EWHC 2863 \(Ch\)/);
    });

    test('an unknown citation is an error, not a different case', async () => {
      const result = await call('uklaw_get_case', { citation: '[2005] UKHL 23' });
      assert.equal(result.isError, true);
      assert.match(textOf(result), /does not hold "\[2005\] UKHL 23"/);
    });

    test('invalid input is rejected with the reason', async () => {
      const cases = [
        ['uklaw_search', { query: 'negligence', court: 'moot_court' }, /court/],
        ['uklaw_search', { query: 'negligence', date_from: 2020 }, /date_from/],
        ['uklaw_search', { query: 'negligence', year_from: 2024, year_to: 2020 }, /Swap them/],
        ['uklaw_get_case', { citation: '[2024] UKSC 1', paragraphs: 'last' }, /not a paragraph range/],
      ];
      for (const [tool, args, message] of cases) {
        const result = await call(tool, args);
        assert.equal(result.isError, true);
        assert.match(textOf(result), message);
      }
    });

    test('service failures say what happened', async () => {
      for (const [status, message] of [[429, /Wait five minutes/], [503, /HTTP 503/], [400, /rejected the search: upstream detail/]]) {
        failWith = status;
        const result = await call('uklaw_search', { query: 'negligence' });
        assert.equal(result.isError, true);
        assert.match(textOf(result), message);
      }
    });
  });
}

test('stdout carries only protocol messages', async () => {
  const child = spawn(process.execPath, [SERVER], { env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  const send = message => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/call', params: { name: 'uklaw_search', arguments: { query: 'negligence' } } });
  while (output.split('\n').length < 3) await new Promise(resolve => setTimeout(resolve, 20));
  child.stdin.end();
  await new Promise(resolve => child.on('exit', resolve));
  const messages = output.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(messages.map(m => [m.jsonrpc, m.id]), [['2.0', 1], ['2.0', 2]]);
});
