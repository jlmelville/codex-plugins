import { createInterface } from 'node:readline';
import { isAbsolute } from 'node:path';
import { assets } from './assets.mjs';
import { committed } from './git.mjs';
import { editorPlace, placeTool } from '../shared/place.mjs';
import protocol from '../protocol.cjs';
import { manifest, page } from './page.mjs';

const viewer = {
  uri: 'ui://web-editor/source.html',
  name: manifest.extensions['com.openai'].interface.displayName,
  mimeType: 'text/html;profile=mcp-app'
};
const html = page();
const string = { type: 'string' };
const resourceUrl = { ...string, maxLength: protocol.maxURL };
const schema = (properties) => ({
  type: 'object',
  properties,
  additionalProperties: false,
  required: Object.keys(properties)
});
function tool(name, description, fields, entry = false) {
  const ui = { visibility: ['app'] };
  const meta = { ui };
  if (entry) {
    ui.resourceUri = viewer.uri;
    meta['openai/ui'] = { entrypoints: [{ type: 'file', extensions: protocol.extensions }] };
  }
  // Codex uses the file tool's title for its Open menu.
  const title = entry ? viewer.name : description;
  return { name, title, description, inputSchema: schema(fields), _meta: meta };
}
const place = placeTool('web_place');
const tools = [
  tool(
    protocol.open,
    'Open the selected HTML document',
    {
      file: {
        type: 'object',
        properties: { name: string, resourceUri: string },
        required: ['name', 'resourceUri']
      }
    },
    true
  ),
  tool(protocol.review, 'Read the selected page from local Git HEAD', {}),
  place,
  tool(protocol.assets, 'Read local styles, fonts and images for a static preview', {
    refs: {
      type: 'array',
      maxItems: protocol.maxItems,
      items: {
        type: 'object',
        properties: { url: resourceUrl, sheet: resourceUrl },
        required: ['url'],
        additionalProperties: false
      }
    }
  })
];

function validRef(r) {
  return (
    r &&
    typeof r.url === 'string' &&
    r.url.length <= protocol.maxURL &&
    (r.sheet === undefined || (typeof r.sheet === 'string' && r.sheet.length <= protocol.maxURL)) &&
    Object.keys(r).every((k) => k === 'url' || k === 'sheet')
  );
}
function selectedPage(meta) {
  const path = meta?.['openai/resource']?.path;
  if (
    typeof path !== 'string' ||
    !isAbsolute(path) ||
    path.includes('\0') ||
    !protocol.supports(path)
  )
    throw Error();
  return path;
}
function validBatch(args) {
  return (
    Object.keys(args).length === 1 &&
    Array.isArray(args.refs) &&
    args.refs.length <= protocol.maxItems &&
    args.refs.every(validRef)
  );
}
async function call({ name, arguments: args = {}, _meta }) {
  if (name === protocol.open && args.file?.resourceUri && protocol.supports(args.file.name))
    return { content: [] };
  const path = selectedPage(_meta);
  if (name === place.name) return editorPlace(path, args);
  let data;
  if (name === protocol.review && !Object.keys(args).length) data = await committed(path);
  else if (name === protocol.assets && validBatch(args)) data = { items: assets(path, args.refs) };
  else throw Error();
  return { content: [], _meta: data };
}
async function reply(method, params) {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'].includes(
          params.protocolVersion
        )
          ? params.protocolVersion
          : '2025-11-25',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: manifest.name, version: manifest.version }
      };
    case 'ping':
      return {};
    case 'tools/list':
      return { tools };
    case 'tools/call':
      try {
        return await call(params);
      } catch {
        return {
          isError: true,
          content: [{ type: 'text', text: 'Cannot read that resource for the selected HTML file.' }]
        };
      }
    case 'resources/list':
      return { resources: [viewer] };
    case 'resources/templates/list':
      return { resourceTemplates: [] };
    case 'resources/read':
      if (params.uri === viewer.uri)
        return {
          contents: [
            {
              ...viewer,
              text: html,
              _meta: { ui: { csp: { connectDomains: [], resourceDomains: [] } } }
            }
          ]
        };
  }
  throw Error();
}
for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
  let req;
  try {
    req = JSON.parse(line);
    if (req.id === undefined) continue;
    const result = await reply(req.method, req.params ?? {});
    console.log(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }));
  } catch {
    console.log(
      JSON.stringify({
        jsonrpc: '2.0',
        id: req?.id ?? null,
        error: { code: req ? -32601 : -32700, message: 'Unknown method or invalid message' }
      })
    );
  }
}
